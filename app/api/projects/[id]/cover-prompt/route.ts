import { NextRequest, NextResponse } from 'next/server';
import { db, projects } from '@/lib/db';
import { eq, and, isNull } from 'drizzle-orm';
import { generateCoverPrompt } from '@/lib/agent/image';
import * as blob from '@/lib/storage';
import { getUserRole, isMaintainerOrAbove } from '@/lib/auth';

/**
 * POST /api/projects/[id]/cover-prompt
 * 生成封面提示词（AI 生成，需计费）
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

  try {
    console.log(`[cover-prompt] Generating prompt for project: ${projectId}`);

    // 读取项目文件
    const [artStyle, gameDesign] = await Promise.all([
      blob.readFile(projectId, project.currentVersion, '.mimo/art-style.md'),
      blob.readFile(projectId, project.currentVersion, '.mimo/game-design.md'),
    ]);

    // 生成提示词
    const prompt = await generateCoverPrompt(artStyle, gameDesign, project.title);

    console.log(`[cover-prompt] Prompt generated for: ${projectId}`);

    return NextResponse.json({
      success: true,
      prompt,
      hasArtStyle: !!artStyle,
      hasGameDesign: !!gameDesign,
    });
  } catch (error) {
    console.error('Failed to generate cover prompt:', error);
    return NextResponse.json(
      { error: 'Failed to generate cover prompt' },
      { status: 500 }
    );
  }
}
