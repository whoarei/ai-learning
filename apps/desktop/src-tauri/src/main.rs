#![cfg_attr(windows, windows_subsystem = "windows")]

use serde_json::Value;
use std::sync::Arc;
use studio_core::{Desktop, Error, Request, Store};
use tauri::State;
mod updates;

type Session = Arc<Result<Desktop, Error>>;

#[tauri::command]
async fn studio(app: State<'_, Session>, request: Request) -> Result<Value, Error> {
    let state = app.inner().clone();
    tauri::async_runtime::spawn_blocking(move || match state.as_ref() {
        Ok(desktop) => desktop.handle(request),
        Err(e) => Err(e.clone()),
    })
    .await
    .map_err(|_| Error {
        code: "WORKER",
        message: "本地操作未完成，请重试。".to_owned(),
        retryable: true,
    })?
}

#[tauri::command]
async fn export_json(app: State<'_, Session>, kind: String, id: String) -> Result<bool, String> {
    let state = app.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (name, request) = match kind.as_str() {
            "course" => ("learning.course.json", Request::Export { course_id: id }),
            "review" => ("submission.json", Request::Review { submission_id: id }),
            _ => return Err("未知的导出类型。".to_owned()),
        };
        let desktop = state.as_ref().as_ref().map_err(|e| e.message.clone())?;
        let record = desktop.handle(request).map_err(|e| e.message)?;
        let Some(path) = rfd::FileDialog::new()
            .set_title("导出本地文件")
            .set_file_name(name)
            .add_filter("JSON", &["json"])
            .save_file()
        else {
            return Ok(false);
        };
        if !path
            .extension()
            .is_some_and(|s| s.eq_ignore_ascii_case("json"))
        {
            return Err("请使用 .json 扩展名。".to_owned());
        }
        std::fs::write(
            path,
            serde_json::to_vec_pretty(&record).map_err(|e| e.to_string())?,
        )
        .map_err(|e| format!("写入失败，{e}"))?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn main() {
    let app = Store::local().and_then(|store| {
        store.initialize(include_str!("../../../../courses/javascript-seven.json"))?;
        Desktop::new(store)
    });
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Updates::default())
        .manage(Arc::new(app))
        .invoke_handler(tauri::generate_handler![
            studio,
            export_json,
            updates::update_info,
            updates::check_update,
            updates::install_update
        ])
        .run(tauri::generate_context!())
        .expect("Learning Studio could not start");
}
