import { NextRequest, NextResponse } from 'next/server';
import { db, projects, messages, aiSessionTurns } from '@/lib/db';
import { eq, and, isNull, asc } from 'drizzle-orm';
import { getUserRole, isMaintainerOrAbove } from '@/lib/auth';
import { createAiSessionService } from '@/lib/ai-sessions';
import { buildCodexPseudoTranscript } from '@/lib/ai-sessions/codex-pseudo-stream';

// 获取单个项目详情
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { userId, role } = userInfo;
  const { id } = await params;

  // maintainer 及以上可查看任意项目，普通用户只能查看自己的
  const project = isMaintainerOrAbove(role)
    ? await db.query.projects.findFirst({
        where: and(eq(projects.id, id), isNull(projects.deletedAt)),
      })
    : await db.query.projects.findFirst({
        where: and(eq(projects.id, id), eq(projects.userId, userId), isNull(projects.deletedAt)),
      });

  if (!project) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  // 获取项目消息
  const projectMessages = await db.query.messages.findMany({
    where: eq(messages.projectId, id),
    orderBy: (messages, { asc }) => [asc(messages.createdAt)],
  });

  const codexTurns = await db.query.aiSessionTurns.findMany({
    where: eq(aiSessionTurns.projectId, id),
    orderBy: [asc(aiSessionTurns.createdAt)],
  });

  const aiSessions = createAiSessionService();
  const projectSessions = await aiSessions.listProjectSessions(id);

  const usableCodexSessions = projectSessions.filter((session) => (
    session.ownerId === userId
    && session.terminatedAt === null
    && session.status !== 'terminated'
    && session.status !== 'failed'
    && session.boxStatus === 'ready'
    && session.boxWorkingDirectory !== null
  ));
  const usableCodexSessionIds = new Set(usableCodexSessions.map((session) => session.id));
  const latestUnappliedCodexTurn = [...codexTurns].reverse().find((turn) => {
    if (turn.appliedProjectVersion !== null || !usableCodexSessionIds.has(turn.sessionId)) {
      return false;
    }

    const session = usableCodexSessions.find((candidate) => candidate.id === turn.sessionId);
    return Boolean(
      session
      && turn.baseVersion === session.baseVersion
      && turn.workspaceVersion === session.activeWorkspaceVersion
    );
  }) ?? null;

  // Keep Codex preview session stable during apply and after historical restore.
  // A newly prewarmed current-head session must not steal the preview from an
  // older restored session that owns the latest unapplied workspace turn.
  const previewCodexSession = latestUnappliedCodexTurn
    ? usableCodexSessions.find((session) => session.id === latestUnappliedCodexTurn.sessionId) ?? null
    : [...usableCodexSessions].sort((left, right) => right.lastActiveAt.localeCompare(left.lastActiveAt))[0] ?? null;

  // During checkpointing we should not expose an interactive turn to apply again.
  const interactiveCodexSession = previewCodexSession?.status === 'checkpointing'
    ? null
    : previewCodexSession;

  const latestActiveCodexTurn = interactiveCodexSession
    ? [...codexTurns].reverse().find((turn) => (
        turn.sessionId === interactiveCodexSession.id
        && turn.baseVersion === interactiveCodexSession.baseVersion
        && turn.workspaceVersion === interactiveCodexSession.activeWorkspaceVersion
        && turn.appliedProjectVersion == null
      )) ?? null
    : null;

  const codexMessages = codexTurns
    .filter((turn) => {
      const payload = turn.resultPayload as unknown;
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return true;
      }
      const record = payload as Record<string, unknown>;
      const executionMode = record.executionMode;
      const phase = record.phase;
      if (executionMode === 'plan') {
        return false;
      }
      return phase !== 'plan-only';
    })
    .map((turn) => ({
      id: `codex-turn-${turn.id}`,
      role: 'assistant' as const,
      content: buildCodexPseudoTranscript({
        id: turn.id,
        sessionId: turn.sessionId,
        projectId: turn.projectId,
        baseVersion: turn.baseVersion,
        workspaceVersion: turn.workspaceVersion,
        requestText: turn.requestText,
        requestedModel: turn.requestedModel,
        status: turn.status,
        codexRunId: turn.codexRunId,
        errorCode: turn.errorCode,
        errorMessage: turn.errorMessage,
        resultSummary: turn.resultSummary,
        resultPayload: turn.resultPayload ?? {},
        appliedProjectVersion: turn.appliedProjectVersion,
        acceptedAt: turn.acceptedAt.toISOString(),
        completedAt: turn.completedAt?.toISOString() ?? null,
        createdAt: turn.createdAt.toISOString(),
        updatedAt: turn.updatedAt.toISOString(),
      }),
      versionBefore: turn.baseVersion,
      createdAt: turn.createdAt,
      toolCalls: undefined,
      versionCreated: turn.appliedProjectVersion ?? undefined,
      rawMessages: undefined,
    }))
    .filter((message) => message.content.trim().length > 0);

  const mergedMessages = [...projectMessages, ...codexMessages].sort(
    (left, right) => left.createdAt.getTime() - right.createdAt.getTime(),
  );

  const previewSessionHasBuildTurn = previewCodexSession
    ? codexTurns.some((turn) => {
        if (turn.sessionId !== previewCodexSession.id) {
          return false;
        }
        const payload = turn.resultPayload as unknown;
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          return false;
        }
        return (payload as Record<string, unknown>).executionMode === 'build';
      })
    : false;

  return NextResponse.json({
    project,
    messages: mergedMessages,
    codexPreviewSession: previewCodexSession
      ? {
        sessionId: previewCodexSession.id,
        sessionStatus: previewCodexSession.status,
        baseVersion: previewCodexSession.baseVersion,
        workspaceVersion: previewCodexSession.activeWorkspaceVersion,
        hasBuildTurn: previewSessionHasBuildTurn,
        latestTurn: latestActiveCodexTurn
          ? {
            id: latestActiveCodexTurn.id,
            state: latestActiveCodexTurn.status,
          }
          : null,
      }
      : null,
  });
}

// 更新项目
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { userId, role } = userInfo;
  const { id } = await params;
  const body = await request.json();
  const { title } = body as { title?: string };

  // maintainer 及以上可操作任意项目
  const whereCondition = isMaintainerOrAbove(role)
    ? and(eq(projects.id, id), isNull(projects.deletedAt))
    : and(eq(projects.id, id), eq(projects.userId, userId), isNull(projects.deletedAt));

  const [updated] = await db
    .update(projects)
    .set({
      title,
      updatedAt: new Date(),
    })
    .where(whereCondition)
    .returning();

  if (!updated) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  return NextResponse.json({ project: updated });
}

// 删除项目（软删除）
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { userId, role } = userInfo;
  const { id } = await params;

  // 软删除（maintainer 及以上可操作任意项目）
  const whereCondition = isMaintainerOrAbove(role)
    ? and(eq(projects.id, id), isNull(projects.deletedAt))
    : and(eq(projects.id, id), eq(projects.userId, userId), isNull(projects.deletedAt));

  const [deleted] = await db
    .update(projects)
    .set({ deletedAt: new Date() })
    .where(whereCondition)
    .returning();

  if (!deleted) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  return NextResponse.json({ success: true });
}
