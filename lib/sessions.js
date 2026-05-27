import fs from 'fs/promises';
import path from 'path';
import os from 'os';

const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const HOME = os.homedir();

// Two kinds of sources:
//  - 'vscode': workspace-storage style, transcripts/<id>.jsonl + debug-logs/<id>/main.jsonl
//  - 'cli':    ~/.copilot/session-state/<id>/events.jsonl with workspace.yaml sibling
const VSCODE_ROOTS = [
  { label: 'VS Code', dir: path.join(APPDATA, 'Code', 'User', 'workspaceStorage') },
  { label: 'VS Code Insiders', dir: path.join(APPDATA, 'Code - Insiders', 'User', 'workspaceStorage') },
];
const CLI_ROOTS = [
  { label: 'Copilot CLI', dir: path.join(HOME, '.copilot', 'session-state') },
];

// id -> { source, path, debugLogPath, workspaceId, workspacePath, root, body }
const sessionIndex = new Map();
let lastDiscovery = 0;

export function getRoots() {
  return [...VSCODE_ROOTS, ...CLI_ROOTS].map((r) => r.dir);
}

export async function discoverSessions() {
  sessionIndex.clear();
  const sessions = [];
  for (const root of VSCODE_ROOTS) await scanVSCodeRoot(root, sessions);
  for (const root of CLI_ROOTS) await scanCliRoot(root, sessions);
  sessions.sort((a, b) => (a.modified < b.modified ? 1 : -1));
  lastDiscovery = Date.now();
  return sessions;
}

async function scanVSCodeRoot(root, sessions) {
  let entries;
  try {
    entries = await fs.readdir(root.dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ws of entries) {
    if (!ws.isDirectory()) continue;
    const wsDir = path.join(root.dir, ws.name);
    const cpDir = path.join(wsDir, 'GitHub.copilot-chat');
    const transcriptsDir = path.join(cpDir, 'transcripts');
    const debugLogsDir = path.join(cpDir, 'debug-logs');

    let files;
    try {
      files = await fs.readdir(transcriptsDir);
    } catch {
      continue;
    }

    let workspacePath = null;
    try {
      const ws_json = JSON.parse(await fs.readFile(path.join(wsDir, 'workspace.json'), 'utf8'));
      workspacePath = ws_json.workspace || ws_json.folder || null;
    } catch {}

    for (const f of files) {
      if (!f.endsWith('.jsonl')) continue;
      const id = f.replace(/\.jsonl$/, '');
      const fullPath = path.join(transcriptsDir, f);
      let stat, parsed;
      try {
        stat = await fs.stat(fullPath);
        parsed = await summarizeTranscript(fullPath);
      } catch {
        continue;
      }
      const debugLogPath = path.join(debugLogsDir, id, 'main.jsonl');
      const hasDebugLog = await exists(debugLogPath);
      sessionIndex.set(id, {
        source: 'vscode',
        path: fullPath,
        debugLogPath: hasDebugLog ? debugLogPath : null,
        workspaceId: ws.name,
        workspacePath,
        root: root.label,
        body: parsed.body,
      });
      sessions.push({
        id,
        source: 'vscode',
        workspaceId: ws.name,
        workspacePath,
        root: root.label,
        size: stat.size,
        modified: stat.mtime.toISOString(),
        hasDebugLog,
        ...parsed.summary,
      });
    }
  }
}

async function scanCliRoot(root, sessions) {
  let entries;
  try {
    entries = await fs.readdir(root.dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const dirent of entries) {
    if (!dirent.isDirectory()) continue;
    const sessionDir = path.join(root.dir, dirent.name);
    const eventsPath = path.join(sessionDir, 'events.jsonl');
    let stat, parsed;
    try {
      stat = await fs.stat(eventsPath);
      parsed = await summarizeTranscript(eventsPath);
    } catch {
      continue;
    }
    // workspace.yaml has cwd + summary (title)
    let cwd = null;
    let yamlSummary = null;
    try {
      const yaml = await fs.readFile(path.join(sessionDir, 'workspace.yaml'), 'utf8');
      cwd = matchYaml(yaml, 'cwd');
      yamlSummary = matchYaml(yaml, 'summary');
    } catch {}
    // Detect resume lock files (== currently running)
    let isLive = false;
    try {
      for (const f of await fs.readdir(sessionDir)) {
        if (f.startsWith('inuse.') && f.endsWith('.lock')) { isLive = true; break; }
      }
    } catch {}
    const id = dirent.name;
    sessionIndex.set(id, {
      source: 'cli',
      path: eventsPath,
      debugLogPath: null,
      workspaceId: id,
      workspacePath: cwd,
      root: root.label,
      body: parsed.body,
    });
    sessions.push({
      id,
      source: 'cli',
      workspaceId: id,
      workspacePath: cwd,
      root: root.label,
      size: stat.size,
      modified: stat.mtime.toISOString(),
      hasDebugLog: false,
      isLive,
      ...parsed.summary,
      // Prefer yaml summary as title if no first user message
      title: parsed.summary.title && parsed.summary.title !== '(no user message)'
        ? parsed.summary.title : (yamlSummary || parsed.summary.title),
    });
  }
}

function matchYaml(yaml, key) {
  const re = new RegExp('^' + key + ':\\s*(.*)$', 'm');
  const m = yaml.match(re);
  if (!m) return null;
  let v = m[1].trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  return v || null;
}

async function exists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

async function summarizeTranscript(fullPath) {
  const data = await fs.readFile(fullPath, 'utf8');
  const lines = data.split('\n').filter(Boolean);
  let title = null;
  let userCount = 0;
  let assistantCount = 0;
  let toolCount = 0;
  let startTime = null;
  let producer = null;
  let copilotVersion = null;
  let model = null;
  const bodyParts = [];
  for (const line of lines) {
    let evt;
    try { evt = JSON.parse(line); } catch { continue; }
    if (evt.type === 'session.start') {
      startTime = evt.data?.startTime || evt.timestamp;
      producer = evt.data?.producer || null;
      copilotVersion = evt.data?.copilotVersion || null;
    } else if (evt.type === 'user.message') {
      userCount++;
      const c = evt.data?.content || '';
      if (!title) title = c.slice(0, 120).replace(/\s+/g, ' ').trim();
      bodyParts.push(c);
    } else if (evt.type === 'assistant.message') {
      assistantCount++;
      if (!model && evt.data?.model) model = evt.data.model;
      if (evt.data?.content) bodyParts.push(evt.data.content);
      if (evt.data?.reasoningText) bodyParts.push(evt.data.reasoningText);
    } else if (evt.type === 'tool.execution_start') {
      toolCount++;
    }
  }
  return {
    summary: {
      title: title || '(no user message)',
      userCount,
      assistantCount,
      toolCount,
      startTime,
      producer,
      copilotVersion,
      model,
      eventCount: lines.length,
    },
    body: bodyParts.join('\n'),
  };
}

export async function ensureIndex() {
  if (!sessionIndex.size || Date.now() - lastDiscovery > 30_000) {
    await discoverSessions();
  }
}

export async function getSession(id) {
  await ensureIndex();
  const meta = sessionIndex.get(id);
  if (!meta) return null;
  const data = await fs.readFile(meta.path, 'utf8');
  const events = [];
  for (const line of data.split('\n')) {
    if (!line.trim()) continue;
    try { events.push(JSON.parse(line)); } catch {}
  }
  return {
    id,
    source: meta.source,
    path: meta.path,
    debugLogPath: meta.debugLogPath,
    workspaceId: meta.workspaceId,
    workspacePath: meta.workspacePath,
    root: meta.root,
    events,
  };
}

export async function getDebugLog(id) {
  await ensureIndex();
  const meta = sessionIndex.get(id);
  if (!meta || !meta.debugLogPath) return null;
  const data = await fs.readFile(meta.debugLogPath, 'utf8');
  const events = [];
  for (const line of data.split('\n')) {
    if (!line.trim()) continue;
    try { events.push(JSON.parse(line)); } catch { events.push({ raw: line }); }
  }
  return events;
}

// Content search: return Map(id -> snippets[]) for sessions where body matches
export async function searchContent(query, { limit = 100 } = {}) {
  await ensureIndex();
  const q = query.toLowerCase();
  if (!q) return {};
  const out = {};
  let count = 0;
  for (const [id, meta] of sessionIndex) {
    const body = (meta.body || '');
    const lcBody = body.toLowerCase();
    const idx = lcBody.indexOf(q);
    if (idx === -1) continue;
    const snippets = [];
    let start = 0;
    let found;
    while (snippets.length < 3 && (found = lcBody.indexOf(q, start)) !== -1) {
      const s = Math.max(0, found - 60);
      const e = Math.min(body.length, found + q.length + 60);
      snippets.push((s > 0 ? '…' : '') + body.slice(s, e) + (e < body.length ? '…' : ''));
      start = found + q.length;
    }
    out[id] = snippets;
    if (++count >= limit) break;
  }
  return out;
}

export async function exportMarkdown(id, title) {
  const s = await getSession(id);
  if (!s) return null;
  const lines = [
    `# ${title || id}`,
    '',
    `- **Session ID:** \`${s.id}\``,
    `- **Workspace:** ${s.workspacePath || s.workspaceId}`,
    `- **Source:** ${s.root}`,
    '',
    '---',
    '',
  ];
  for (const evt of s.events) {
    if (evt.type === 'user.message') {
      lines.push(`## 👤 User · ${evt.timestamp || ''}`, '', evt.data?.content || '', '');
    } else if (evt.type === 'assistant.message') {
      lines.push(`## 🤖 Assistant · ${evt.timestamp || ''}`, '');
      if (evt.data?.reasoningText) {
        lines.push(`> _${evt.data.reasoningText}_`, '');
      }
      if (evt.data?.content) lines.push(evt.data.content, '');
      for (const tr of evt.data?.toolRequests || []) {
        const args = typeof tr.arguments === 'string' ? tr.arguments : JSON.stringify(tr.arguments, null, 2);
        lines.push('```json', `// tool: ${tr.name}`, args, '```', '');
      }
    } else if (evt.type === 'tool.execution_complete') {
      const out = evt.data?.output ?? evt.data?.result ?? '';
      const text = typeof out === 'string' ? out : JSON.stringify(out, null, 2);
      lines.push(`### 🛠 Tool result · ${evt.data?.name || ''}`, '', '```', text, '```', '');
    }
  }
  return lines.join('\n');
}
