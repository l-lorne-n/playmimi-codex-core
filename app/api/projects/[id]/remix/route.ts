import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { db, projects } from '@/lib/db';
import { eq, and, isNull } from 'drizzle-orm';
import * as blob from '@/lib/storage';
import * as Sentry from '@sentry/nextjs';
import { trackUser } from '@/lib/db/user-tracking';

/**
 * POST /api/projects/[id]/remix
 * 创建项目的 Remix 副本（复制源代码，不包含对话记录）
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id: sourceProjectId } = await params;

  return Sentry.startSpan(
    {
      op: 'remix.create',
      name: `Remix Project ${sourceProjectId}`,
    },
    async (span) => {
      try {
        // 获取源项目（必须已发布、允许 remix 且未删除）
        const sourceProject = await db.query.projects.findFirst({
          where: and(
            eq(projects.id, sourceProjectId),
            eq(projects.isPublished, true),
            isNull(projects.deletedAt)
          ),
        });

        if (!sourceProject) {
          return NextResponse.json(
            { error: 'Project not found or not published' },
            { status: 404 }
          );
        }

        if (!sourceProject.allowRemix) {
          return NextResponse.json(
            { error: 'This project does not allow remixing' },
            { status: 403 }
          );
        }

        span.setAttribute('source_version', sourceProject.currentVersion);

        // 记录用户（用于将来邀请制度）
        trackUser(userId);

        // 获取 PlayKit Game ID
        const playkitGameId = process.env.NEXT_PUBLIC_PLAYKIT_GAME_ID || 'ac28ec12-9f26-4306-8ce2-a766ad048148';

        // 创建新项目
        const [newProject] = await db
          .insert(projects)
          .values({
            userId,
            title: `${sourceProject.title} (Remix)`,
            isTitleGenerated: true,
            playkitGameId,
            selectedModel: sourceProject.selectedModel,
            currentVersion: 1, // 直接从版本 1 开始，因为我们要复制文件
            sourceProjectId: sourceProject.id,
          })
          .returning();

        span.setAttribute('new_project_id', newProject.id);

        // 复制源项目当前版本的文件到新项目的版本 1
        const sourceFiles = await blob.listFiles(sourceProject.id, sourceProject.currentVersion);

        await Promise.all(
          sourceFiles.map(async (file) => {
            const response = await fetch(file.url);
            const contentType = response.headers.get('content-type') || '';

            // 判断是否为二进制文件
            if (contentType.startsWith('image/') || contentType.startsWith('audio/') || contentType.startsWith('video/')) {
              // 二进制文件：读取为 ArrayBuffer 然后转 base64
              const arrayBuffer = await response.arrayBuffer();
              const base64 = Buffer.from(arrayBuffer).toString('base64');
              await blob.writeBinaryFile(newProject.id, 1, file.path, base64, contentType);
            } else {
              // 文本文件
              const content = await response.text();
              await blob.writeFile(newProject.id, 1, file.path, content);
            }
          })
        );

        span.setAttribute('files_copied', sourceFiles.length);

        return NextResponse.json({
          project: newProject,
          sourceProject: {
            id: sourceProject.id,
            title: sourceProject.title,
          },
        });
      } catch (error) {
        Sentry.captureException(error);
        console.error('Failed to remix project:', error);
        return NextResponse.json(
          { error: 'Failed to remix project' },
          { status: 500 }
        );
      }
    }
  );
}
