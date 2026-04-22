import path from 'node:path';

export const PREVIEW_SMOKE_AUTH_DIR = path.resolve('.playwright/.auth');
export const PREVIEW_SMOKE_AUTH_STATE_FILE = path.join(PREVIEW_SMOKE_AUTH_DIR, 'clerk-preview-smoke.json');
export const PREVIEW_SMOKE_ARTIFACT_DIR = path.resolve('test-results/preview-smoke');

export const previewSmokeBaseUrl = process.env.E2E_BASE_URL?.trim() || 'http://127.0.0.1:3000';

export type PreviewSmokeEnv = {
  baseUrl: string;
  clerkSessionToken: string | null;
  projectId: string | null;
  codexSessionId: string | null;
  codexTurnId: string | null;
  historyVersion: number | null;
};

function readRequiredString(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

function readRequiredInteger(name: string): number | null {
  const value = process.env[name]?.trim();
  if (!value) {
    return null;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function getPreviewSmokeEnv(): PreviewSmokeEnv {
  return {
    baseUrl: previewSmokeBaseUrl,
    clerkSessionToken: readRequiredString('E2E_CLERK_SESSION_TOKEN'),
    projectId: readRequiredString('E2E_PROJECT_ID'),
    codexSessionId: readRequiredString('E2E_CODEX_SESSION_ID'),
    codexTurnId: readRequiredString('E2E_CODEX_TURN_ID'),
    historyVersion: readRequiredInteger('E2E_HISTORY_VERSION'),
  };
}

export function getPreviewSmokeMissingEnv(env = getPreviewSmokeEnv()): string[] {
  const missing: string[] = [];

  if (!env.clerkSessionToken) missing.push('E2E_CLERK_SESSION_TOKEN');
  if (!env.projectId) missing.push('E2E_PROJECT_ID');
  if (!env.codexSessionId) missing.push('E2E_CODEX_SESSION_ID');
  if (!env.codexTurnId) missing.push('E2E_CODEX_TURN_ID');
  if (!env.historyVersion) missing.push('E2E_HISTORY_VERSION');

  return missing;
}

export function hasPreviewSmokeEnv(env = getPreviewSmokeEnv()): boolean {
  return getPreviewSmokeMissingEnv(env).length === 0;
}
