import { NextRequest, NextResponse } from 'next/server';
import { db, projects } from '@/lib/db';
import { eq, and, isNull } from 'drizzle-orm';
import { generateText } from 'ai';
import { getUserRole, isMaintainerOrAbove } from '@/lib/auth';
import { getGoogleModel } from '@/lib/models/providers';

// 生成项目标题
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { userId, role } = userInfo;
  const { id } = await params;

  // 验证项目所有权（排除已删除的项目），maintainer 及以上可操作任意项目
  const project = isMaintainerOrAbove(role)
    ? await db.query.projects.findFirst({
        where: and(eq(projects.id, id), isNull(projects.deletedAt)),
      })
    : await db.query.projects.findFirst({
        where: and(eq(projects.id, id), eq(projects.userId, userId), isNull(projects.deletedAt)),
      });

  if (!project) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  // 如果标题已经生成过，直接返回当前标题
  if (project.isTitleGenerated) {
    return NextResponse.json({ title: project.title, alreadyGenerated: true });
  }

  // 获取用户消息
  const body = await request.json();
  const { userMessage } = body as { userMessage: string };

  if (!userMessage) {
    return NextResponse.json({ error: 'No message provided' }, { status: 400 });
  }

  // Title generation is best-effort. In local/dev we often run without Google credentials.
  // Avoid noisy stack traces and just keep the existing title.
  if (!process.env.GOOGLE_AI_API_KEY) {
    return NextResponse.json({
      title: project.title,
      skipped: true,
      reason: 'google_key_missing',
    });
  }

  try {
    // 使用 Google AI 生成标题
    const model = getGoogleModel('gemini-2.5-flash');

    // 使用 AI 生成简短的标题
    const result = await generateText({
      model,
      prompt: `Based on this user request for a game, generate a very short title (3-5 words max, in the same language as the request).
Just output the title, nothing else. No quotes, no explanation.

User request: "${userMessage}"`,
    });

    const title = result.text.trim().slice(0, 50); // 限制长度

    // 更新项目标题并标记为已生成
    await db.update(projects).set({
      title,
      isTitleGenerated: true,
      updatedAt: new Date(),
    }).where(eq(projects.id, id));

    return NextResponse.json({ title });
  } catch (error) {
    console.error('[title] Failed to generate title:', error);
    // 如果生成失败，使用默认标题
    return NextResponse.json({ title: project.title });
  }
}
