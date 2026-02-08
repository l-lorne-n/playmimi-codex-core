import { NextRequest, NextResponse } from 'next/server';
import { db, projects, users } from '@/lib/db';
import { eq, and, isNull } from 'drizzle-orm';
import { isValidAnyModelId, isOfficialModelId, isCustomModelId, isModelAvailable } from '@/lib/models/config';
import { getUserRole, isMaintainerOrAbove } from '@/lib/auth';

// Update project model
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
  const body = await request.json();
  const { selectedModel } = body as { selectedModel?: string };

  // Validate model (official or custom)
  if (!selectedModel || !isValidAnyModelId(selectedModel)) {
    return NextResponse.json({ error: 'Invalid model' }, { status: 400 });
  }

  // For official models, check availability
  if (isOfficialModelId(selectedModel) && !isModelAvailable(selectedModel)) {
    return NextResponse.json({ error: 'This model is currently unavailable' }, { status: 400 });
  }

  // For custom models, verify the user has it enabled
  if (isCustomModelId(selectedModel)) {
    const user = await db.query.users.findFirst({
      where: eq(users.clerkId, userId),
      columns: { enabledCustomModels: true },
    });
    if (!user?.enabledCustomModels?.includes(selectedModel)) {
      return NextResponse.json({ error: 'Custom model not enabled' }, { status: 400 });
    }
  }

  // maintainer 及以上可操作任意项目
  const whereCondition = isMaintainerOrAbove(role)
    ? and(eq(projects.id, id), isNull(projects.deletedAt))
    : and(eq(projects.id, id), eq(projects.userId, userId), isNull(projects.deletedAt));

  const [updated] = await db
    .update(projects)
    .set({
      selectedModel,
      updatedAt: new Date(),
    })
    .where(whereCondition)
    .returning();

  if (!updated) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  }

  return NextResponse.json({ project: updated });
}
