#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{sync::Mutex, time::Duration};
use tauri::{menu::MenuBuilder, tray::{TrayIconBuilder, TrayIconEvent, MouseButton, MouseButtonState}, Emitter, Manager, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
#[cfg(not(windows))]
use tauri_plugin_notification::NotificationExt;
mod merge;
mod tray_badge;
#[cfg(windows)]
mod windows_toast;
#[cfg(windows)]
mod windows_scale;

fn credential(base: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new("Fiscalzinho", base)
        .map_err(|_| "Não foi possível acessar o cofre do sistema.".into())
}

#[tauri::command]
fn save_tokens(tokens: Vec<(String, String)>) -> Result<(), String> {
    let mut entries = Vec::new();
    for (base, token) in tokens {
        let entry = credential(&base)?;
        let previous = match entry.get_password() {
            Ok(password) => Some(password),
            Err(keyring::Error::NoEntry) => None,
            Err(_) => return Err(format!("Não foi possível acessar o token de {base}.")),
        };
        entries.push((base, token, entry, previous));
    }
    for (index, (base, token, entry, _)) in entries.iter().enumerate() {
        if entry.set_password(token).is_err() {
            for (_, _, applied, previous) in entries[..index].iter().rev() {
                if let Some(password) = previous {
                    let _ = applied.set_password(password);
                } else {
                    let _ = applied.delete_credential();
                }
            }
            return Err(format!("Não foi possível salvar o token de {base}."));
        }
    }
    Ok(())
}

#[tauri::command]
async fn gitlab_request(
    client: tauri::State<'_, reqwest::Client>,
    base: String,
    path: String,
    token: Option<String>,
) -> Result<serde_json::Value, String> {
    let mut url = gitlab_base(&base)?;
    if !path.starts_with('/') || path.starts_with("//") || path.contains('#') {
        return Err("Endpoint inválido.".into());
    }
    let api_path = format!("{}/api/v4/", url.path().trim_end_matches('/'));
    let (endpoint, query) = path.split_once('?').unwrap_or((&path, ""));
    url.set_path(&format!("{api_path}{}", endpoint.trim_start_matches('/')));
    if !url.path().starts_with(api_path.as_str()) {
        return Err("Endpoint inválido.".into());
    }
    url.set_query((!query.is_empty()).then_some(query));
    let token = match token {
        Some(token) => token,
        None => saved_token(&base)?,
    };
    let response = client.get(url).header("PRIVATE-TOKEN", token).send().await
        .map_err(|_| "Falha ao conectar ao GitLab.")?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("GitLab retornou HTTP {}.", status.as_u16()));
    }
    let next_page = response.headers().get("x-next-page").and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u32>().ok());
    let data = response.json::<serde_json::Value>().await.map_err(|_| "Resposta inválida do GitLab.")?;
    Ok(serde_json::json!({ "data": data, "nextPage": next_page }))
}

fn gitlab_base(base: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(base).map_err(|_| "URL do GitLab inválida.")?;
    let loopback = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !(url.scheme() == "https" || (url.scheme() == "http" && loopback))
        || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some()
        || url.query().is_some() || url.fragment().is_some()
    {
        return Err("URL do GitLab inválida.".into());
    }
    Ok(url)
}

fn saved_token(base: &str) -> Result<String, String> {
    credential(base)?.get_password()
        .map_err(|_| "Token indisponível. Salve um token nas configurações.".into())
}

#[tauri::command]
async fn github_request(
    client: tauri::State<'_, reqwest::Client>,
    path: String,
    token: Option<String>,
    etag: Option<String>,
) -> Result<serde_json::Value, String> {
    let (endpoint, query) = path.split_once('?').unwrap_or((&path, ""));
    let parts: Vec<_> = endpoint.split('/').collect();
    let repository = |owner: &str, name: &str| [owner, name].iter().all(|part| {
        !part.is_empty() && !matches!(*part, "." | "..")
            && part.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"-_.".contains(&byte))
    });
    let valid = match parts.as_slice() {
        ["", "user"] => true,
        ["", "repos", owner, name] | ["", "repos", owner, name, "pulls" | "issues"] => repository(owner, name),
        ["", "repos", owner, name, "commits", sha, "check-runs" | "statuses"] =>
            repository(owner, name) && sha.len() == 40 && sha.bytes().all(|byte| byte.is_ascii_hexdigit()),
        _ => false,
    };
    if !valid {
        return Err("Endpoint inválido do GitHub.".into());
    }
    let mut url = reqwest::Url::parse("https://api.github.com").expect("GitHub API URL");
    url.set_path(endpoint);
    url.set_query((!query.is_empty()).then_some(query));
    let token = match token {
        Some(token) => token,
        None => saved_token("github:https://github.com")?,
    };
    let mut request = client.get(url).bearer_auth(token)
        .header("User-Agent", "Fiscalzinho")
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28");
    if let Some(etag) = etag { request = request.header("If-None-Match", etag); }
    let response = request.send().await.map_err(|_| "Falha ao conectar ao GitHub.")?;
    let status = response.status();
    if status == reqwest::StatusCode::NOT_MODIFIED {
        return Ok(serde_json::json!({ "unchanged": true }));
    }
    if !status.is_success() {
        let limited = status.as_u16() == 429 || response.headers().contains_key("retry-after")
            || response.headers().get("x-ratelimit-remaining").is_some_and(|value| value == "0");
        return Err(if limited { "Limite de consultas do GitHub atingido.".into() }
            else { format!("GitHub retornou HTTP {}.", status.as_u16()) });
    }
    let next = response.headers().get("link").and_then(|value| value.to_str().ok())
        .is_some_and(|links| links.split(',').any(|link| link.contains("rel=\"next\"")));
    let etag = response.headers().get("etag").and_then(|value| value.to_str().ok()).map(str::to_owned);
    let data = response.json::<serde_json::Value>().await.map_err(|_| "Resposta inválida do GitHub.")?;
    Ok(serde_json::json!({ "data": data, "next": next, "etag": etag }))
}

#[tauri::command]
async fn release_notes(
    app: tauri::AppHandle,
    client: tauri::State<'_, reqwest::Client>,
) -> Result<Option<String>, String> {
    let tag = format!("v{}", app.package_info().version);
    let response = client
        .get(format!("https://api.github.com/repos/jprodrigues70/fiscalzinho/releases/tags/{tag}"))
        .header("User-Agent", "Fiscalzinho")
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .map_err(|_| "Falha ao conectar ao GitHub.")?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    let release: serde_json::Value = response
        .error_for_status()
        .map_err(|_| "Não foi possível consultar as notas no GitHub.")?
        .json()
        .await
        .map_err(|_| "Resposta inválida do GitHub.")?;
    if release["tag_name"].as_str() != Some(tag.as_str()) {
        return Err("A versão recebida não corresponde à versão instalada.".into());
    }
    Ok(release["body"].as_str().map(str::to_owned))
}

async fn gitlab_write(request: reqwest::RequestBuilder, base: &str) -> Result<serde_json::Value, String> {
    let response = request.header("PRIVATE-TOKEN", saved_token(base)?).send().await
        .map_err(|_| "Falha ao conectar ao GitLab.")?;
    let status = response.status();
    if matches!(status.as_u16(), 401 | 403) {
        return Err("O GitLab recusou a operação. Verifique o escopo api do token e suas permissões no projeto.".into());
    }
    if !status.is_success() {
        return Err(format!("GitLab retornou HTTP {}.", status.as_u16()));
    }
    response.json().await.map_err(|_| "Resposta inválida do GitLab.".into())
}

#[tauri::command]
async fn gitlab_close_issue(
    client: tauri::State<'_, reqwest::Client>, base: String, project_id: u64, iid: u64,
) -> Result<(), String> {
    let mut url = gitlab_base(&base)?;
    url.set_path(&format!("{}/api/v4/projects/{project_id}/issues/{iid}", url.path().trim_end_matches('/')));
    let response = gitlab_write(client.put(url).json(&serde_json::json!({ "state_event": "close" })), &base).await?;
    if response["state"] == "closed" { Ok(()) } else { Err("O GitLab não confirmou o fechamento da issue.".into()) }
}

#[tauri::command]
async fn gitlab_create_mr_discussion(
    client: tauri::State<'_, reqwest::Client>, base: String, project_id: u64, iid: u64, body: String,
) -> Result<(), String> {
    let mut url = gitlab_base(&base)?;
    url.set_path(&format!(
        "{}/api/v4/projects/{project_id}/merge_requests/{iid}/discussions",
        url.path().trim_end_matches('/')
    ));
    let response = gitlab_write(client.post(url).json(&serde_json::json!({ "body": body })), &base).await?;
    if response["id"].as_str().is_some() {
        Ok(())
    } else {
        Err("O GitLab não confirmou a criação da discussão.".into())
    }
}

#[tauri::command]
async fn gitlab_request_review(
    client: tauri::State<'_, reqwest::Client>, base: String, project_path: String, iid: u64, reviewer_id: u64,
) -> Result<(), String> {
    let mut url = gitlab_base(&base)?;
    url.set_path(&format!("{}/api/graphql", url.path().trim_end_matches('/')));
    let payload = serde_json::json!({
        "query": "mutation Rereview($input: MergeRequestReviewerRereviewInput!) { mergeRequestReviewerRereview(input: $input) { errors mergeRequest { iid } } }",
        "variables": { "input": {
            "projectPath": project_path, "iid": iid.to_string(), "userId": format!("gid://gitlab/User/{reviewer_id}")
        } }
    });
    let response = gitlab_write(client.post(url).json(&payload), &base).await?;
    let result = &response["data"]["mergeRequestReviewerRereview"];
    if let Some(error) = response["errors"][0]["message"].as_str().or_else(|| result["errors"][0].as_str()) {
        return Err(error.to_owned());
    }
    if result["mergeRequest"]["iid"].as_str() == Some(iid.to_string().as_str()) {
        Ok(())
    } else {
        Err("O GitLab não confirmou a nova solicitação de revisão.".into())
    }
}

fn show(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn show_panel(app: &tauri::AppHandle) {
    show(app);
    let _ = app.emit("tray-action", "open-panel");
}

#[tauri::command]
fn set_tray_count(app: tauri::AppHandle, count: Option<u32>) -> Result<(), String> {
    let Some(tray) = app.tray_by_id("fiscalzinho") else { return Ok(()) };
    let icon = app.default_window_icon().map(|base| match count {
        Some(count) if count > 0 => tray_badge::icon(base, count),
        _ => base.clone(),
    });
    tray.set_icon(icon).map_err(|error| error.to_string())?;
    let tooltip = match count {
        Some(1) => "Fiscalzinho · 1 pendência".to_owned(),
        Some(count) => format!("Fiscalzinho · {count} pendências"),
        None => "Fiscalzinho".to_owned(),
    };
    tray.set_tooltip(Some(tooltip)).map_err(|error| error.to_string())
}

#[tauri::command]
fn avatar_gaze(window: tauri::WebviewWindow, center: f64) -> Option<i8> {
    if !window.is_visible().ok()? || !center.is_finite() { return None }
    let position = window.inner_position().ok()?;
    let width = f64::from(window.inner_size().ok()?.width);
    let cursor = window.app_handle().cursor_position().ok()?;
    let offset = cursor.x - (f64::from(position.x) + center.clamp(0.0, 1.0) * width);
    let dead_zone = width * 0.10;
    Some(if offset < -dead_zone { -1 } else if offset > dead_zone { 1 } else { 0 })
}

#[tauri::command]
fn notify_activity(
    app: tauri::AppHandle, body: String, title: Option<String>, context: Option<String>,
    url: Option<String>, button: Option<String>,
    stream: Option<String>, silent: Option<bool>,
) -> Result<(), String> {
    let title = title.as_deref().unwrap_or("Fiscalzinho · GitLab");
    let destination = url.as_deref().and_then(|value| reqwest::Url::parse(value).ok())
        .filter(|url| {
            let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
            (url.scheme() == "https" || (url.scheme() == "http" && local))
                && url.host_str().is_some() && url.username().is_empty() && url.password().is_none()
        });
    #[cfg(windows)]
    {
        if let Some(url) = destination {
            return windows_toast::show(&app.config().identifier, title, &body,
                context.as_deref().unwrap_or("GitLab"), url.as_str(), button.as_deref().unwrap_or("Abrir no GitLab"),
                stream.as_deref(), silent.unwrap_or(false))
                .map_err(|error| error.to_string());
        }
        tauri_winrt_notification::Toast::new(&app.config().identifier)
            .title(title)
            .text1(&body)
            .show()
            .map_err(|error| error.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = (destination, context, button, stream);
        if silent.unwrap_or(false) { return Ok(()); }
        app.notification().builder().title(title).body(body).show()
            .map_err(|error| error.to_string())
    }
}

#[derive(Default)]
struct PollSchedule(Mutex<Option<tauri::async_runtime::JoinHandle<()>>>);

#[tauri::command]
fn set_poll_interval(app: tauri::AppHandle, schedule: tauri::State<'_, PollSchedule>, seconds: Option<u64>) {
    let mut active = schedule.0.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(task) = active.take() { task.abort(); }
    if let Some(seconds) = seconds {
        let delay = Duration::from_secs(seconds.clamp(30, 2_147_483));
        *active = Some(tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(delay).await;
                let _ = app.emit("poll-tick", ());
            }
        }));
    }
}

#[tauri::command]
fn sync_webview_scale(window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(windows)]
    return windows_scale::sync(&window).map_err(|error| error.to_string());
    #[cfg(not(windows))]
    {
        let _ = window;
        Ok(())
    }
}

fn main() {
    let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyF);
    let builder = tauri::Builder::default();
    #[cfg(not(windows))]
    let builder = builder.plugin(tauri_plugin_notification::init());
    builder
        .manage(reqwest::Client::builder().redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(20)).build().expect("HTTP client"))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().with_handler(move |app, pressed, event| {
            if pressed != &shortcut || event.state() != ShortcutState::Pressed { return; }
            let was_visible = app.get_webview_window("main").and_then(|window| window.is_visible().ok()).unwrap_or(false);
            show(app);
            let _ = app.emit("tray-action", if was_visible { "shortcut-toggle" } else { "open-panel" });
        }).build())
        .manage(PollSchedule::default())
        .invoke_handler(tauri::generate_handler![
            save_tokens, gitlab_request, gitlab_close_issue, gitlab_request_review, gitlab_create_mr_discussion,
            merge::gitlab_merge_readiness, merge::gitlab_merge, notify_activity, set_poll_interval,
            sync_webview_scale, github_request, set_tray_count, avatar_gaze, release_notes
        ])
        .setup(move |app| {
            let mut window = app.config().app.windows.iter().find(|window| window.label == "main")
                .expect("Configuração da janela principal").clone();
            window.url = tauri::WebviewUrl::App(format!("index.html?v={}", app.package_info().version).into());
            tauri::WebviewWindowBuilder::from_config(app, &window)?.build()?;
            if let Err(error) = app.global_shortcut().register(shortcut) {
                eprintln!("Não foi possível registrar Ctrl+Alt+F: {error}");
            }
            let menu = MenuBuilder::new(app)
                .text("show", "Mostrar Fiscalzinho")
                .text("refresh", "Atualizar agora")
                .text("pause", "Pausar por 1 hora")
                .text("settings", "Configurações")
                .text("notifications", "Notificações")
                .separator().text("quit", "Sair").build()?;
            let icon = app.default_window_icon().expect("Ícone padrão").clone();
            TrayIconBuilder::with_id("fiscalzinho").icon(icon).tooltip("Fiscalzinho")
                .menu(&menu).show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => show_panel(app),
                    "settings" => { show(app); let _ = app.emit("tray-action", "settings"); }
                    "notifications" => { show(app); let _ = app.emit("tray-action", "notifications"); }
                    "refresh" => { let _ = app.emit("tray-action", "refresh"); }
                    "pause" => { let _ = app.emit("tray-action", "pause"); }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if matches!(event, TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }) {
                        show_panel(tray.app_handle());
                    }
                }).build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(windows)]
            if matches!(event, WindowEvent::ScaleFactorChanged { .. }) {
                if let Some(webview) = window.app_handle().get_webview_window(window.label()) {
                    let _ = windows_scale::sync(&webview);
                }
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("Falha ao iniciar Fiscalzinho");
}

