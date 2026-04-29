import { auth } from '@clerk/nextjs/server';

import { createAiSessionService } from '@/lib/ai-sessions';
import { buildCodexRuntimeModelSelection } from '@/lib/ai-sessions/service';
import type { AiSessionTurnRecord } from '@/lib/ai-sessions';
import {
  CODEX_CHAT_LIFECYCLE,
  CODEX_ENGINE_CAPABILITIES,
  buildCodexTurnReferences,
  type ChatEngineTurnState,
} from '@/lib/chat-engine-contract';
import { isCodexExecutionEntitlementRequired } from '@/lib/codex-execution-entitlements/guard';
import { getCodexExecutionEntitlement } from '@/lib/codex-execution-entitlements/service';
import { getAgentRunnerName, getSandboxProviderName } from '@/lib/sandbox';

type FeedEvent = {
  id: string;
  cursor: string;
  sequence: number;
  kind: 'status' | 'text-delta';
  status?: ChatEngineTurnState;
  message: string;
  deltaText?: string;
  createdAt: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function buildFeedEvents(turn: AiSessionTurnRecord): FeedEvent[] {
  const payload = isRecord(turn.resultPayload) ? turn.resultPayload : null;
  const phase = typeof payload?.phase === 'string' ? payload.phase : null;
  const executionMode = typeof payload?.executionMode === 'string' ? payload.executionMode : null;
  const isPlanOnly = executionMode === 'plan' || phase === 'plan-only';
  const sandboxProvider = getSandboxProviderName();
  const engineDisplayName = getAgentRunnerName() === 'opencode-cli'
    ? (sandboxProvider === 'vercel-sandbox' ? 'Vercel OpenCode' : 'OpenCode')
    : 'Codex';
  const sessionSurface = sandboxProvider === 'vercel-sandbox' ? 'Vercel sandbox session' : 'Box daemon';
  const agentText = typeof payload?.agentText === 'string' ? payload.agentText : '';
  const completedAt = turn.completedAt ?? turn.updatedAt;
  const events: FeedEvent[] = [
    {
      id: `${turn.id}:1`,
      cursor: `${turn.id}:1`,
      sequence: 1,
      kind: 'status',
      status: 'accepted',
      message: isPlanOnly
        ? `Plan mode turn accepted (chat-only; no ${sessionSurface} writes).`
        : `${engineDisplayName} turn accepted and queued on the ${sessionSurface}.`,
      createdAt: turn.acceptedAt,
    },
  ];

  if (turn.status === 'streaming' || turn.status === 'completed' || turn.status === 'failed' || turn.status === 'cancelled') {
    events.push({
      id: `${turn.id}:2`,
      cursor: `${turn.id}:2`,
      sequence: 2,
      kind: 'status',
      status: 'streaming',
      message: isPlanOnly
        ? `${engineDisplayName} plan (read-only) is executing the turn.`
        : `${sessionSurface} is executing the turn.`,
      createdAt: turn.updatedAt,
    });
  }

  if (turn.status === 'completed' && agentText.trim()) {
    events.push({
      id: `${turn.id}:3`,
      cursor: `${turn.id}:3`,
      sequence: 3,
      kind: 'text-delta',
      message: `${engineDisplayName} assistant response is available.`,
      deltaText: `${agentText.trim()}\n`,
      createdAt: completedAt,
    });
  }

  if (turn.status === 'completed' || turn.status === 'failed' || turn.status === 'cancelled') {
    const terminalSequence = events.length + 1;
    events.push({
      id: `${turn.id}:${terminalSequence}`,
      cursor: `${turn.id}:${terminalSequence}`,
      sequence: terminalSequence,
      kind: 'status',
      status: turn.status,
      message: turn.status === 'completed'
        ? `${engineDisplayName} turn completed.`
        : turn.errorMessage ?? `${engineDisplayName} turn failed.`,
      createdAt: completedAt,
    });
  }

  return events;
}

function filterAfterCursor(events: FeedEvent[], cursor: string | null): { events: FeedEvent[]; nextCursor: string | null } {
  if (!cursor) {
    return {
      events,
      nextCursor: events.at(-1)?.cursor ?? null,
    };
  }

  const index = events.findIndex((event) => event.cursor === cursor);
  const filtered = index >= 0 ? events.slice(index + 1) : events;

  return {
    events: filtered,
    nextCursor: filtered.at(-1)?.cursor ?? cursor,
  };
}

export async function GET(
  request: Request,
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
    console.warn('[codex-events] session not found', { sessionId, turnId, userId });
    return new Response('Session not found', { status: 404 });
  }

  if (session.ownerId !== userId) {
    console.warn('[codex-events] forbidden: owner mismatch', {
      sessionId,
      turnId,
      sessionOwnerId: session.ownerId,
      callerUserId: userId,
    });
    return new Response('Forbidden', { status: 403 });
  }

  const existingTurn = await aiSessions.getTurn(turnId);
  if (!existingTurn || existingTurn.sessionId !== sessionId) {
    console.warn('[codex-events] turn not found / mismatch', {
      sessionId,
      turnId,
      turnExists: !!existingTurn,
      turnSessionId: existingTurn?.sessionId ?? null,
    });
    return new Response('Turn not found', { status: 404 });
  }

  const existingPayload = isRecord(existingTurn.resultPayload) ? existingTurn.resultPayload : null;
  const phase = typeof existingPayload?.phase === 'string' ? existingPayload.phase : null;
  const executionMode = typeof existingPayload?.executionMode === 'string' ? existingPayload.executionMode : null;
  const isPlanOnly = executionMode === 'plan' || phase === 'plan-only';

  // Legacy host-only plan turns recorded without a daemon run id; those can't be synced.
  // Daemon-backed plan turns should sync normally (they are still executed by the Box daemon).
  const shouldSkipSync = isPlanOnly && !existingTurn.codexRunId;
  const turn = shouldSkipSync
    ? existingTurn
    : await aiSessions.syncCodexTurn(sessionId, turnId).catch(() => existingTurn);
  const imagePreviews = aiSessions.getTurnImagePreviews(turn);

  const url = new URL(request.url);
  const cursor = url.searchParams.get('cursor');
  const feed = buildFeedEvents(turn);
  const { events, nextCursor } = filterAfterCursor(feed, cursor);
  const done = turn.status === 'completed' || turn.status === 'failed' || turn.status === 'cancelled';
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
      status: session.status,
    },
    turn: {
      id: turn.id,
      sessionId: turn.sessionId,
      state: turn.status,
      acceptedAt: turn.acceptedAt,
      completedAt: turn.completedAt,
      resultSummary: turn.resultSummary,
      errorCode: turn.errorCode,
      errorMessage: turn.errorMessage,
      imagePreviews,
    },
    events,
    cursor: nextCursor,
    done,
    pollAfterMs: done ? null : 700,
  });
}
