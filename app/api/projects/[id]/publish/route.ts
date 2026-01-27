import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { db, projects } from '@/lib/db';
import { eq } from 'drizzle-orm';
import { generateCoverImage } from '@/lib/agent/image';
import { writeCoverImage } from '@/lib/blob';

/**
 * POST /api/projects/[id]/publish
 * 发布或取消发布项目
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id: projectId } = await params;

  // 获取项目
  const project = await db.query.projects.findFirst({
    where: eq(projects.id, projectId),
  });

  if (!project) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  // 验证所有权
  if (project.userId !== userId) {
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

    let coverUrl = project.coverUrl;

    // 首次发布且没有封面时，自动生成封面
    if (shouldPublish && !coverUrl) {
      try {
        console.log(`[publish] Generating cover for project: ${projectId}`);
        const coverImage = await generateCoverImage(project.title);
        coverUrl = await writeCoverImage(projectId, coverImage.base64, coverImage.mimeType);
        console.log(`[publish] Cover generated: ${coverUrl}`);
      } catch (coverError) {
        // 封面生成失败不阻止发布
        console.error('[publish] Failed to generate cover:', coverError);
      }
    }

    await db.update(projects).set({
      isPublished: shouldPublish,
      publishedAt: shouldPublish ? new Date() : null,
      coverUrl,
      updatedAt: new Date(),
    }).where(eq(projects.id, projectId));

    // 获取更新后的项目数据
    const updatedProject = await db.query.projects.findFirst({
      where: eq(projects.id, projectId),
    });

    return NextResponse.json({
      success: true,
      isPublished: shouldPublish,
      coverUrl: updatedProject?.coverUrl,
      viewCount: updatedProject?.viewCount || 0,
      playCount: updatedProject?.playCount || 0,
      publishedAt: updatedProject?.publishedAt?.toISOString(),
    });
  } catch (error) {
    console.error('Failed to publish project:', error);
    return NextResponse.json(
      { error: 'Failed to publish project' },
      { status: 500 }
    );
  }
}
