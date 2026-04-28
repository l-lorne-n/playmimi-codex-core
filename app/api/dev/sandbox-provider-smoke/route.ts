import * as Sentry from '@sentry/nextjs';
import { NextResponse } from 'next/server';

import { getSandboxProvider, getSandboxProviderName, getSandboxWorkspaceRoot } from '@/lib/sandbox';
import type { SandboxWorkspace } from '@/lib/sandbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isDevSmokeAllowed(): boolean {
  return process.env.NODE_ENV !== 'production' || process.env.PLAYMIMI_ENABLE_DEV_SANDBOX_SMOKE === '1';
}

function buildSmokeWorkspace(): SandboxWorkspace {
  const timestamp = new Date().toISOString().replace(/[^0-9A-Za-z]+/g, '-').replace(/^-+|-+$/g, '');

  return {
    projectId: 'provider-smoke',
    sessionId: `smoke-${timestamp}`,
    workspaceVersion: 1,
  };
}

function getPreviewSmokePort(): number | null {
  const raw = process.env.SANDBOX_PROVIDER_SMOKE_PREVIEW_PORT?.trim();
  const value = raw ? Number(raw) : 3000;
  return Number.isInteger(value) && value > 0 && value <= 65535 ? value : null;
}

export async function POST() {
  if (!isDevSmokeAllowed()) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const provider = getSandboxProvider();
  const workspace = buildSmokeWorkspace();
  const workspaceRoot = getSandboxWorkspaceRoot(workspace);
  const previewPort = getPreviewSmokePort();
  const startedAt = new Date().toISOString();

  try {
    await provider.materializeWorkspace({
      durableProject: {
        projectId: workspace.projectId,
        projectVersion: 'smoke',
      },
      workspace,
    }, [
      {
        path: 'package.json',
        content: JSON.stringify({ scripts: { smoke: 'node smoke.mjs' }, type: 'module' }, null, 2) + '\n',
      },
      {
        path: 'smoke.mjs',
        content: 'console.log("provider-smoke-ok");\n',
      },
      {
        path: 'nested/readme.txt',
        content: `provider=${provider.name}\nstartedAt=${startedAt}\n`,
      },
    ]);

    await provider.writeFile(workspace, 'smoke-written.txt', `workspaceRoot=${workspaceRoot}\n`);
    const readBack = await provider.readFile(workspace, 'smoke-written.txt');
    const entries = await provider.listFiles(workspace);
    const command = await provider.execCommand(workspace, {
      command: 'node',
      args: ['smoke.mjs'],
    });
    const preview = previewPort === null
      ? null
      : await provider.getPreviewUrl(previewPort).catch((error) => ({
          error: error instanceof Error ? error.message : String(error),
          port: previewPort,
        }));

    return NextResponse.json({
      ok: true,
      provider: getSandboxProviderName(),
      config: provider.getConfigSnapshot(),
      readiness: provider.getReadiness(),
      workspace,
      workspaceRoot,
      readBack,
      entries,
      command,
      preview,
    });
  } catch (error) {
    Sentry.captureException(error);

    return NextResponse.json({
      ok: false,
      provider: getSandboxProviderName(),
      workspace,
      workspaceRoot,
      error: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}
