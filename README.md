# Chat Timeline for Antigravity & Codex

[English](README.md) | [简体中文](README.zh-CN.md)

A **zero-dependency, zero-CDP, read-only** conversation timeline plugin and companion window for **Antigravity Desktop** and **Codex Desktop** (**Windows-first v0.1**).

Automatically indexes every user question and assistant answer in long sessions, renders full Markdown responses inside a compact 360 px sidebar, and provides one-click `Ctrl+F` anchor copying to jump back to the exact message in the native client.

<p align="center">
  <img src="docs/assets/timeline-list-360.png" alt="Timeline List (360px)" width="280" />
  <img src="docs/assets/timeline-detail-360.png" alt="Timeline Detail Markdown View (360px)" width="280" />
</p>

## Why This Exists

- **Antigravity Desktop** and **Codex Desktop** do not ship a lightweight, automatic Q&A outline timeline, and their official extension sandboxes isolate plugin iframes from the main chat DOM.
- Instead of fragile Electron CDP injection (`--remote-debugging-port`) or patching read-only MSIX packages, `chat-timeline` reads the local append-only JSONL logs directly in **read-only** mode with **zero token cost** and **zero client modification**.

## Key Features

- **One Core, Two Hosts**:
  - **Antigravity Desktop**: Native Sidecar Aux Pane plugin (`packages/antigravity-plugin`) embedded in the right sidebar, automatically following the active conversation and host light/dark theme variables.
  - **Codex Desktop**: Silent, zero-console-flash companion window (`packages/codex-companion`, `127.0.0.1` loopback HTTP + Edge `--app` narrow window) with a dedicated desktop/taskbar icon and `?source=codex&lock=1` clean mode.
- **High Performance on Large Logs**:
  - Byte-offset incremental tailing with line-level projection (`core/tail_reader.mjs`) discards oversized fields like `encrypted_content` immediately—tested on 100 MB+ Codex rollout files with millisecond-level warm refreshes.
  - Bounded 64 KB head scanning and 4-second TTL caching for session lists.
- **Clean Signal Filtering (Codex)**:
  - Filters out injected system prompts (`<environment_context>`, `# AGENTS.md`, `Side conversation boundary.`).
  - Hides background noise (`guardian_review`, `subagent`, `codex exec`, `automation`) by default, with a toggle to inspect them when needed.
  - Groups attached side conversations (`attached_thread` + `forked_from_id`) into switchable **thread pills** under their parent main session.
- **Readable 360 px Narrow Sidebar UX**:
  - Chronological order by default (auto-scrolls to latest) with one-click reverse toggle.
  - Full-height list → full-width detail view on narrow panes, with lightweight XSS-safe Markdown rendering, keyword search highlighting, and clipboard fallback dialog.

## Technical Boundary (Zero-CDP Design)

Because neither Antigravity Sidecar nor Codex MCP Apps allows scrolling the host chat viewport directly, clicking a turn opens the **full question & answer** right inside the timeline panel. If you want to jump back to the exact physical spot in the main window, click **"复制提问锚点" / "复制回答锚点"** (Copy Anchor) and press `Ctrl+F` → `Ctrl+V` in the main client.

## Installation & Usage (Windows)

**Prerequisites**: Windows 10/11 and [Node.js](https://nodejs.org/) v20+ (v22+ recommended).

### Option A: Download Prebuilt Release Packages (Recommended)

Download the ZIP for your client from **Releases** (or build them locally via `.\scripts\build_releases.ps1`):

#### 1. Antigravity Desktop Plugin (`antigravity-chat-timeline-v*.zip`)
1. Unzip the archive and run:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install.ps1
   ```
   This installs a self-contained plugin into `%USERPROFILE%\.gemini\config\plugins\chat-timeline`.
2. Restart Antigravity Desktop (or toggle `chat-timeline` in **Plugins Manager**), then click `+` in the right sidebar and select **对话时间轴**.

#### 2. Codex Desktop Companion (`codex-chat-timeline-v*.zip`)
1. Unzip the archive to a permanent folder (e.g., `D:\Tools\codex-chat-timeline`).
2. *(Optional)* Create a silent desktop shortcut with custom icon:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\create_shortcut.ps1
   ```
3. Double-click the **Codex Chat Timeline** desktop shortcut (or double-click `launch.vbs`) to start the background `127.0.0.1:17381` service without a console window flash and open the companion window.

### Option B: Run From Source

```powershell
git clone https://github.com/gao-cy1/chat-timeline.git
cd chat-timeline

# Verify syntax, unit tests, and HTTP endpoints
node tests/verify.mjs

# Install Antigravity plugin
powershell -ExecutionPolicy Bypass -File .\packages\antigravity-plugin\install.ps1

# Launch Codex companion window silently
wscript.exe .\packages\codex-companion\launch.vbs
```

## Project Structure

```text
chat-timeline/
├── core/                         # Read-only incremental tailing & Antigravity/Codex adapters
├── web/                          # Zero-build UI (HTML/CSS/JS + XSS-safe Markdown renderer)
├── packages/
│   ├── antigravity-plugin/       # Antigravity Sidecar AUX_PANE plugin & install.ps1
│   └── codex-companion/          # Loopback HTTP server, silent VBS/PS1 launcher & icon
├── scripts/
│   └── build_releases.ps1        # Builds standalone ZIPs in dist/
└── tests/
    ├── fixtures/                 # Sanitized synthetic JSONL fixtures
    ├── test_adapters.mjs         # node --test unit tests
    └── verify.mjs                # Zero-dependency syntax + unit + HTTP smoke verification
```

## License

[MIT](LICENSE)
