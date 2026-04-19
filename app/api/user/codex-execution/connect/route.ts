import { NextRequest, NextResponse } from 'next/server';
import { getUserRole } from '@/lib/auth';
import { isCodexExecutionBootstrapAllowed } from '@/lib/codex-execution-entitlements/service';
import { loadHostTokenServerConfig } from '@/lib/host-tokens/server/config';
import { ensureBrowserCallbackServerStarted } from '@/lib/host-tokens/server/browser-callback-server';
import { getHostTokenService } from '@/lib/host-tokens/server';

export async function POST(request: NextRequest) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  await request.json().catch(() => ({}));
  const service = getHostTokenService();
  await service.init();
  ensureBrowserCallbackServerStarted(service, loadHostTokenServerConfig());
  const start = await service.beginBrowserOAuth(userInfo.userId);

  return NextResponse.json({
    ...start,
    supportsDevelopmentBootstrap: isCodexExecutionBootstrapAllowed(),
  }, { status: 201 });
}
