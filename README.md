# Learning Studio 与 Learning Hub

[![CI](https://github.com/whoarei/ai-learning/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/whoarei/ai-learning/actions/workflows/ci.yml) · [下载最新版本](https://github.com/whoarei/ai-learning/releases/latest) · [发布与校验](./docs/发布.md)

**0.3.0 · Windows 安装版和签名在线更新。** 桌面端可以本地学习，课程中心负责管理和分发教材。0.1.0 和 0.2.0 的学习记录可以沿用。

| 你想做什么 | v0.3.0 下载 |
| --- | --- |
| 在 Windows 上安装客户端，创建快捷方式 | [Windows x64 安装程序](https://github.com/whoarei/ai-learning/releases/download/v0.3.0/LearningStudio-0.3.0-windows-x64-setup.exe) |
| 在一台 Windows 电脑上体验学习和课程发布 | [Windows x64 合集，含图文手册](https://github.com/whoarei/ai-learning/releases/download/v0.3.0/LearningSuite-0.3.0-windows-x64.zip) |
| 解压即用，或连接已有的课程中心 | [Windows x64 免安装客户端](https://github.com/whoarei/ai-learning/releases/download/v0.3.0/LearningStudio-0.3.0-windows-x64.zip) |
| 单独搭建课程中心 | [Windows x64](https://github.com/whoarei/ai-learning/releases/download/v0.3.0/LearningHub-0.3.0-windows-x64.zip) · [Linux amd64](https://github.com/whoarei/ai-learning/releases/download/v0.3.0/LearningHub-0.3.0-linux-amd64.tar.gz) · [Docker 部署](./docs/课程中心部署.md#docker-compose) |

| 在 Learning Studio 里边读边练 | 在 Learning Hub 里管理教材版本 |
| --- | --- |
| ![桌面端的课程目录、教材和代码编辑器](./docs/screens/studio.png) | ![课程中心的历史版本与教材预览](./docs/screens/hub.png) |

- [课程中心设计](./docs/课程中心设计.md) · [部署与共享](./docs/课程中心部署.md) · [下载离线图文手册](https://github.com/whoarei/ai-learning/releases/download/v0.3.0/LearningHub-0.3.0-guide.html)
- [多客户端共享实测](./docs/课程共享验收.md) · [OpenAPI 3.1](./schemas/openapi.json) · [课程 JSON Schema](./schemas/course-v1.schema.json)

## 安装和更新客户端

运行上方安装程序，按向导为当前 Windows 用户安装。可从开始菜单或桌面启动 Learning Studio。首次安装若缺少 WebView2，安装向导需要联网下载运行时。服务端无需装在每台学员电脑上。

**从 0.2.0 或更早版本升级**时，先关闭桌面程序和 AI 客户端中的 MCP 服务，备份学习库，再手动运行一次安装程序。原免安装目录会保留。若使用外部 AI 客户端，请在新客户端的「AI 连接」里复制并更新 MCP 启动路径。

**从 0.3.0 起**可在侧栏「应用更新」中检查新版本，也可以开启「启动时检查更新」。下载和安装由用户确认。更新期间会保存作业草稿与笔记，教材页的临时实验请先自行复制。免安装版接受更新会安装新版到本机。卸载程序保留默认学习档案。详见[安装与升级设计](./docs/客户端安装与升级设计.md)。

## 从两台电脑开始

1. 选一台电脑或服务器启动 Learning Hub。Windows 运行 `learning-hub.exe`，Linux 运行 `./learning-hub`，也可按[部署说明](./docs/课程中心部署.md)使用 Docker Compose。在浏览器打开 [http://127.0.0.1:8787](http://127.0.0.1:8787)。按控制台给出的路径获取首个管理员密钥。
2. 在网页「客户端密钥」分别创建发布和只读密钥。把密钥交给对应设备的使用者。管理员也可以在「上传课程」使用内置的七天 JavaScript 示例，体验一次发布。
3. 甲在 Learning Studio 的「课程中心」中设置服务地址和发布密钥，选择「上传课程」。乙在同一入口使用自己的密钥下载。**跨设备请填同一个可达的 HTTPS 地址**，本机的 127.0.0.1 无法给其他电脑使用。
4. 甲修订教材并发布更高版本后，乙选择「检查更新」。原有学习版本和历史记录保留，切换章节修订由学员决定。学习进度、私人笔记、作业和 AI 授权始终分开保管。

## 单机学习

在 Windows 上离线学习 JavaScript。Tauri 桌面端负责教材、实验、答题和学习记录。支持本地 MCP 的 AI 客户端可以备课、审阅已提交的作业并写回评估。没有配置 MCP 也可以通过普通对话批改。

若使用 ZIP，完整解压后打开 `LearningStudio` 目录下的 **learning-studio.exe**，保留同级的 `learning-runner.exe` 和 `learning-mcp.exe`。需要 Windows x64 和 WebView2 运行时，学员不必安装 Rust、Node.js、Docker 或模型。

1. 第一课从设备告警开始。右侧示例可以改动、运行和重置，作业有独立的编辑区。
2. 完成自测，检查解析，再做编程任务。每道题支持选择字母或数字，左右方向键切题。
3. 选定一组输入后按 **Ctrl + Enter**。用 **Ctrl + Shift + Enter** 运行全部测试，错误结果会标出第一处差异。
4. 写下解题说明，点击「提交作业」。客户端会重新判题、运行测试并冻结本次提交。可以带着失败用例请求反馈。
5. 到「批改反馈」完成下述任一流程。只有最新提交达到本地标准，且评估通过，才计入掌握进度。可以先学习其他章节。

### 通过本地 MCP 让 AI 批改

打开「AI 连接」，为指定课程打开读取和批改。需要补习题时再勾选更新教材。复制适合 AI 客户端的配置并加载服务。JSON 配置适用于接受 `mcpServers` 的客户端，Codex 选项提供 TOML 片段。路径由客户端按当前安装位置生成。移动目录后需要更新。有关客户端设置可参考 [Codex MCP 配置](https://developers.openai.com/codex/mcp/)。

可以先把「复制验证请求」的文字发给 AI，核对课程名称和待批改章节。在反馈页点击「复制批改请求」发送给 AI。**保存到本机不会自行调用模型**，收到写回结果后反馈页自动刷新。未获得新建课程授权时，AI 不能创建其他课程。

如果在当前源码项目里与 Codex 一起工作，可以直接让它按 [AI 教师使用说明](./docs/MCP教学接口.md) 调用 `node scripts/teacher.mjs`。这条路径也通过 MCP，并遵从相同授权。

### 通过普通聊天批改

在「批改反馈」点击「复制完整材料」，核对后把内容交给 AI。把返回的 JSON 粘贴到「导入评语」，检查编号、判断依据和建议后再确认。导入结果会标注来源，不能覆盖已有评估，不能绕过自动测试和理论分门槛。

### 学习记录与隐私

- 当前 Windows 用户的默认档案为 `%LOCALAPPDATA%\LearningStudio\study.sqlite3`。按 **Ctrl + S** 立即保存。本章自动保存正式作业、笔记、自测及阅读位置。教材右侧的临时实验保留在本次窗口会话内。
- 分享作业可能把代码、说明和测试结果带到云端。私人笔记与未提交的编辑内容不会随批改材料发送。不要把真实密钥或私人信息粘贴到练习里。
- 内置课程无需导入。左上角课程选择器可导入或导出 JSON 课程副本。课程包包含教材、题库和评分规则，不含个人学习进度。备份进度前请关闭桌面端和 MCP 服务，复制整个学习数据目录。
- 多个 MCP 客户端指向同一个档案时共享课程授权。撤权只影响后续调用。此工具用于个人练习，不具备用于正式考试的防作弊机制。

## 七天课程

| 天 | 主线 | 作业 | 本地用例 |
| --- | --- | --- | ---: |
| 1 | 语法、类型、空值、位运算 | RK3588 告警 | 6 |
| 2 | 函数、对象、数组 | 有效读数、名单与平均值 | 6 |
| 3 | 闭包、this 和原型 | 分设备消抖和告警恢复 | 6 |
| 4 | 微任务与 Promise | 并发轮询、稳定输出 | 6 |
| 5 | 模块化和包管理 | 两个文件完成数据转换 | 6 |
| 6 | 接口和异常分类 | 识别网络、HTTP、JSON 和字段错误 | 6 |
| 7 | 综合项目 | 双文件设备巡检报告 | 8 |

[可移植课程包](./courses/javascript-seven.json) 包含 36 个可运行示例、70 道单选题及解析、7 份编程作业和 44 组程序测试。课程从原讨论整理，沿用第一天的十道题、作业阈值和验收目标。后六天依据原文知识线索及设备管理项目方向扩写。完整交互日程未能从归档页读出。

练习在 QuickJS-NG 的 Wasm 运行器中执行，支持 ES 模块、顶层 await、微任务、`console.log`、`input` 及其别名 `device`。第二个文件只能在提供该标签页的练习中通过 `./tools.js` 导入。运行器没有真实设备、Node.js 文件与进程、浏览器 DOM、网络和定时器接口。设备请求通过数据和微任务离线模拟。

## 开发与验证

根目录是 npm 与 Cargo 工作区。`apps/desktop` 放 Tauri，`apps/admin` 放 React 管理页面，`apps/server` 放 Go 后端。`packages/course` 提供两个前端的类型。Rust 课程模型在 `crates/course`，其生成的 schema 由 `schemas` 中的 Go 模块内嵌，服务器会独立验证课程包。

开发环境使用 Windows 11 x64、Node.js 24、npm 11、Go 1.26.3 及以上、Rust 1.95 MSVC、Visual Studio 2022 C++ 工具链和 WebView2。首次构建需要依赖源可用。运行器会嵌入 npm 锁定的 Wasm。完整浏览器测试另需 Playwright 的 Chromium。

```powershell
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd run build
cargo build --workspace --locked
npm.cmd test
npm.cmd run package
```

- 只构建课程服务时用 `npm.cmd run build:hub`，会先生成管理页面，再编译成 `target/debug/learning-hub.exe`。用 `npm.cmd run hub:dev` 构建并启动，另开终端用 `npm.cmd run admin:dev` 调试管理前端。开发时端口 5174 的 /api 会转发到本机 8787。
- 只构建桌面端时用 `npm.cmd run build:desktop` 和 `cargo build --workspace --locked`。
- 开发调试可用 `npm.cmd run desktop:dev`。请使用独立的绝对路径作为 `STUDIO_DATA_DIR`，以防开发数据影响日常学习。
- `npm.cmd test` 会构建前端和桌面程序，运行 Go、Rust、Node、MCP、Web 管理后台和真实 WebView2 桌面测试。WebView2 测试会临时打开本项目的独立测试窗口。测试结束时移除它创建的临时档案，不会覆盖正常学习进度。
- `npm.cmd run test:docker` 单独验证 Windows 客户端和 Linux 服务端通信，使用临时 Compose 项目和独立卷。此项需要 Docker Desktop 或兼容引擎。
- `npm.cmd run package` 会在 `artifacts/` 写入 Windows 客户端的 NSIS 安装程序及 ZIP、Windows 和 Linux amd64 服务端压缩包及 SHA-256 文件。使用 `npm.cmd run package:desktop` 可只打包客户端。首次构建 NSIS 需要下载打包工具。重新打包前请关闭正在使用该目录的程序。
- `./scripts/suite.ps1` 将两个 Windows 发行包与离线图文手册合并为一份压缩包。部署时只在服务端电脑启动 Learning Hub，其他电脑仅需 Learning Studio 目录。
- `npm.cmd run test:ui` 只运行窗口测试。用绝对路径指定 `STUDIO_BIN` 可指向已经解压的发行版目录。`STUDIO_HUB_BIN` 可指定解压后的服务端可执行文件绝对路径。`STUDIO_EVIDENCE` 可指定一个用于保留全课测试证据的新目录。
- `tests/coursework` 与 `tests/reviews` 是独立测试学员的作答和批改样本。回归测试重放这些记录，既不调用付费模型，也不会为真实学员生成预设分数。
- `./scripts/source.ps1` 可另行打包源码。源码包不带依赖目录和二进制文件。源码解压后先执行上方构建步骤，再使用免安装版目录。
- [离线验收报告](./docs/验收报告.html) 记录了首轮试学和发行版重放，含逐项评语、失败案例、时序图及运行截图。

## 早期设计和课程验收

- [构想与教学原则](./AI学习系统构想.md)
- [架构草案](./架构设计.md) · [图示版](./架构设计.html)
- [详细设计和实现边界](./docs/详细设计.md)
- [MCP 教学接口](./docs/MCP教学接口.md)
- [七日学习与批改验收](./docs/验收报告.md)
