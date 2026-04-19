import { NextRequest, NextResponse } from 'next/server';
import { db, projects } from '@/lib/db';
import { eq, and, isNull } from 'drizzle-orm';
import * as blob from '@/lib/storage';
import { getUserRole, isMaintainerOrAbove } from '@/lib/auth';
import { resolveDurableProjectVersion } from '@/lib/storage/versioning';

/**
 * GET /api/projects/[id]/files?version=X
 * 获取项目指定版本的所有文件及其 URL
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { userId, role } = userInfo;
  const { id: projectId } = await params;

  // 验证项目所有权（排除已删除的项目），maintainer 及以上可访问任意项目
  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, projectId), isNull(projects.deletedAt)),
  });

  if (!project) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  if (project.userId !== userId && !isMaintainerOrAbove(role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Safe-preview rule: API file reads default to the durable committed project
  // version and may only switch to another durable restore snapshot explicitly.
  const url = new URL(request.url);
  const versionParam = url.searchParams.get('version');
  const requestedVersion = versionParam ? parseInt(versionParam, 10) : null;
  const version = resolveDurableProjectVersion({
    currentVersion: project.currentVersion,
    requestedVersion,
  });

  if (isNaN(version) || version < 0) {
    return NextResponse.json({ error: 'Invalid version' }, { status: 400 });
  }

  try {
    // 获取文件列表
    const files = await blob.listFiles(projectId, version);

    // 构建文件映射 { path: url }
    const fileMap: Record<string, string> = {};
    for (const file of files) {
      fileMap[file.path] = file.url;
    }

    return NextResponse.json({
      version,
      files: fileMap,
      fileList: files,
    });
  } catch (error) {
    console.error('Failed to list files:', error);
    return NextResponse.json({ error: 'Failed to list files' }, { status: 500 });
  }
}
