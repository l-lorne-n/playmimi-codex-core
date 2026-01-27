import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { db, projects } from '@/lib/db';
import { eq, and, isNull } from 'drizzle-orm';
import { isValidModelId } from '@/lib/models/config';

// Update project model
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const body = await request.json();
  const { selectedModel } = body as { selectedModel?: string };

  // Validate model
  if (!selectedModel || !isValidModelId(selectedModel)) {
    return NextResponse.json({ error: 'Invalid model' }, { status: 400 });
  }

  const [updated] = await db
    .update(projects)
    .set({
      selectedModel,
      updatedAt: new Date(),
    })
    .where(and(eq(projects.id, id), eq(projects.userId, userId), isNull(projects.deletedAt)))
    .returning();

  if (!updated) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  return NextResponse.json({ project: updated });
}
