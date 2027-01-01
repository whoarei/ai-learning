//! Application updates are separate from the course Hub and the MCP API.
//! The WebView can confirm a version, never supply an endpoint or executable.
use serde::Serialize;
use std::time::Duration;
use tauri::{AppHandle, State, async_runtime::Mutex, ipc::Channel, utils::config::BundleType};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

#[derive(Default)]
pub struct Updates(Mutex<Option<Update>>);

#[derive(Serialize)]
pub struct Info {
    version: String,
    installed: bool,
}

#[derive(Serialize)]
pub struct Offer {
    version: String,
    notes: String,
}

#[derive(Clone, Serialize)]
pub struct Progress {
    downloaded: u64,
    total: Option<u64>,
    installing: bool,
}

#[tauri::command]
pub fn update_info(app: AppHandle) -> Info {
    Info {
        version: app.package_info().version.to_string(),
        installed: matches!(
            tauri::utils::platform::bundle_type(),
            Some(BundleType::Nsis)
        ),
    }
}

fn release_url(version: &str) -> Option<String> {
    if version.split('.').count() != 3
        || version
            .split('.')
            .any(|n| n.parse::<u64>().is_err() || !n.bytes().all(|b| b.is_ascii_digit()))
    {
        return None;
    }
    Some(format!(
        "https://github.com/whoarei/ai-learning/releases/download/v{version}/LearningStudio-{version}-windows-x64-setup.exe"
    ))
}

fn trusted(update: &Update) -> bool {
    let Some(expected) = release_url(&update.version) else {
        return false;
    };
    // The isolated integration build can use its loopback fixture. This branch
    // is absent from all release builds and never disables signature checks.
    #[cfg(debug_assertions)]
    if update.download_url.scheme() == "http" && update.download_url.host_str() == Some("127.0.0.1")
    {
        return true;
    }
    update.download_url.as_str() == expected
}

fn message(error: Error) -> String {
    match error {
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::SignedVersionMismatch { .. }
        | Error::MissingSignedVersion => {
            "更新包签名或版本验证失败，已阻止安装。请重新检查更新。".into()
        }
        Error::Reqwest(_) | Error::Network(_) | Error::ReleaseNotFound => {
            "无法连接 GitHub 更新服务，请检查网络后重试。离线学习不受影响。".into()
        }
        Error::Io(_) => "无法启动安装程序，请检查磁盘空间和文件权限。".into(),
        _ => "更新信息不完整或不适用于本设备，请稍后重试。".into(),
    }
}

#[tauri::command]
pub async fn check_update(
    app: AppHandle,
    updates: State<'_, Updates>,
) -> Result<Option<Offer>, String> {
    let mut slot = updates
        .0
        .try_lock()
        .map_err(|_| "正在处理应用更新，请稍后再试。")?;
    *slot = None;
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(message)?;
    let Some(mut next) = updater.check().await.map_err(message)? else {
        return Ok(None);
    };
    if !trusted(&next) || next.signature.trim().is_empty() {
        return Err("安装包来源或版本无效，已阻止更新。".into());
    }
    next.timeout = Some(Duration::from_secs(180));
    let offer = Offer {
        version: next.version.clone(),
        notes: next
            .body
            .as_deref()
            .unwrap_or_default()
            .chars()
            .take(2400)
            .collect(),
    };
    *slot = Some(next);
    Ok(Some(offer))
}

#[cfg(windows)]
fn ensure_helpers_closed() -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|_| "无法定位当前程序。")?;
    for name in ["learning-mcp.exe", "learning-runner.exe"] {
        let path = exe.with_file_name(name);
        // A helper may still be releasing its image just after closing stdio.
        // Probe write access without creating, truncating, or modifying it.
        for attempt in 0..=8 {
            match std::fs::OpenOptions::new().write(true).open(&path) {
                Ok(_) => break,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => break,
                Err(_) if attempt < 8 => std::thread::sleep(Duration::from_millis(125)),
                Err(_) => {
                    return Err(format!(
                        "{name} 正在运行或无法替换。请关闭 AI 客户端中的 MCP 服务，结束运行任务后再试。"
                    ));
                }
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn install_update(
    updates: State<'_, Updates>,
    version: String,
    progress: Channel<Progress>,
) -> Result<(), String> {
    let slot = updates
        .0
        .try_lock()
        .map_err(|_| "正在处理应用更新，请稍后再试。")?;
    let next = slot
        .as_ref()
        .filter(|u| u.version == version)
        .ok_or("版本信息已变化，请重新检查更新。")?;
    #[cfg(windows)]
    ensure_helpers_closed()?;
    let mut downloaded = 0;
    let mut last = 0;
    let bytes = next
        .download(
            |size, total| {
                downloaded += size as u64;
                if downloaded - last >= 128 * 1024 || total == Some(downloaded) {
                    let _ = progress.send(Progress {
                        downloaded,
                        total,
                        installing: false,
                    });
                    last = downloaded;
                }
            },
            || {},
        )
        .await
        .map_err(message)?;
    #[cfg(windows)]
    ensure_helpers_closed()?;
    let _ = progress.send(Progress {
        downloaded,
        total: Some(downloaded),
        installing: true,
    });
    next.install(bytes).map_err(message)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn official_asset_matches_stable_version() {
        assert_eq!(
            release_url("2.12.3").unwrap(),
            "https://github.com/whoarei/ai-learning/releases/download/v2.12.3/LearningStudio-2.12.3-windows-x64-setup.exe"
        );
        for invalid in [
            "v1.0.0",
            "1.0",
            "2.0.0-beta.1",
            "1.0.0+other",
            "3.0.0/other",
        ] {
            assert_eq!(release_url(invalid), None);
        }
    }
}
