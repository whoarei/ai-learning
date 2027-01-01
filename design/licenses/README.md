# 第三方许可材料

打包脚本通过 Cargo 和 npm 的锁文件收集随依赖提供的许可证，并把多次引用的相同文本合并编号。少数依赖只在上游仓库根目录保留许可文本，本目录用于补充这些内容，保证打包可以离线完成。

- `tauri-plugin` 2.8.1 与 `tauri` 2.13.1 来自同一 [Tauri 仓库提交](https://github.com/tauri-apps/tauri/tree/e8a798648533627cda58889c09ec970a47e56dc8)，共享后者随包提供的 MIT 与 Apache 2.0 文本。

- [wasmi 许可证](https://github.com/wasmi-labs/wasmi/blob/73043945031ca07ab283bcad9d0d45c0c01cb4c7/LICENSE-MIT)
- [wasmparser 所在的 wasm-tools 项目](https://github.com/bytecodealliance/wasm-tools/blob/e66235859a6ec0502bf6f9dcc358953eda4cafcc/LICENSE-MIT)
- [webview2-rs](https://github.com/wravery/webview2-rs/blob/edc2caf886175ccaebe86078c9cfe1ae2a187328/LICENSE)
- [selectors](https://github.com/servo/stylo/tree/34d25f741765a0bdb894f8271852e633299352d8/selectors) 使用的 [MPL 2.0 文本](https://github.com/spdx/license-list-data/blob/main/text/MPL-2.0.txt)
- [QuickJS-NG](https://github.com/quickjs-ng/quickjs) 的许可证来自本地 rquickjs-sys 0.15.0 随附的 quickjs/LICENSE。实际嵌入的运行时取自 quickjs-wasi 包。alloc-stdlib 和同库的 alloc-no-stdlib 共用原仓库的 BSD 许可材料。
