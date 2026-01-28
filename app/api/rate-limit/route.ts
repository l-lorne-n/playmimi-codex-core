import { NextRequest } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { db, userRateLimits } from '@/lib/db';
import { eq } from 'drizzle-orm';

// Cooldown period: 3 minutes (180 seconds)
const COOLDOWN_MS = 3 * 60 * 1000;

export async function GET(request: NextRequest) {
  const { userId } = await auth();
  if (!userId) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const rateLimit = await db.query.userRateLimits.findFirst({
    where: eq(userRateLimits.userId, userId),
  });

  if (!rateLimit) {
    return Response.json({ canSend: true, remainingSeconds: 0 });
  }

  const elapsed = Date.now() - rateLimit.lastFreeMessageAt.getTime();
  const remainingSeconds = Math.max(0, Math.ceil((COOLDOWN_MS - elapsed) / 1000));

  return Response.json({
    canSend: remainingSeconds === 0,
    remainingSeconds,
    lastMessageAt: rateLimit.lastFreeMessageAt.toISOString(),
  });
}
