import * as Sentry from '@sentry/nextjs';
import { and, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';

import { createAiSessionService } from '@/lib/ai-sessions';
import { aiSessionPreviewLeases, db, projects } from '@/lib/db';
import { readFile, writeFile } from '@/lib/storage';
import {
  getSandboxProviderForSandboxName,
  getSandboxWorkspaceRoot,
} from '@/lib/sandbox';
import type { SandboxWorkspace } from '@/lib/sandbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SMOKE_OWNER_ID = 'dev-opencode-lifecycle-smoke';
const INITIAL_MARKER = 'lifecycle-smoke-initial';
const BUILD_MARKER = 'lifecycle-smoke-build-ok';
const TURN_SUMMARY_PREVIEW_LENGTH = 1200;

function isDevSmokeAllowed(): boolean {
  return process.env.NODE_ENV !== 'production' || process.env.PLAYMIMI_ENABLE_DEV_OPENCODE_SMOKE === '1';
}

function buildTimestamp(): string {
  return new Date().toISOString().replace(/[^0-9A-Za-z]+/g, '-').replace(/^-+|-+$/g, '');
}

function getLiveWorkspace(session: {
  projectId: string;
  id: string;
  activeWorkspaceVersion: number;
}): SandboxWorkspace {
  return {
    projectId: session.projectId,
    sessionId: session.id,
    workspaceVersion: session.activeWorkspaceVersion,
  };
}

async function createSmokeProject() {
  const timestamp = buildTimestamp();
  const [project] = await db
    .insert(projects)
    .values({
      userId: SMOKE_OWNER_ID,
      title: `opencode lifecycle smoke ${timestamp}`,
      playkitGameId: process.env.NEXT_PUBLIC_PLAYKIT_GAME_ID || 'dev-opencode-lifecycle-smoke',
      selectedModel: 'gemini-3-flash-paid',
      currentVersion: 1,
    })
    .returning();

  await Promise.all([
    writeFile(project.id, 1, 'index.html', [
      '<!doctype html>',
      '<html>',
      '<head><meta charset="utf-8"><title>opencode lifecycle smoke</title></head>',
      `<body><main id="app">${INITIAL_MARKER}</main></body>`,
      '</html>',
      '',
    ].join('\n')),
    writeFile(project.id, 1, 'smoke-state.txt', `${INITIAL_MARKER}\n`),
  ]);

  return project;
}

async function getActivePreviewLease(sessionId: string) {
  return db.query.aiSessionPreviewLeases.findFirst({
    where: and(
      eq(aiSessionPreviewLeases.sessionId, sessionId),
      eq(aiSessionPreviewLeases.status, 'active'),
    ),
  });
}

function summarizeTurn(turn: {
  id: string;
  status: string;
  resultSummary: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
}) {
  const summary = turn.resultSummary ?? null;
  return {
    id: turn.id,
    status: turn.status,
    summaryPreview: summary && summary.length > TURN_SUMMARY_PREVIEW_LENGTH
      ? `${summary.slice(0, TURN_SUMMARY_PREVIEW_LENGTH)}...`
      : summary,
    summaryLength: summary?.length ?? 0,
    errorCode: turn.errorCode ?? null,
    errorMessage: turn.errorMessage ?? null,
  };
}

export async function POST(request: Request) {
  if (!isDevSmokeAllowed()) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const keepPreview = new URL(request.url).searchParams.get('keep') === '1';
  const aiSessions = createAiSessionService();
  const startedAt = new Date().toISOString();
  let projectId: string | null = null;
  let sessionId: string | null = null;

  try {
    const project = await createSmokeProject();
    projectId = project.id;

    const session = await aiSessions.createSession({
      projectId: project.id,
      ownerId: SMOKE_OWNER_ID,
      baseVersion: 1,
      status: 'provisioning',
      activeWorkspaceVersion: 1,
      latestWorkspaceVersion: 1,
      boxStatus: 'unassigned',
    });
    sessionId = session.id;

    const plan = await aiSessions.submitCodexTurn({
      sessionId: session.id,
      requestText: [
        'Plan only. Do not edit files.',
        'Inspect the workspace goal and reply with a short plan to replace smoke-state.txt with lifecycle-smoke-build-ok.',
      ].join('\n'),
      requestedModel: null,
      executionMode: 'plan',
    });

    const build = await aiSessions.submitCodexTurn({
      sessionId: session.id,
      requestText: [
        `Edit smoke-state.txt so its entire contents are exactly: ${BUILD_MARKER}`,
        `Also edit index.html so the visible main text contains exactly: ${BUILD_MARKER}`,
        'Do not create extra files.',
      ].join('\n'),
      requestedModel: null,
      executionMode: 'build',
    });

    const sessionAfterBuild = await aiSessions.getSession(session.id);
    if (!sessionAfterBuild) {
      throw new Error(`AI session disappeared during lifecycle smoke: ${session.id}`);
    }

    const workspace = getLiveWorkspace(sessionAfterBuild);
    const workspaceRoot = getSandboxWorkspaceRoot(workspace);
    const sessionProvider = getSandboxProviderForSandboxName(sessionAfterBuild.boxWorkspaceId);
    const workspaceSmokeState = await sessionProvider.readFile(workspace, 'smoke-state.txt');
    const workspaceIndex = await sessionProvider.readFile(workspace, 'index.html');

    const preview = await aiSessions.ensureSessionPreview({
      sessionId: session.id,
      durableProjectVersion: project.currentVersion,
    });
    const activeLease = await getActivePreviewLease(session.id);

    const apply = await aiSessions.applyCheckpointForTurn({
      sessionId: session.id,
      turnId: build.turn.id,
      durableProjectVersion: project.currentVersion,
    });
    const appliedSmokeState = apply.targetProjectVersion
      ? await readFile(project.id, apply.targetProjectVersion, 'smoke-state.txt')
      : null;
    const appliedIndex = apply.targetProjectVersion
      ? await readFile(project.id, apply.targetProjectVersion, 'index.html')
      : null;

    const cleanup = keepPreview
      ? null
      : await aiSessions.cleanupProjectPreviewRuntime({
          projectId: project.id,
          ownerId: SMOKE_OWNER_ID,
          reason: 'project-switch',
        });

    const sessionAfterApply = await aiSessions.getSession(session.id);
    const projectAfterApply = await db.query.projects.findFirst({
      where: eq(projects.id, project.id),
    });

    const checks = {
      planCompleted: plan.turn.status === 'completed',
      buildCompleted: build.turn.status === 'completed',
      workspaceChanged: workspaceSmokeState.includes(BUILD_MARKER) && workspaceIndex.includes(BUILD_MARKER),
      previewReady: preview.runtime.status === 'ready' && Boolean(preview.previewUrl),
      leaseRecorded: Boolean(activeLease),
      applyPromoted: apply.outcome === 'applied' && apply.targetProjectVersion === 2,
      durableChanged: appliedSmokeState?.includes(BUILD_MARKER) === true && appliedIndex?.includes(BUILD_MARKER) === true,
      sessionScopedSandbox: Boolean(sessionAfterApply?.boxWorkspaceId?.includes('-session-')),
    };
    const ok = Object.values(checks).every(Boolean);

    return NextResponse.json({
      ok,
      startedAt,
      completedAt: new Date().toISOString(),
      keepPreview,
      project: {
        id: project.id,
        currentVersionBefore: project.currentVersion,
        currentVersionAfter: projectAfterApply?.currentVersion ?? null,
      },
      session: {
        id: session.id,
        status: sessionAfterApply?.status ?? null,
        sandboxName: sessionAfterApply?.boxWorkspaceId ?? null,
        workspaceRoot,
      },
      turns: {
        plan: summarizeTurn(plan.turn),
        build: summarizeTurn(build.turn),
      },
      preview: {
        url: preview.previewUrl,
        status: preview.runtime.status,
        previewPort: preview.previewPort,
        supervisorPort: preview.runtime.supervisorPort,
        leaseId: activeLease?.id ?? null,
        leaseStatus: activeLease?.status ?? null,
        cleanup,
      },
      apply: {
        outcome: apply.outcome,
        promotable: apply.promotable,
        targetProjectVersion: apply.targetProjectVersion,
        durableProjectVersionBefore: apply.durableProjectVersionBefore,
        durableProjectVersionAfter: apply.durableProjectVersionAfter,
        changedPathCount: apply.diff.changedPathCount,
        changedPaths: apply.diff.changedEntries.map((entry) => entry.path),
      },
      checks,
    }, { status: ok ? 200 : 500 });
  } catch (error) {
    Sentry.captureException(error);

    return NextResponse.json({
      ok: false,
      startedAt,
      failedAt: new Date().toISOString(),
      projectId,
      sessionId,
      error: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}
