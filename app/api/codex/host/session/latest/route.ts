import { NextResponse } from 'next/server';

import { getUserRole } from '@/lib/auth';
import { getHostTokenService } from '@/lib/host-tokens/server';

export async function GET() {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const service = getHostTokenService();
    await service.init();
    const session = await service.getLatestSessionForUser(userInfo.userId);
    if (!session) {
      return NextResponse.json({ found: false });
    }
    return NextResponse.json({ found: true, session });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load latest host token session' },
      { status: 500 },
    );
  }
}
