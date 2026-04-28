import { auth } from '@clerk/nextjs/server';

import { createAiSessionService } from '@/lib/ai-sessions';
import { buildCodexRuntimeModelSelection } from '@/lib/ai-sessions/service';
import {
  CODEX_CHAT_LIFECYCLE,
  CODEX_ENGINE_CAPABILITIES,
  buildCodexSessionPreviewPath,
  buildCodexSessionResumePath,
  buildCodexTurnReferences,
} from '@/lib/chat-engine-contract';
import { isCodexExecutionEntitlementRequired } from '@/lib/codex-execution-entitlements/guard';
import { getCodexExecutionEntitlement } from '@/lib/codex-execution-entitlements/service';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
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

  const { sessionId } = await params;
  const aiSessions = createAiSessionService();
  const session = await aiSessions.getSession(sessionId);

  if (!session) {
    return new Response('Session not found', { status: 404 });
  }

  if (session.ownerId !== userId) {
    return new Response('Forbidden', { status: 403 });
  }

  const turns = await aiSessions.listTurns(sessionId);
  const latestTurnRecord = turns.at(0) ?? null;
  const latestTurn = latestTurnRecord ? await aiSessions.syncCodexTurn(sessionId, latestTurnRecord.id).catch(() => latestTurnRecord) : null;
  const modelSelection = buildCodexRuntimeModelSelection(latestTurn?.requestedModel ?? null);

  return Response.json({
    ok: true,
    engine: 'codex',
    modelSelection,
    capabilities: CODEX_ENGINE_CAPABILITIES,
    lifecycle: CODEX_CHAT_LIFECYCLE,
    session: {
      id: session.id,
      status: session.status,
      baseVersion: session.baseVersion,
      workspaceVersion: session.activeWorkspaceVersion,
      latestWorkspaceVersion: session.latestWorkspaceVersion,
      resumePath: session.codexResumePath ?? buildCodexSessionResumePath(session.id),
      preview: {
        livePath: buildCodexSessionPreviewPath(session.id),
        historicalPathTemplate: `${buildCodexSessionPreviewPath(session.id)}?version={version}`,
      },
    },
    latestTurn: latestTurn
      ? {
        id: latestTurn.id,
        state: latestTurn.status,
        references: buildCodexTurnReferences(sessionId, latestTurn.id),
      }
      : null,
  });
}
