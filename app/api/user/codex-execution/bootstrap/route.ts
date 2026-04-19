import { NextRequest, NextResponse } from 'next/server';
import { getUserRole } from '@/lib/auth';
import {
  grantCodexExecutionEntitlement,
  isCodexExecutionBootstrapAllowed,
} from '@/lib/codex-execution-entitlements/service';
import { getHostTokenService } from '@/lib/host-tokens/server';

export async function POST(request: NextRequest) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!isCodexExecutionBootstrapAllowed()) {
    return NextResponse.json(
      {
        error: 'codex_bootstrap_not_allowed',
        message: 'Codex execution bootstrap is restricted to development and test environments.',
      },
      { status: 403 },
    );
  }

  const body = await request.json().catch(() => ({}));
  const hostTokenService = getHostTokenService();
  await hostTokenService.init();
  const hostSession = await hostTokenService.seedQaSession({
    userId: userInfo.userId,
    accessToken: typeof body.accessToken === 'string' && body.accessToken.trim()
      ? body.accessToken.trim()
      : `qa-access-token:${userInfo.userId}`,
    refreshToken: typeof body.refreshToken === 'string' && body.refreshToken.trim()
      ? body.refreshToken.trim()
      : `qa-refresh-token:${userInfo.userId}`,
    idToken: typeof body.idToken === 'string' && body.idToken.trim()
      ? body.idToken.trim()
      : undefined,
    accountId: typeof body.externalAccountId === 'string' && body.externalAccountId.trim()
      ? body.externalAccountId.trim()
      : `qa:${userInfo.userId}`,
    planType: typeof body.planType === 'string' && body.planType.trim()
      ? body.planType.trim()
      : 'qa-bootstrap',
    expiresInSeconds: typeof body.expiresInSeconds === 'number' && Number.isFinite(body.expiresInSeconds)
      ? Math.max(60, Math.floor(body.expiresInSeconds))
      : 3600,
    connectionSource: 'dev-bootstrap',
  });
  const entitlement = await grantCodexExecutionEntitlement({
    userId: userInfo.userId,
    connectionSource: 'dev-bootstrap',
    accountLabel: typeof body.accountLabel === 'string' && body.accountLabel.trim()
      ? body.accountLabel.trim()
      : 'QA bootstrap Codex account',
    externalAccountId: typeof body.externalAccountId === 'string' && body.externalAccountId.trim()
      ? body.externalAccountId.trim()
      : `qa:${userInfo.userId}`,
  });

  return NextResponse.json({
    entitlement,
    hostSession,
    bootstrapMode: 'development-test-only',
  });
}
