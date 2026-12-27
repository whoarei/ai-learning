//! Dedicated, stateless worker. The only Wasm binary accepted is the one built
//! into this executable. Neither a WASI context nor a path resolver is linked.
use anyhow::{Context, Result, bail, ensure};
use std::{
    io::{self, Read},
    time::Instant,
};
use studio_protocol::{Execution, Job, MAX_OUTPUT, MAX_PACKET};
use wasmi::{
    Caller, Config, Engine, Instance, Linker, Memory, Module, Store, StoreLimits,
    StoreLimitsBuilder, WasmParams, WasmResults,
};

const ENGINE: &[u8] = include_bytes!("../../../node_modules/quickjs-wasi/quickjs.wasm");
const BOOT: &str = include_str!("bootstrap.js");
const FUEL: u64 = 100_000_000;
const WASM_LIMIT: usize = 32 << 20;

struct Guest {
    limits: StoreLimits,
    module: String,
    denied_import: bool,
    rejections: Vec<(i32, i32, bool)>,
}

// The only virtual file is the optional second tab in the editor. Neither
// specifier is ever interpreted as an OS filename.
fn valid_name(caller: &Caller<'_, Guest>, ptr: i32) -> bool {
    let Some(mem) = caller.get_export("memory").and_then(|v| v.into_memory()) else {
        return false;
    };
    let mut buf = [0u8; 11];
    mem.read(caller, ptr as usize, &mut buf).is_ok() && &buf == b"./tools.js\0"
}
fn copy_to_guest(caller: &mut Caller<'_, Guest>, bytes: &[u8]) -> Option<i32> {
    let mem = caller.get_export("memory")?.into_memory()?;
    let alloc = caller
        .get_export("wasm_malloc")?
        .into_func()?
        .typed::<i32, i32>(&*caller)
        .ok()?;
    let ptr = alloc.call(&mut *caller, bytes.len() as i32 + 1).ok()?;
    if ptr <= 0 {
        return None;
    }
    mem.write(&mut *caller, ptr as usize, bytes).ok()?;
    mem.write(caller, ptr as usize + bytes.len(), &[0]).ok()?;
    Some(ptr)
}
fn imports(engine: &Engine) -> Result<Linker<Guest>> {
    let mut l = Linker::<Guest>::new(engine);
    let w = "wasi_snapshot_preview1";
    // No file descriptors are passed through to the guest. Its libc needs a
    // clock and a few bytes of entropy during startup.
    l.func_wrap(w, "fd_close", |_: i32| 8i32)?;
    l.func_wrap(w, "fd_fdstat_get", |_: i32, _: i32| 8i32)?;
    l.func_wrap(w, "fd_seek", |_: i32, _: i64, _: i32, _: i32| 8i32)?;
    l.func_wrap(w, "fd_write", |_: i32, _: i32, _: i32, _: i32| 8i32)?;
    l.func_wrap(
        w,
        "clock_time_get",
        |mut c: Caller<'_, Guest>, _: i32, _: i64, p: i32| {
            let Some(mem) = c.get_export("memory").and_then(|v| v.into_memory()) else {
                return 76i32;
            };
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64
                * 1_000_000;
            if mem.write(&mut c, p as usize, &now.to_le_bytes()).is_ok() {
                0
            } else {
                21
            }
        },
    )?;
    l.func_wrap(
        w,
        "random_get",
        |mut c: Caller<'_, Guest>, p: i32, len: i32| {
            let Some(mem) = c.get_export("memory").and_then(|v| v.into_memory()) else {
                return 76i32;
            };
            if !(0..=256).contains(&len) {
                return 76;
            }
            let Some(out) = mem
                .data_mut(&mut c)
                .get_mut(p as usize..p as usize + len as usize)
            else {
                return 21;
            };
            if getrandom::fill(out).is_ok() { 0 } else { 76 }
        },
    )?;
    l.func_wrap("env", "host_get_timezone_offset", |_: i32, _: i32| 0i32)?;
    l.func_wrap("env", "host_interrupt", || 0i32)?;
    // The callback owns duplicated guest handles. Keep them until the end of
    // this job so that a later microtask can attach a rejection handler.
    l.func_wrap(
        "env",
        "host_promise_rejection",
        |mut c: Caller<'_, Guest>,
         promise: i32,
         reason: i32,
         handled: i32|
         -> Result<(), wasmi::Error> {
            let queue = &mut c.data_mut().rejections;
            if queue.len() >= 4096 {
                return Err(wasmi::Error::new("Promise 拒绝事件过多"));
            }
            queue.push((promise, reason, handled != 0));
            Ok(())
        },
    )?;
    l.func_wrap(
        "env",
        "host_call",
        |_: i32, _: i32, _: i32, _: i32, _: i32| 0i32,
    )?;
    l.func_wrap(
        "env",
        "host_module_normalize",
        |mut c: Caller<'_, Guest>, _: i32, name: i32| {
            if !valid_name(&c, name) || c.data().module.is_empty() {
                c.data_mut().denied_import = true;
                return 0;
            }
            copy_to_guest(&mut c, b"./tools.js").unwrap_or(0)
        },
    )?;
    l.func_wrap(
        "env",
        "host_module_load",
        |mut c: Caller<'_, Guest>, name: i32, len: i32| {
            if !valid_name(&c, name) || c.data().module.is_empty() {
                c.data_mut().denied_import = true;
                return 0;
            }
            let source = c.data().module.clone();
            let Some(memory) = c.get_export("memory").and_then(|v| v.into_memory()) else {
                return 0;
            };
            if memory
                .write(&mut c, len as usize, &(source.len() as u32).to_le_bytes())
                .is_err()
            {
                return 0;
            }
            copy_to_guest(&mut c, source.as_bytes()).unwrap_or(0)
        },
    )?;
    Ok(l)
}

struct Vm {
    store: Store<Guest>,
    instance: Instance,
    memory: Memory,
}
impl Vm {
    fn new(engine: &Engine, module: &Module, linker: &Linker<Guest>, aux: &str) -> Result<Self> {
        let limits = StoreLimitsBuilder::new()
            .memory_size(WASM_LIMIT)
            .memories(1)
            .instances(1)
            .trap_on_grow_failure(true)
            .build();
        let mut store = Store::new(
            engine,
            Guest {
                limits,
                module: aux.to_owned(),
                denied_import: false,
                rejections: Vec::new(),
            },
        );
        store.limiter(|g| &mut g.limits);
        store.set_fuel(FUEL)?;
        let instance = linker.instantiate_and_start(&mut store, module)?;
        let memory = instance
            .get_memory(&store, "memory")
            .context("missing guest memory")?;
        let mut vm = Self {
            store,
            instance,
            memory,
        };
        vm.call::<_, ()>("_initialize", ()).context("WASM start")?;
        ensure!(
            vm.call::<_, i32>("qjs_init", ()).context("QuickJS start")? == 0,
            "QuickJS 初始化失败"
        );
        vm.call::<_, ()>("qjs_set_memory_limit", 12i32 << 20)?;
        vm.call::<_, ()>("qjs_set_promise_rejection_handler", 1i32)?;
        vm.call::<_, ()>("qjs_set_module_loader", 1i32)?;
        vm.eval(BOOT, "studio", 0)?;
        Ok(vm)
    }
    fn call<P: WasmParams, R: WasmResults>(&mut self, name: &str, params: P) -> Result<R> {
        Ok(self
            .instance
            .get_typed_func::<P, R>(&self.store, name)?
            .call(&mut self.store, params)?)
    }
    fn string_ptr(&mut self, s: &str) -> Result<i32> {
        let p: i32 = self.call("wasm_malloc", s.len() as i32 + 1)?;
        ensure!(p > 0, "内存不足");
        self.memory
            .write(&mut self.store, p as usize, s.as_bytes())?;
        self.memory
            .write(&mut self.store, p as usize + s.len(), &[0])?;
        Ok(p)
    }
    fn as_string(&mut self, handle: i32) -> Result<String> {
        let len_p: i32 = self.call("wasm_malloc", 4i32)?;
        ensure!(len_p > 0, "内存不足");
        let p: i32 = self.call("qjs_get_string_len", (handle, len_p))?;
        ensure!(p > 0, "无法读取运行结果");
        let mut size = [0; 4];
        self.memory.read(&self.store, len_p as usize, &mut size)?;
        let n = u32::from_le_bytes(size) as usize;
        ensure!(n <= MAX_OUTPUT, "输出太长（上限 8 KiB），请缩小输出范围");
        let mut data = vec![0; n];
        self.memory.read(&self.store, p as usize, &mut data)?;
        Ok(String::from_utf8_lossy(&data).into_owned())
    }
    fn describe(&mut self, h: i32) -> String {
        if self.store.data().denied_import {
            return "仅支持导入本课编辑器中的 ./tools.js".to_string();
        }
        let message = self.as_string(h).unwrap_or_else(|_| "JS 异常".to_owned());
        let stack = (|| -> Result<String> {
            let key = self.string_ptr("stack")?;
            let st: i32 = self.call("qjs_get_prop_string", (h, key))?;
            self.as_string(st)
        })()
        .unwrap_or_default();
        let where_at = stack.lines().find(|s| s.contains(".js:")).unwrap_or("");
        format!("{message}\n{}", where_at.trim())
            .trim()
            .chars()
            .take(900)
            .collect()
    }
    fn exception<T>(&mut self) -> Result<T> {
        let e: i32 = self.call("qjs_get_exception", ())?;
        bail!("{}", self.describe(e))
    }
    fn eval(&mut self, src: &str, name: &str, flags: i32) -> Result<i32> {
        let s = self.string_ptr(src)?;
        let path = self.string_ptr(name)?;
        let v: i32 = self.call("qjs_eval", (s, src.len() as i32, path, flags))?;
        ensure!(v > 0, "执行内存不足");
        if self.call::<_, i32>("qjs_is_exception", v)? != 0 {
            return self.exception();
        }
        Ok(v)
    }
    fn execute(&mut self, src: &str, filename: &str, input: &serde_json::Value) -> Result<String> {
        let encoded = serde_json::to_string(&input.to_string())?;
        self.eval(
            &format!("globalThis.input=JSON.parse({encoded});globalThis.device=globalThis.input;"),
            "input",
            0,
        )?;
        let v = self.eval(src, filename, 1)?;
        loop {
            match self.call::<_, i32>("qjs_execute_pending_job", ())? {
                0 => break,
                n if n < 0 => return self.exception(),
                _ => (),
            }
        }
        if self.call::<_, i32>("qjs_is_promise", v)? == 1 {
            match self.call::<_, i32>("qjs_promise_state", v)? {
                1 => (),
                2 => {
                    let h: i32 = self.call("qjs_promise_result", v)?;
                    bail!("{}", self.describe(h))
                }
                _ => bail!("Promise 未完成，请检查遗漏的 resolve、reject 或 await"),
            }
        }
        if self.store.data().denied_import {
            bail!("仅支持导入本课编辑器中的 ./tools.js")
        }
        let mut unhandled = std::collections::BTreeMap::new();
        for (promise, reason, handled) in std::mem::take(&mut self.store.data_mut().rejections) {
            // Handles may differ between the rejected/handled callbacks.
            let key: i32 = self.call("qjs_get_value_ptr", promise)?;
            if handled {
                unhandled.remove(&key);
            } else {
                unhandled.insert(key, reason);
            }
        }
        if let Some((_, reason)) = unhandled.into_iter().next() {
            bail!("未处理的 Promise 拒绝 · {}", self.describe(reason))
        }
        self.output()
    }
    fn output(&mut self) -> Result<String> {
        let out = self.eval("__studioOutput()", "output", 0)?;
        self.as_string(out)
    }
}
fn run(job: Job) -> Result<Vec<Execution>> {
    ensure!(job.valid(), "任务超出限制");
    let mut config = Config::default();
    config.consume_fuel(true);
    let engine = Engine::new(&config);
    let module = Module::new(&engine, ENGINE)?;
    let linker = imports(&engine)?;
    let mut results = Vec::new();
    for input in &job.inputs {
        let mut vm = Vm::new(&engine, &module, &linker, &job.module)?;
        let t = Instant::now();
        let result = vm.execute(
            &job.code,
            job.filename.as_deref().unwrap_or("main.js"),
            input,
        );
        let elapsed_ms = t.elapsed().as_millis() as u64;
        let (output, error) = match result {
            Ok(s) => (s, None),
            Err(e) => {
                let s = e.to_string();
                let trap = e
                    .downcast_ref::<wasmi::Error>()
                    .and_then(wasmi::Error::as_trap_code);
                let message = if trap == Some(wasmi::TrapCode::OutOfFuel) {
                    "执行超出指令上限，请检查循环和递归".to_owned()
                } else if trap == Some(wasmi::TrapCode::GrowthOperationLimited)
                    || s.starts_with("InternalError: out of memory")
                {
                    "超出内存限制，请缩小数组或字符串".to_owned()
                } else {
                    s
                };
                // JS exceptions may have useful log output. Do not re-enter
                // a trapped Wasm instance, even for diagnostics.
                let partial = if e.downcast_ref::<wasmi::Error>().is_none() {
                    vm.output().unwrap_or_default()
                } else {
                    String::new()
                };
                (partial, Some(message))
            }
        };
        results.push(Execution {
            output,
            error,
            elapsed_ms,
        });
    }
    Ok(results)
}
fn main() -> Result<()> {
    let mut buf = Vec::new();
    io::stdin()
        .take(MAX_PACKET as u64 + 1)
        .read_to_end(&mut buf)?;
    ensure!(buf.len() <= MAX_PACKET, "任务过大");
    let job: Job = serde_json::from_slice(&buf)?;
    serde_json::to_writer(io::stdout().lock(), &run(job)?)?;
    Ok(())
}
