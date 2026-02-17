import { NextRequest, NextResponse } from 'next/server';
import { db, users } from '@/lib/db';
import { eq } from 'drizzle-orm';
import { getUserRole } from '@/lib/auth';
import { isCustomModelId, type CustomModelId } from '@/lib/models/config';
import type { CustomModelProfileMap } from '@/lib/models/provider-config-types';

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
  const { enabledModels, customModelProfiles } = body as {
    enabledModels: string[];
    customModelProfiles?: CustomModelProfileMap;
  };

  if (!Array.isArray(enabledModels) || !enabledModels.every(isCustomModelId)) {
    return NextResponse.json({ error: 'Invalid model IDs' }, { status: 400 });
  }
  const enabledCustomModelIds = enabledModels as CustomModelId[];

  if (
    customModelProfiles &&
    (!customModelProfiles || typeof customModelProfiles !== 'object' || Array.isArray(customModelProfiles))
  ) {
    return NextResponse.json({ error: 'Invalid custom model profiles' }, { status: 400 });
  }

  if (customModelProfiles) {
    for (const [modelId, profile] of Object.entries(customModelProfiles)) {
      if (!isCustomModelId(modelId)) {
        return NextResponse.json({ error: 'Invalid custom model profile ID' }, { status: 400 });
      }
      if (!profile || typeof profile.contextLength !== 'number' || profile.contextLength <= 0) {
        return NextResponse.json({ error: 'Invalid custom model profile context length' }, { status: 400 });
      }
    }
  }

  const filteredProfiles: CustomModelProfileMap | undefined = customModelProfiles
    ? Object.fromEntries(
        Object.entries(customModelProfiles).filter(([modelId]) =>
          enabledCustomModelIds.includes(modelId as CustomModelId)
        )
      )
    : undefined;

  await db.update(users).set(
    filteredProfiles
      ? {
          enabledCustomModels: enabledModels,
          customModelProfiles: filteredProfiles,
        }
      : {
          enabledCustomModels: enabledModels,
        }
  ).where(eq(users.clerkId, userInfo.userId));

  return NextResponse.json({ success: true });
}
