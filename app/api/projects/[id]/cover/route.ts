import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { db, projects } from '@/lib/db';
import { eq, and, isNull } from 'drizzle-orm';
import { generateCoverImage } from '@/lib/agent/image';
import { writeCoverImage } from '@/lib/blob';

/**
 * POST /api/projects/[id]/cover
 * 生成项目封面
 *
 * Body:
 * - prompt?: string - 自定义提示词（可选）
 * - regenerate?: boolean - 是否允许重新生成（可选）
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

  // 解析请求体
  let customPrompt: string | undefined;
  let regenerate = false;
  try {
    const body = await request.json();
    customPrompt = body.prompt;
    regenerate = body.regenerate === true;
  } catch {
    // 无请求体，使用默认行为
  }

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

  // 如果已有封面且不是重新生成模式，则不允许
  if (project.coverUrl && !regenerate) {
    return NextResponse.json({ error: 'Cover already exists' }, { status: 400 });
  }

  try {
    console.log(`[cover] Generating cover for project: ${projectId}${customPrompt ? ' (custom prompt)' : ''}${regenerate ? ' (regenerate)' : ''}`);
    const coverImage = await generateCoverImage(project.title, projectId, project.currentVersion, customPrompt);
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
