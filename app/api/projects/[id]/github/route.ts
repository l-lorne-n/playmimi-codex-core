import { NextRequest, NextResponse } from 'next/server';
import { db, projects } from '@/lib/db';
import { eq, and, isNull } from 'drizzle-orm';
import { getUserRole, isMaintainerOrAbove } from '@/lib/auth';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { userId, role } = userInfo;
  const { id } = await params;

  const project = isMaintainerOrAbove(role)
    ? await db.query.projects.findFirst({
        where: and(eq(projects.id, id), isNull(projects.deletedAt)),
        columns: { githubRepo: true, githubLastPushedVersion: true, githubLastPushedAt: true },
      })
    : await db.query.projects.findFirst({
        where: and(eq(projects.id, id), eq(projects.userId, userId), isNull(projects.deletedAt)),
        columns: { githubRepo: true, githubLastPushedVersion: true, githubLastPushedAt: true },
      });

  if (!project) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  return NextResponse.json({
    repo: project.githubRepo ?? null,
    lastPushedVersion: project.githubLastPushedVersion ?? null,
    lastPushedAt: project.githubLastPushedAt ?? null,
  });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { userId, role } = userInfo;
  const { id } = await params;
  const { repo } = (await request.json()) as { repo?: string };

  if (!repo || !/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(repo)) {
    return NextResponse.json({ error: 'Invalid repo format. Use owner/repo' }, { status: 400 });
  }

  const whereCondition = isMaintainerOrAbove(role)
    ? and(eq(projects.id, id), isNull(projects.deletedAt))
    : and(eq(projects.id, id), eq(projects.userId, userId), isNull(projects.deletedAt));

  const [updated] = await db
    .update(projects)
    .set({ githubRepo: repo, updatedAt: new Date() })
    .where(whereCondition)
    .returning();

  if (!updated) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  return NextResponse.json({ repo });
}
