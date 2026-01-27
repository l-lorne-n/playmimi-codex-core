import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { db, projects } from '@/lib/db';
import { eq, and, isNull } from 'drizzle-orm';
import { generateCoverImage } from '@/lib/agent/image';
import { writeCoverImage } from '@/lib/blob';

/**
 * POST /api/projects/[id]/cover
 * 生成项目封面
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

  // 获取项目（排除已删除的项目）
  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, projectId), isNull(projects.deletedAt)),
  });

  if (!project) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  // 验证所有权
  if (project.userId !== userId) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // MVP: 如果已有封面则不允许重新生成
  if (project.coverUrl) {
    return NextResponse.json({ error: 'Cover already exists' }, { status: 400 });
  }

  try {
    console.log(`[cover] Generating cover for project: ${projectId}`);
    const coverImage = await generateCoverImage(project.title);
    const coverUrl = await writeCoverImage(projectId, coverImage.base64, coverImage.mimeType);
    console.log(`[cover] Cover generated: ${coverUrl}`);

    await db.update(projects).set({
      coverUrl,
      updatedAt: new Date(),
    }).where(eq(projects.id, projectId));

    return NextResponse.json({
      success: true,
      coverUrl,
    });
  } catch (error) {
    console.error('Failed to generate cover:', error);
    return NextResponse.json(
      { error: 'Failed to generate cover' },
      { status: 500 }
    );
  }
}
