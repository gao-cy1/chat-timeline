# 对话时间轴（Antigravity & Codex）

[English](README.md) | [简体中文](README.zh-CN.md)

一个**零外部依赖、零 CDP 侵入、纯本地只读**的对话时间轴插件与伴侣窗，专为 **Antigravity Desktop** 和 **Codex Desktop** 打造（**v0.1 面向 Windows**）。

它能自动索引长对话中的每一句提问与回答，在 360 px 窄边栏中以轻量 Markdown 完整呈现，并支持一键复制定位锚点回主窗口 `Ctrl+F` 秒级定位。

<p align="center">
  <img src="docs/assets/timeline-list-360.png" alt="时间轴列表视图（360px）" width="280" />
  <img src="docs/assets/timeline-detail-360.png" alt="时间轴详情 Markdown 视图（360px）" width="280" />
</p>

## 为什么做这个工具？

- **Antigravity Desktop** 与 **Codex Desktop** 目前都没有轻量、开箱自动生成“提问+回答双索引目录”的原生工具，且官方扩展沙箱均禁止插件操控主聊天窗口的滚动条。
- 相较于依赖 `--remote-debugging-port` 的脆弱 CDP 注入或修改只读 MSIX 客户端安装包，`chat-timeline` 采用**纯本地明文 JSONL 增量只读解析**：零模型 Token 消耗、零客户端侵入、不随客户端升级失效。

## 核心特性

- **一核双壳**：
  - **Antigravity Desktop**：原生 Sidecar Aux Pane 侧边栏插件（`packages/antigravity-plugin`），自动锁定当前打开的对话并同步宿主明暗主题变量。
  - **Codex Desktop**：静默无黑框伴侣窗（`packages/codex-companion`，仅监听 `127.0.0.1` 环回端口 + Edge `--app` 窄条窗口），自带桌面/任务栏专属图标与 `?source=codex&lock=1` 纯净模式。
- **百兆级长对话秒开与毫秒刷新**：
  - `core/tail_reader.mjs` 采用字节偏移增量 tailing 与行级投影，流式解析后即刻丢弃 `encrypted_content` 等超大字段；100 MB+ 会话热刷新仅数毫秒。
  - Antigravity 列表采用 64 KB 有界头部扫描，并配备 4 秒 TTL 缓存。
- **Codex 智能降噪与侧边聊天归并**：
  - 自动过滤 `<environment_context>`、`# AGENTS.md`、`Side conversation boundary.` 等系统注入消息。
  - 默认过滤 `guardian_review`、`subagent`、`codex exec`、`automation` 等后台派生线程（可勾选「显示后台/子线程」随时查看）。
  - 自动将同一主对话派生出的侧边聊天（`attached_thread` + `forked_from_id`）折叠归并为主对话顶部的**切换胶囊**，点击即可在原处切换查看。
- **专为 360 px 窄边栏打磨**：
  - 默认正序排列（加载时自动滚到最新），支持一键切换倒序。
  - 窄屏下自动切换为“全高列表 ↔ 全栏详情页”，内置零依赖防 XSS Markdown 渲染（支持代码块一键复制）、关键词搜索高亮及剪贴板异常降级弹框。

## 能力边界说明

由于 Antigravity Sidecar 与 Codex 扩展沙箱均隔离于主窗口 DOM，时间轴采用**零侵入方案**：点击任意轮次直接在面板内完整展开该轮提问与回答；若需回到主聊天窗口的物理位置，点击 **「复制提问锚点」** 或 **「复制回答锚点」**，切回主窗口按 `Ctrl+F` → `Ctrl+V` 即可精确高亮定位。

## 安装与使用（Windows）

**环境要求**：Windows 10/11 与 [Node.js](https://nodejs.org/) v20+（推荐 v22+）。

### 方式一：下载 Release 独立压缩包（推荐）

从 GitHub **Releases** 下载对应包（或本地运行 `.\scripts\build_releases.ps1` 构建）：

#### 1. Antigravity Desktop 插件（`antigravity-chat-timeline-v*.zip`）
1. 解压后运行安装脚本：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install.ps1
   ```
   脚本会自动将自包含插件安装到 `%USERPROFILE%\.gemini\config\plugins\chat-timeline`。
2. 重启 Antigravity Desktop（或在 **Plugins Manager** 中开关一次 `chat-timeline`），点击右侧边栏 `+` 菜单选择 **对话时间轴** 即可。

#### 2. Codex Desktop 伴侣窗（`codex-chat-timeline-v*.zip`）
1. 将压缩包解压到固定目录（例如 `D:\Tools\codex-chat-timeline`）。
2. *（可选）* 一键生成带专属图标的静默桌面快捷方式：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\create_shortcut.ps1
   ```
3. 双击桌面的 **Codex Chat Timeline** 快捷方式（或直接双击 `launch.vbs`），即可无黑框静默启动 `127.0.0.1:17381` 服务并弹出窄条伴侣窗。

### 方式二：从源码运行与开发测试

```powershell
git clone https://github.com/gao-cy1/chat-timeline.git
cd chat-timeline

# 运行全量语法检查、单元测试与 HTTP 冒烟测试
node tests/verify.mjs

# 安装 Antigravity 插件
powershell -ExecutionPolicy Bypass -File .\packages\antigravity-plugin\install.ps1

# 无黑框启动 Codex 伴侣窗
wscript.exe .\packages\codex-companion\launch.vbs
```

## 目录结构

```text
chat-timeline/
├── core/                         # 只读增量读取内核与 Antigravity/Codex 适配器
├── web/                          # 零构建前端（HTML/CSS/JS + 防 XSS Markdown 渲染器）
├── packages/
│   ├── antigravity-plugin/       # Antigravity Sidecar AUX_PANE 插件与 install.ps1
│   └── codex-companion/          # 环回 HTTP 服务、无黑框 VBS/PS1 启动器与图标
├── scripts/
│   └── build_releases.ps1        # 一键在 dist/ 生成双端独立 Release ZIP
└── tests/
    ├── fixtures/                 # 脱敏合成测试夹具
    ├── test_adapters.mjs         # node --test 单元测试
    └── verify.mjs                # 零外部依赖的语法 + 单测 + HTTP 冒烟验收脚本
```

## 开源协议

[MIT](LICENSE)
