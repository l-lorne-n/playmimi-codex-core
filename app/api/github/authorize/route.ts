import { NextRequest, NextResponse } from 'next/server';
import { getUserRole } from '@/lib/auth';
import crypto from 'crypto';

export async function GET(request: NextRequest) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const clientId = process.env.GITHUB_OAUTH_CLIENT_ID;
  if (!clientId) {
    return NextResponse.json({ error: 'GitHub OAuth not configured' }, { status: 500 });
  }

  // Where to redirect the user after OAuth completes
  const redirectTo = request.nextUrl.searchParams.get('redirect_to') || '/';

  // Generate a random state to prevent CSRF
  const state = crypto.randomBytes(16).toString('hex');

  const githubUrl = new URL('https://github.com/login/oauth/authorize');
  githubUrl.searchParams.set('client_id', clientId);
  githubUrl.searchParams.set('scope', 'repo');
  githubUrl.searchParams.set('state', state);

  const response = NextResponse.redirect(githubUrl.toString());

  const cookieOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    maxAge: 300, // 5 minutes
    path: '/',
  };

  response.cookies.set('github_oauth_state', state, cookieOptions);
  response.cookies.set('github_oauth_redirect', redirectTo, cookieOptions);

  return response;
}
