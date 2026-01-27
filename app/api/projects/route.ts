import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { db, projects } from '@/lib/db';
import { eq, desc } from 'drizzle-orm';

// 获取用户的所有项目
export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const userProjects = await db.query.projects.findMany({
    where: eq(projects.userId, userId),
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
  const { title, description } = body as {
    title?: string;
    description?: string;
  };

  // 获取 PlayKit Game ID（MVP: 使用硬编码的统一 Game ID）
  const playkitGameId = process.env.NEXT_PUBLIC_PLAYKIT_GAME_ID || 'a976f7ae-8114-4595-a0d3-a005be2997cc';

  // 创建项目
  // 注意：不在这里保存初始消息，由 chat API 统一处理
  // 避免消息重复（URL 中的 prompt 会通过 chat API 发送并保存）
  const [project] = await db
    .insert(projects)
    .values({
      userId,
      title: title || '未命名游戏',
      playkitGameId,
      currentVersion: 0,
    })
    .returning();

  return NextResponse.json({ project });
}
