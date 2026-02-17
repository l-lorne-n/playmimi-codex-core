import { NextRequest, NextResponse } from 'next/server';
import { db, projects } from '@/lib/db';
import { eq, and, isNull } from 'drizzle-orm';
import * as blob from '@/lib/storage';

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
    // 获取游戏（必须已发布且未删除）
    const game = await db.query.projects.findFirst({
      where: and(
        eq(projects.id, gameId),
        eq(projects.isPublished, true),
        isNull(projects.deletedAt)
      ),
      columns: {
        id: true,
        title: true,
        playkitGameId: true,
        currentVersion: true,
        publishedVersion: true,
        publishedAt: true,
        allowRemix: true,
        aiGameplayEnabled: true,
      },
    });

    if (!game) {
      return NextResponse.json(
        { error: 'Game not found or not published' },
        { status: 404 }
      );
    }

    // 使用发布版本（如果有），否则使用当前版本（兼容旧数据）
    const versionToServe = game.publishedVersion ?? game.currentVersion;

    // 获取文件列表
    const files = await blob.listFiles(game.id, versionToServe);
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
