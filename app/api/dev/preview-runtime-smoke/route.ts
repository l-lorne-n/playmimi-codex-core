import * as Sentry from '@sentry/nextjs';
import { NextResponse } from 'next/server';

import {
  ensureAiSessionLivePreview,
  shutdownAiSessionPreviewSupervisor,
} from '@/lib/ai-sessions/preview-runtime';
import type { AiSessionRecord } from '@/lib/ai-sessions/types';
import { getSandboxProvider, getSandboxProviderName, getSandboxWorkspaceRoot } from '@/lib/sandbox';
import type { SandboxWorkspace } from '@/lib/sandbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isDevSmokeAllowed(): boolean {
  return process.env.NODE_ENV !== 'production' || process.env.PLAYMIMI_ENABLE_DEV_PREVIEW_SMOKE === '1';
}

function buildSmokeSession(): AiSessionRecord {
  const now = new Date().toISOString();
  const timestamp = now.replace(/[^0-9A-Za-z]+/g, '-').replace(/^-+|-+$/g, '');

  return {
    id: `preview-smoke-${timestamp}`,
    projectId: 'preview-runtime-smoke',
    ownerId: 'dev-smoke',
    chatEngine: 'codex',
    status: 'ready',
    baseVersion: 1,
    activeWorkspaceVersion: 1,
    latestWorkspaceVersion: 1,
    lastCheckpointProjectVersion: null,
    boxWorkspaceId: null,
    boxStatus: 'ready',
    boxRootPath: null,
    boxWorkingDirectory: null,
    codexSessionId: null,
    codexResumePath: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    lastActiveAt: now,
    terminatedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

function getLiveWorkspace(session: AiSessionRecord): SandboxWorkspace {
  return {
    projectId: session.projectId,
    sessionId: session.id,
    workspaceVersion: session.activeWorkspaceVersion,
  };
}

function buildPackageJson(): string {
  return JSON.stringify({
    type: 'module',
    scripts: {
      dev: 'node server.mjs',
    },
  }, null, 2) + '\n';
}

function buildServerScript(): string {
  return String.raw`
import { createServer } from 'node:http';

let port = 3000;
for (let index = 0; index < process.argv.length; index += 1) {
  if (process.argv[index] === '--port' && process.argv[index + 1]) {
    port = Number(process.argv[index + 1]);
  }
}

const server = createServer((request, response) => {
  response.setHeader('content-type', 'text/html; charset=utf-8');
  response.end('<!doctype html><title>preview smoke</title><main data-preview-smoke="ok">preview-runtime-smoke-ok</main>');
});

server.listen(port, '0.0.0.0');
`;
}

export async function POST(request: Request) {
  if (!isDevSmokeAllowed()) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const keepAlive = new URL(request.url).searchParams.get('keep') === '1';
  const provider = getSandboxProvider();
  const session = buildSmokeSession();
  const workspace = getLiveWorkspace(session);
  const workspaceRoot = getSandboxWorkspaceRoot(workspace);

  try {
    await provider.materializeWorkspace({
      durableProject: {
        projectId: workspace.projectId,
        projectVersion: 'preview-smoke',
      },
      workspace,
    }, [
      {
        path: 'package.json',
        content: buildPackageJson(),
      },
      {
        path: 'server.mjs',
        content: buildServerScript(),
      },
    ]);

    const preview = await ensureAiSessionLivePreview({
      session,
      durableProjectVersion: 1,
    });

    if (!keepAlive) {
      await shutdownAiSessionPreviewSupervisor({
        projectId: session.projectId,
        sessionId: session.id,
        target: preview.target,
        requestedVersion: preview.requestedVersion,
        previewPort: preview.previewPort,
        supervisorPort: preview.runtime.supervisorPort,
        workspaceRoot: preview.workspaceRoot,
      });
    }

    return NextResponse.json({
      ok: true,
      provider: getSandboxProviderName(),
      keepAlive,
      workspace,
      workspaceRoot,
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
