import { NextRequest, NextResponse } from 'next/server';
import { db, users } from '@/lib/db';
import { eq } from 'drizzle-orm';
import { getUserRole } from '@/lib/auth';
import { encrypt } from '@/lib/crypto';
import type { CustomProviderType } from '@/lib/models/config';

const VALID_PROVIDERS: CustomProviderType[] = ['anthropic', 'google', 'openai', 'openrouter'];

const PROVIDER_COLUMNS: Record<CustomProviderType, { encrypted: keyof typeof users.$inferSelect; iv: keyof typeof users.$inferSelect }> = {
  anthropic: { encrypted: 'anthropicKeyEncrypted', iv: 'anthropicKeyIv' },
  google: { encrypted: 'googleKeyEncrypted', iv: 'googleKeyIv' },
  openai: { encrypted: 'openaiKeyEncrypted', iv: 'openaiKeyIv' },
  openrouter: { encrypted: 'openrouterKeyEncrypted', iv: 'openrouterKeyIv' },
};

/**
 * GET /api/user/model-config
 * Returns provider connection status and enabled models (never returns actual keys)
 */
export async function GET() {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const user = await db.query.users.findFirst({
    where: eq(users.clerkId, userInfo.userId),
  });

  return NextResponse.json({
    providers: {
      anthropic: !!user?.anthropicKeyEncrypted,
      google: !!user?.googleKeyEncrypted,
      openai: !!user?.openaiKeyEncrypted,
      openrouter: !!user?.openrouterKeyEncrypted,
    },
    enabledModels: user?.enabledCustomModels ?? [],
  });
}

/**
 * PUT /api/user/model-config
 * Save or disconnect an API key for a provider
 * Body: { provider: 'anthropic'|'google'|'openai'|'openrouter', apiKey: string|null }
 */
export async function PUT(request: NextRequest) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const { provider, apiKey } = body as { provider: string; apiKey: string | null };

  if (!VALID_PROVIDERS.includes(provider as CustomProviderType)) {
    return NextResponse.json({ error: 'Invalid provider' }, { status: 400 });
  }

  const cols = PROVIDER_COLUMNS[provider as CustomProviderType];

  if (apiKey) {
    const { encrypted, iv } = encrypt(apiKey);
    await db.update(users).set({
      [cols.encrypted]: encrypted,
      [cols.iv]: iv,
    }).where(eq(users.clerkId, userInfo.userId));
  } else {
    // Disconnect: clear key
    await db.update(users).set({
      [cols.encrypted]: null,
      [cols.iv]: null,
    }).where(eq(users.clerkId, userInfo.userId));
  }

  return NextResponse.json({ success: true });
}
