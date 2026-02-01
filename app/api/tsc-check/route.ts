import { auth } from '@clerk/nextjs/server';
import { db, projects } from '@/lib/db';
import { eq, and, isNull } from 'drizzle-orm';
import { runTscCheck } from '@/lib/agent/tsc-check';

export async function GET(request: Request) {
  // 1. Auth check
  const { userId } = await auth();
  if (!userId) {
    return new Response('Unauthorized', { status: 401 });
  }

  // 2. Parse query params
  const url = new URL(request.url);
  const projectId = url.searchParams.get('projectId');
  const versionStr = url.searchParams.get('version');

  if (!projectId || !versionStr) {
    return Response.json({ error: 'Missing projectId or version' }, { status: 400 });
  }

  const version = parseInt(versionStr, 10);
  if (isNaN(version) || version < 0) {
    return Response.json({ error: 'Invalid version' }, { status: 400 });
  }

  // 3. Verify project ownership
  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, projectId), isNull(projects.deletedAt)),
  });

  if (!project) {
    return Response.json({ error: 'Project not found' }, { status: 404 });
  }

  if (project.userId !== userId) {
    return Response.json({ error: 'Forbidden' }, { status: 403 });
  }

  // 4. Check conventionVer >= 2
  const conventionVer = project.conventionVer ?? 1;
  if (conventionVer < 2) {
    return Response.json({
      success: true,
      diagnostics: [],
      errorCount: 0,
      warningCount: 0,
      filesChecked: 0,
      message: 'TypeScript checking is not enabled for this project version.',
    });
  }

  // 5. Run tsc check
  try {
    const result = await runTscCheck(projectId, version);
    return Response.json(result);
  } catch (error) {
    console.error('[tsc-check] Error:', error);
    return Response.json(
      { error: 'Type check failed', message: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
