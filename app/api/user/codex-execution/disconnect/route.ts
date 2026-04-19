import { NextResponse } from 'next/server';
import { getUserRole } from '@/lib/auth';
import { revokeCodexExecutionEntitlement } from '@/lib/codex-execution-entitlements/service';
import { getHostTokenService } from '@/lib/host-tokens/server';

export async function POST() {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const hostTokenService = getHostTokenService();
  await hostTokenService.init();
  await hostTokenService.revokeUserSessions(userInfo.userId);
  const entitlement = await revokeCodexExecutionEntitlement(userInfo.userId);
  return NextResponse.json({ entitlement });
}
