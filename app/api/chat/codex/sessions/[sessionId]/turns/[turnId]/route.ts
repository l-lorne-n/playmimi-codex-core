import { auth } from '@clerk/nextjs/server';

import { createAiSessionService } from '@/lib/ai-sessions';
import { buildCodexRuntimeModelSelection } from '@/lib/ai-sessions/service';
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

export async function GET(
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

  const existingTurn = await aiSessions.getTurn(turnId);
  if (!existingTurn || existingTurn.sessionId !== sessionId) {
    return new Response('Turn not found', { status: 404 });
  }

  const turn = await aiSessions.syncCodexTurn(sessionId, turnId).catch(() => existingTurn);
  const payload = isRecord(turn.resultPayload) ? turn.resultPayload : null;
  const daemon = payload && isRecord(payload.daemon) ? payload.daemon : null;
  const imagePreviews = aiSessions.getTurnImagePreviews(turn);
  const references = buildCodexTurnReferences(sessionId, turnId);
  const modelSelection = buildCodexRuntimeModelSelection(turn.requestedModel);

  return Response.json({
    ok: true,
    engine: 'codex',
    modelSelection,
    capabilities: CODEX_ENGINE_CAPABILITIES,
    lifecycle: CODEX_CHAT_LIFECYCLE,
    references,
    session: {
      id: session.id,
      projectId: session.projectId,
      status: session.status,
      activeWorkspaceVersion: session.activeWorkspaceVersion,
      latestWorkspaceVersion: session.latestWorkspaceVersion,
    },
    turn: {
      id: turn.id,
      sessionId: turn.sessionId,
      status: turn.status,
      requestText: turn.requestText,
      requestedModel: turn.requestedModel,
      resultSummary: turn.resultSummary,
      errorCode: turn.errorCode,
      errorMessage: turn.errorMessage,
      acceptedAt: turn.acceptedAt,
      completedAt: turn.completedAt,
      threadId: typeof payload?.threadId === 'string' ? payload.threadId : session.codexSessionId,
      daemonPhase: typeof daemon?.phase === 'string' ? daemon.phase : null,
      turnStatus: typeof payload?.turnStatus === 'string' ? payload.turnStatus : null,
      agentText: typeof payload?.agentText === 'string' ? payload.agentText : null,
      imagePreviews,
      messageCount: Array.isArray(daemon?.messages) ? daemon.messages.length : 0,
      eventsPath: references.eventsPath,
      applyPath: references.applyPath,
    },
  });
}
