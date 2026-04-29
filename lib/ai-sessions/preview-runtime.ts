import { createHash } from 'node:crypto';

import {
  getSandboxHistoryPreviewPortBase,
  getSandboxLivePreviewPortBase,
  getSandboxProvider,
  getSandboxProviderName,
  getSandboxRuntimeRoot,
  getVercelSandboxPorts,
  getSandboxWorkspaceFilePath,
  type SandboxHistoricalPreviewWorkspace,
  type SandboxRuntimeWorkspace,
  type SandboxWorkspace,
} from '@/lib/sandbox';
import type { SandboxCommandResult, SandboxProvider } from '@/lib/sandbox/types';
import type { AiSessionPreviewResult, AiSessionPreviewTarget, AiSessionRecord } from '@/lib/ai-sessions/types';
import { materializeDurableProjectWorkspace } from '@/lib/ai-sessions/workspace';

const PREVIEW_RUNTIME_DIR = '.playmimi-preview';
const PREVIEW_SUPERVISOR_SCRIPT = `${PREVIEW_RUNTIME_DIR}/supervisor.mjs`;
const PREVIEW_SUPERVISOR_CONFIG = `${PREVIEW_RUNTIME_DIR}/config.json`;
const PREVIEW_SUPERVISOR_LOG = `${PREVIEW_RUNTIME_DIR}/supervisor.out`;
const PREVIEW_SERVER_LOG = `${PREVIEW_RUNTIME_DIR}/server.out`;
const PREVIEW_RUNTIME_STATE = `${PREVIEW_RUNTIME_DIR}/state.json`;
const PREVIEW_VITE_CONFIG = `${PREVIEW_RUNTIME_DIR}/vite.preview.config.mjs`;
const PREVIEW_SUPERVISOR_RUNTIME_VERSION = 3;

type PreviewBootStrategy = AiSessionPreviewResult['runtime']['strategy'];

type PreviewRuntimeState = {
  manifestHash: string | null;
  installedAt: string;
  installReason: string;
  packageManager: string | null;
};

type PreviewSupervisorHealth = {
  ok: boolean;
  status: 'starting' | 'ready' | 'failed';
  childPid: number | null;
  childRunning: boolean;
  targetPort: number;
  supervisorPort: number;
  cwd: string;
  command: string[];
  startedAt: string | null;
  error: string | null;
  logPath: string;
  env: Record<string, string> | null;
  runtimeVersion: number | null;
  probePath: string | null;
  probeStatus: number | null;
};

export type PreviewSupervisorReuseDecision = 'reuse-ready' | 'fail-startup' | 'restart';

type PreviewBootSpec = {
  strategy: PreviewBootStrategy;
  command: string;
  args: string[];
  env?: Record<string, string>;
  manifestHash: string | null;
  packageManager: string | null;
  installCommand: string | null;
  installReason: string;
  viteConfigPath?: string | null;
};

const previewStartupPromises = new Map<string, Promise<AiSessionPreviewResult>>();

const LOW_RESOURCE_VITE_ENV: Record<string, string> = {
  GOMAXPROCS: '1',
  UV_THREADPOOL_SIZE: '1',
};

export class PreviewRuntimeError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'preview_invalid_historical_version'
      | 'preview_manifest_invalid'
      | 'preview_entrypoint_missing'
      | 'preview_dependency_install_failed'
      | 'preview_supervisor_start_failed'
      | 'preview_healthcheck_failed',
  ) {
    super(message);
    this.name = 'PreviewRuntimeError';
  }
}

function quoteForShell(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

function hashToOffset(seed: string, modulo = 1000): number {
  let hash = 0;
  for (const char of seed) {
    hash = (hash * 31 + char.charCodeAt(0)) % modulo;
  }
  return hash;
}

function pickVercelPreviewPort(seed: string, ports: number[]): number {
  if (ports.length === 0) {
    return 3000;
  }

  return ports[hashToOffset(seed, ports.length)];
}

export function getAiSessionLivePreviewPort(sessionId: string): number {
  if (getSandboxProviderName() === 'vercel-sandbox') {
    return pickVercelPreviewPort(sessionId, getVercelSandboxPorts().slice(0, 1));
  }

  return getSandboxLivePreviewPortBase() + hashToOffset(sessionId);
}

function getHistoricalPreviewPortSeed(sessionId: string, projectVersion: number): string {
  return `${sessionId}:history:v${projectVersion}`;
}

export function getAiSessionHistoricalPreviewPort(sessionId: string, projectVersion: number): number {
  if (getSandboxProviderName() === 'vercel-sandbox') {
    const exposedPorts = getVercelSandboxPorts();
    const historyPorts = exposedPorts.length > 1 ? exposedPorts.slice(1) : exposedPorts;
    return pickVercelPreviewPort(getHistoricalPreviewPortSeed(sessionId, projectVersion), historyPorts);
  }

  return getSandboxHistoryPreviewPortBase() + hashToOffset(getHistoricalPreviewPortSeed(sessionId, projectVersion));
}

export function getPreviewSupervisorPort(
  sessionId: string,
  target: AiSessionPreviewTarget,
  requestedVersion: number | null,
): number {
  if (target === 'history' && requestedVersion !== null) {
    return 6200 + hashToOffset(getHistoricalPreviewPortSeed(sessionId, requestedVersion));
  }

  return 5200 + hashToOffset(sessionId);
}

function getLiveWorkspace(session: AiSessionRecord): SandboxWorkspace {
  return {
    projectId: session.projectId,
    sessionId: session.id,
    workspaceVersion: session.activeWorkspaceVersion,
  };
}

function getHistoricalWorkspace(session: AiSessionRecord, projectVersion: number): SandboxHistoricalPreviewWorkspace {
  return {
    projectId: session.projectId,
    sessionId: session.id,
    projectVersion,
  };
}

async function runShell(
  provider: SandboxProvider,
  workspace: SandboxRuntimeWorkspace,
  script: string,
): Promise<SandboxCommandResult> {
  return provider.execCommand(workspace, {
    command: 'sh',
    args: ['-lc', script],
  });
}

function releasePortScript(port: number): string {
  return String.raw`PORT=${port}; `
    + String.raw`(fuser -k -n tcp "$PORT" 2>/dev/null || true); `
    + String.raw`if command -v lsof >/dev/null 2>&1; then lsof -ti:"$PORT" 2>/dev/null | xargs -r kill -9 2>/dev/null || true; fi; `
    + String.raw`HEX=$(printf '%04X' "$PORT"); `
    + String.raw`INODES=$(awk -v p=":$HEX" '$2 ~ p"$" {print $10}' /proc/net/tcp /proc/net/tcp6 2>/dev/null | sort -u); `
    + String.raw`for inode in $INODES; do `
    + String.raw`for fd in /proc/[0-9]*/fd/*; do `
    + String.raw`link=$(readlink "$fd" 2>/dev/null || true); `
    + String.raw`if [ "$link" = "socket:[$inode]" ]; then pid=\${fd#/proc/}; pid=\${pid%%/*}; kill -9 "$pid" 2>/dev/null || true; fi; `
    + String.raw`done; `
    + String.raw`done; `
    + String.raw`true`;
}

async function pathExists(
  provider: SandboxProvider,
  workspace: SandboxRuntimeWorkspace,
  relativePath: string,
): Promise<boolean> {
  const result = await runShell(provider, workspace, `test -e ${quoteForShell(relativePath)}`);
  return result.status === 'completed' && (result.exitCode ?? 0) === 0;
}

async function readOptionalFile(
  provider: SandboxProvider,
  workspace: SandboxRuntimeWorkspace,
  relativePath: string,
): Promise<string | null> {
  try {
    return await provider.readFile(workspace, relativePath);
  } catch {
    return null;
  }
}

async function readPreviewRuntimeState(
  provider: SandboxProvider,
  workspace: SandboxRuntimeWorkspace,
): Promise<PreviewRuntimeState | null> {
  const raw = await readOptionalFile(provider, workspace, PREVIEW_RUNTIME_STATE);
  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw) as PreviewRuntimeState;
  } catch {
    return null;
  }
}

async function writePreviewRuntimeState(
  provider: SandboxProvider,
  workspace: SandboxRuntimeWorkspace,
  state: PreviewRuntimeState,
): Promise<void> {
  await provider.writeFile(workspace, PREVIEW_RUNTIME_STATE, JSON.stringify(state, null, 2));
}

async function detectPackageManager(
  provider: SandboxProvider,
  workspace: SandboxRuntimeWorkspace,
): Promise<{ name: string | null; installCommand: string | null; lockfiles: string[] }> {
  const lockfiles = [
    'pnpm-lock.yaml',
    'package-lock.json',
    'yarn.lock',
    'bun.lock',
    'bun.lockb',
  ];

  const present: string[] = [];
  for (const lockfile of lockfiles) {
    if (await pathExists(provider, workspace, lockfile)) {
      present.push(lockfile);
    }
  }

  if (present.includes('pnpm-lock.yaml')) {
    return { name: 'pnpm', installCommand: 'pnpm install --frozen-lockfile', lockfiles: present };
  }
  if (present.includes('package-lock.json')) {
    return { name: 'npm', installCommand: 'npm ci', lockfiles: present };
  }
  if (present.includes('yarn.lock')) {
    return { name: 'yarn', installCommand: 'yarn install --frozen-lockfile', lockfiles: present };
  }
  if (present.includes('bun.lock') || present.includes('bun.lockb')) {
    return { name: 'bun', installCommand: 'bun install --frozen-lockfile', lockfiles: present };
  }

  return { name: 'npm', installCommand: 'npm install', lockfiles: present };
}

async function buildManifestHash(
  provider: SandboxProvider,
  workspace: SandboxRuntimeWorkspace,
  lockfiles: string[],
): Promise<string | null> {
  const files = ['package.json', ...lockfiles];
  const parts: string[] = [];

  for (const filePath of files) {
    const content = await readOptionalFile(provider, workspace, filePath);
    if (content !== null) {
      parts.push(`${filePath}:${content}`);
    }
  }

  if (parts.length === 0) {
    return null;
  }

  return createHash('sha256').update(parts.join('\n\n')).digest('hex');
}

function parsePackageJson(raw: string | null): Record<string, unknown> | null {
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    throw new PreviewRuntimeError('package.json is not valid JSON.', 'preview_manifest_invalid');
  }
}

function hasDependency(packageJson: Record<string, unknown> | null, name: string): boolean {
  const deps = packageJson?.dependencies;
  const devDeps = packageJson?.devDependencies;
  return Boolean(
    (typeof deps === 'object' && deps !== null && name in deps)
    || (typeof devDeps === 'object' && devDeps !== null && name in devDeps),
  );
}

function getDevScriptPreviewEnv(devScript: string): Record<string, string> | undefined {
  return /\bvite\b/i.test(devScript) ? LOW_RESOURCE_VITE_ENV : undefined;
}

function isViteDevScript(devScript: string): boolean {
  return /\bvite\b/i.test(devScript);
}

function getPreviewAllowedHost(previewUrl: string): string | null {
  try {
    const hostname = new URL(previewUrl).hostname.trim();
    return hostname || null;
  } catch {
    return null;
  }
}

function withPreviewPublicHostEnv(
  bootSpec: PreviewBootSpec,
  previewUrl: string,
): PreviewBootSpec {
  const allowedHost = getPreviewAllowedHost(previewUrl);
  if (!allowedHost) {
    return bootSpec;
  }

  const isViteBoot = bootSpec.strategy === 'vite-dev'
    || (bootSpec.strategy === 'package-dev' && bootSpec.env !== undefined);
  if (!isViteBoot) {
    return bootSpec;
  }

  return {
    ...bootSpec,
    env: {
      ...(bootSpec.env ?? {}),
      __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: allowedHost,
    },
  };
}

async function findViteConfigPath(
  provider: SandboxProvider,
  workspace: SandboxRuntimeWorkspace,
): Promise<string | null> {
  const candidates = [
    'vite.config.ts',
    'vite.config.js',
    'vite.config.mjs',
    'vite.config.mts',
    'vite.config.cts',
  ];

  for (const candidate of candidates) {
    if (await pathExists(provider, workspace, candidate)) {
      return candidate;
    }
  }

  return null;
}

function buildVitePreviewConfig(input: {
  allowedHost: string;
  userConfigPath: string | null | undefined;
}): string {
  const allowedHost = JSON.stringify(input.allowedHost);
  const userConfigImportPath = input.userConfigPath
    ? JSON.stringify(`../${input.userConfigPath}`)
    : null;

  if (!userConfigImportPath) {
    return [
      "import { defineConfig } from 'vite';",
      '',
      'export default defineConfig({',
      `  server: { allowedHosts: [${allowedHost}] },`,
      `  preview: { allowedHosts: [${allowedHost}] },`,
      '});',
      '',
    ].join('\n');
  }

  return [
    "import { defineConfig, mergeConfig } from 'vite';",
    `import userConfig from ${userConfigImportPath};`,
    '',
    'export default defineConfig(async (env) => {',
    "  const resolved = typeof userConfig === 'function' ? await userConfig(env) : (userConfig ?? {});",
    '  return mergeConfig(resolved, {',
    `    server: { allowedHosts: [${allowedHost}] },`,
    `    preview: { allowedHosts: [${allowedHost}] },`,
    '  });',
    '});',
    '',
  ].join('\n');
}

async function applyVitePreviewPublicHostConfig(input: {
  provider: SandboxProvider;
  workspace: SandboxRuntimeWorkspace;
  bootSpec: PreviewBootSpec;
  previewUrl: string;
}): Promise<PreviewBootSpec> {
  const allowedHost = getPreviewAllowedHost(input.previewUrl);
  if (!allowedHost) {
    return input.bootSpec;
  }

  const isViteBoot = input.bootSpec.strategy === 'vite-dev'
    || (input.bootSpec.strategy === 'package-dev' && input.bootSpec.env !== undefined);
  if (!isViteBoot) {
    return input.bootSpec;
  }

  await input.provider.writeFile(
    input.workspace,
    PREVIEW_VITE_CONFIG,
    buildVitePreviewConfig({
      allowedHost,
      userConfigPath: input.bootSpec.viteConfigPath,
    }),
  );

  return {
    ...withPreviewPublicHostEnv(input.bootSpec, input.previewUrl),
    args: [
      ...input.bootSpec.args,
      '--config',
      PREVIEW_VITE_CONFIG,
    ],
  };
}

async function buildBootSpec(
  provider: SandboxProvider,
  workspace: SandboxRuntimeWorkspace,
  previewPort: number,
): Promise<PreviewBootSpec> {
  const packageJsonRaw = await readOptionalFile(provider, workspace, 'package.json');
  const packageJson = parsePackageJson(packageJsonRaw);
  const packageManager = await detectPackageManager(provider, workspace);
  const manifestHash = await buildManifestHash(provider, workspace, packageManager.lockfiles);
  const scripts = typeof packageJson?.scripts === 'object' && packageJson.scripts !== null
    ? packageJson.scripts as Record<string, unknown>
    : null;
  const devScript = typeof scripts?.dev === 'string' ? scripts.dev.trim() : '';
  const viteConfigPath = await findViteConfigPath(provider, workspace);

  if (devScript) {
    return {
      strategy: 'package-dev',
      command: packageManager.name ?? 'npm',
      args: ['run', 'dev', '--', '--host', '0.0.0.0', '--port', String(previewPort)],
      env: getDevScriptPreviewEnv(devScript),
      manifestHash,
      packageManager: packageManager.name,
      installCommand: packageManager.installCommand,
      installReason: manifestHash ? 'manifest-present' : 'manifest-missing',
      viteConfigPath: isViteDevScript(devScript) ? viteConfigPath : null,
    };
  }

  const hasNextConfig = await pathExists(provider, workspace, 'next.config.js')
    || await pathExists(provider, workspace, 'next.config.mjs')
    || await pathExists(provider, workspace, 'next.config.ts');
  if (hasDependency(packageJson, 'next') || hasNextConfig) {
    return {
      strategy: 'next-dev',
      command: 'npx',
      args: ['next', 'dev', '--hostname', '0.0.0.0', '--port', String(previewPort)],
      manifestHash,
      packageManager: packageManager.name,
      installCommand: packageManager.installCommand,
      installReason: manifestHash ? 'manifest-present' : 'manifest-missing',
    };
  }

  if (hasDependency(packageJson, 'vite') || viteConfigPath) {
    return {
      strategy: 'vite-dev',
      command: 'npx',
      args: ['vite', '--host', '0.0.0.0', '--port', String(previewPort)],
      env: LOW_RESOURCE_VITE_ENV,
      manifestHash,
      packageManager: packageManager.name,
      installCommand: packageManager.installCommand,
      installReason: manifestHash ? 'manifest-present' : 'manifest-missing',
      viteConfigPath,
    };
  }

  if (await pathExists(provider, workspace, 'index.html')) {
    return {
      strategy: 'static-http-server',
      command: 'npx',
      args: ['http-server', '.', '-a', '0.0.0.0', '-p', String(previewPort), '-c-1'],
      manifestHash,
      packageManager: packageManager.name,
      installCommand: packageManager.installCommand,
      installReason: manifestHash ? 'manifest-present' : 'static-project-no-manifest',
    };
  }

  throw new PreviewRuntimeError(
    'No preview entrypoint was found. Expected package.json scripts.dev, Next.js/Vite config, or index.html.',
    'preview_entrypoint_missing',
  );
}

function shouldReinstallDependencies(previousState: PreviewRuntimeState | null, bootSpec: PreviewBootSpec, hasNodeModules: boolean): {
  install: boolean;
  reason: string;
} {
  if (!bootSpec.installCommand || !bootSpec.manifestHash) {
    return { install: false, reason: 'no-manifest' };
  }

  if (!hasNodeModules) {
    return { install: true, reason: 'node_modules-missing' };
  }

  if (!previousState || previousState.manifestHash !== bootSpec.manifestHash) {
    return { install: true, reason: 'manifest-changed' };
  }

  return { install: false, reason: 'manifest-unchanged' };
}

async function ensureDependencies(
  provider: SandboxProvider,
  workspace: SandboxRuntimeWorkspace,
  bootSpec: PreviewBootSpec,
): Promise<{ installStatus: 'skipped' | 'ran'; installReason: string }> {
  const previousState = await readPreviewRuntimeState(provider, workspace);
  const hasNodeModules = await pathExists(provider, workspace, 'node_modules');
  const decision = shouldReinstallDependencies(previousState, bootSpec, hasNodeModules);

  if (!decision.install || !bootSpec.installCommand) {
    return { installStatus: 'skipped', installReason: decision.reason };
  }

  const result = await runShell(provider, workspace, bootSpec.installCommand);
  if (result.status !== 'completed' || (result.exitCode ?? 0) !== 0) {
    throw new PreviewRuntimeError(
      `Dependency install failed for preview runtime: ${result.output || bootSpec.installCommand}`,
      'preview_dependency_install_failed',
    );
  }

  await writePreviewRuntimeState(provider, workspace, {
    manifestHash: bootSpec.manifestHash,
    installedAt: new Date().toISOString(),
    installReason: decision.reason,
    packageManager: bootSpec.packageManager,
  });

  return { installStatus: 'ran', installReason: decision.reason };
}

async function tryReuseDependenciesFromWorkspace(input: {
  provider: SandboxProvider;
  sourceWorkspace: SandboxRuntimeWorkspace;
  targetWorkspace: SandboxRuntimeWorkspace;
  targetBootSpec: PreviewBootSpec;
}): Promise<boolean> {
  const { provider, sourceWorkspace, targetWorkspace, targetBootSpec } = input;
  if (!targetBootSpec.manifestHash || !targetBootSpec.packageManager) {
    return false;
  }

  const sourcePackageManager = await detectPackageManager(provider, sourceWorkspace);
  const sourceManifestHash = await buildManifestHash(provider, sourceWorkspace, sourcePackageManager.lockfiles);
  if (sourceManifestHash !== targetBootSpec.manifestHash) {
    return false;
  }

  const sourceRoot = getSandboxRuntimeRoot(sourceWorkspace);
  const hasSourceNodeModules = await pathExists(provider, sourceWorkspace, 'node_modules');
  if (!hasSourceNodeModules) {
    return false;
  }

  const linkResult = await runShell(
    provider,
    targetWorkspace,
    `rm -rf node_modules && ln -s ${quoteForShell(`${sourceRoot}/node_modules`)} node_modules`,
  );
  if (linkResult.status !== 'completed' || (linkResult.exitCode ?? 0) !== 0) {
    return false;
  }

  await writePreviewRuntimeState(provider, targetWorkspace, {
    manifestHash: targetBootSpec.manifestHash,
    installedAt: new Date().toISOString(),
    installReason: 'linked-from-live-workspace',
    packageManager: targetBootSpec.packageManager,
  });

  return true;
}

function buildSupervisorScript(): string {
  return String.raw`
import { createServer } from 'node:http';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import net from 'node:net';

const configPath = process.argv[2];
const config = JSON.parse(await readFile(configPath, 'utf8'));
await mkdir(dirname(config.logPath), { recursive: true });
const childEnv = {
  ...process.env,
  ...(config.env && typeof config.env === 'object' ? config.env : {}),
};

let child = null;
const state = {
  status: 'starting',
  startedAt: new Date().toISOString(),
  childPid: null,
  error: null,
  probePath: null,
  probeStatus: null,
};

async function writeLog(chunk) {
  const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk ?? '');
  await appendFile(config.logPath, text);
}

function markFailed(message) {
  state.status = 'failed';
  state.error = message;
}

function isPidRunning(pid) {
  if (!pid) {
    return false;
  }

  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function probeHttp(pathname) {
  return new Promise((resolve) => {
    const req = globalThis.fetch('http://127.0.0.1:' + config.targetPort + pathname, {
      redirect: 'manual',
      signal: AbortSignal.timeout(1500),
    }).then((response) => {
      resolve({
        ready: response.status >= 200 && response.status < 400,
        status: response.status,
        path: pathname,
      });
    }).catch(() => {
      resolve({
        ready: false,
        status: null,
        path: pathname,
      });
    });

    void req;
  });
}

async function inspectTarget() {
  const childRunning = isPidRunning(state.childPid);
  const probes = [
    await probeHttp('/'),
    await probeHttp('/index.html'),
    await probeHttp('/health'),
  ];
  const successfulProbe = probes.find((probe) => probe.ready) ?? null;
  const portOpen = await isPortOpen(config.targetPort);

  state.probePath = successfulProbe?.path ?? probes.find((probe) => probe.status !== null)?.path ?? null;
  state.probeStatus = successfulProbe?.status ?? probes.find((probe) => probe.status !== null)?.status ?? null;

  if (successfulProbe && childRunning) {
    state.status = 'ready';
    state.error = null;
    return {
      ready: true,
      childRunning,
    };
  }

  if (!childRunning && state.childPid) {
    markFailed(state.error ?? 'Preview process is not running.');
  } else if (portOpen && !successfulProbe) {
    state.status = 'starting';
    state.error = state.error ?? 'Preview port is open but the app is not serving a healthy response yet.';
  }

  return {
    ready: false,
    childRunning,
  };
}

function spawnChild() {
  child = spawn(config.command, config.args, {
    cwd: config.cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnv,
    detached: true,
  });

  state.childPid = child.pid ?? null;

  child.stdout.on('data', chunk => { void writeLog(chunk); });
  child.stderr.on('data', chunk => { void writeLog(chunk); });
  child.on('error', error => {
    markFailed(error instanceof Error ? error.message : String(error));
  });
  child.on('exit', code => {
    if (code === 0 || code === null) {
      state.status = 'failed';
      state.error = state.error ?? 'Preview process exited unexpectedly.';
      return;
    }
    markFailed('Preview process exited with code ' + code);
  });
}

function stopChild(signal = 'SIGTERM') {
  if (!state.childPid) {
    return;
  }

  try {
    process.kill(-state.childPid, signal);
    return;
  } catch {}

  try {
    child?.kill(signal);
  } catch {}
}

function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    socket.setTimeout(1000);
    socket.on('connect', () => {
      socket.end();
      resolve(true);
    });
    socket.on('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.on('error', () => resolve(false));
  });
}

spawnChild();

const server = createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'GET' && req.url === '/health') {
    const { ready, childRunning } = await inspectTarget();

    res.end(JSON.stringify({
      ok: ready,
      status: ready ? 'ready' : state.status,
      childPid: state.childPid,
      childRunning,
      targetPort: config.targetPort,
      supervisorPort: config.supervisorPort,
      cwd: config.cwd,
      command: [config.command, ...config.args],
      env: config.env ?? null,
      runtimeVersion: config.runtimeVersion ?? null,
      startedAt: state.startedAt,
      error: state.error,
      logPath: config.logPath,
      probePath: state.probePath,
      probeStatus: state.probeStatus,
    }));
    return;
  }

  if (req.method === 'POST' && req.url === '/shutdown') {
    stopChild('SIGTERM');
    res.end(JSON.stringify({ ok: true }));
    process.exit(0);
    return;
  }

  res.statusCode = 404;
  res.end(JSON.stringify({ ok: false, error: 'not found' }));
});

server.listen(config.supervisorPort, '127.0.0.1');
`;
}

async function readSupervisorHealth(
  provider: SandboxProvider,
  workspace: SandboxRuntimeWorkspace,
  supervisorPort: number,
): Promise<PreviewSupervisorHealth | null> {
  const result = await runShell(provider, workspace, `curl -sf http://127.0.0.1:${supervisorPort}/health || true`);
  if (!result.output.trim()) {
    return null;
  }

  try {
    return JSON.parse(result.output) as PreviewSupervisorHealth;
  } catch {
    return null;
  }
}

function matchesSupervisorConfig(
  existing: PreviewSupervisorHealth | null,
  workspaceRoot: string,
  previewPort: number,
  expectedCommand: string[],
  expectedEnv: Record<string, string> | undefined,
): existing is PreviewSupervisorHealth {
  const normalizedExpectedEnv = JSON.stringify(expectedEnv ?? {});
  const normalizedExistingEnv = JSON.stringify(existing?.env ?? {});

  return Boolean(
    existing
    && existing.runtimeVersion === PREVIEW_SUPERVISOR_RUNTIME_VERSION
    && existing.cwd === workspaceRoot
    && existing.targetPort === previewPort
    && JSON.stringify(existing.command) === JSON.stringify(expectedCommand)
    && normalizedExistingEnv === normalizedExpectedEnv
  );
}

export function decideSupervisorReuseOutcome(input: {
  pending: PreviewSupervisorHealth | null;
  workspaceRoot: string;
  previewPort: number;
  expectedCommand: string[];
  expectedEnv: Record<string, string> | undefined;
}): PreviewSupervisorReuseDecision {
  const {
    pending,
    workspaceRoot,
    previewPort,
    expectedCommand,
    expectedEnv,
  } = input;

  if (pending?.ok && pending.status === 'ready' && pending.childRunning) {
    return 'reuse-ready';
  }

  if (
    pending
    && matchesSupervisorConfig(pending, workspaceRoot, previewPort, expectedCommand, expectedEnv)
    && pending.status === 'starting'
    && pending.childRunning
  ) {
    return 'fail-startup';
  }

  return 'restart';
}

async function waitForSupervisorReuse(
  provider: SandboxProvider,
  workspace: SandboxRuntimeWorkspace,
  supervisorPort: number,
  workspaceRoot: string,
  previewPort: number,
  expectedCommand: string[],
  expectedEnv: Record<string, string> | undefined,
): Promise<PreviewSupervisorHealth | null> {
  let latest = await readSupervisorHealth(provider, workspace, supervisorPort);

  if (!matchesSupervisorConfig(latest, workspaceRoot, previewPort, expectedCommand, expectedEnv)) {
    return null;
  }

  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (latest.ok && latest.status === 'ready' && latest.childRunning) {
      return latest;
    }

    if (latest.status !== 'starting' || !latest.childRunning) {
      return latest;
    }

    await runShell(provider, workspace, 'sleep 1');
    latest = await readSupervisorHealth(provider, workspace, supervisorPort);

    if (!matchesSupervisorConfig(latest, workspaceRoot, previewPort, expectedCommand, expectedEnv)) {
      return null;
    }
  }

  return latest;
}

async function ensureSupervisor(
  provider: SandboxProvider,
  workspace: SandboxRuntimeWorkspace,
  workspaceRoot: string,
  target: AiSessionPreviewTarget,
  requestedVersion: number | null,
  previewPort: number,
  bootSpec: PreviewBootSpec,
): Promise<PreviewSupervisorHealth> {
  const supervisorPort = getPreviewSupervisorPort(workspace.sessionId, target, requestedVersion);
  const expectedCommand = [bootSpec.command, ...bootSpec.args];
  const supervisorScriptPath = getSandboxWorkspaceFilePath(workspace, PREVIEW_SUPERVISOR_SCRIPT);
  const supervisorConfigPath = getSandboxWorkspaceFilePath(workspace, PREVIEW_SUPERVISOR_CONFIG);
  const supervisorLogPath = getSandboxWorkspaceFilePath(workspace, PREVIEW_SUPERVISOR_LOG);
  const serverLogPath = getSandboxWorkspaceFilePath(workspace, PREVIEW_SERVER_LOG);
  const existing = await readSupervisorHealth(provider, workspace, supervisorPort);
  const matchesExisting = matchesSupervisorConfig(existing, workspaceRoot, previewPort, expectedCommand, bootSpec.env);
  const shouldReuse = matchesExisting
    && existing.ok
    && existing.status === 'ready'
    && existing.childRunning;

  if (shouldReuse) {
    return existing;
  }

  if (matchesExisting && existing.status === 'starting' && existing.childRunning) {
    const pending = await waitForSupervisorReuse(
      provider,
      workspace,
      supervisorPort,
      workspaceRoot,
      previewPort,
      expectedCommand,
      bootSpec.env,
    );
    switch (decideSupervisorReuseOutcome({
      pending,
      workspaceRoot,
      previewPort,
      expectedCommand,
      expectedEnv: bootSpec.env,
    })) {
      case 'reuse-ready':
        return pending as PreviewSupervisorHealth;
      case 'fail-startup':
        throw new PreviewRuntimeError(
          'Preview supervisor failed to start.',
          'preview_supervisor_start_failed',
        );
      case 'restart':
      default:
        break;
    }
  }

  if (existing?.childPid) {
    await runShell(provider, workspace, `kill -TERM -${existing.childPid} 2>/dev/null || kill -TERM ${existing.childPid} 2>/dev/null || true`);
  }

  if (existing) {
    await runShell(provider, workspace, `curl -s -X POST http://127.0.0.1:${supervisorPort}/shutdown || true`);
    await runShell(provider, workspace, 'sleep 0.3');
  }

  await runShell(provider, workspace, releasePortScript(supervisorPort));
  await runShell(provider, workspace, releasePortScript(previewPort));
  await runShell(provider, workspace, 'sleep 0.3');

  await provider.writeFile(workspace, PREVIEW_SUPERVISOR_SCRIPT, buildSupervisorScript());
  await provider.writeFile(workspace, PREVIEW_SUPERVISOR_CONFIG, JSON.stringify({
    cwd: workspaceRoot,
    command: bootSpec.command,
    args: bootSpec.args,
    env: bootSpec.env ?? null,
    runtimeVersion: PREVIEW_SUPERVISOR_RUNTIME_VERSION,
    targetPort: previewPort,
    supervisorPort,
    logPath: serverLogPath,
  }, null, 2));

  const runtimeFilesReadyScript = `for target in ${quoteForShell(supervisorScriptPath)} ${quoteForShell(supervisorConfigPath)}; do if [ ! -r "$target" ]; then exit 1; fi; done`;

  let runtimeFilesReady = false;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const visibilityCheck = await runShell(provider, workspace, runtimeFilesReadyScript);
    if (visibilityCheck.status === 'completed' && (visibilityCheck.exitCode ?? 0) === 0) {
      runtimeFilesReady = true;
      break;
    }
    await runShell(provider, workspace, 'sleep 0.2');
  }

  if (!runtimeFilesReady) {
    throw new PreviewRuntimeError(
      'Preview supervisor runtime files are not ready.',
      'preview_supervisor_start_failed',
    );
  }

  if (provider.name === 'vercel-sandbox') {
    await provider.execCommand(workspace, {
      command: 'sh',
      args: ['-lc', `node ${quoteForShell(supervisorScriptPath)} ${quoteForShell(supervisorConfigPath)} > ${quoteForShell(supervisorLogPath)} 2>&1`],
      cwd: workspaceRoot,
      detached: true,
    });
  } else {
    await runShell(
      provider,
      workspace,
      `nohup node ${quoteForShell(supervisorScriptPath)} ${quoteForShell(supervisorConfigPath)} > ${quoteForShell(supervisorLogPath)} 2>&1 &`,
    );
  }

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const health = await readSupervisorHealth(provider, workspace, supervisorPort);
    if (health?.ok) {
      return health;
    }
    if (health?.status === 'failed') {
      break;
    }
    await runShell(provider, workspace, 'sleep 1');
  }

  const tail = await runShell(
    provider,
    workspace,
    `tail -n 40 ${quoteForShell(`./${PREVIEW_SUPERVISOR_LOG}`)} 2>/dev/null || true`,
  );
  const detail = tail.output.trim();
  throw new PreviewRuntimeError(
    detail
      ? `Preview supervisor failed to start. Supervisor log tail:\n${detail}`
      : 'Preview supervisor failed to start.',
    'preview_supervisor_start_failed',
  );
}

async function waitForPreviewReachable(previewUrl: string): Promise<void> {
  const paths = ['/', '/index.html', '/health'];

  for (let attempt = 0; attempt < 20; attempt += 1) {
    for (const path of paths) {
      try {
        const response = await fetch(new URL(path, previewUrl), {
          redirect: 'follow',
          signal: AbortSignal.timeout(3000),
        });
        const isHealthy = response.status >= 200 && response.status < 400;
        if (isHealthy) {
          return;
        }
      } catch {
        // retry
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw new PreviewRuntimeError(
    `Preview URL did not become reachable: ${previewUrl}`,
    'preview_healthcheck_failed',
  );
}

async function ensureHistoryWorkspace(
  session: AiSessionRecord,
  previewVersion: number,
  provider: SandboxProvider,
): Promise<SandboxHistoricalPreviewWorkspace> {
  const historyWorkspace = getHistoricalWorkspace(session, previewVersion);
  await materializeDurableProjectWorkspace({
    projectId: session.projectId,
    durableProjectVersion: previewVersion,
    workspace: historyWorkspace,
    sandboxProvider: provider,
  });
  return historyWorkspace;
}

async function ensurePreviewInternal(input: {
  session: AiSessionRecord;
  durableProjectVersion: number;
  target: AiSessionPreviewTarget;
  requestedVersion: number | null;
  sandboxProvider?: SandboxProvider;
}): Promise<AiSessionPreviewResult> {
  const provider = input.sandboxProvider ?? getSandboxProvider();
  const workspace = input.target === 'live'
    ? getLiveWorkspace(input.session)
    : await ensureHistoryWorkspace(input.session, input.requestedVersion as number, provider);
  const workspaceRoot = getSandboxRuntimeRoot(workspace);
  const previewPort = input.target === 'live'
    ? getAiSessionLivePreviewPort(input.session.id)
    : getAiSessionHistoricalPreviewPort(input.session.id, input.requestedVersion as number);
  const preview = await provider.getPreviewUrl(previewPort);
  const bootSpec = await applyVitePreviewPublicHostConfig({
    provider,
    workspace,
    bootSpec: await buildBootSpec(provider, workspace, previewPort),
    previewUrl: preview.url,
  });

  if (input.target === 'history') {
    await tryReuseDependenciesFromWorkspace({
      provider,
      sourceWorkspace: getLiveWorkspace(input.session),
      targetWorkspace: workspace,
      targetBootSpec: bootSpec,
    });
  }

  const install = await ensureDependencies(provider, workspace, bootSpec);
  const supervisor = await ensureSupervisor(
    provider,
    workspace,
    workspaceRoot,
    input.target,
    input.requestedVersion,
    previewPort,
    bootSpec,
  );
  await waitForPreviewReachable(preview.url);

  return {
    session: input.session,
    target: input.target,
    readonly: input.target === 'history',
    requestedVersion: input.requestedVersion,
    durableProjectVersion: input.durableProjectVersion,
    workspaceRoot,
    previewPort,
    previewUrl: preview.url,
    healthUrl: new URL('/health', preview.url).toString(),
    runtime: {
      supervisorPort: supervisor.supervisorPort,
      status: supervisor.ok ? 'ready' : supervisor.status,
      childPid: supervisor.childPid,
      startedAt: supervisor.startedAt,
      manifestHash: bootSpec.manifestHash,
      installStatus: install.installStatus,
      installReason: install.installReason,
      command: [bootSpec.command, ...bootSpec.args],
      strategy: bootSpec.strategy,
      logPath: supervisor.logPath,
      error: supervisor.error,
    },
  };
}

function runPreviewStartupOnce(
  key: string,
  factory: () => Promise<AiSessionPreviewResult>,
): Promise<AiSessionPreviewResult> {
  const existing = previewStartupPromises.get(key);
  if (existing) {
    return existing;
  }

  const promise = factory().finally(() => {
    previewStartupPromises.delete(key);
  });
  previewStartupPromises.set(key, promise);
  return promise;
}

export async function ensureAiSessionLivePreview(input: {
  session: AiSessionRecord;
  durableProjectVersion: number;
  sandboxProvider?: SandboxProvider;
}): Promise<AiSessionPreviewResult> {
  return runPreviewStartupOnce(`live:${input.session.id}`, () => ensurePreviewInternal({
    session: input.session,
    durableProjectVersion: input.durableProjectVersion,
    target: 'live',
    requestedVersion: null,
    sandboxProvider: input.sandboxProvider,
  }));
}

export async function ensureAiSessionHistoricalPreview(input: {
  session: AiSessionRecord;
  durableProjectVersion: number;
  previewVersion: number;
  sandboxProvider?: SandboxProvider;
}): Promise<AiSessionPreviewResult> {
  if (input.previewVersion < 1 || input.previewVersion >= input.durableProjectVersion) {
    throw new PreviewRuntimeError(
      `Historical preview version must be between 1 and ${input.durableProjectVersion - 1}.`,
      'preview_invalid_historical_version',
    );
  }

  return runPreviewStartupOnce(`history:${input.session.id}:v${input.previewVersion}`, () => ensurePreviewInternal({
    session: input.session,
    durableProjectVersion: input.durableProjectVersion,
    target: 'history',
    requestedVersion: input.previewVersion,
    sandboxProvider: input.sandboxProvider,
  }));
}

export type PreviewShutdownResult = {
  result: 'shutdown-ok' | 'already-dead' | 'identity-mismatch' | 'shutdown-failed';
  health: PreviewSupervisorHealth | null;
  error: string | null;
};

export async function shutdownAiSessionPreviewSupervisor(input: {
  projectId: string;
  sessionId: string;
  target: AiSessionPreviewTarget;
  requestedVersion: number | null;
  previewPort: number;
  supervisorPort: number;
  workspaceRoot: string;
  sandboxProvider?: SandboxProvider;
}): Promise<PreviewShutdownResult> {
  const provider = input.sandboxProvider ?? getSandboxProvider();
  const workspace: SandboxRuntimeWorkspace = input.target === 'history' && input.requestedVersion !== null
    ? getHistoricalWorkspace({ projectId: input.projectId, id: input.sessionId } as AiSessionRecord, input.requestedVersion)
    : {
      projectId: input.projectId,
      sessionId: input.sessionId,
      workspaceVersion: 'cleanup',
    };

  try {
    const health = await readSupervisorHealth(provider, workspace, input.supervisorPort);
    if (!health) {
      return { result: 'already-dead', health: null, error: null };
    }

    const identityMatches = health.runtimeVersion === PREVIEW_SUPERVISOR_RUNTIME_VERSION
      && health.targetPort === input.previewPort
      && health.supervisorPort === input.supervisorPort
      && health.cwd === input.workspaceRoot;

    if (!identityMatches) {
      return { result: 'identity-mismatch', health, error: 'Supervisor identity did not match the preview lease.' };
    }

    await runShell(provider, workspace, `curl -s -X POST http://127.0.0.1:${input.supervisorPort}/shutdown || true`);
    await runShell(provider, workspace, 'sleep 0.3');
    await runShell(provider, workspace, releasePortScript(input.supervisorPort));
    await runShell(provider, workspace, releasePortScript(input.previewPort));

    return { result: 'shutdown-ok', health, error: null };
  } catch (error) {
    return {
      result: 'shutdown-failed',
      health: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
