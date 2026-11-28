# 砚田 Yanfield · 独立本地版（Standalone）

不依赖 DeepSeek Harness 的本地写作台：双击启动，浏览器打开，书稿全部留在本机 SQLite。
本目录是 [dsh-yanfield](https://github.com/duxiangli/dsh-yanfield) 的 `standalone` 分支产物，
与 DSH 插件版共用同一套领域代码（`src/yanfield/**` 零改动），仅新增独立宿主与前端入口。

> 许可：PolyForm Noncommercial 1.0.0（自用、学习、修改、非商业分享；不得商用）。
> Required Notice: Copyright ZzimaR (https://github.com/ZzimaR/Yanfield)。
> 用砚田写出的小说，版权归作者。

## 快速开始

环境要求：Node.js ≥ 22.19（使用内置 `node:sqlite`，零原生依赖）。

### 方式零：Windows 安装包（双击安装）

```bash
npm run dist
```

产出 `release/Yanfield-Setup-<版本>.exe`（NSIS，按用户安装、无需管理员，中文安装界面）。
安装后桌面/开始菜单出现「砚田」快捷方式。托盘常驻：关闭按钮最小化到托盘，
托盘菜单可打开窗口/检查更新/退出；退出时自动关服务并做 WAL checkpoint。
安装包版本内置自动更新（electron-updater + GitHub Releases，发布新版后自动下载并提示重启安装）。

国内网络加速：`ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`、
`ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`。

**注意**：安装版与开发版（npm run desktop）共用同一个书稿数据库，不要同时运行两者。

### 方式一：原生桌面窗口（开发运行）

```bash
npm ci
npm run desktop
```

Electron 壳（Electron 45，内置 Node 24）：原生窗口、单实例锁（重复启动唤起已有窗口）、
退出时自动关服务并做 WAL checkpoint。首次运行会自动下载 Electron 二进制；
网络受限时可用镜像：`ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`。

### 方式二：本地服务 + 浏览器

- Windows：双击仓库根目录的 `启动砚田.cmd`（首次自动安装依赖并构建）。
- 任意平台命令行：

```bash
npm ci
npm run standalone
```

启动后自动打开浏览器，地址默认 `http://127.0.0.1:4760/`。
首次启动会自动建库、迁移并放入一部演示作品与「离线演示」模型服务，可先体验界面。

常用开关：

| 方式 | 作用 |
| --- | --- |
| `YANFIELD_PORT=5000` | 指定起始端口（被占用时自动向后探测 20 个） |
| `YANFIELD_NO_OPEN=1` 或 `--no-open` | 启动后不自动打开浏览器 |
| `YANFIELD_DB_PATH=D:\books\yanfield.db` | 指定数据库文件位置 |

## 模型配置（设置 → 模型服务）

| 路由 | 配置 | 说明 |
| --- | --- | --- |
| DeepSeek 官方 API | 新建服务：类型 DeepSeek，填 API Key | 费用估算沿用内置价目表（高峰/空闲自动区分） |
| 本地模型 | 新建服务：Base URL 指向 OpenAI 兼容端点 | LM Studio（默认 `http://127.0.0.1:1234`）、Ollama（`http://127.0.0.1:11434`）、vLLM、llama.cpp 均可；模型列表可自动拉取，单价在「AI 与上下文」手填 |
| 离线演示 | 内置，无需配置 | 只有模板文本，用于试用界面；多步改稿任务会提示需要真实模型 |

与插件版的差异：DSH 账号登录路由与余额直查依赖 Harness 账号服务，独立版不提供（界面自动降级）；
语言不再跟随 DSH，默认跟随浏览器语言。

## 数据与迁移

- 默认数据库：Windows `%APPDATA%\Yanfield\yanfield.db`；macOS `~/Library/Application Support/Yanfield/`；Linux `~/.local/share/yanfield/`。
- 与 DSH 插件版同 schema：在插件版「设置 → 数据 → 导出备份」得到 `.yanfield` 文件，在独立版「导入备份」即可迁移（整库备份可恢复整库）。
- **不要**让插件版与独立版同时读写同一个数据库文件（WAL 并发风险）。
- 退出时自动做 WAL checkpoint；升级数据库结构前自动快照的机制与插件版一致。

## 安全边界

- 服务只绑定 `127.0.0.1`，不监听局域网。
- 每次启动生成随机会话令牌：首页种 `HttpOnly` Cookie，API 校验 Cookie（或 `Authorization: Bearer`）。
- 校验 Host 头仅允许回环地址，防 DNS rebinding。
- **API Key 加密落盘（桌面形态）**：Electron safeStorage（Windows DPAPI / macOS Keychain / Linux libsecret），
  库里只存 `enc:v1:` 前缀密文；旧明文 Key 读取时兼容，下次写入自动升级。浏览器形态与 DSH 插件版不激活，行为与上游一致。
- 无遥测；只有发起 AI 请求时，相关上下文才会发给你配置的模型服务。

## 语言切换

默认按浏览器语言（中文/英文）。手动切换：浏览器控制台执行 `__yanfieldSetLocale("en")`（或 `"zh"`），
或设置 `localStorage["yanfield:locale"]` 后刷新。后续版本会接进设置页。

## 开发与测试

```bash
npm run build:standalone   # 只构建 dist/standalone/
npm run smoke:standalone   # 构建 + 独立版冒烟（临时库、随机端口、鉴权/CRUD/演示服务）
npm test                   # DSH 插件版回归（构建 + 清单检查 + 冒烟），两个目标互不影响
```

新增文件（领域代码零改动）：

| 文件 | 职责 |
| --- | --- |
| `src/standalone.ts` | 独立宿主：本地 HTTP/SSE + 静态托管 + Cookie/Host 鉴权 |
| `client/standalone.tsx` | 独立前端入口：整页挂载、主题/语言自理 |
| `scripts/build-standalone.mjs` | 第三个构建目标（React 打进包内） |
| `scripts/smoke-standalone.mjs` | 独立版冒烟测试 |
| `desktop/main.cjs` | Electron 桌面壳：窗口/托盘/单实例/更新检查/生命周期/外链处理 |
| `scripts/desktop.mjs` | 桌面启动器（剔除 ELECTRON_RUN_AS_NODE 干扰） |
| `scripts/make-icon.mjs` + `scripts/icon-render.cjs` | 用 Electron 把 icon.svg 栅格化为安装包/托盘图标 |
| `scripts/run-builder.mjs` | 干净环境运行 electron-builder |
| `electron-builder.yml` | NSIS 打包与 GitHub 更新通道配置 |
| `src/yanfield/lib/secret-codec.ts` | 可注入密钥编解码接缝（桌面版注入 safeStorage） |
| `启动砚田.cmd` | Windows 一键启动（浏览器形态） |

## 后续路线

按《砚田Yanfield本地软件化方案》推进：安装包/托盘/更新检查/safeStorage 已落地，
待办：发布 GitHub Release 启用自动更新通道、代码签名、语言切换接进设置页；
随后 EPUB 导出、写作统计、本地模型深化、知识图谱、多模型对比等。