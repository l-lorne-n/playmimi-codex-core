import path from 'path';

import type { SandboxConfigSnapshot, SandboxProviderName, SandboxReadiness } from './types';

const DEFAULT_SANDBOX_PROVIDER: SandboxProviderName = 'upstash-box';
const DEFAULT_BOX_WORKSPACE_ROOT = '/workspace/home/playmimi';
const DEFAULT_CODEX_RUNTIME_INSTALL_DIR = '/workspace/home/playmimi/.codex-runtime';
const DEFAULT_CODEX_RUNTIME_BINARY_NAME = 'codex';
const DEFAULT_CODEX_APP_SERVER_COMMAND = 'codex';
const DEFAULT_CODEX_APP_SERVER_ARGS = ['app-server'];
const DEFAULT_SANDBOX_LIVE_PREVIEW_PORT_BASE = 3200;
const DEFAULT_SANDBOX_HISTORY_PREVIEW_PORT_BASE = 4200;

function readEnv(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

export function getSandboxProviderName(): SandboxProviderName {
  const provider = readEnv('SANDBOX_PROVIDER');

  if (!provider) {
    return DEFAULT_SANDBOX_PROVIDER;
  }

  if (provider !== 'upstash-box') {
    throw new Error(`Unknown sandbox provider: ${provider}`);
  }

  return provider;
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
  return readEnv('SANDBOX_BOX_WORKSPACE_ROOT') ?? DEFAULT_BOX_WORKSPACE_ROOT;
}

export function getCodexRuntimeInstallDir(): string {
  return readEnv('CODEX_RUNTIME_INSTALL_DIR') ?? DEFAULT_CODEX_RUNTIME_INSTALL_DIR;
}

export function getCodexRuntimeSkillsDir(): string {
  const override = readEnv('CODEX_RUNTIME_SKILLS_DIR');
  if (override) {
    return override;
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

export function getSandboxConfigSnapshot(): SandboxConfigSnapshot {
  return {
    provider: getSandboxProviderName(),
    workspaceRoot: getSandboxWorkspaceBasePath(),
    configured: isUpstashBoxConfigured(),
    boxId: getUpstashBoxId(),
    boxName: getUpstashBoxName(),
  };
}

export function getSandboxReadiness(): SandboxReadiness {
  return {
    provider: getSandboxProviderName(),
    supported: true,
    configured: isUpstashBoxConfigured(),
    reason: isUpstashBoxConfigured()
      ? null
      : 'UPSTASH_BOX_API_KEY plus UPSTASH_BOX_ID or UPSTASH_BOX_NAME are required for the Upstash Box sandbox provider.',
    boxId: getUpstashBoxId(),
    boxName: getUpstashBoxName(),
  };
}
