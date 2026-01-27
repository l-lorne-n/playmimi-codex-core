import { NextRequest, NextResponse } from 'next/server';
import { db, projects } from '@/lib/db';
import { eq, and } from 'drizzle-orm';
import * as blob from '@/lib/blob';

/**
 * GET /api/play/[id]
 * 获取已发布游戏的信息和文件（公开 API，无需认证）
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: gameId } = await params;

  try {
    // 获取游戏（必须已发布）
    const game = await db.query.projects.findFirst({
      where: and(
        eq(projects.id, gameId),
        eq(projects.isPublished, true)
      ),
      columns: {
        id: true,
        title: true,
        playkitGameId: true,
        currentVersion: true,
        publishedAt: true,
        allowRemix: true,
      },
    });

    if (!game) {
      return NextResponse.json(
        { error: 'Game not found or not published' },
        { status: 404 }
      );
    }

    // 获取文件列表
    const files = await blob.listFiles(game.id, game.currentVersion);
    const fileMap: Record<string, string> = {};
    for (const file of files) {
      fileMap[file.path] = file.url;
    }

    return NextResponse.json({
      game,
      files: fileMap,
    });
  } catch (error) {
    console.error('Failed to fetch game:', error);
    return NextResponse.json(
      { error: 'Failed to fetch game' },
      { status: 500 }
    );
  }
}
