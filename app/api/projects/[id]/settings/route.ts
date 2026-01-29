import { NextRequest, NextResponse } from 'next/server';
import { db, projects } from '@/lib/db';
import { eq, and, isNull } from 'drizzle-orm';
import { getUserRole, isMaintainerOrAbove } from '@/lib/auth';

/**
 * PATCH /api/projects/[id]/settings
 * 更新项目设置（如 allowRemix）
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { userId, role } = userInfo;
  const { id: projectId } = await params;

  try {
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

    const body = await request.json();
    const updateData: Record<string, unknown> = {
      updatedAt: new Date(),
    };

    // 更新 allowRemix 设置
    if (typeof body.allowRemix === 'boolean') {
      updateData.allowRemix = body.allowRemix;
    }

    // 更新 isPublicListed 设置
    if (typeof body.isPublicListed === 'boolean') {
      updateData.isPublicListed = body.isPublicListed;
    }

    // 更新 publishedVersion 设置
    if (typeof body.publishedVersion === 'number') {
      updateData.publishedVersion = body.publishedVersion;
    }

    await db.update(projects).set(updateData).where(eq(projects.id, projectId));

    // 获取更新后的项目
    const updatedProject = await db.query.projects.findFirst({
      where: eq(projects.id, projectId),
      columns: {
        id: true,
        allowRemix: true,
        isPublicListed: true,
        publishedVersion: true,
      },
    });

    return NextResponse.json({
      success: true,
      allowRemix: updatedProject?.allowRemix,
      isPublicListed: updatedProject?.isPublicListed,
      publishedVersion: updatedProject?.publishedVersion,
    });
  } catch (error) {
    console.error('Failed to update project settings:', error);
    return NextResponse.json(
      { error: 'Failed to update settings' },
      { status: 500 }
    );
  }
}
