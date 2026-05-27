import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { exec } from 'child_process';
import {
  discoverSessions,
  getSession,
  getDebugLog,
  searchContent,
  exportMarkdown,
  getRoots,
} from './lib/sessions.js';
import { getMeta, getAllMeta, setMeta, metaPath } from './lib/meta.js';

// Resolve dirname for both ESM (node server.js) and CJS bundle (pkg snapshot)
let APP_DIR;
try {
  // ESM path
  APP_DIR = path.dirname(fileURLToPath(import.meta.url));
} catch {
  // CJS fallback: esbuild leaves __dirname intact when format=cjs
  // eslint-disable-next-line no-undef
  APP_DIR = typeof __dirname !== 'undefined' ? __dirname : process.cwd();
}
const app = express();
const PORT = Number(process.env.PORT) || 5179;

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(APP_DIR, 'public')));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, roots: getRoots(), metaPath: metaPath() });
});

app.get('/api/sessions', async (_req, res) => {
  try {
    const [sessions, allMeta] = await Promise.all([discoverSessions(), getAllMeta()]);
    const merged = sessions.map((s) => {
      const meta = allMeta[s.id] || { favorite: false, tags: [], notes: '', title: '' };
      return {
        ...s,
        originalTitle: s.title,
        title: (meta.title && meta.title.trim()) || s.title,
        meta,
      };
    });
    res.json(merged);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.get('/api/sessions/:id', async (req, res) => {
  try {
    const s = await getSession(req.params.id);
    if (!s) return res.status(404).json({ error: 'not found' });
    const meta = await getMeta(req.params.id);
    res.json({ ...s, meta });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.get('/api/sessions/:id/debug-log', async (req, res) => {
  try {
    const events = await getDebugLog(req.params.id);
    if (!events) return res.status(404).json({ error: 'no debug log' });
    res.json({ id: req.params.id, events });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.get('/api/sessions/:id/export', async (req, res) => {
  try {
    const fmt = (req.query.format || 'md').toLowerCase();
    const id = req.params.id;
    if (fmt === 'json') {
      const s = await getSession(id);
      if (!s) return res.status(404).end();
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="session-${id}.json"`);
      return res.send(JSON.stringify(s, null, 2));
    }
    const md = await exportMarkdown(id, req.query.title);
    if (!md) return res.status(404).end();
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="session-${id}.md"`);
    res.send(md);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.get('/api/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ matches: {} });
  try {
    const matches = await searchContent(q);
    res.json({ matches });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Metadata: favorites, tags, notes
app.get('/api/meta/:id', async (req, res) => {
  res.json(await getMeta(req.params.id));
});

app.put('/api/meta/:id', async (req, res) => {
  try {
    const next = await setMeta(req.params.id, req.body || {});
    res.json(next);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Open a workspace in VS Code via the `code` CLI
app.post('/api/open-workspace', (req, res) => {
  const target = req.body?.workspacePath;
  if (!target || typeof target !== 'string') {
    return res.status(400).json({ error: 'workspacePath required' });
  }
  let p = target.replace(/^file:\/\//, '');
  try { p = decodeURIComponent(p); } catch {}
  if (/^\/[a-zA-Z]:/.test(p)) p = p.slice(1);
  const isWs = p.toLowerCase().endsWith('.code-workspace');
  const flag = isWs ? '--file-uri' : '';
  // Use start "" to launch detached
  const cmd = process.platform === 'win32'
    ? `cmd /c start "" code ${flag} "${p}"`
    : `code ${flag} "${p}"`;
  exec(cmd, (err) => {
    if (err) return res.status(500).json({ error: String(err) });
    res.json({ ok: true });
  });
});

// Open the GitHub Copilot CLI in a new terminal window, resuming a session
app.post('/api/open-cli', (req, res) => {
  const id = req.body?.id;
  if (!id || typeof id !== 'string' || !/^[A-Za-z0-9._-]+$/.test(id)) {
    return res.status(400).json({ error: 'valid session id required' });
  }
  let cwd = req.body?.cwd;
  if (cwd && typeof cwd === 'string') {
    cwd = cwd.replace(/^file:\/\//, '');
    try { cwd = decodeURIComponent(cwd); } catch {}
    if (/^\/[a-zA-Z]:/.test(cwd)) cwd = cwd.slice(1);
  } else {
    cwd = '';
  }
  const resumeCmd = `copilot --resume ${id}`;
  let cmd;
  if (process.platform === 'win32') {
    // Prefer Windows Terminal if available; fall back to cmd.exe
    const cdPart = cwd ? `cd /d "${cwd}" && ` : '';
    const inner = `${cdPart}${resumeCmd}`;
    // /k keeps the window open after the command exits
    cmd = `cmd /c start "Copilot CLI" cmd /k "${inner}"`;
  } else if (process.platform === 'darwin') {
    const cdPart = cwd ? `cd \\"${cwd}\\" && ` : '';
    cmd = `osascript -e 'tell application "Terminal" to do script "${cdPart}${resumeCmd}"'`;
  } else {
    const cdPart = cwd ? `cd "${cwd}" && ` : '';
    cmd = `x-terminal-emulator -e bash -lc '${cdPart}${resumeCmd}; exec bash'`;
  }
  exec(cmd, (err) => {
    if (err) return res.status(500).json({ error: String(err) });
    res.json({ ok: true });
  });
});

// Open a fresh GitHub Copilot CLI session in a new terminal
app.post('/api/new-cli', (req, res) => {
  let cwd = req.body?.cwd;
  if (cwd && typeof cwd === 'string') {
    cwd = cwd.replace(/^file:\/\//, '');
    try { cwd = decodeURIComponent(cwd); } catch {}
    if (/^\/[a-zA-Z]:/.test(cwd)) cwd = cwd.slice(1);
  } else {
    cwd = '';
  }
  let cmd;
  if (process.platform === 'win32') {
    const cdPart = cwd ? `cd /d "${cwd}" && ` : '';
    cmd = `cmd /c start "Copilot CLI" cmd /k "${cdPart}copilot"`;
  } else if (process.platform === 'darwin') {
    const cdPart = cwd ? `cd \\"${cwd}\\" && ` : '';
    cmd = `osascript -e 'tell application "Terminal" to do script "${cdPart}copilot"'`;
  } else {
    const cdPart = cwd ? `cd "${cwd}" && ` : '';
    cmd = `x-terminal-emulator -e bash -lc '${cdPart}copilot; exec bash'`;
  }
  exec(cmd, (err) => {
    if (err) return res.status(500).json({ error: String(err) });
    res.json({ ok: true });
  });
});

// Open a new empty VS Code window
app.post('/api/new-vscode', (req, res) => {
  const cmd = process.platform === 'win32'
    ? `cmd /c start "" code --new-window`
    : `code --new-window`;
  exec(cmd, (err) => {
    if (err) return res.status(500).json({ error: String(err) });
    res.json({ ok: true });
  });
});

app.listen(PORT, () => {
  const url = `http://localhost:${PORT}`;
  console.log(`\nCopilot Sessions running:  ${url}`);
  console.log(`Metadata stored at:        ${metaPath()}\n`);
  if (process.env.OPEN_BROWSER !== '0') {
    const cmd = process.platform === 'win32'
      ? `cmd /c start "" "${url}"`
      : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
    exec(cmd, () => {});
  }
});
