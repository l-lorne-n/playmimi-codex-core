import { NextRequest, NextResponse } from 'next/server';
import { db, feedback, projects } from '@/lib/db';
import { eq, desc, and, isNull } from 'drizzle-orm';

/**
 * POST /api/games/[id]/feedback
 * 提交反馈（点赞或意见）
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: projectId } = await params;

  try {
    const body = await request.json();
    const { type, content } = body as { type: 'like' | 'suggestion'; content?: string };

    if (!type || !['like', 'suggestion'].includes(type)) {
      return NextResponse.json({ error: 'Invalid type' }, { status: 400 });
    }

    // 验证项目存在、已发布且未删除
    const project = await db.query.projects.findFirst({
      where: and(eq(projects.id, projectId), isNull(projects.deletedAt)),
    });

    if (!project || !project.isPublished) {
      return NextResponse.json({ error: 'Game not found' }, { status: 404 });
    }

    // 插入反馈
    await db.insert(feedback).values({
      projectId,
      type,
      content: content || null,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Failed to submit feedback:', error);
    return NextResponse.json(
      { error: 'Failed to submit feedback' },
      { status: 500 }
    );
  }
}

/**
 * GET /api/games/[id]/feedback
 * 获取反馈列表（仅项目所有者可访问）
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: projectId } = await params;

  try {
    // 获取反馈统计和列表
    const feedbackList = await db.query.feedback.findMany({
      where: eq(feedback.projectId, projectId),
      orderBy: [desc(feedback.createdAt)],
    });

    const likes = feedbackList.filter(f => f.type === 'like');
    const suggestions = feedbackList.filter(f => f.type === 'suggestion');

    return NextResponse.json({
      likeCount: likes.length,
      likes: likes.filter(l => l.content).map(l => ({
        content: l.content,
        createdAt: l.createdAt.toISOString(),
      })),
      suggestions: suggestions.map(s => ({
        content: s.content,
        createdAt: s.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('Failed to fetch feedback:', error);
    return NextResponse.json(
      { error: 'Failed to fetch feedback' },
      { status: 500 }
    );
  }
}
