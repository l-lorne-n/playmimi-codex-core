import { NextRequest, NextResponse } from 'next/server';
import { Octokit } from 'octokit';
import { db, users } from '@/lib/db';
import { eq } from 'drizzle-orm';
import { getUserRole } from '@/lib/auth';
import { encrypt } from '@/lib/github/crypto';

export async function GET(request: NextRequest) {
  const userInfo = await getUserRole();
  const redirectTo = request.cookies.get('github_oauth_redirect')?.value || '/';

  if (!userInfo) {
    return redirectWithCleanup(request, redirectTo, 'unauthorized');
  }

  const code = request.nextUrl.searchParams.get('code');
  const state = request.nextUrl.searchParams.get('state');
  const storedState = request.cookies.get('github_oauth_state')?.value;

  // Verify state to prevent CSRF
  if (!code || !state || state !== storedState) {
    return redirectWithCleanup(request, redirectTo, 'invalid_state');
  }

  try {
    // Exchange authorization code for access token
    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        client_id: process.env.GITHUB_OAUTH_CLIENT_ID,
        client_secret: process.env.GITHUB_OAUTH_CLIENT_SECRET,
        code,
      }),
    });

    const tokenData = await tokenRes.json();
    if (tokenData.error || !tokenData.access_token) {
      console.error('[github/callback] Token exchange failed:', tokenData.error);
      return redirectWithCleanup(request, redirectTo, 'token_failed');
    }

    const accessToken: string = tokenData.access_token;

    // Verify token and get username
    const octokit = new Octokit({ auth: accessToken });
    const { data: ghUser } = await octokit.rest.users.getAuthenticated();

    // Encrypt and store
    const { encrypted, iv } = encrypt(accessToken);
    await db
      .update(users)
      .set({
        githubTokenEncrypted: encrypted,
        githubTokenIv: iv,
        githubUsername: ghUser.login,
      })
      .where(eq(users.clerkId, userInfo.userId));

    return redirectWithCleanup(request, redirectTo);
  } catch (err) {
    console.error('[github/callback] Error:', err);
    return redirectWithCleanup(request, redirectTo, 'server_error');
  }
}

function redirectWithCleanup(
  request: NextRequest,
  redirectTo: string,
  error?: string,
) {
  const url = new URL(redirectTo, request.url);
  if (error) {
    url.searchParams.set('github_error', error);
  }

  const response = NextResponse.redirect(url);
  response.cookies.delete('github_oauth_state');
  response.cookies.delete('github_oauth_redirect');
  return response;
}
