import { NextRequest, NextResponse } from 'next/server';
import { db, projects } from '@/lib/db';
import { eq, and, isNull } from 'drizzle-orm';
import * as blob from '@/lib/storage';
import { createAiSessionService } from '@/lib/ai-sessions';
import { getUserRole, isMaintainerOrAbove } from '@/lib/auth';
import { resolveDurableProjectVersion } from '@/lib/storage/versioning';

/**
 * GET /api/projects/[id]/file?path=prompts/npc.js&version=1
 * 读取单个文件内容
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { userId, role } = userInfo;
  const { id: projectId } = await params;

  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, projectId), isNull(projects.deletedAt)),
  });

  if (!project) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  if (project.userId !== userId && !isMaintainerOrAbove(role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const url = new URL(request.url);
  const filePath = url.searchParams.get('path');
  const versionParam = url.searchParams.get('version');
  const requestedVersion = versionParam ? parseInt(versionParam, 10) : null;
  const version = resolveDurableProjectVersion({
    currentVersion: project.currentVersion,
    requestedVersion,
  });

  if (!filePath) {
    return NextResponse.json({ error: 'Missing path parameter' }, { status: 400 });
  }

  try {
    const content = await blob.readFile(projectId, version, filePath);
    if (content === null) {
      return NextResponse.json({ error: 'File not found' }, { status: 404 });
    }
    return NextResponse.json({ path: filePath, version, content });
  } catch (error) {
    console.error('Failed to read file:', error);
    return NextResponse.json({ error: 'Failed to read file' }, { status: 500 });
  }
}

/**
 * PUT /api/projects/[id]/file
 * body: { path: string, content: string, version?: number }
 * 写入单个文件内容（覆盖当前版本）
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { userId, role } = userInfo;
  const { id: projectId } = await params;

  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, projectId), isNull(projects.deletedAt)),
  });

  if (!project) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  if (project.userId !== userId && !isMaintainerOrAbove(role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await request.json();
  const { path: filePath, content } = body as { path?: string; content?: string };

  if (!filePath || typeof content !== 'string') {
    return NextResponse.json({ error: 'Missing path or content' }, { status: 400 });
  }

  const version = project.currentVersion;
  const aiSessions = createAiSessionService();

  try {
    const url = await blob.writeFile(projectId, version, filePath, content);
    const terminatedSessions = await aiSessions.terminateProjectSessions(projectId, {
      lastErrorCode: 'durable_project_edited',
      lastErrorMessage: `Durable project version ${version} was edited directly, so Box workspace state must be reapplied explicitly.`,
    });

    await Promise.all(
      terminatedSessions.map((session) => aiSessions.appendEvent({
        sessionId: session.id,
        projectId,
        type: 'codex.session.terminated.manual-durable-edit',
        payload: {
          editedPath: filePath,
          durableProjectVersion: version,
          terminatedSessionId: session.id,
          previousBaseVersion: session.baseVersion,
        },
      })),
    );

    return NextResponse.json({ path: filePath, version, url });
  } catch (error) {
    console.error('Failed to write file:', error);
    return NextResponse.json({ error: 'Failed to write file' }, { status: 500 });
  }
}
