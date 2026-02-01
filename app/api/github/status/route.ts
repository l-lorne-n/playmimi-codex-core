import { NextResponse } from 'next/server';
import { db, users } from '@/lib/db';
import { eq } from 'drizzle-orm';
import { getUserRole } from '@/lib/auth';

export async function GET() {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const user = await db.query.users.findFirst({
    where: eq(users.clerkId, userInfo.userId),
    columns: { githubUsername: true },
  });

  return NextResponse.json({
    connected: !!user?.githubUsername,
    username: user?.githubUsername ?? null,
  });
}
