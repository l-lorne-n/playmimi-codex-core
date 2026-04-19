import { NextResponse } from 'next/server';

import { getUserRole } from '@/lib/auth';
import { loadHostTokenServerConfig } from '@/lib/host-tokens/server/config';
import { ensureBrowserCallbackServerStarted } from '@/lib/host-tokens/server/browser-callback-server';
import { getHostTokenService } from '@/lib/host-tokens/server';

export async function GET() {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const service = getHostTokenService();
    await service.init();
    ensureBrowserCallbackServerStarted(service, loadHostTokenServerConfig());
    const start = await service.beginBrowserOAuth(userInfo.userId);
    return NextResponse.json(start, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to begin browser OAuth' },
      { status: 500 },
    );
  }
}
