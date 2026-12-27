//! Integration-test driver for exactly the commands used by the desktop.
//! Deliberately not shipped. Only accepts an isolated, explicitly marked profile.
use serde_json::json;
use std::{
    env,
    io::{self, BufRead, Write},
    path::PathBuf,
};
use studio_core::{Desktop, Store};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = PathBuf::from(env::var_os("STUDIO_DATA_DIR").ok_or("no test profile")?);
    if !path.join(".test-profile").is_file() {
        return Err("missing test marker".into());
    }
    let binary = env::current_exe()?;
    let exe = binary
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join(format!("learning-runner{}", env::consts::EXE_SUFFIX));
    let store = Store::at(&path, &exe);
    store.initialize(include_str!("../../../courses/javascript-seven.json"))?;
    let desktop = Desktop::new(store)?;
    for line in io::stdin().lock().lines() {
        let request = serde_json::from_str(&line?);
        let response = match request {
            Ok(req) => match desktop.handle(req) {
                Ok(v) => json!({"data":v}),
                Err(e) => json!({"error":e}),
            },
            Err(e) => json!({"error":{"code":"FORMAT","message":e.to_string()}}),
        };
        println!("{response}");
        io::stdout().flush()?;
    }
    Ok(())
}
