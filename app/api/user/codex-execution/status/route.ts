import { NextResponse } from 'next/server';
import { getUserRole } from '@/lib/auth';
import {
  getCodexExecutionEntitlement,
  markCodexExecutionEntitlementChecked,
  isCodexExecutionBootstrapAllowed,
} from '@/lib/codex-execution-entitlements/service';
import { getHostTokenService } from '@/lib/host-tokens/server';

export async function GET() {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const entitlement = await markCodexExecutionEntitlementChecked(userInfo.userId);
  const hostTokenService = getHostTokenService();
  await hostTokenService.init();
  const hostSession = await hostTokenService.getLatestSessionForUser(userInfo.userId);

  return NextResponse.json({
    entitlement,
    hostSession,
    supportsDevelopmentBootstrap: isCodexExecutionBootstrapAllowed(),
  });
}

export async function HEAD() {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return new Response(null, { status: 401 });
  }

  const entitlement = await getCodexExecutionEntitlement(userInfo.userId);

  return new Response(null, {
    status: entitlement.connected ? 204 : 404,
    headers: {
      'x-codex-entitlement-status': entitlement.status,
    },
  });
}
