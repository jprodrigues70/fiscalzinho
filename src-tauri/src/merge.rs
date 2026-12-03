use reqwest::{Client, Url};
use serde_json::{json, Value};
use tauri::State;

use crate::{gitlab_base, gitlab_write, saved_token};

fn mr_url(base: &str, project_id: u64, iid: u64) -> Result<Url, String> {
    let mut url = gitlab_base(base)?;
    url.set_path(&format!("{}/api/v4/projects/{project_id}/merge_requests/{iid}", url.path().trim_end_matches('/')));
    Ok(url)
}

async fn read(client: &Client, url: Url, token: &str) -> Result<(Value, Option<u64>), String> {
    let response = client.get(url).header("PRIVATE-TOKEN", token).send().await
        .map_err(|_| "Falha ao consultar as verificações do merge.")?;
    if !response.status().is_success() {
        return Err(format!("GitLab retornou HTTP {}.", response.status().as_u16()));
    }
    let next = response.headers().get("x-next-page").and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse().ok());
    let data = response.json().await.map_err(|_| "Resposta inválida do GitLab.")?;
    Ok((data, next))
}

fn mergeable_sha(mr: &Value) -> Option<&str> {
    if mr["state"] != "opened" || mr["detailed_merge_status"] != "mergeable"
        || mr["draft"] == true || mr["work_in_progress"] == true
        || mr["has_conflicts"] == true || mr["user"]["can_merge"] != true
        || mr["blocking_discussions_resolved"] == false
        || (!mr["head_pipeline"].is_null() && mr["head_pipeline"]["status"] != "success")
    {
        return None;
    }
    let tasks = &mr["task_completion_status"];
    if tasks["count"].as_u64().unwrap_or(0) > tasks["completed_count"].as_u64().unwrap_or(0) {
        return None;
    }
    let sha = mr["sha"].as_str().or_else(|| mr["diff_refs"]["head_sha"].as_str())?;
    (matches!(sha.len(), 40 | 64) && sha.bytes().all(|digit| digit.is_ascii_hexdigit())).then_some(sha)
}

async fn verified_sha(client: &Client, url: &Url, token: &str) -> Result<Option<String>, String> {
    let (mr, _) = read(client, url.clone(), token).await?;
    let Some(sha) = mergeable_sha(&mr) else { return Ok(None) };

    let Some(assigned) = mr["reviewers"].as_array() else { return Ok(None) };
    if !assigned.is_empty() {
        let mut reviewers_url = url.clone();
        reviewers_url.set_path(&format!("{}/reviewers", url.path()));
        let (reviewers, _) = read(client, reviewers_url, token).await?;
        let reviewers = reviewers.as_array().ok_or("Resposta de revisores inválida.")?;
        if assigned.iter().any(|assigned_user| {
            !reviewers.iter().any(|review|
                review["user"]["id"] == assigned_user["id"]
                    && matches!(review["state"].as_str(), Some("approved" | "reviewed"))
            )
        }) {
            return Ok(None);
        }
    }

    let mut discussions_url = url.clone();
    discussions_url.set_path(&format!("{}/discussions", url.path()));
    let mut page = 1;
    loop {
        discussions_url.set_query(Some(&format!("per_page=100&page={page}")));
        let (discussions, next) = read(client, discussions_url.clone(), token).await?;
        let threads = discussions.as_array().ok_or("Resposta de discussões inválida.")?;
        for thread in threads {
            let notes = thread["notes"].as_array().ok_or("Resposta de discussão inválida.")?;
            if notes.iter().any(|note| note["resolvable"] == true && note["resolved"] != true) {
                return Ok(None);
            }
        }
        if let Some(next_page) = next.filter(|next_page| *next_page > page) {
            page = next_page;
        } else if threads.len() == 100 {
            page += 1;
        } else {
            return Ok(Some(sha.to_owned()));
        }
    }
}

#[tauri::command]
pub async fn gitlab_merge_readiness(
    client: State<'_, Client>, base: String, project_id: u64, iid: u64,
) -> Result<Option<String>, String> {
    verified_sha(&client, &mr_url(&base, project_id, iid)?, &saved_token(&base)?).await
}

#[tauri::command]
pub async fn gitlab_merge(
    client: State<'_, Client>, base: String, project_id: u64, iid: u64, expected_sha: String,
) -> Result<(), String> {
    let mut url = mr_url(&base, project_id, iid)?;
    let token = saved_token(&base)?;
    let actual_sha = verified_sha(&client, &url, &token).await?;
    if actual_sha.as_deref() != Some(expected_sha.as_str()) {
        return Err("O MR mudou ou ainda tem pendências. Atualize o painel antes de tentar novamente.".into());
    }
    url.set_path(&format!("{}/merge", url.path()));
    let response = gitlab_write(client.put(url).json(&json!({ "sha": expected_sha })), &base).await?;
    if response["state"] == "merged" { Ok(()) }
    else { Err("O GitLab não confirmou o merge.".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requires_ready_status_permission_and_completed_checks() {
        let clean = json!({
            "state": "opened",
            "detailed_merge_status": "mergeable",
            "draft": false,
            "user": { "can_merge": true },
            "sha": "a".repeat(40),
            "head_pipeline": { "status": "success" }
        });
        assert_eq!(mergeable_sha(&clean), clean["sha"].as_str());

        for (field, value) in [
            ("state", json!("closed")),
            ("detailed_merge_status", json!("not_approved")),
            ("draft", json!(true)),
            ("user", json!({ "can_merge": false })),
            ("has_conflicts", json!(true)),
            ("blocking_discussions_resolved", json!(false)),
            ("head_pipeline", json!({ "status": "running" })),
            ("task_completion_status", json!({ "count": 2, "completed_count": 1 })),
            ("sha", json!("invalid")),
        ] {
            let mut blocked = clean.clone();
            blocked[field] = value;
            assert!(mergeable_sha(&blocked).is_none(), "allowed despite {field}");
        }
    }
}
