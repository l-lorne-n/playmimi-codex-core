import { NextRequest, NextResponse } from 'next/server';
import { db, projects } from '@/lib/db';
import { eq, and, isNull } from 'drizzle-orm';
import * as blob from '@/lib/storage';
import { trackUser } from '@/lib/db/user-tracking';
import { getUserRole, isMaintainerOrAbove } from '@/lib/auth';

/**
 * POST /api/projects/[id]/fork
 * 复制自己的项目（Fork）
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
  const { id: sourceProjectId } = await params;

  try {
    // 获取源项目（未删除）
    const sourceProject = await db.query.projects.findFirst({
      where: and(eq(projects.id, sourceProjectId), isNull(projects.deletedAt)),
    });

    if (!sourceProject) {
      return NextResponse.json(
        { error: 'Project not found' },
        { status: 404 }
      );
    }

    // 验证是项目所有者（maintainer 及以上可 fork 任意项目）
    if (sourceProject.userId !== userId && !isMaintainerOrAbove(role)) {
      return NextResponse.json(
        { error: 'You can only fork your own projects' },
        { status: 403 }
      );
    }

    // 记录用户（用于将来邀请制度）
    trackUser(userId);

    // 获取 PlayKit Game ID
    const playkitGameId = process.env.NEXT_PUBLIC_PLAYKIT_GAME_ID || 'ac28ec12-9f26-4306-8ce2-a766ad048148';

    // 创建新项目
    const [newProject] = await db
      .insert(projects)
      .values({
        userId,
        title: `${sourceProject.title} (Copy)`,
        isTitleGenerated: true,
        playkitGameId,
        selectedModel: sourceProject.selectedModel,
        currentVersion: 1,
        // 不设置 sourceProjectId，因为这是自己的副本
      })
      .returning();

    // 复制源项目当前版本的文件到新项目的版本 1
    const sourceFiles = await blob.listFiles(sourceProject.id, sourceProject.currentVersion);

    await Promise.all(
      sourceFiles.map(async (file) => {
        const response = await fetch(file.url);
        const contentType = response.headers.get('content-type') || '';

        if (contentType.startsWith('image/') || contentType.startsWith('audio/') || contentType.startsWith('video/')) {
          const arrayBuffer = await response.arrayBuffer();
          const base64 = Buffer.from(arrayBuffer).toString('base64');
          await blob.writeBinaryFile(newProject.id, 1, file.path, base64, contentType);
        } else {
          const content = await response.text();
          await blob.writeFile(newProject.id, 1, file.path, content);
        }
      })
    );

    return NextResponse.json({
      project: newProject,
    });
  } catch (error) {
    console.error('Failed to fork project:', error);
    return NextResponse.json(
      { error: 'Failed to fork project' },
      { status: 500 }
    );
  }
}
