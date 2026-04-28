import * as Sentry from '@sentry/nextjs';
import { NextResponse } from 'next/server';

import { OpenCodeCliRunner } from '@/lib/ai-sessions/runners/opencode-cli';
import { getSandboxProvider, getSandboxWorkspaceRoot } from '@/lib/sandbox';
import type { SandboxWorkspace } from '@/lib/sandbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isDevSmokeAllowed(): boolean {
  return process.env.NODE_ENV !== 'production' || process.env.PLAYMIMI_ENABLE_DEV_OPENCODE_SMOKE === '1';
}

function buildSmokeWorkspace(): SandboxWorkspace {
  const timestamp = new Date().toISOString().replace(/[^0-9A-Za-z]+/g, '-').replace(/^-+|-+$/g, '');

  return {
    projectId: 'opencode-runner-smoke',
    sessionId: `opencode-smoke-${timestamp}`,
    workspaceVersion: 1,
  };
}

export async function POST(request: Request) {
  if (!isDevSmokeAllowed()) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const shouldRunModel = new URL(request.url).searchParams.get('run') === '1';
  const provider = getSandboxProvider();
  const workspace = buildSmokeWorkspace();
  const workspaceRoot = getSandboxWorkspaceRoot(workspace);
  const runner = new OpenCodeCliRunner();

  try {
    await provider.materializeWorkspace({
      durableProject: {
        projectId: workspace.projectId,
        projectVersion: 'opencode-smoke',
      },
      workspace,
    }, [
      {
        path: 'README.md',
        content: '# opencode runner smoke\n',
      },
    ]);

    const runtimeState = await runner.ensureRuntime(provider, workspace);
    const run = shouldRunModel
      ? await runner.runTurn({
          provider,
          workspace,
          workspaceRoot,
          turnId: `opencode-smoke-turn-${Date.now()}`,
          requestText: 'Reply with exactly: opencode-runner-smoke-ok',
          requestedModel: null,
          executionMode: 'plan',
          sandbox: 'read-only',
        })
      : null;

    return NextResponse.json({
      ok: runtimeState.ready && (!run || run.ok),
      provider: provider.name,
      workspace,
      workspaceRoot,
      runtime: runtimeState,
      run,
    });
  } catch (error) {
    Sentry.captureException(error);

    return NextResponse.json({
      ok: false,
      provider: provider.name,
      workspace,
      workspaceRoot,
      error: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}
