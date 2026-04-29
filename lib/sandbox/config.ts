import { createHash } from 'crypto';
import path from 'path';

import type { SandboxConfigSnapshot, SandboxProviderName, SandboxReadiness } from './types';

const DEFAULT_SANDBOX_PROVIDER: SandboxProviderName = 'upstash-box';
const DEFAULT_AGENT_RUNNER = 'codex-app-server';
const DEFAULT_BOX_WORKSPACE_ROOT = '/workspace/home/playmimi';
const DEFAULT_VERCEL_WORKSPACE_ROOT = '/vercel/sandbox/playmimi';
const DEFAULT_MIMO_AGENT_HOME = '/vercel/sandbox/.mimo-agent';
const DEFAULT_CODEX_RUNTIME_INSTALL_DIR = '/workspace/home/playmimi/.codex-runtime';
const DEFAULT_CODEX_RUNTIME_BINARY_NAME = 'codex';
const DEFAULT_CODEX_APP_SERVER_COMMAND = 'codex';
const DEFAULT_CODEX_APP_SERVER_ARGS = ['app-server'];
const DEFAULT_SANDBOX_LIVE_PREVIEW_PORT_BASE = 3200;
const DEFAULT_SANDBOX_HISTORY_PREVIEW_PORT_BASE = 4200;
const DEFAULT_VERCEL_SANDBOX_NAME_PREFIX = 'playmimi';
const DEFAULT_VERCEL_SANDBOX_TIMEOUT_MS = 10 * 60 * 1000;
const DEFAULT_VERCEL_SANDBOX_RUNTIME = 'node24';
const DEFAULT_VERCEL_SANDBOX_VCPUS = 1;
const DEFAULT_VERCEL_SANDBOX_PORTS = [3000, 3200, 4096, 4200];
const DEFAULT_OPENCODE_VERSION = '1.14.28';
const DEFAULT_OPENCODE_MODEL = 'moonshotai-cn/kimi-k2.5';

export type AgentRunnerName = 'codex-app-server' | 'opencode-cli';

function readEnv(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

export function getSandboxProviderName(): SandboxProviderName {
  const provider = readEnv('SANDBOX_PROVIDER');

  if (!provider) {
    return DEFAULT_SANDBOX_PROVIDER;
  }

  if (provider !== 'upstash-box' && provider !== 'vercel-sandbox') {
    throw new Error(`Unknown sandbox provider: ${provider}`);
  }

  return provider;
}

export function getAgentRunnerName(): AgentRunnerName {
  const runner = readEnv('PLAYMIMI_AGENT_RUNNER') ?? readEnv('AI_SESSION_AGENT_RUNNER') ?? DEFAULT_AGENT_RUNNER;

  switch (runner) {
    case 'codex':
    case 'codex-app-server':
      return 'codex-app-server';
    case 'opencode':
    case 'opencode-cli':
      return 'opencode-cli';
    default:
      throw new Error(`Unsupported agent runner: ${runner}. Supported runners: codex-app-server, opencode-cli.`);
  }
}

export function getUpstashBoxApiKey(): string | null {
  return readEnv('UPSTASH_BOX_API_KEY');
}

export function getUpstashBoxId(): string | null {
  return readEnv('UPSTASH_BOX_ID');
}

export function getUpstashBoxName(): string | null {
  return readEnv('UPSTASH_BOX_NAME');
}

export function getSandboxWorkspaceBasePath(): string {
  const provider = getSandboxProviderName();
  if (provider === 'vercel-sandbox') {
    return readEnv('SANDBOX_WORKSPACE_ROOT')
      ?? readEnv('VERCEL_SANDBOX_WORKSPACE_ROOT')
      ?? DEFAULT_VERCEL_WORKSPACE_ROOT;
  }

  return readEnv('SANDBOX_BOX_WORKSPACE_ROOT') ?? readEnv('SANDBOX_WORKSPACE_ROOT') ?? DEFAULT_BOX_WORKSPACE_ROOT;
}

export function getMimoAgentHome(): string {
  return readEnv('MIMO_AGENT_HOME') ?? DEFAULT_MIMO_AGENT_HOME;
}

export function getOpenCodeRuntimeHome(): string {
  return readEnv('OPENCODE_RUNTIME_HOME') ?? path.posix.join(getMimoAgentHome(), 'opencode');
}

export function getOpenCodeRuntimeConfigDir(): string {
  return path.posix.join(getOpenCodeRuntimeHome(), 'config', 'opencode');
}

export function getOpenCodeRuntimeSkillsDir(): string {
  const override = readEnv('OPENCODE_RUNTIME_SKILLS_DIR');
  if (override) {
    return override;
  }

  return path.posix.join(getOpenCodeRuntimeConfigDir(), 'skills');
}

export function getOpenCodeRuntimeConfigFile(): string {
  const override = readEnv('OPENCODE_RUNTIME_CONFIG_FILE');
  if (override) {
    return override;
  }

  return path.posix.join(getOpenCodeRuntimeConfigDir(), 'opencode.json');
}

export function getCodexRuntimeInstallDir(): string {
  const override = readEnv('CODEX_RUNTIME_INSTALL_DIR');
  if (override) {
    return override;
  }

  return getSandboxProviderName() === 'vercel-sandbox'
    ? path.posix.join(getMimoAgentHome(), 'codex', 'runtime')
    : DEFAULT_CODEX_RUNTIME_INSTALL_DIR;
}

export function getCodexRuntimeSkillsDir(): string {
  const override = readEnv('CODEX_RUNTIME_SKILLS_DIR');
  if (override) {
    return override;
  }

  if (getSandboxProviderName() === 'vercel-sandbox') {
    return path.posix.join(getMimoAgentHome(), 'codex', 'skills', 'playmimi');
  }

  return path.posix.join(
    path.posix.dirname(getSandboxWorkspaceBasePath()),
    '.codex',
    'skills',
    'playmimi',
  );
}

export function getCodexRuntimeBinaryName(): string {
  return readEnv('CODEX_RUNTIME_BINARY_NAME') ?? DEFAULT_CODEX_RUNTIME_BINARY_NAME;
}

export function getCodexRuntimeReleaseTag(): string | null {
  return readEnv('CODEX_RUNTIME_RELEASE_TAG');
}

export function getCodexAppServerCommand(): string {
  return readEnv('CODEX_APP_SERVER_COMMAND') ?? DEFAULT_CODEX_APP_SERVER_COMMAND;
}

export function getCodexAppServerArgs(): string[] {
  const raw = readEnv('CODEX_APP_SERVER_ARGS');
  if (!raw) {
    return [...DEFAULT_CODEX_APP_SERVER_ARGS];
  }

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed) && parsed.every((item) => typeof item === 'string' && item.trim().length > 0)) {
      return parsed.map((item) => item.trim());
    }
  } catch {
    // fall through to whitespace parsing
  }

  return raw
    .split(/\s+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function getCodexAppServerModel(): string {
  return readEnv('CODEX_APP_SERVER_MODEL') ?? 'gpt-5.4';
}

export function getOpenCodeVersion(): string {
  return readEnv('OPENCODE_VERSION') ?? DEFAULT_OPENCODE_VERSION;
}

export function getOpenCodePackageSpec(): string {
  return readEnv('OPENCODE_PACKAGE_SPEC') ?? `opencode-ai@${getOpenCodeVersion()}`;
}

export function getOpenCodeModel(): string {
  return readEnv('OPENCODE_MODEL') ?? DEFAULT_OPENCODE_MODEL;
}

export function getCodexAppServerSandboxMode(): string {
  return readEnv('CODEX_APP_SERVER_SANDBOX') ?? 'danger-full-access';
}

export function getSandboxLivePreviewPortBase(): number {
  const value = Number(readEnv('SANDBOX_LIVE_PREVIEW_PORT_BASE'));
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_SANDBOX_LIVE_PREVIEW_PORT_BASE;
}

export function getSandboxHistoryPreviewPortBase(): number {
  const value = Number(readEnv('SANDBOX_HISTORY_PREVIEW_PORT_BASE'));
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_SANDBOX_HISTORY_PREVIEW_PORT_BASE;
}

export function isUpstashBoxConfigured(): boolean {
  return Boolean(getUpstashBoxApiKey() && (getUpstashBoxId() || getUpstashBoxName()));
}

function normalizeVercelSandboxName(value: string): string {
  const normalized = value.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!normalized) {
    throw new Error('Vercel sandbox name is empty after normalization.');
  }
  return normalized;
}

function readPositiveIntegerEnv(name: string, fallback: number): number {
  const raw = Number(readEnv(name));
  return Number.isInteger(raw) && raw > 0 ? raw : fallback;
}

export function getVercelSandboxName(): string {
  const explicitName = readEnv('VERCEL_SANDBOX_NAME') ?? readEnv('SANDBOX_VERCEL_NAME');
  if (explicitName) {
    return normalizeVercelSandboxName(explicitName);
  }

  const prefix = readEnv('VERCEL_SANDBOX_NAME_PREFIX') ?? DEFAULT_VERCEL_SANDBOX_NAME_PREFIX;
  return normalizeVercelSandboxName(`${prefix}-persistent`);
}

function shortHash(value: string, length: number): string {
  return createHash('sha256').update(value).digest('hex').slice(0, length);
}

export function getVercelSandboxNameForAiSession(input: {
  ownerId: string;
  projectId: string;
  sessionId: string;
}): string {
  const prefix = readEnv('VERCEL_SANDBOX_NAME_PREFIX') ?? DEFAULT_VERCEL_SANDBOX_NAME_PREFIX;
  return normalizeVercelSandboxName([
    prefix,
    'session',
    shortHash(input.ownerId, 8),
    shortHash(input.projectId, 8),
    shortHash(input.sessionId, 12),
  ].join('-'));
}

export function getVercelSandboxTimeoutMs(): number {
  return readPositiveIntegerEnv('VERCEL_SANDBOX_TIMEOUT_MS', DEFAULT_VERCEL_SANDBOX_TIMEOUT_MS);
}

export function getVercelSandboxRuntime(): string {
  return readEnv('VERCEL_SANDBOX_RUNTIME') ?? DEFAULT_VERCEL_SANDBOX_RUNTIME;
}

export function getVercelSandboxVcpus(): number {
  return readPositiveIntegerEnv('VERCEL_SANDBOX_VCPUS', DEFAULT_VERCEL_SANDBOX_VCPUS);
}

export function getVercelSandboxPorts(): number[] {
  const raw = readEnv('VERCEL_SANDBOX_PORTS');
  if (!raw) {
    return [...DEFAULT_VERCEL_SANDBOX_PORTS];
  }

  const ports = raw
    .split(',')
    .map((item) => Number(item.trim()))
    .filter((port) => Number.isInteger(port) && port > 0 && port <= 65535);

  return [...new Set(ports)].slice(0, 4);
}

export function getVercelSandboxAccessTokenAuth():
  | { token: string; teamId: string; projectId: string }
  | null {
  const token = readEnv('VERCEL_TOKEN') ?? readEnv('SANDBOX_VERCEL_TOKEN');
  const teamId = readEnv('VERCEL_TEAM_ID') ?? readEnv('SANDBOX_VERCEL_TEAM_ID');
  const projectId = readEnv('VERCEL_PROJECT_ID') ?? readEnv('SANDBOX_VERCEL_PROJECT_ID');

  if (!token && !teamId && !projectId) {
    return null;
  }

  if (!token || !teamId || !projectId) {
    throw new Error(
      'Access-token auth requires VERCEL_TOKEN, VERCEL_TEAM_ID, and VERCEL_PROJECT_ID. ' +
      'OIDC auth only needs VERCEL_OIDC_TOKEN from `vercel env pull`.',
    );
  }

  return { token, teamId, projectId };
}

export function isVercelSandboxConfigured(): boolean {
  if (readEnv('VERCEL_OIDC_TOKEN') || process.env.VERCEL === '1') {
    return true;
  }

  return Boolean(getVercelSandboxAccessTokenAuth());
}

export function getSandboxConfigSnapshot(): SandboxConfigSnapshot {
  const provider = getSandboxProviderName();

  if (provider === 'vercel-sandbox') {
    return {
      provider,
      workspaceRoot: getSandboxWorkspaceBasePath(),
      configured: isVercelSandboxConfigured(),
      vercelSandboxName: getVercelSandboxName(),
    };
  }

  return {
    provider,
    workspaceRoot: getSandboxWorkspaceBasePath(),
    configured: isUpstashBoxConfigured(),
    boxId: getUpstashBoxId(),
    boxName: getUpstashBoxName(),
  };
}

export function getSandboxReadiness(): SandboxReadiness {
  const provider = getSandboxProviderName();

  if (provider === 'vercel-sandbox') {
    const configured = isVercelSandboxConfigured();
    return {
      provider,
      supported: true,
      configured,
      workspaceRoot: getSandboxWorkspaceBasePath(),
      reason: configured
        ? null
        : 'Vercel Sandbox auth is required. Use VERCEL_OIDC_TOKEN from `vercel env pull`, or VERCEL_TOKEN plus VERCEL_TEAM_ID and VERCEL_PROJECT_ID.',
      vercelSandboxName: getVercelSandboxName(),
    };
  }

  return {
    provider,
    supported: true,
    configured: isUpstashBoxConfigured(),
    workspaceRoot: getSandboxWorkspaceBasePath(),
    reason: isUpstashBoxConfigured()
      ? null
      : 'UPSTASH_BOX_API_KEY plus UPSTASH_BOX_ID or UPSTASH_BOX_NAME are required for the Upstash Box sandbox provider.',
    boxId: getUpstashBoxId(),
    boxName: getUpstashBoxName(),
  };
}
