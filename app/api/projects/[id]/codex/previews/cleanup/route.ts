import { auth } from '@clerk/nextjs/server';
import { and, eq, isNull } from 'drizzle-orm';

import { createAiSessionService } from '@/lib/ai-sessions';
import { db, projects } from '@/lib/db';
import { isCodexExecutionEntitlementRequired } from '@/lib/codex-execution-entitlements/guard';
import { getCodexExecutionEntitlement } from '@/lib/codex-execution-entitlements/service';

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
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

  const { id } = await params;
  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, id), eq(projects.userId, userId), isNull(projects.deletedAt)),
    columns: { id: true },
  });

  if (!project) {
    return new Response('Project not found', { status: 404 });
  }

  const aiSessions = createAiSessionService();
  const cleanup = await aiSessions.cleanupProjectPreviewRuntime({
    projectId: project.id,
    ownerId: userId,
    reason: 'project-switch',
  });

  return Response.json({
    ok: true,
    cleanup,
  });
}
