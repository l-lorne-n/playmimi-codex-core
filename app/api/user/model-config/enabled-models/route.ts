import { NextRequest, NextResponse } from 'next/server';
import { db, users } from '@/lib/db';
import { eq } from 'drizzle-orm';
import { getUserRole } from '@/lib/auth';
import { isCustomModelId } from '@/lib/models/config';

/**
 * PUT /api/user/model-config/enabled-models
 * Update the list of enabled custom models
 * Body: { enabledModels: string[] }
 */
export async function PUT(request: NextRequest) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const { enabledModels } = body as { enabledModels: string[] };

  if (!Array.isArray(enabledModels) || !enabledModels.every(isCustomModelId)) {
    return NextResponse.json({ error: 'Invalid model IDs' }, { status: 400 });
  }

  await db.update(users).set({
    enabledCustomModels: enabledModels,
  }).where(eq(users.clerkId, userInfo.userId));

  return NextResponse.json({ success: true });
}
