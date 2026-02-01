import { NextRequest, NextResponse } from 'next/server';
import { Octokit } from 'octokit';
import { db, users } from '@/lib/db';
import { eq } from 'drizzle-orm';
import { getUserRole } from '@/lib/auth';
import { encrypt } from '@/lib/github/crypto';

export async function POST(request: NextRequest) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { token } = (await request.json()) as { token?: string };
  if (!token) {
    return NextResponse.json({ error: 'Token is required' }, { status: 400 });
  }

  try {
    const octokit = new Octokit({ auth: token });
    const { data: ghUser } = await octokit.rest.users.getAuthenticated();
    const username = ghUser.login;

    const { encrypted, iv } = encrypt(token);

    await db
      .update(users)
      .set({
        githubTokenEncrypted: encrypted,
        githubTokenIv: iv,
        githubUsername: username,
      })
      .where(eq(users.clerkId, userInfo.userId));

    return NextResponse.json({ username });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status;
    if (status === 401) {
      return NextResponse.json({ error: 'Invalid token' }, { status: 400 });
    }
    console.error('[github/connect] Error:', err);
    return NextResponse.json({ error: 'Failed to connect' }, { status: 500 });
  }
}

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
