import { auth } from '@clerk/nextjs/server';
import { and, eq, isNull } from 'drizzle-orm';

import { createAiSessionService } from '@/lib/ai-sessions';
import { isPreviewRuntimeError } from '@/lib/ai-sessions/service';
import {
  CODEX_CHAT_LIFECYCLE,
  CODEX_ENGINE_CAPABILITIES,
  buildCodexSessionPreviewPath,
} from '@/lib/chat-engine-contract';
import { db, projects } from '@/lib/db';
import { isCodexExecutionEntitlementRequired } from '@/lib/codex-execution-entitlements/guard';
import { getCodexExecutionEntitlement } from '@/lib/codex-execution-entitlements/service';
import {
  buildPreviewErrorContract,
  buildUnknownPreviewStartupErrorContract,
} from '@/lib/preview/preview-error-contract';
export async function GET(
  request: Request,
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

  const url = new URL(request.url);
  const versionParam = url.searchParams.get('version');
  const parsedPreviewVersion = versionParam ? Number.parseInt(versionParam, 10) : null;

  if (parsedPreviewVersion !== null && (!Number.isInteger(parsedPreviewVersion) || parsedPreviewVersion < 1)) {
    return Response.json({ error: 'Invalid version query parameter.' }, { status: 400 });
  }

  const previewVersion = parsedPreviewVersion;

  try {
    const preview = await aiSessions.ensureSessionPreview({
      sessionId: session.id,
      durableProjectVersion: project.currentVersion,
      previewVersion,
    });

    return Response.json({
      ok: true,
      engine: 'codex',
      capabilities: CODEX_ENGINE_CAPABILITIES,
      lifecycle: CODEX_CHAT_LIFECYCLE,
      preview: {
        path: buildCodexSessionPreviewPath(session.id),
        target: preview.target,
        readonly: preview.readonly,
        requestedVersion: preview.requestedVersion,
        durableProjectVersion: preview.durableProjectVersion,
        workspaceRoot: preview.workspaceRoot,
        port: preview.previewPort,
        url: preview.previewUrl,
        healthUrl: preview.healthUrl,
        runtime: preview.runtime,
      },
      session: {
        id: preview.session.id,
        status: preview.session.status,
        baseVersion: preview.session.baseVersion,
        workspaceVersion: preview.session.activeWorkspaceVersion,
      },
    });
  } catch (error) {
    if (isPreviewRuntimeError(error)) {
      const contract = buildPreviewErrorContract(error.code, sessionId, previewVersion);

      return Response.json({
        ok: false,
        engine: 'codex',
        capabilities: CODEX_ENGINE_CAPABILITIES,
        lifecycle: CODEX_CHAT_LIFECYCLE,
        error: contract.error,
      }, { status: contract.status });
    }

    const contract = buildUnknownPreviewStartupErrorContract(sessionId, previewVersion);

    return Response.json({
      ok: false,
      engine: 'codex',
      capabilities: CODEX_ENGINE_CAPABILITIES,
      lifecycle: CODEX_CHAT_LIFECYCLE,
      error: contract.error,
    }, { status: contract.status });
  }
}
