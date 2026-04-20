import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { db, projects } from '@/lib/db';
import { eq, desc, and, isNull } from 'drizzle-orm';
import { isValidAnyModelId, DEFAULT_MODEL, isModelAvailable } from '@/lib/models/config';
import { trackUser } from '@/lib/db/user-tracking';
import { copySampleToProject, deleteFile, listFiles } from '@/lib/storage';

const CODEX_DEFAULT_TEMPLATE = 'react_pixijs';

// 获取用户的所有项目
export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const userProjects = await db.query.projects.findMany({
    where: and(eq(projects.userId, userId), isNull(projects.deletedAt)),
    orderBy: [desc(projects.updatedAt)],
  });

  return NextResponse.json({ projects: userProjects });
}

// 创建新项目
export async function POST(request: NextRequest) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const { title, description, selectedModel: requestedModel, selectedEngine: requestedEngine } = body as {
    title?: string;
    description?: string;
    selectedModel?: string;
    selectedEngine?: string;
  };

  // Validate and set model (reject hidden/unavailable models)
  const selectedModel = requestedModel && isValidAnyModelId(requestedModel) && isModelAvailable(requestedModel)
    ? requestedModel
    : DEFAULT_MODEL;
  const selectedEngine = requestedEngine === 'codex' ? 'codex' : 'legacy';

  // 获取 PlayKit Game ID（MVP: 使用硬编码的统一 Game ID）
  const playkitGameId = process.env.NEXT_PUBLIC_PLAYKIT_GAME_ID || 'ac28ec12-9f26-4306-8ce2-a766ad048148';

  // 记录用户（用于将来邀请制度）
  trackUser(userId);

  // 创建项目
  // 注意：不在这里保存初始消息，由 chat API 统一处理
  // 避免消息重复（URL 中的 prompt 会通过 chat API 发送并保存）
  const [project] = await db
    .insert(projects)
    .values({
      userId,
      title: title || '未命名游戏',
      playkitGameId,
      selectedModel,
      currentVersion: 0,
    })
    .returning();

  if (selectedEngine !== 'codex') {
    return NextResponse.json({ project });
  }

  try {
    await copySampleToProject(CODEX_DEFAULT_TEMPLATE, project.id, 1);

    const [seededProject] = await db
      .update(projects)
      .set({ currentVersion: 1 })
      .where(eq(projects.id, project.id))
      .returning();

    return NextResponse.json({
      project: seededProject ?? {
        ...project,
        currentVersion: 1,
      },
    });
  } catch (error) {
    console.error(`[projects] Failed to seed Codex project ${project.id}:`, error);

    try {
      const seededFiles = await listFiles(project.id, 1);
      await Promise.all(
        seededFiles.map((file) => deleteFile(project.id, 1, file.path))
      );
    } catch (cleanupError) {
      console.error(`[projects] Failed to clean up seeded files for project ${project.id}:`, cleanupError);
    }

    return NextResponse.json(
      { error: 'Failed to initialize Codex project' },
      { status: 500 }
    );
  }

  return NextResponse.json({ project });
}
