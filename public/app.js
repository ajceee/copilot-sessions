// Copilot Sessions — frontend (vanilla, no build step)

const $ = (sel) => document.querySelector(sel);
const listEl = $('#session-list');
const countEl = $('#count');
const tagBarEl = $('#tag-bar');
const searchEl = $('#search');
const contentSearchEl = $('#content-search');
const favOnlyEl = $('#fav-only');
const transcriptEl = $('#transcript');
const tTitleEl = $('#t-title');
const tActionsEl = $('#t-actions');
const metaBarEl = $('#meta-bar');
const refreshBtn = $('#refresh');

let allSessions = [];
let currentSession = null;
let activeTag = null;
let contentMatches = {}; // id -> [snippets]
let showDebug = false;

// ---------- helpers ----------
function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const diff = (now - d) / 86400000;
  if (diff < 7) return d.toLocaleDateString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString();
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function highlight(text, query) {
  const safe = escapeHtml(text);
  if (!query) return safe;
  const re = new RegExp('(' + query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig');
  return safe.replace(re, '<mark>$1</mark>');
}

function toast(msg) {
  let el = $('.toast');
  if (!el) { el = document.createElement('div'); el.className = 'toast'; document.body.appendChild(el); }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 1500);
}

let searchDebounce;
function debouncedSearch() {
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(runSearch, 200);
}

// ---------- data ----------
async function loadSessions() {
  listEl.innerHTML = '<li class="empty">Loading…</li>';
  const res = await fetch('/api/sessions');
  allSessions = await res.json();
  renderTagBar();
  renderList();
}

async function runSearch() {
  const q = searchEl.value.trim();
  if (contentSearchEl.checked && q) {
    try {
      const res = await fetch('/api/search?q=' + encodeURIComponent(q));
      contentMatches = (await res.json()).matches || {};
    } catch { contentMatches = {}; }
  } else {
    contentMatches = {};
  }
  renderList();
}

// ---------- rendering ----------
function renderTagBar() {
  const counts = new Map();
  let favCount = 0;
  for (const s of allSessions) {
    if (s.meta?.favorite) favCount++;
    for (const t of s.meta?.tags || []) counts.set(t, (counts.get(t) || 0) + 1);
  }
  const tags = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (!tags.length) { tagBarEl.innerHTML = ''; return; }
  tagBarEl.innerHTML = tags
    .map(([t, n]) => `<span class="tag-chip${activeTag === t ? ' active' : ''}" data-tag="${escapeHtml(t)}">${escapeHtml(t)} <span style="opacity:.6">${n}</span></span>`)
    .join('');
  tagBarEl.querySelectorAll('.tag-chip').forEach((el) => {
    el.onclick = () => {
      activeTag = activeTag === el.dataset.tag ? null : el.dataset.tag;
      renderTagBar();
      renderList();
    };
  });
}

function renderList() {
  const q = searchEl.value.trim().toLowerCase();
  const useContent = contentSearchEl.checked && q;

  let filtered = allSessions;
  if (favOnlyEl.checked) filtered = filtered.filter((s) => s.meta?.favorite);
  if (activeTag) filtered = filtered.filter((s) => (s.meta?.tags || []).includes(activeTag));

  if (q) {
    if (useContent) {
      filtered = filtered.filter((s) =>
        contentMatches[s.id] ||
        (s.title || '').toLowerCase().includes(q) ||
        (s.workspacePath || '').toLowerCase().includes(q) ||
        (s.meta?.notes || '').toLowerCase().includes(q) ||
        (s.meta?.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    } else {
      filtered = filtered.filter((s) =>
        (s.title || '').toLowerCase().includes(q) ||
        (s.workspacePath || '').toLowerCase().includes(q) ||
        (s.meta?.notes || '').toLowerCase().includes(q) ||
        (s.meta?.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    }
  }

  countEl.textContent = `${filtered.length} session${filtered.length === 1 ? '' : 's'}` +
    (filtered.length !== allSessions.length ? ` (of ${allSessions.length})` : '');

  if (!filtered.length) {
    listEl.innerHTML = '<li class="empty">No sessions match</li>';
    return;
  }

  listEl.innerHTML = filtered
    .map((s) => {
      const wsName = (s.workspacePath || '').split(/[\\/]/).pop() || s.workspaceId.slice(0, 8);
      const active = currentSession?.id === s.id ? ' active' : '';
      const fav = s.meta?.favorite;
      const tagPills = (s.meta?.tags || []).map((t) => `<span class="pill tag">${escapeHtml(t)}</span>`).join('');
      const snippet = useContent && contentMatches[s.id]?.[0]
        ? `<div class="snippet">${highlight(contentMatches[s.id][0], q)}</div>` : '';
      const debugBadge = s.hasDebugLog ? '<span class="pill" title="Has debug log">dbg</span>' : '';
      const sourceBadge = s.source === 'cli'
        ? `<span class="pill src-cli" title="GitHub Copilot CLI session${s.isLive ? ' (currently active)' : ''}">CLI${s.isLive ? ' ●' : ''}</span>`
        : '<span class="pill src-vsc" title="VS Code Chat session">VS Code</span>';
      return `
        <li class="session-item${active}" data-id="${s.id}">
          <div class="row1">
            <span class="star${fav ? ' on' : ''}" data-action="fav">${fav ? '★' : '☆'}</span>
            <div class="s-title">${highlight(s.title || '(untitled)', q)}</div>
          </div>
          <div class="s-meta">
            ${sourceBadge}
            <span>${fmtDate(s.modified)}</span>
            <span class="pill">${s.userCount}u · ${s.assistantCount}a${s.toolCount ? ' · ' + s.toolCount + 't' : ''}</span>
            <span class="pill" title="${escapeHtml(s.workspacePath || '')}">${escapeHtml(wsName)}</span>
            ${debugBadge}
            ${tagPills}
          </div>
          ${snippet}
        </li>`;
    })
    .join('');
}

listEl.addEventListener('click', async (e) => {
  const li = e.target.closest('.session-item');
  if (!li) return;
  if (e.target.dataset.action === 'fav') {
    e.stopPropagation();
    await toggleFavorite(li.dataset.id);
    return;
  }
  selectSession(li.dataset.id);
});

async function toggleFavorite(id) {
  const s = allSessions.find((x) => x.id === id);
  if (!s) return;
  const next = !(s.meta?.favorite);
  const updated = await (await fetch('/api/meta/' + encodeURIComponent(id), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ favorite: next }),
  })).json();
  s.meta = updated;
  if (currentSession?.id === id) currentSession.meta = updated;
  renderTagBar();
  renderList();
  if (currentSession?.id === id) renderMetaBar();
}

async function selectSession(id) {
  showDebug = false;
  const res = await fetch('/api/sessions/' + encodeURIComponent(id));
  if (!res.ok) {
    transcriptEl.innerHTML = '<div class="empty">Failed to load session</div>';
    return;
  }
  currentSession = await res.json();
  renderList();
  renderHeader();
  renderMetaBar();
  renderTranscript();
}

function renderHeader() {
  if (!currentSession) return;
  const meta = allSessions.find((s) => s.id === currentSession.id) || {};
  const displayTitle = meta.title || currentSession.id;
  const original = meta.originalTitle || '';
  const isCustom = meta.meta?.title && meta.meta.title.trim();
  const resetBtn = isCustom
    ? `<span class="rename-reset" id="t-reset" title="Reset to original: ${escapeHtml(original)}">↺</span>` : '';
  tTitleEl.innerHTML = `
    <div class="t-title-row">
      <div class="t-title-text" id="t-title-text" title="Click to rename">${escapeHtml(displayTitle)}</div>
      <span class="rename-edit" id="t-edit" title="Rename">✎</span>
      ${resetBtn}
    </div>
    <div style="font-size:11px;color:var(--text-dim);margin-top:2px">
      ${escapeHtml(currentSession.id)} · ${escapeHtml(currentSession.workspacePath || currentSession.workspaceId)}
    </div>`;
  $('#t-title-text').onclick = beginRenameTitle;
  $('#t-edit').onclick = beginRenameTitle;
  if (resetBtn) $('#t-reset').onclick = () => saveTitle('');

  const debugBtn = currentSession.debugLogPath
    ? `<button id="toggle-debug">${showDebug ? 'Show transcript' : 'Show debug log'}</button>` : '';

  const isCli = currentSession.source === 'cli';
  const cliBtns = isCli
    ? `<button id="open-cli" title="Run: copilot --resume ${currentSession.id} in a new terminal">Open in GitHub CLI</button>
       <button id="copy-resume" title="Copy: copilot --resume ${currentSession.id}">Copy Resume Cmd</button>` : '';

  tActionsEl.innerHTML = `
    <button id="open-vscode">${isCli ? 'Open CWD in VS Code' : 'Open in VS Code'}</button>
    ${cliBtns}
    <button id="copy-md">Copy as Markdown</button>
    <a class="btn" href="/api/sessions/${encodeURIComponent(currentSession.id)}/export?format=md" download>Download .md</a>
    <a class="btn" href="/api/sessions/${encodeURIComponent(currentSession.id)}/export?format=json" download>Download .json</a>
    ${debugBtn}
  `;
  $('#open-vscode').onclick = openInVSCode;
  $('#copy-md').onclick = copyAsMarkdown;
  if (cliBtns) {
    $('#copy-resume').onclick = async () => {
      const cmd = `copilot --resume ${currentSession.id}`;
      await navigator.clipboard.writeText(cmd);
      toast('Copied: ' + cmd);
    };
    $('#open-cli').onclick = async () => {
      try {
        const r = await fetch('/api/open-cli', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: currentSession.id, cwd: currentSession.workspacePath || '' }),
        });
        if (!r.ok) {
          const e = await r.json().catch(() => ({}));
          toast('Failed: ' + (e.error || r.status));
        } else {
          toast('Opened Copilot CLI');
        }
      } catch (err) {
        toast('Failed: ' + err.message);
      }
    };
  }
  if (currentSession.debugLogPath) {
    $('#toggle-debug').onclick = async () => {
      showDebug = !showDebug;
      renderHeader();
      await renderTranscript();
    };
  }
}

function renderMetaBar() {
  if (!currentSession) { metaBarEl.classList.add('empty'); metaBarEl.innerHTML = ''; return; }
  metaBarEl.classList.remove('empty');
  const m = currentSession.meta || { favorite: false, tags: [], notes: '' };
  metaBarEl.innerHTML = `
    <span class="star-toggle${m.favorite ? ' on' : ''}" id="mb-star" title="Toggle favorite">${m.favorite ? '★' : '☆'}</span>
    <label>tags</label>
    <input class="tag-input" id="mb-tags" placeholder="comma,separated,tags" value="${escapeHtml((m.tags || []).join(', '))}" />
    <label>notes</label>
    <input class="notes-input" id="mb-notes" placeholder="Personal note for this session" value="${escapeHtml(m.notes || '')}" />
  `;
  $('#mb-star').onclick = () => toggleFavorite(currentSession.id);
  $('#mb-tags').addEventListener('change', saveMetaFromBar);
  $('#mb-tags').addEventListener('blur', saveMetaFromBar);
  $('#mb-notes').addEventListener('change', saveMetaFromBar);
  $('#mb-notes').addEventListener('blur', saveMetaFromBar);
}

async function saveMetaFromBar() {
  if (!currentSession) return;
  const tags = $('#mb-tags').value.split(',').map((t) => t.trim()).filter(Boolean);
  const notes = $('#mb-notes').value;
  const updated = await (await fetch('/api/meta/' + encodeURIComponent(currentSession.id), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tags, notes }),
  })).json();
  currentSession.meta = updated;
  const s = allSessions.find((x) => x.id === currentSession.id);
  if (s) s.meta = updated;
  renderTagBar();
  renderList();
  toast('Saved');
}

function beginRenameTitle() {
  if (!currentSession) return;
  const meta = allSessions.find((s) => s.id === currentSession.id) || {};
  const current = meta.title || '';
  const row = tTitleEl.querySelector('.t-title-row');
  if (!row) return;
  row.innerHTML = `<input class="t-rename-input" id="t-rename" value="${escapeHtml(current)}" />
    <button class="t-rename-save" id="t-save">Save</button>
    <button class="t-rename-cancel" id="t-cancel">Cancel</button>`;
  const input = $('#t-rename');
  input.focus();
  input.select();
  const cancel = () => renderHeader();
  $('#t-save').onclick = () => saveTitle(input.value);
  $('#t-cancel').onclick = cancel;
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveTitle(input.value);
    else if (e.key === 'Escape') cancel();
  });
}

async function saveTitle(newTitle) {
  if (!currentSession) return;
  const updated = await (await fetch('/api/meta/' + encodeURIComponent(currentSession.id), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: newTitle }),
  })).json();
  currentSession.meta = updated;
  const s = allSessions.find((x) => x.id === currentSession.id);
  if (s) {
    s.meta = updated;
    s.title = (updated.title && updated.title.trim()) || s.originalTitle || s.title;
  }
  renderHeader();
  renderList();
  toast(newTitle ? 'Renamed' : 'Title reset');
}

async function renderTranscript() {
  if (!currentSession) {
    transcriptEl.innerHTML = '<div class="empty">Select a session</div>';
    return;
  }
  let events = currentSession.events;
  if (showDebug) {
    transcriptEl.innerHTML = '<div class="empty">Loading debug log…</div>';
    try {
      const res = await fetch('/api/sessions/' + encodeURIComponent(currentSession.id) + '/debug-log');
      const data = await res.json();
      events = data.events || [];
    } catch { events = []; }
  }

  const html = [];
  for (const evt of events) {
    if (showDebug) {
      // Generic debug event renderer
      const ts = evt.timestamp || evt.time || '';
      const lvl = evt.level || evt.severity || '';
      const msg = evt.message || evt.msg || JSON.stringify(evt);
      html.push(`<div class="msg system"><div class="msg-head"><span class="role">${escapeHtml(lvl || 'log')}</span><span>${escapeHtml(ts)}</span></div>
        <div class="msg-body">${escapeHtml(typeof msg === 'string' ? msg : JSON.stringify(msg, null, 2))}</div></div>`);
      continue;
    }
    const t = evt.type;
    if (t === 'session.start') {
      html.push(`<div class="msg system"><div class="msg-head"><span class="role">session.start</span><span>${escapeHtml(evt.data?.startTime || '')}</span></div>
        <div class="msg-body">producer=${escapeHtml(evt.data?.producer || '')} copilot=${escapeHtml(evt.data?.copilotVersion || '')} vscode=${escapeHtml(evt.data?.vscodeVersion || '')}</div></div>`);
    } else if (t === 'user.message') {
      html.push(`<div class="msg user"><div class="msg-head"><span class="role">User</span><span>${fmtDate(evt.timestamp)}</span></div>
        <div class="msg-body">${escapeHtml(evt.data?.content || '')}</div></div>`);
    } else if (t === 'assistant.message') {
      const reasoning = evt.data?.reasoningText
        ? `<div class="reasoning">💭 ${escapeHtml(evt.data.reasoningText)}</div>` : '';
      const content = evt.data?.content
        ? `<div class="msg-body">${escapeHtml(evt.data.content)}</div>` : '';
      const tools = (evt.data?.toolRequests || [])
        .map((tr) => `<div class="tool-call"><span class="name">${escapeHtml(tr.name)}</span>
          <pre>${escapeHtml(typeof tr.arguments === 'string' ? tr.arguments : JSON.stringify(tr.arguments, null, 2))}</pre></div>`)
        .join('');
      html.push(`<div class="msg assistant"><div class="msg-head"><span class="role">Assistant</span><span>${fmtDate(evt.timestamp)}</span></div>
        ${reasoning}${content}${tools}</div>`);
    } else if (t === 'tool.execution_complete') {
      const out = evt.data?.output ?? evt.data?.result ?? '';
      const text = typeof out === 'string' ? out : JSON.stringify(out, null, 2);
      const truncated = text.length > 2000 ? text.slice(0, 2000) + '\n…[truncated]' : text;
      html.push(`<div class="msg tool"><div class="msg-head"><span class="role">Tool result</span><span>${escapeHtml(evt.data?.name || '')}</span></div>
        <div class="msg-body">${escapeHtml(truncated)}</div></div>`);
    }
  }
  transcriptEl.innerHTML = html.join('') || '<div class="empty">No renderable events</div>';
  transcriptEl.scrollTop = 0;
}

async function openInVSCode() {
  if (!currentSession?.workspacePath) {
    toast('No workspace path recorded');
    return;
  }
  const res = await fetch('/api/open-workspace', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workspacePath: currentSession.workspacePath }),
  });
  if (!res.ok) toast('Failed: ' + (await res.text())); else toast('Opening in VS Code');
}

async function copyAsMarkdown() {
  if (!currentSession) return;
  const res = await fetch('/api/sessions/' + encodeURIComponent(currentSession.id) + '/export?format=md');
  const md = await res.text();
  await navigator.clipboard.writeText(md);
  toast('Markdown copied');
}

searchEl.addEventListener('input', debouncedSearch);
contentSearchEl.addEventListener('change', runSearch);
favOnlyEl.addEventListener('change', renderList);
refreshBtn.addEventListener('click', loadSessions);

async function postSimple(url, okMsg) {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      toast('Failed: ' + (e.error || r.status));
    } else {
      toast(okMsg);
    }
  } catch (err) {
    toast('Failed: ' + err.message);
  }
}
const newCliBtn = $('#new-cli');
const newVscodeBtn = $('#new-vscode');
if (newCliBtn) newCliBtn.addEventListener('click', () => postSimple('/api/new-cli', 'Started new Copilot CLI'));
if (newVscodeBtn) newVscodeBtn.addEventListener('click', () => postSimple('/api/new-vscode', 'Opened new VS Code window'));

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    searchEl.focus();
    searchEl.select();
  }
});

loadSessions();
