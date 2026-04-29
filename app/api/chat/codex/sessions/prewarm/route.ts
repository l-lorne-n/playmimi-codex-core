import { auth } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { and, eq, isNull } from 'drizzle-orm';

import { createAiSessionService } from '@/lib/ai-sessions';
import { isCodexExecutionEntitlementRequired } from '@/lib/codex-execution-entitlements/guard';
import { getCodexExecutionEntitlement } from '@/lib/codex-execution-entitlements/service';
import { db, projects } from '@/lib/db';
import { getAgentRunnerName } from '@/lib/sandbox';

export const maxDuration = 600;

type PrewarmBody = {
  projectId?: string;
  codexSessionId?: string | null;
  executionMode?: 'build' | 'plan';
};

function resolveSandbox(executionMode: PrewarmBody['executionMode']) {
  return executionMode === 'plan' ? 'read-only' : 'danger-full-access';
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => null) as PrewarmBody | null;
  const projectId = body?.projectId?.trim();
  if (!projectId) {
    return NextResponse.json({ error: 'projectId is required' }, { status: 400 });
  }

  if (isCodexExecutionEntitlementRequired()) {
    const entitlement = await getCodexExecutionEntitlement(userId);
    if (!entitlement.connected) {
      return NextResponse.json({ error: 'Codex execution is not connected' }, { status: 403 });
    }
  }

  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, projectId), eq(projects.userId, userId), isNull(projects.deletedAt)),
  });

  if (!project) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  if (getAgentRunnerName() === 'opencode-cli') {
    return NextResponse.json({
      ok: true,
      status: 'skipped',
      reason: 'opencode-runtime-warms-on-submit',
      durationMs: Date.now() - startedAt,
    });
  }

  const aiSessions = createAiSessionService();
  const requestedSessionId = body?.codexSessionId?.trim();
  let session = requestedSessionId ? await aiSessions.getSession(requestedSessionId) : null;

  if (session && (session.projectId !== project.id || session.ownerId !== userId)) {
    session = null;
  }

  session ??= await aiSessions.getPreferredActiveSessionForProject({
    projectId: project.id,
    ownerId: userId,
  });

  if (!session) {
    session = await aiSessions.createSession({
      projectId: project.id,
      ownerId: userId,
      baseVersion: project.currentVersion,
      status: 'provisioning',
      activeWorkspaceVersion: 1,
      latestWorkspaceVersion: 1,
      boxStatus: 'unassigned',
    });
  }

  if (session.status === 'busy' || session.status === 'checkpointing') {
    return NextResponse.json({
      ok: true,
      status: 'skipped',
      reason: `session-${session.status}`,
      session: {
        id: session.id,
        status: session.status,
        boxStatus: session.boxStatus,
        baseVersion: session.baseVersion,
      },
      durationMs: Date.now() - startedAt,
    });
  }

  const warmedSession = await aiSessions.ensureCodexSessionRuntime(session.id, {
    sandbox: resolveSandbox(body?.executionMode),
  });

  return NextResponse.json({
    ok: true,
    status: 'ready',
    session: {
      id: warmedSession.id,
      status: warmedSession.status,
      boxStatus: warmedSession.boxStatus,
      baseVersion: warmedSession.baseVersion,
      workspaceVersion: warmedSession.activeWorkspaceVersion,
    },
    durationMs: Date.now() - startedAt,
  });
}
