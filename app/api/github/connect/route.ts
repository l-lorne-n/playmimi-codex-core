import { NextResponse } from 'next/server';
import { db, users } from '@/lib/db';
import { eq } from 'drizzle-orm';
import { getUserRole } from '@/lib/auth';

export async function DELETE() {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  await db
    .update(users)
    .set({
      githubTokenEncrypted: null,
      githubTokenIv: null,
      githubUsername: null,
    })
    .where(eq(users.clerkId, userInfo.userId));

  return NextResponse.json({ success: true });
}
