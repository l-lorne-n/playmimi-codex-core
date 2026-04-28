#!/usr/bin/env node

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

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

function readEnv(...names) {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) {
      return value;
    }
  }
  return undefined;
}

function getAccessTokenAuthOptions() {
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

function getSandboxName() {
  const raw = process.argv[2] ?? readEnv('VERCEL_SANDBOX_PROBE_NAME') ?? 'playmimi-persistent-probe';
  const normalized = raw.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!normalized) {
    throw new Error('Sandbox name is empty after normalization.');
  }
  return normalized;
}

async function getOrCreateSandbox(Sandbox, name, authOptions) {
  try {
    const sandbox = await Sandbox.get({ name, ...authOptions });
    console.log(`reused sandbox: ${name} (${sandbox.status})`);
    return sandbox;
  } catch (error) {
    console.log(`creating sandbox: ${name}`);
    return Sandbox.create({
      name,
      persistent: true,
      snapshotExpiration: 7 * 24 * 60 * 60 * 1000,
      timeout: 10 * 60 * 1000,
      runtime: 'node24',
      resources: { vcpus: 1 },
      ...authOptions,
    });
  }
}

async function commandOutput(command) {
  if (typeof command.stdout === 'function') {
    return command.stdout();
  }
  return command.output ?? '';
}

async function main() {
  const hasOidc = Boolean(readEnv('VERCEL_OIDC_TOKEN'));
  const authOptions = getAccessTokenAuthOptions();
  const hasAccessToken = Boolean(authOptions.token);

  if (!hasOidc && !hasAccessToken) {
    throw new Error(
      'Missing Vercel Sandbox auth. Run `vercel link` and `vercel env pull`, ' +
      'or set VERCEL_TOKEN, VERCEL_TEAM_ID, and VERCEL_PROJECT_ID.',
    );
  }

  const { Sandbox } = await import('@vercel/sandbox').catch((error) => {
    throw new Error(
      'Missing @vercel/sandbox. Install the beta SDK first: `pnpm add @vercel/sandbox@beta`.',
      { cause: error },
    );
  });

  const name = getSandboxName();
  const createdAt = new Date().toISOString();
  const sandbox = await getOrCreateSandbox(Sandbox, name, authOptions);

  console.log(`active status: ${sandbox.status}`);
  await sandbox.writeFiles([{
    path: 'persistent-probe.txt',
    content: Buffer.from(`name=${name}\nwrittenAt=${createdAt}\n`),
  }]);

  const beforeStop = await sandbox.runCommand('sh', ['-lc', 'pwd && cat persistent-probe.txt']);
  console.log('before stop:');
  console.log((await commandOutput(beforeStop)).trim());

  await sandbox.stop();
  console.log('stopped sandbox; resuming by name');

  const resumed = await Sandbox.get({ name, ...authOptions });
  const afterResume = await resumed.runCommand('sh', ['-lc', 'pwd && cat persistent-probe.txt']);
  console.log('after resume:');
  console.log((await commandOutput(afterResume)).trim());

  await resumed.stop();
  console.log('persistent sandbox probe completed');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  if (error instanceof Error && error.cause instanceof Error) {
    console.error(error.cause.message);
  }
  process.exitCode = 1;
});
