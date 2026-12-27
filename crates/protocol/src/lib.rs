//! A one-shot runner receives only the learner's program and the input vectors.
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const MAX_SOURCE: usize = 64 * 1024;
pub const MAX_INPUT: usize = 16 * 1024;
pub const MAX_CASES: usize = 12;
pub const MAX_OUTPUT: usize = 8192;
pub const MAX_PACKET: usize = 1536 * 1024;

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Job {
    /// A virtual display label only. Never interpreted as a host path.
    #[serde(default)]
    pub filename: Option<String>,
    pub code: String,
    #[serde(default)]
    pub module: String,
    pub inputs: Vec<Value>,
}

impl Job {
    pub fn valid(&self) -> bool {
        self.code.len() <= MAX_SOURCE
            && self.filename.as_ref().is_none_or(|s| {
                s.len() <= 64
                    && s.ends_with(".js")
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b))
            })
            && self.module.len() <= MAX_SOURCE
            && (1..=MAX_CASES).contains(&self.inputs.len())
            && self
                .inputs
                .iter()
                .all(|input| input.to_string().len() <= MAX_INPUT)
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Execution {
    pub output: String,
    pub error: Option<String>,
    pub elapsed_ms: u64,
}
