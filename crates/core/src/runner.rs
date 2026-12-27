use crate::{error::*, model::Assignment};
use serde_json::{Value, json};
use std::{
    io::{Read, Write},
    path::Path,
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};
use studio_protocol::{Execution, Job, MAX_OUTPUT, MAX_PACKET};

fn unavailable() -> Error {
    error(
        "RUNNER_UNAVAILABLE",
        "学习环境启动或通信失败。请确认 learning-runner 与客户端来自同一发行目录，再重试。",
    )
}

pub fn run(binary: &Path, job: &Job, cancelled: &AtomicBool) -> Result<Vec<Execution>> {
    if !job.valid() {
        return Err(invalid("练习文件过长或样例数量超出限制。"));
    }
    let bytes = serde_json::to_vec(job)?;
    if bytes.len() > MAX_PACKET {
        return Err(invalid("练习数据过大。"));
    }
    let mut command = Command::new(binary);
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    // No command text, working directory or environment is supplied by a lesson.
    let mut child = command.spawn().map_err(|_| unavailable())?;
    let mut input = child.stdin.take().ok_or_else(unavailable)?;
    let output = child.stdout.take().ok_or_else(unavailable)?;
    // Drain pipes concurrently: input and output may both exceed the OS buffer.
    let send = thread::spawn(move || input.write_all(&bytes));
    let receive = thread::spawn(move || {
        let mut buffer = Vec::new();
        output
            .take(MAX_PACKET as u64 + 1)
            .read_to_end(&mut buffer)?;
        Ok::<_, std::io::Error>(buffer)
    });
    let start = Instant::now();
    let done = loop {
        if cancelled.load(Ordering::Relaxed) {
            break Err(error("CANCELLED", "已经停止运行。"));
        }
        if start.elapsed() > Duration::from_secs(8) {
            break Err(error(
                "RUNNER_TIMEOUT",
                "运行器超过 8 秒，已停止。本次没有计分，请检查代码后重试。",
            ));
        }
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break Ok(()),
            Ok(None) => thread::sleep(Duration::from_millis(8)),
            _ => break Err(unavailable()),
        }
    };
    if done.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    let sent = send.join();
    let received = receive.join();
    done?;
    sent.ok().and_then(|r| r.ok()).ok_or_else(unavailable)?;
    let output = received.ok().and_then(|r| r.ok()).ok_or_else(unavailable)?;
    if output.len() > MAX_PACKET {
        return Err(unavailable());
    }
    let results: Vec<Execution> = serde_json::from_slice(&output).map_err(|_| unavailable())?;
    if results.len() != job.inputs.len() || results.iter().any(|r| r.output.len() > MAX_OUTPUT) {
        return Err(unavailable());
    }
    Ok(results)
}

fn normalized(s: &str) -> String {
    s.lines()
        .map(str::trim_end)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn check(
    binary: &Path,
    code: String,
    module: String,
    assignment: &Assignment,
    cancelled: &AtomicBool,
) -> Result<Value> {
    let cases = &assignment.cases;
    let job = Job {
        filename: Some(assignment.filename.clone()),
        code,
        module,
        inputs: cases.iter().map(|c| c.input.clone()).collect(),
    };
    let executions = run(binary, &job, cancelled)?;
    let items = cases
        .iter()
        .zip(executions)
        .map(|(c, r)| {
            let ok = r.error.is_none() && normalized(&r.output) == normalized(&c.expected);
            json!({"name":c.name,"ok":ok,"actual":r.output,"expected":c.expected,"input":c.input,"error":r.error,"elapsed_ms":r.elapsed_ms})
        })
        .collect::<Vec<_>>();
    let passed = items.iter().filter(|item| item["ok"] == true).count();
    Ok(json!({"passed":passed,"total":items.len(),"items":items}))
}
