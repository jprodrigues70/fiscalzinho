#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{sync::Mutex, time::Duration};
use tauri::{menu::MenuBuilder, tray::{TrayIconBuilder, TrayIconEvent, MouseButton, MouseButtonState}, Emitter, Manager, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
#[cfg(not(windows))]
use tauri_plugin_notification::NotificationExt;
mod merge;
#[cfg(windows)]
mod windows_toast;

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
            let _ = app.emit("tray-action", if was_visible { "shortcut-toggle" } else { "shortcut-open" });
        }).build())
        .manage(PollSchedule::default())
        .invoke_handler(tauri::generate_handler![
            save_tokens, gitlab_request, gitlab_close_issue, gitlab_request_review, gitlab_create_mr_discussion,
            merge::gitlab_merge_readiness, merge::gitlab_merge, notify_activity, set_poll_interval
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
                    "show" => show(app),
                    "settings" => { show(app); let _ = app.emit("tray-action", "settings"); }
                    "notifications" => { show(app); let _ = app.emit("tray-action", "notifications"); }
                    "refresh" => { let _ = app.emit("tray-action", "refresh"); }
                    "pause" => { let _ = app.emit("tray-action", "pause"); }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if matches!(event, TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }) {
                        show(tray.app_handle());
                    }
                }).build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("Falha ao iniciar Fiscalzinho");
}

