import { NextRequest, NextResponse } from 'next/server';
import { db, projects } from '@/lib/db';
import { eq, desc, and, isNull } from 'drizzle-orm';

/**
 * GET /api/games
 * 获取已发布的游戏列表（公开 API，无需认证）
 */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const limit = Math.min(parseInt(url.searchParams.get('limit') || '20'), 50);
  const offset = Math.max(parseInt(url.searchParams.get('offset') || '0'), 0);

  try {
    const publishedGames = await db.query.projects.findMany({
      where: and(eq(projects.isPublished, true), eq(projects.isPublicListed, true), isNull(projects.deletedAt)),
      orderBy: [desc(projects.publishedAt)],
      limit,
      offset,
      columns: {
        id: true,
        title: true,
        playkitGameId: true,
        currentVersion: true,
        coverUrl: true,
        publishedAt: true,
        createdAt: true,
        allowRemix: true,
      },
    });

    return NextResponse.json({
      games: publishedGames,
      hasMore: publishedGames.length === limit,
    });
  } catch (error) {
    console.error('Failed to fetch published games:', error);
    return NextResponse.json(
      { error: 'Failed to fetch games' },
      { status: 500 }
    );
  }
}
