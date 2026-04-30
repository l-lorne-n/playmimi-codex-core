#!/usr/bin/env node

import { createServer } from 'node:http';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { URL } from 'node:url';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 8765;
const DEFAULT_ROOT = '/vercel/sandbox';
const MAX_READ_BYTES = 2 * 1024 * 1024;

function loadEnvFile(filePath) {
  if (!existsSync(filePath)) {
    return;
  }

  const raw = readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const equalsIndex = trimmed.indexOf('=');
    if (equalsIndex <= 0) {
      continue;
    }

    const key = trimmed.slice(0, equalsIndex).trim();
    let value = trimmed.slice(equalsIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(path.resolve(process.cwd(), '.env.local'));
loadEnvFile(path.resolve(process.cwd(), '.env'));

function parseArgs(argv) {
  const options = {
    sandboxName: process.env.VERCEL_SANDBOX_INSPECT_NAME?.trim()
      || process.env.VERCEL_SANDBOX_PROBE_NAME?.trim()
      || 'playmimi-persistent-probe',
    host: process.env.SANDBOX_INSPECT_HOST?.trim() || DEFAULT_HOST,
    port: Number.parseInt(process.env.SANDBOX_INSPECT_PORT || '', 10) || DEFAULT_PORT,
    root: process.env.SANDBOX_INSPECT_ROOT?.trim() || DEFAULT_ROOT,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];

    if ((arg === '--name' || arg === '-n') && next) {
      options.sandboxName = next;
      index += 1;
    } else if ((arg === '--port' || arg === '-p') && next) {
      options.port = Number.parseInt(next, 10);
      index += 1;
    } else if (arg === '--host' && next) {
      options.host = next;
      index += 1;
    } else if ((arg === '--root' || arg === '-r') && next) {
      options.root = next;
      index += 1;
    } else if (arg === '--help' || arg === '-h') {
      console.log(`Usage: node scripts/sandbox-inspector-server.mjs [options]

Options:
  --name, -n <name>   Vercel persistent sandbox name
  --root, -r <path>   Root path to browse inside the sandbox (default: /vercel/sandbox)
  --port, -p <port>   Local inspector port (default: 8765)
  --host <host>       Local bind host (default: 127.0.0.1)
`);
      process.exit(0);
    }
  }

  if (!options.sandboxName) {
    throw new Error('Sandbox name is required.');
  }
  if (!Number.isInteger(options.port) || options.port <= 0 || options.port > 65535) {
    throw new Error(`Invalid local port: ${options.port}`);
  }
  if (!options.root.startsWith('/')) {
    throw new Error(`Inspector root must be absolute: ${options.root}`);
  }

  return options;
}

function readEnv(...names) {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) {
      return value;
    }
  }
  return undefined;
}

function getAuthOptions() {
  const token = readEnv('VERCEL_TOKEN', 'SANDBOX_VERCEL_TOKEN');
  const teamId = readEnv('VERCEL_TEAM_ID', 'SANDBOX_VERCEL_TEAM_ID');
  const projectId = readEnv('VERCEL_PROJECT_ID', 'SANDBOX_VERCEL_PROJECT_ID');

  if (!token && !teamId && !projectId) {
    return {};
  }

  if (!token || !teamId || !projectId) {
    throw new Error(
      'Access-token auth requires VERCEL_TOKEN, VERCEL_TEAM_ID, and VERCEL_PROJECT_ID. ' +
      'OIDC auth only needs VERCEL_OIDC_TOKEN from `vercel env pull`.',
    );
  }

  return { token, teamId, projectId };
}

function ensureAuthConfigured() {
  if (readEnv('VERCEL_OIDC_TOKEN')) {
    return;
  }

  const auth = getAuthOptions();
  if (!auth.token) {
    throw new Error(
      'Missing Vercel Sandbox auth. Run `vercel env pull`, or set VERCEL_TOKEN, VERCEL_TEAM_ID, and VERCEL_PROJECT_ID.',
    );
  }
}

function normalizeSandboxPath(rootPath, requestedPath) {
  const candidate = requestedPath?.trim() || rootPath;
  const absolute = candidate.startsWith('/')
    ? path.posix.normalize(candidate)
    : path.posix.normalize(path.posix.join(rootPath, candidate));

  const normalizedRoot = path.posix.normalize(rootPath);
  if (absolute !== normalizedRoot && !absolute.startsWith(`${normalizedRoot}/`)) {
    throw new Error(`Path escapes inspector root: ${requestedPath}`);
  }

  return absolute;
}

function parentPath(rootPath, targetPath) {
  const normalizedRoot = path.posix.normalize(rootPath);
  if (targetPath === normalizedRoot) {
    return null;
  }
  const parent = path.posix.dirname(targetPath);
  return parent === targetPath ? null : parent;
}

async function commandText(command) {
  if (typeof command.stdout === 'function') {
    return command.stdout();
  }
  return command.output ?? '';
}

function parseFindLine(line) {
  const [name, type, size, modifiedAtRaw] = line.split('\t');
  if (!name || !type) {
    return null;
  }
  return {
    name,
    type: type === 'd' ? 'directory' : type === 'l' ? 'symlink' : 'file',
    size: Number.parseInt(size || '0', 10) || 0,
    modifiedAt: modifiedAtRaw ? new Date(Number.parseFloat(modifiedAtRaw) * 1000).toISOString() : null,
  };
}

async function listDirectory(sandbox, rootPath, requestedPath) {
  const targetPath = normalizeSandboxPath(rootPath, requestedPath);
  const result = await sandbox.runCommand('find', [
    targetPath,
    '-maxdepth',
    '1',
    '-mindepth',
    '1',
    '-printf',
    '%f\t%y\t%s\t%T@\n',
  ]);
  const output = await commandText(result);
  const entries = output
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .map(parseFindLine)
    .filter(Boolean)
    .map((entry) => ({
      ...entry,
      path: path.posix.join(targetPath, entry.name),
    }))
    .sort((left, right) => {
      if (left.type !== right.type) {
        return left.type === 'directory' ? -1 : 1;
      }
      return left.name.localeCompare(right.name);
    });

  return {
    path: targetPath,
    parent: parentPath(rootPath, targetPath),
    entries,
  };
}

async function tree(sandbox, rootPath, requestedPath, depth) {
  const targetPath = normalizeSandboxPath(rootPath, requestedPath);
  const maxDepth = Math.max(1, Math.min(Number.parseInt(String(depth || '3'), 10) || 3, 8));
  const result = await sandbox.runCommand('find', [
    targetPath,
    '-maxdepth',
    String(maxDepth),
    '-printf',
    '%p\t%y\t%s\t%T@\n',
  ]);
  const output = await commandText(result);
  const entries = output
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .map((line) => {
      const [entryPath, type, size, modifiedAtRaw] = line.split('\t');
      if (!entryPath || !type) return null;
      return {
        path: entryPath,
        name: entryPath === targetPath ? path.posix.basename(entryPath) || entryPath : path.posix.basename(entryPath),
        relativePath: path.posix.relative(targetPath, entryPath) || '.',
        type: type === 'd' ? 'directory' : type === 'l' ? 'symlink' : 'file',
        size: Number.parseInt(size || '0', 10) || 0,
        modifiedAt: modifiedAtRaw ? new Date(Number.parseFloat(modifiedAtRaw) * 1000).toISOString() : null,
      };
    })
    .filter(Boolean);

  return {
    path: targetPath,
    depth: maxDepth,
    entries,
  };
}

function isProbablyText(buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 8192));
  if (sample.includes(0)) {
    return false;
  }

  let suspicious = 0;
  for (const byte of sample) {
    if (byte < 7 || (byte > 13 && byte < 32)) {
      suspicious += 1;
    }
  }
  return suspicious / Math.max(sample.length, 1) < 0.02;
}

async function readFile(sandbox, rootPath, requestedPath) {
  const targetPath = normalizeSandboxPath(rootPath, requestedPath);
  const statResult = await sandbox.runCommand('stat', ['-c', '%F\t%s\t%Y', targetPath]);
  const statOutput = (await commandText(statResult)).trim();
  const [kind, sizeRaw, modifiedAtRaw] = statOutput.split('\t');
  const size = Number.parseInt(sizeRaw || '0', 10) || 0;

  if (!kind || kind.includes('directory')) {
    throw new Error(`Path is not a readable file: ${targetPath}`);
  }

  if (size > MAX_READ_BYTES) {
    return {
      path: targetPath,
      type: 'too-large',
      size,
      modifiedAt: modifiedAtRaw ? new Date(Number.parseInt(modifiedAtRaw, 10) * 1000).toISOString() : null,
      maxReadBytes: MAX_READ_BYTES,
      content: null,
    };
  }

  const buffer = await sandbox.readFileToBuffer({ path: targetPath });
  if (!buffer) {
    throw new Error(`File not found: ${targetPath}`);
  }

  if (!isProbablyText(buffer)) {
    return {
      path: targetPath,
      type: 'binary',
      size,
      modifiedAt: modifiedAtRaw ? new Date(Number.parseInt(modifiedAtRaw, 10) * 1000).toISOString() : null,
      content: null,
    };
  }

  return {
    path: targetPath,
    type: 'text',
    size,
    modifiedAt: modifiedAtRaw ? new Date(Number.parseInt(modifiedAtRaw, 10) * 1000).toISOString() : null,
    content: buffer.toString('utf8'),
  };
}

async function inspectOpenCodeDb(sandbox, rootPath, requestedPath, sessionId) {
  const defaultDbPath = '/vercel/sandbox/.mimo-agent/opencode/data/opencode/opencode.db';
  const dbPath = normalizeSandboxPath(rootPath, requestedPath || defaultDbPath);
  const script = String.raw`
import json
import sqlite3
import sys

db_path = sys.argv[1]
session_filter = sys.argv[2] or None

def parse_json(value):
    if value is None:
        return None
    try:
        return json.loads(value)
    except Exception:
        return value

def row_dict(row):
    return {key: row[key] for key in row.keys()}

con = sqlite3.connect('file:' + db_path + '?mode=ro', uri=True)
con.row_factory = sqlite3.Row

tables = []
for row in con.execute("select name from sqlite_master where type='table' order by name"):
    name = row[0]
    count = con.execute('select count(*) from "' + name.replace('"', '""') + '"').fetchone()[0]
    columns = [col[1] for col in con.execute('pragma table_info("' + name.replace('"', '""') + '")')]
    tables.append({"name": name, "count": count, "columns": columns})

sessions = []
if any(table["name"] == "session" for table in tables):
    for row in con.execute("select * from session order by time_created desc limit 80"):
        item = row_dict(row)
        item["permission"] = parse_json(item.get("permission"))
        sessions.append(item)

messages = []
parts_by_message = {}
if any(table["name"] == "message" for table in tables):
    if session_filter:
        rows = con.execute(
            "select * from message where session_id = ? order by time_created asc limit 80",
            (session_filter,),
        ).fetchall()
    else:
        rows = con.execute("select * from message order by time_created desc limit 80").fetchall()

    for row in rows:
        item = row_dict(row)
        item["data"] = parse_json(item.get("data"))
        messages.append(item)

if messages and any(table["name"] == "part" for table in tables):
    message_ids = [message["id"] for message in messages]
    placeholders = ",".join("?" for _ in message_ids)
    rows = con.execute(
        "select * from part where message_id in (" + placeholders + ") order by time_created asc",
        message_ids,
    ).fetchall()
    for row in rows:
        item = row_dict(row)
        item["data"] = parse_json(item.get("data"))
        parts_by_message.setdefault(item["message_id"], []).append(item)

con.close()

print(json.dumps({
    "path": db_path,
    "sessionFilter": session_filter,
    "tables": tables,
    "sessions": sessions,
    "messages": messages,
    "partsByMessage": parts_by_message,
}, ensure_ascii=False))
`;

  const command = await sandbox.runCommand('python3', [
    '-c',
    script,
    dbPath,
    sessionId?.trim() || '',
  ]);
  const output = await commandText(command);
  const trimmed = output.trim();
  if (!trimmed) {
    throw new Error('OpenCode DB query returned no output.');
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    throw new Error(`OpenCode DB query returned invalid JSON: ${trimmed.slice(0, 500)}`);
  }
}

function jsonResponse(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function htmlResponse(res, body) {
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function notFound(res) {
  jsonResponse(res, 404, { error: 'not_found' });
}

function clientHtml() {
  return String.raw`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Sandbox Inspector</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0b0d10;
      --panel: #12161c;
      --panel-2: #171c23;
      --border: #2a313b;
      --text: #eef2f7;
      --muted: #9aa6b2;
      --accent: #65d3ff;
      --danger: #ff7b72;
      --ok: #7ee787;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: var(--bg);
      color: var(--text);
      height: 100vh;
      overflow: hidden;
    }
    header {
      height: 54px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 0 18px;
      border-bottom: 1px solid var(--border);
      background: #0f1318;
    }
    header h1 {
      margin: 0;
      font-size: 16px;
      font-weight: 650;
    }
    header .meta {
      color: var(--muted);
      font-size: 12px;
      white-space: nowrap;
    }
    main {
      height: calc(100vh - 54px);
      min-height: 0;
      display: grid;
      grid-template-columns: 360px minmax(0, 1fr);
    }
    aside {
      border-right: 1px solid var(--border);
      background: var(--panel);
      min-width: 0;
      display: flex;
      flex-direction: column;
    }
    .toolbar {
      padding: 12px;
      border-bottom: 1px solid var(--border);
      display: grid;
      gap: 8px;
    }
    .path-row {
      display: flex;
      gap: 8px;
    }
    input {
      width: 100%;
      min-width: 0;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: #090c10;
      color: var(--text);
      padding: 8px 10px;
      font: inherit;
      font-size: 13px;
    }
    button {
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--panel-2);
      color: var(--text);
      padding: 8px 10px;
      font: inherit;
      font-size: 13px;
      cursor: pointer;
      white-space: nowrap;
    }
    button:hover { border-color: #46515e; }
    .quick {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .quick button {
      padding: 5px 8px;
      color: var(--muted);
      font-size: 12px;
    }
    .list {
      flex: 1;
      min-height: 0;
      overflow: auto;
      padding: 8px;
    }
    .entry {
      width: 100%;
      display: grid;
      grid-template-columns: 20px minmax(0, 1fr) auto;
      align-items: center;
      gap: 8px;
      padding: 7px 8px;
      border-radius: 6px;
      color: var(--text);
      cursor: pointer;
      user-select: none;
    }
    .entry:hover { background: #1b222b; }
    .entry.active { background: #193143; }
    .entry .name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace;
      font-size: 13px;
    }
    .entry .size {
      color: var(--muted);
      font-size: 11px;
    }
    .viewer {
      min-width: 0;
      min-height: 0;
      display: flex;
      flex-direction: column;
      background: #0b0d10;
    }
    .viewer-head {
      height: 46px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 0 14px;
      border-bottom: 1px solid var(--border);
      background: #0f1318;
    }
    .viewer-path {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace;
      font-size: 13px;
      color: var(--muted);
    }
    .viewer-body {
      flex: 1;
      min-height: 0;
      overflow: auto;
      overscroll-behavior: contain;
    }
    pre {
      margin: 0;
      padding: 16px;
      color: #d7dee8;
      font-size: 12.5px;
      line-height: 1.55;
      tab-size: 2;
      white-space: pre;
      font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace;
    }
    .empty, .error {
      padding: 24px;
      color: var(--muted);
    }
    .error { color: var(--danger); }
    .status {
      color: var(--muted);
      font-size: 12px;
      padding: 8px 12px;
      border-top: 1px solid var(--border);
    }
    .badge {
      color: var(--ok);
      font-weight: 650;
    }
  </style>
</head>
<body>
  <header>
    <h1>Sandbox Inspector</h1>
    <div class="meta" id="meta">loading...</div>
  </header>
  <main>
    <aside>
      <div class="toolbar">
        <div class="path-row">
          <input id="pathInput" spellcheck="false" />
          <button id="goButton">Go</button>
          <button id="upButton">Up</button>
        </div>
        <div class="quick">
          <button data-path="/vercel/sandbox">root</button>
          <button data-path="/vercel/sandbox/.mimo-agent">.mimo-agent</button>
          <button data-path="/vercel/sandbox/.opencode">.opencode</button>
          <button data-path="/vercel/sandbox/.codex">.codex</button>
          <button data-path="/vercel/sandbox/playmimi">playmimi</button>
          <button data-path="/vercel/sandbox/playmimi/projects">projects</button>
          <button id="opencodeDbButton">OpenCode DB</button>
        </div>
      </div>
      <div class="list" id="list"></div>
      <div class="status" id="status">ready</div>
    </aside>
    <section class="viewer">
      <div class="viewer-head">
        <div class="viewer-path" id="viewerPath">No file selected</div>
        <button id="treeButton">Tree</button>
      </div>
      <div class="viewer-body" id="viewer"><div class="empty">Select a file or directory.</div></div>
    </section>
  </main>
  <script>
    const state = { cwd: '/vercel/sandbox', selected: null };
    const listEl = document.getElementById('list');
    const viewerEl = document.getElementById('viewer');
    const pathInput = document.getElementById('pathInput');
    const statusEl = document.getElementById('status');
    const viewerPathEl = document.getElementById('viewerPath');

    function setStatus(text) {
      statusEl.textContent = text;
    }

    function escapeHtml(value) {
      return String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
    }

    function formatSize(size) {
      if (!Number.isFinite(size)) return '';
      if (size < 1024) return size + ' B';
      if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB';
      return (size / 1024 / 1024).toFixed(1) + ' MB';
    }

    async function fetchJson(url) {
      const response = await fetch(url, { cache: 'no-store' });
      const json = await response.json();
      if (!response.ok) {
        throw new Error(json.error || 'Request failed');
      }
      return json;
    }

    async function loadMeta() {
      const meta = await fetchJson('/api/meta');
      document.getElementById('meta').innerHTML =
        '<span class="badge">' + escapeHtml(meta.status) + '</span>' +
        ' · ' + escapeHtml(meta.name) +
        ' · root ' + escapeHtml(meta.root);
      state.cwd = meta.root;
      pathInput.value = state.cwd;
    }

    async function openDirectory(targetPath) {
      setStatus('loading directory...');
      const data = await fetchJson('/api/list?path=' + encodeURIComponent(targetPath));
      state.cwd = data.path;
      pathInput.value = data.path;
      viewerPathEl.textContent = data.path;
      viewerEl.innerHTML = '<div class="empty">Select a file. Use Tree for a recursive structure view.</div>';

      const parent = data.parent;
      const entries = [];
      if (parent) {
        entries.push('<div class="entry" data-type="directory" data-path="' + escapeHtml(parent) + '"><span>↩</span><span class="name">..</span><span class="size"></span></div>');
      }
      for (const entry of data.entries) {
        const icon = entry.type === 'directory' ? '▸' : entry.type === 'symlink' ? '↪' : '·';
        entries.push(
          '<div class="entry" data-type="' + escapeHtml(entry.type) + '" data-path="' + escapeHtml(entry.path) + '">' +
          '<span>' + icon + '</span>' +
          '<span class="name">' + escapeHtml(entry.name) + '</span>' +
          '<span class="size">' + (entry.type === 'directory' ? '' : escapeHtml(formatSize(entry.size))) + '</span>' +
          '</div>'
        );
      }
      listEl.innerHTML = entries.join('') || '<div class="empty">Empty directory.</div>';
      setStatus(data.entries.length + ' entries');
    }

    async function openFile(targetPath) {
      setStatus('loading file...');
      state.selected = targetPath;
      viewerPathEl.textContent = targetPath;
      const data = await fetchJson('/api/read?path=' + encodeURIComponent(targetPath));
      if (data.type === 'text') {
        viewerEl.innerHTML = '<pre>' + escapeHtml(data.content) + '</pre>';
      } else if (data.type === 'too-large') {
        viewerEl.innerHTML = '<div class="empty">File is too large to preview: ' + escapeHtml(formatSize(data.size)) + '</div>';
      } else {
        viewerEl.innerHTML = '<div class="empty">Binary file preview is not shown. Size: ' + escapeHtml(formatSize(data.size)) + '</div>';
      }
      setStatus(data.type + ' · ' + formatSize(data.size));
    }

    async function showTree() {
      setStatus('building tree...');
      const data = await fetchJson('/api/tree?path=' + encodeURIComponent(state.cwd) + '&depth=4');
      viewerPathEl.textContent = data.path + ' tree';
      const lines = data.entries.map((entry) => {
        const depth = entry.relativePath === '.' ? 0 : entry.relativePath.split('/').length - 1;
        const prefix = '  '.repeat(depth);
        const suffix = entry.type === 'directory' ? '/' : '  ' + formatSize(entry.size);
        return prefix + entry.name + suffix;
      });
      viewerEl.innerHTML = '<pre>' + escapeHtml(lines.join('\n')) + '</pre>';
      setStatus(data.entries.length + ' tree entries');
    }

    function summarizePart(part) {
      const data = part.data || {};
      if (data.type === 'text' || data.type === 'reasoning') {
        return '[' + data.type + '] ' + (data.text || '').slice(0, 500);
      }
      if (data.type === 'tool') {
        const state = data.state || {};
        return '[tool:' + (data.tool || 'unknown') + '] ' + JSON.stringify(state.input || {}).slice(0, 260);
      }
      return '[' + (data.type || 'part') + '] ' + JSON.stringify(data).slice(0, 260);
    }

    function renderOpenCodeDb(data) {
      const sessionRows = data.sessions.map((session) => (
        '<tr>' +
        '<td><button class="db-session" data-session-id="' + escapeHtml(session.id) + '">' + escapeHtml(session.id) + '</button></td>' +
        '<td>' + escapeHtml(session.title || '') + '</td>' +
        '<td>' + escapeHtml(session.slug || '') + '</td>' +
        '<td>' + escapeHtml(session.directory || '') + '</td>' +
        '</tr>'
      )).join('');

      const messageRows = data.messages.map((message) => {
        const parts = data.partsByMessage[message.id] || [];
        const messageData = message.data || {};
        return '<section style="border-top:1px solid var(--border);padding:12px 16px">' +
          '<div style="color:var(--muted);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px">' +
          escapeHtml(message.session_id) + ' / ' + escapeHtml(message.id) +
          '</div>' +
          '<div style="margin:6px 0 8px;font-weight:650">' + escapeHtml(messageData.role || 'message') + '</div>' +
          '<pre style="padding:0;white-space:pre-wrap">' + escapeHtml(parts.map(summarizePart).join('\n\n') || JSON.stringify(messageData, null, 2)) + '</pre>' +
          '</section>';
      }).join('');

      viewerPathEl.textContent = data.path + (data.sessionFilter ? ' :: ' + data.sessionFilter : '');
      viewerEl.innerHTML =
        '<div style="padding:16px">' +
        '<div style="margin-bottom:12px;color:var(--muted)">Tables: ' +
        escapeHtml(data.tables.map((table) => table.name + '(' + table.count + ')').join(', ')) +
        '</div>' +
        '<table style="width:100%;border-collapse:collapse;font-size:12px">' +
        '<thead><tr style="text-align:left;color:var(--muted)"><th>session</th><th>title</th><th>slug</th><th>directory</th></tr></thead>' +
        '<tbody>' + sessionRows + '</tbody></table></div>' +
        messageRows;
    }

    async function showOpenCodeDb(sessionId) {
      setStatus('querying opencode db...');
      const params = new URLSearchParams();
      if (sessionId) {
        params.set('sessionId', sessionId);
      }
      const data = await fetchJson('/api/opencode-db' + (params.toString() ? '?' + params.toString() : ''));
      renderOpenCodeDb(data);
      setStatus(data.messages.length + ' messages, ' + data.sessions.length + ' sessions');
    }

    listEl.addEventListener('click', (event) => {
      const entry = event.target.closest('.entry');
      if (!entry) return;
      const targetPath = entry.dataset.path;
      const type = entry.dataset.type;
      if (type === 'directory') {
        openDirectory(targetPath).catch(showError);
      } else {
        openFile(targetPath).catch(showError);
      }
    });

    function showError(error) {
      const message = error instanceof Error ? error.message : String(error);
      viewerEl.innerHTML = '<div class="error">' + escapeHtml(message) + '</div>';
      setStatus('error');
    }

    document.getElementById('goButton').addEventListener('click', () => {
      openDirectory(pathInput.value).catch(showError);
    });
    document.getElementById('upButton').addEventListener('click', () => {
      const parts = state.cwd.split('/').filter(Boolean);
      parts.pop();
      openDirectory('/' + parts.join('/')).catch(showError);
    });
    document.getElementById('treeButton').addEventListener('click', () => {
      showTree().catch(showError);
    });
    document.getElementById('opencodeDbButton').addEventListener('click', () => {
      showOpenCodeDb().catch(showError);
    });
    viewerEl.addEventListener('click', (event) => {
      const button = event.target.closest('.db-session');
      if (!button) return;
      showOpenCodeDb(button.dataset.sessionId).catch(showError);
    });
    pathInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        openDirectory(pathInput.value).catch(showError);
      }
    });
    document.querySelectorAll('[data-path]').forEach((button) => {
      button.addEventListener('click', () => {
        openDirectory(button.dataset.path).catch(showError);
      });
    });

    loadMeta()
      .then(() => openDirectory(state.cwd))
      .catch(showError);
  </script>
</body>
</html>`;
}

async function createApp(options) {
  ensureAuthConfigured();
  const { Sandbox } = await import('@vercel/sandbox');
  const authOptions = getAuthOptions();
  const sandbox = await Sandbox.get({
    name: options.sandboxName,
    ...authOptions,
  });

  return async function handleRequest(req, res) {
    try {
      const url = new URL(req.url || '/', `http://${options.host}:${options.port}`);

      if (req.method === 'POST' && url.pathname === '/api/shutdown') {
        jsonResponse(res, 200, { ok: true });
        setTimeout(() => process.exit(0), 50);
        return;
      }

      if (req.method !== 'GET') {
        jsonResponse(res, 405, { error: 'method_not_allowed' });
        return;
      }

      if (url.pathname === '/') {
        htmlResponse(res, clientHtml());
        return;
      }

      if (url.pathname === '/api/meta') {
        const sessions = await sandbox.listSessions({ limit: 5, sortOrder: 'desc' }).catch(() => null);
        const snapshots = await sandbox.listSnapshots({ limit: 5, sortOrder: 'desc' }).catch(() => null);
        jsonResponse(res, 200, {
          name: sandbox.name,
          status: sandbox.status,
          persistent: sandbox.persistent,
          runtime: sandbox.runtime,
          root: options.root,
          currentSnapshotId: sandbox.currentSnapshotId ?? null,
          sessions: sessions?.sessions ?? [],
          snapshots: snapshots?.snapshots ?? [],
        });
        return;
      }

      if (url.pathname === '/api/list') {
        jsonResponse(res, 200, await listDirectory(sandbox, options.root, url.searchParams.get('path')));
        return;
      }

      if (url.pathname === '/api/tree') {
        jsonResponse(res, 200, await tree(
          sandbox,
          options.root,
          url.searchParams.get('path'),
          url.searchParams.get('depth'),
        ));
        return;
      }

      if (url.pathname === '/api/read') {
        jsonResponse(res, 200, await readFile(sandbox, options.root, url.searchParams.get('path')));
        return;
      }

      if (url.pathname === '/api/opencode-db') {
        jsonResponse(res, 200, await inspectOpenCodeDb(
          sandbox,
          options.root,
          url.searchParams.get('path'),
          url.searchParams.get('sessionId'),
        ));
        return;
      }

      notFound(res);
    } catch (error) {
      jsonResponse(res, 500, {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const app = await createApp(options);
  const server = createServer(app);

  server.listen(options.port, options.host, () => {
    writeFileSync(path.resolve(process.cwd(), 'sandbox-inspector.pid'), `${process.pid}\n`);
    console.log(`Sandbox inspector running at http://${options.host}:${options.port}`);
    console.log(`Sandbox: ${options.sandboxName}`);
    console.log(`Root: ${options.root}`);
  });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
