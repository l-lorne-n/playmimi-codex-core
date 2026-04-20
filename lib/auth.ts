import { auth, currentUser } from '@clerk/nextjs/server';
import { ensureTrackedUser } from '@/lib/db/user-tracking';
import { retryTransient } from '@/lib/retry';

export type UserRole = 'player' | 'developer' | 'maintainer' | 'administrator' | 'super_admin' | 'creator';

const MAINTAINER_ROLES: UserRole[] = ['maintainer', 'administrator', 'super_admin', 'creator'];

export function isMaintainerOrAbove(role: string | undefined): boolean {
  return role ? MAINTAINER_ROLES.includes(role as UserRole) : false;
}

export async function getUserRole(): Promise<{ userId: string; role: UserRole } | null> {
  const { userId } = await auth();
  if (!userId) return null;

  // currentUser() hits Clerk's US API — retry transient TLS/ECONNRESET failures
  // that are routine from mainland China.
  const user = await retryTransient(() => currentUser(), { label: 'clerk-currentUser' });
  if (!user) return null;

  const email = user.primaryEmailAddress?.emailAddress
    ?? user.emailAddresses.find((entry) => Boolean(entry.emailAddress))?.emailAddress
    ?? null;

  await ensureTrackedUser(userId, email);

  const role = (user.publicMetadata?.role as UserRole) || 'player';
  return { userId, role };
}
