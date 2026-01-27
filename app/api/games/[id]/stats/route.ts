import { NextRequest, NextResponse } from 'next/server';
import { db, projects } from '@/lib/db';
import { eq, sql, and, isNull } from 'drizzle-orm';

/**
 * POST /api/games/[id]/stats
 * 记录游戏统计（浏览/游玩）
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: gameId } = await params;

  try {
    const body = await request.json();
    const { type } = body; // 'view' 或 'play'

    if (!['view', 'play'].includes(type)) {
      return NextResponse.json(
        { error: 'Invalid stat type' },
        { status: 400 }
      );
    }

    // 只统计已发布且未删除的游戏
    const game = await db.query.projects.findFirst({
      where: and(
        eq(projects.id, gameId),
        eq(projects.isPublished, true),
        isNull(projects.deletedAt)
      ),
    });

    if (!game) {
      return NextResponse.json(
        { error: 'Game not found' },
        { status: 404 }
      );
    }

    // 增加计数
    if (type === 'view') {
      await db.update(projects)
        .set({ viewCount: sql`${projects.viewCount} + 1` })
        .where(eq(projects.id, gameId));
    } else {
      await db.update(projects)
        .set({ playCount: sql`${projects.playCount} + 1` })
        .where(eq(projects.id, gameId));
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Failed to record stat:', error);
    return NextResponse.json(
      { error: 'Failed to record stat' },
      { status: 500 }
    );
  }
}
