import { auth } from '@clerk/nextjs/server';
import { and, eq, isNull } from 'drizzle-orm';

import { createAiSessionService } from '@/lib/ai-sessions';
import { buildCodexRuntimeModelSelection, isApplyCheckpointConflictError } from '@/lib/ai-sessions/service';
import {
  CODEX_CHAT_LIFECYCLE,
  CODEX_ENGINE_CAPABILITIES,
  buildCodexTurnReferences,
} from '@/lib/chat-engine-contract';
import { isCodexExecutionEntitlementRequired } from '@/lib/codex-execution-entitlements/guard';
import { getCodexExecutionEntitlement } from '@/lib/codex-execution-entitlements/service';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
import { db, projects } from '@/lib/db';

/**
 * POST /api/chat/codex/sessions/[sessionId]/turns/[turnId]/apply
 *
 * Explicit Box -> durable project boundary.
 * Turn completion alone never bumps project.currentVersion; only this route may
 * create a committed checkpoint intent/outcome for a Codex turn.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ sessionId: string; turnId: string }> },
) {
  const { userId } = await auth();
  if (!userId) {
    return new Response('Unauthorized', { status: 401 });
  }

  if (isCodexExecutionEntitlementRequired()) {
    const entitlement = await getCodexExecutionEntitlement(userId);
    if (!entitlement.connected) {
      return Response.json({ error: 'Codex execution entitlement required' }, { status: 403 });
    }
  }

  const { sessionId, turnId } = await params;
  const aiSessions = createAiSessionService();
  const session = await aiSessions.getSession(sessionId);

  if (!session) {
    return new Response('Session not found', { status: 404 });
  }

  if (session.ownerId !== userId) {
    return new Response('Forbidden', { status: 403 });
  }

  const turn = await aiSessions.getTurn(turnId);
  if (!turn || turn.sessionId !== sessionId) {
    return new Response('Turn not found', { status: 404 });
  }

  const payload = isRecord(turn.resultPayload) ? turn.resultPayload : null;
  const executionMode = typeof payload?.executionMode === 'string' ? payload.executionMode : null;
  if (executionMode === 'plan' || payload?.phase === 'plan-only') {
    return Response.json({
      ok: false,
      engine: 'codex',
      error: {
        code: 'codex_session_unusable',
        message: 'Apply is not available in Plan mode turns (chat-only).',
        retryable: false,
      },
    }, { status: 409 });
  }

  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, session.projectId), isNull(projects.deletedAt)),
    columns: {
      id: true,
      currentVersion: true,
    },
  });

  if (!project) {
    return new Response('Project not found', { status: 404 });
  }

  const references = buildCodexTurnReferences(sessionId, turnId);
  const modelSelection = buildCodexRuntimeModelSelection(turn.requestedModel);

  try {
    const outcome = await aiSessions.applyCheckpointForTurn({
      sessionId,
      turnId,
      durableProjectVersion: project.currentVersion,
    });

    return Response.json({
      ok: true,
      engine: 'codex',
      modelSelection,
      capabilities: CODEX_ENGINE_CAPABILITIES,
      lifecycle: CODEX_CHAT_LIFECYCLE,
      references,
      session: {
        id: outcome.session.id,
        status: outcome.session.status,
        baseVersion: outcome.session.baseVersion,
        lastCheckpointProjectVersion: outcome.session.lastCheckpointProjectVersion,
      },
      turn: {
        id: outcome.turn.id,
        status: outcome.turn.status,
        workspaceVersion: outcome.turn.workspaceVersion,
      },
      checkpoint: outcome.checkpoint,
      diff: outcome.diff,
      apply: {
        outcome: outcome.outcome,
        promotable: outcome.promotable,
        targetProjectVersion: outcome.targetProjectVersion,
        durableProjectVersionBefore: outcome.durableProjectVersionBefore,
        durableProjectVersionAfter: outcome.durableProjectVersionAfter,
        reason: outcome.reason,
      },
    });
  } catch (error) {
    if (isApplyCheckpointConflictError(error)) {
      return Response.json({
        ok: false,
        engine: 'codex',
        capabilities: CODEX_ENGINE_CAPABILITIES,
        lifecycle: CODEX_CHAT_LIFECYCLE,
        references,
        error: {
          code: 'codex_apply_conflict',
          message: error.message,
          durableProjectVersion: project.currentVersion,
          turnId,
          sessionId,
        },
      }, { status: 409 });
    }

    throw error;
  }
}
