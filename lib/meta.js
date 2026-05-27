// Sidecar metadata store: favorites, tags, notes
// Stored at %LOCALAPPDATA%\copilot-sessions\meta.json (or ~/.copilot-sessions on non-Windows)

import fs from 'fs/promises';
import path from 'path';
import os from 'os';

const DIR = process.platform === 'win32'
  ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'copilot-sessions')
  : path.join(os.homedir(), '.copilot-sessions');

const FILE = path.join(DIR, 'meta.json');

let cache = null;
let writeQueue = Promise.resolve();

async function load() {
  if (cache) return cache;
  try {
    const raw = await fs.readFile(FILE, 'utf8');
    cache = JSON.parse(raw);
  } catch {
    cache = { sessions: {} };
  }
  if (!cache.sessions) cache.sessions = {};
  return cache;
}

async function persist() {
  await fs.mkdir(DIR, { recursive: true });
  await fs.writeFile(FILE, JSON.stringify(cache, null, 2), 'utf8');
}

function schedule(fn) {
  writeQueue = writeQueue.then(fn).catch(() => {});
  return writeQueue;
}

export async function getMeta(id) {
  await load();
  return cache.sessions[id] || { favorite: false, tags: [], notes: '', title: '' };
}

export async function getAllMeta() {
  await load();
  return cache.sessions;
}

export async function setMeta(id, patch) {
  await load();
  const cur = cache.sessions[id] || { favorite: false, tags: [], notes: '', title: '' };
  const next = { ...cur, ...patch };
  if (typeof next.title === 'string') next.title = next.title.trim();
  if (Array.isArray(next.tags)) next.tags = [...new Set(next.tags.map((t) => String(t).trim()).filter(Boolean))];
  cache.sessions[id] = next;
  await schedule(persist);
  return next;
}

export function metaPath() {
  return FILE;
}
