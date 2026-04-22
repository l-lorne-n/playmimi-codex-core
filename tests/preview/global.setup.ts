import fs from 'node:fs/promises';

import {
  getPreviewSmokeEnv,
  PREVIEW_SMOKE_AUTH_DIR,
  PREVIEW_SMOKE_AUTH_STATE_FILE,
} from './env';

function buildSessionCookie(baseUrl: string, value: string) {
  const target = new URL(baseUrl);

  return {
    name: '__session',
    value,
    domain: target.hostname,
    path: '/',
    httpOnly: true,
    secure: target.protocol === 'https:',
    sameSite: 'Lax' as const,
  };
}

async function ensureAuthStateFile() {
  await fs.mkdir(PREVIEW_SMOKE_AUTH_DIR, { recursive: true });
}

export default async function globalSetup() {
  const env = getPreviewSmokeEnv();
  await ensureAuthStateFile();

  const cookies = env.clerkSessionToken
    ? [buildSessionCookie(env.baseUrl, env.clerkSessionToken)]
    : [];

  await fs.writeFile(
    PREVIEW_SMOKE_AUTH_STATE_FILE,
    JSON.stringify({ cookies, origins: [] }, null, 2),
    'utf8',
  );
}
