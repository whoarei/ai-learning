use serde::Serialize;
use std::fmt;

#[derive(Debug, Clone, Serialize)]
pub struct Error {
    pub code: &'static str,
    pub message: String,
    pub retryable: bool,
}
pub type Result<T> = std::result::Result<T, Error>;

pub fn error(code: &'static str, message: impl Into<String>) -> Error {
    Error {
        code,
        message: message.into(),
        retryable: matches!(code, "BUSY" | "RUNNER_UNAVAILABLE"),
    }
}
pub fn invalid(message: impl Into<String>) -> Error {
    error("INVALID_INPUT", message)
}
pub fn denied() -> Error {
    error(
        "PERMISSION_DENIED",
        "无此课程或没有操作权限，请在桌面端的「AI 连接」里检查课程授权。",
    )
}
impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} · {}", self.code, self.message)
    }
}
impl std::error::Error for Error {}
impl From<serde_json::Error> for Error {
    fn from(e: serde_json::Error) -> Self {
        invalid(format!("数据格式不正确，{e}"))
    }
}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        use rusqlite::ErrorCode::*;
        if matches!(e, rusqlite::Error::QueryReturnedNoRows) {
            return error("NOT_FOUND", "没有找到对应记录，请刷新后重试。");
        }
        match e.sqlite_error_code() {
            Some(DatabaseBusy | DatabaseLocked) => error("BUSY", "学习库正在写入，请稍后重试。"),
            Some(DiskFull) => error(
                "STORAGE_FULL",
                "磁盘空间不足，请保留当前编辑内容并释放空间。",
            ),
            Some(ConstraintViolation) => error("CONFLICT", "记录已发生变化，请重新读取。"),
            _ => {
                #[cfg(debug_assertions)]
                eprintln!("database: {e}");
                error("DATABASE", "学习库读写失败，请检查数据目录和磁盘状态。")
            }
        }
    }
}
pub fn bounded(label: &str, value: &str, max: usize) -> Result<()> {
    if value.trim().is_empty() || value.len() > max || value.contains('\0') {
        return Err(invalid(format!("{label}不能为空，且最多 {max} 字节。")));
    }
    Ok(())
}
