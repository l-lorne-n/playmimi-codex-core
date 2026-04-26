import { NextRequest, NextResponse } from 'next/server';
import { db, projects } from '@/lib/db';
import { eq, and, isNull } from 'drizzle-orm';
import * as blob from '@/lib/storage';
import { createAiSessionService } from '@/lib/ai-sessions';
import { getUserRole, isMaintainerOrAbove } from '@/lib/auth';

/**
 * POST /api/projects/[id]/restore
 * Restore a previous version by copying it to a new version
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { userId, role } = userInfo;
  const { id: projectId } = await params;
  const body = await request.json();
  const { version: targetVersion, codexSessionId } = body as {
    version?: unknown;
    codexSessionId?: unknown;
  };

  if (typeof targetVersion !== 'number' || targetVersion < 1) {
    return NextResponse.json(
      { error: 'Invalid version number' },
      { status: 400 }
    );
  }

  try {
    const aiSessions = createAiSessionService();

    // Get the project (not deleted)
    const project = await db.query.projects.findFirst({
      where: and(eq(projects.id, projectId), isNull(projects.deletedAt)),
    });

    if (!project) {
      return NextResponse.json(
        { error: 'Project not found' },
        { status: 404 }
      );
    }

    // Verify ownership（maintainer 及以上可操作任意项目）
    if (project.userId !== userId && !isMaintainerOrAbove(role)) {
      return NextResponse.json(
        { error: 'Forbidden' },
        { status: 403 }
      );
    }

    // Codex lazy restore may also target the current head to clear a pending
    // historical baseline without creating a durable copy.
    const codexSessionIdValue = typeof codexSessionId === 'string' && codexSessionId.trim()
      ? codexSessionId.trim()
      : null;
    const isCodexRestoreIntent = Boolean(codexSessionIdValue);

    // Cannot restore to current or future version
    if (targetVersion > project.currentVersion || (targetVersion === project.currentVersion && !isCodexRestoreIntent)) {
      return NextResponse.json(
        { error: 'Can only restore to previous versions' },
        { status: 400 }
      );
    }

    // Get files from target version
    const targetFiles = await blob.listFiles(projectId, targetVersion);

    if (targetFiles.length === 0) {
      return NextResponse.json(
        { error: 'Target version has no files' },
        { status: 400 }
      );
    }

    if (isCodexRestoreIntent) {
      const session = await aiSessions.getSession(codexSessionIdValue!);
      if (!session || session.projectId !== projectId || session.ownerId !== userId) {
        return NextResponse.json(
          { error: 'Codex session not found for this project' },
          { status: 404 }
        );
      }

      const rebasedSession = await aiSessions.rebaseSessionToProjectVersion({
        sessionId: session.id,
        projectVersion: targetVersion,
        reason: 'restore-intent',
      });

      return NextResponse.json({
        success: true,
        mode: 'pending-base',
        restoredFrom: targetVersion,
        currentVersion: project.currentVersion,
        baseVersion: rebasedSession.baseVersion,
        sessionId: rebasedSession.id,
        workspaceVersion: rebasedSession.activeWorkspaceVersion,
      });
    }

    // Create new version
    const newVersion = project.currentVersion + 1;

    // Copy files from target version to new version
    await Promise.all(
      targetFiles.map(async (file) => {
        const response = await fetch(file.url);
        const contentType = response.headers.get('content-type') || '';

        if (contentType.startsWith('image/') || contentType.startsWith('audio/') || contentType.startsWith('video/')) {
          const arrayBuffer = await response.arrayBuffer();
          const base64 = Buffer.from(arrayBuffer).toString('base64');
          await blob.writeBinaryFile(projectId, newVersion, file.path, base64, contentType);
        } else {
          const content = await response.text();
          await blob.writeFile(projectId, newVersion, file.path, content);
        }
      })
    );

    // Update database version
    await db.update(projects).set({
      currentVersion: newVersion,
      updatedAt: new Date(),
    }).where(eq(projects.id, projectId));

    const terminatedSessions = await aiSessions.terminateProjectSessions(projectId, {
      lastErrorCode: 'durable_project_restored',
      lastErrorMessage: `Durable project version advanced to ${newVersion} by restoring version ${targetVersion}.`,
    });

    await Promise.all(
      terminatedSessions.map((session) => aiSessions.appendEvent({
        sessionId: session.id,
        projectId,
        type: 'codex.session.terminated.restore',
        payload: {
          restoredFromVersion: targetVersion,
          newDurableProjectVersion: newVersion,
          terminatedSessionId: session.id,
          previousBaseVersion: session.baseVersion,
        },
      })),
    );

    return NextResponse.json({
      success: true,
      newVersion,
      restoredFrom: targetVersion,
      terminatedCodexSessionCount: terminatedSessions.length,
    });
  } catch (error) {
    console.error('Failed to restore version:', error);
    return NextResponse.json(
      { error: 'Failed to restore version' },
      { status: 500 }
    );
  }
}
