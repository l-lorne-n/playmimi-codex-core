import { NextRequest, NextResponse } from 'next/server';
import { start } from 'workflow/api';
import { db, projects } from '@/lib/db';
import { eq, and, isNull } from 'drizzle-orm';
import { publishWorkflow } from '@/lib/workflows/publish-workflow';
import { getUserRole, isMaintainerOrAbove } from '@/lib/auth';

// Publish workflow includes cover image generation
// Set a reasonable timeout of 2 minutes
export const maxDuration = 120;

/**
 * POST /api/projects/[id]/publish
 * 发布或取消发布项目（使用 Workflow 实现）
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { userId, role } = userInfo;
  const { id: projectId } = await params;

  // 获取项目（排除已删除的项目）
  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, projectId), isNull(projects.deletedAt)),
  });

  if (!project) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  // 验证所有权（maintainer 及以上可操作任意项目）
  if (project.userId !== userId && !isMaintainerOrAbove(role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // 检查是否有文件（version > 0）
  if (project.currentVersion === 0) {
    return NextResponse.json(
      { error: 'Cannot publish empty project' },
      { status: 400 }
    );
  }

  try {
    const body = await request.json();
    const shouldPublish = body.publish !== false; // 默认为发布
    const isPublicListed = typeof body.isPublicListed === 'boolean' ? body.isPublicListed : undefined;

    // 启动发布 Workflow
    const run = await start(publishWorkflow, [{
      projectId,
      projectTitle: project.title,
      publish: shouldPublish,
      isPublicListed,
      currentCoverUrl: project.coverUrl,
      currentVersion: project.currentVersion,
    }]);

    console.log("[publish] Workflow started, runId:", run.runId);

    // 返回可恢复的流式响应
    return new Response(run.readable, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "x-workflow-run-id": run.runId,
      },
    });
  } catch (error) {
    console.error('Failed to start publish workflow:', error);
    return NextResponse.json(
      { error: 'Failed to publish project' },
      { status: 500 }
    );
  }
}
