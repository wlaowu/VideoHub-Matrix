use serde_json::{Value, json};
#[derive(Debug, Clone)]
pub struct Error {
    pub code: String,
    pub message: String,
    pub status: u16,
    pub request_id: Option<String>,
}
pub type Result<T> = std::result::Result<T, Error>;
impl Error {
    pub fn new(code: impl Into<String>, message: impl Into<String>, status: u16) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            status,
            request_id: None,
        }
    }
    pub fn public(&self) -> Value {
        let mut error = json!({"code":self.code,"message":self.message});
        if let Some(id) = &self.request_id {
            error["request_id"] = json!(id);
        }
        json!({"error":error})
    }
    pub fn internal() -> Self {
        Self::new("local_error", "本机操作未完成，未记录敏感数据。", 500)
    }
}
impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}
impl std::error::Error for Error {}
impl From<std::io::Error> for Error {
    fn from(_: std::io::Error) -> Self {
        Self::internal()
    }
}
impl From<serde_json::Error> for Error {
    fn from(_: serde_json::Error) -> Self {
        Self::internal()
    }
}
