# Copilot Sessions

A local, Windows-friendly browser for **VS Code GitHub Copilot Chat** session history. Inspired by macOS-only [Agent Sessions](https://jazzyalex.github.io/agent-sessions/).

- 100% local • Read-only • No telemetry • No cloud
- Reads transcripts from `%APPDATA%\Code\User\workspaceStorage\*\GitHub.copilot-chat\` (and Code - Insiders)
- Three-pane UI: searchable session list + transcript view
- **Full-content search** with highlighted snippets
- **Favorites, tags, notes** stored in a sidecar JSON
- **Debug log viewer** for sessions that have one
- **Export** any session as Markdown or JSON
- **Open in VS Code** — relaunches the originating workspace
- Dark theme, no build step, no native deps

## Requirements

- Node.js 18+ (already installed at `C:\Program Files\nodejs\` on most Windows dev boxes)

## Quick start

```powershell
cd c:\VSCode\copilot-sessions
npm install
npm start
```

Then open http://localhost:5179 (it auto-opens in your default browser).

Or just **double-click `copilot-sessions.bat`** in Explorer.

## Where data is stored

| What | Path |
|---|---|
| Source transcripts (read-only) | `%APPDATA%\Code\User\workspaceStorage\<wsId>\GitHub.copilot-chat\transcripts\*.jsonl` |
| Debug logs (read-only) | `%APPDATA%\Code\User\workspaceStorage\<wsId>\GitHub.copilot-chat\debug-logs\<sessionId>\main.jsonl` |
| Your tags / notes / favorites | `%LOCALAPPDATA%\copilot-sessions\meta.json` |

## Keyboard shortcuts

- `Ctrl+K` — focus search
- Toggle the **content** checkbox to search inside transcript bodies (slower but thorough)
- Toggle **★ only** to filter to favorites

## API

Open [http://localhost:5179/api/health](http://localhost:5179/api/health) to verify. Endpoints:

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/sessions` | List all sessions with metadata |
| GET | `/api/sessions/:id` | Full transcript events |
| GET | `/api/sessions/:id/debug-log` | Raw debug log events |
| GET | `/api/sessions/:id/export?format=md\|json` | Download session |
| GET | `/api/search?q=…` | Content search across all transcripts |
| GET/PUT | `/api/meta/:id` | Get/update favorite + tags + notes |
| POST | `/api/open-workspace` | Launch VS Code on a workspace path |

## Build a single .exe (optional)

```powershell
npm install
npm run build:exe
```

Produces `dist\copilot-sessions.exe` (~50 MB, no Node required to run). Uses [`@yao-pkg/pkg`](https://github.com/yao-pkg/pkg).

## License

MIT
