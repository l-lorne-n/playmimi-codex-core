import { auth, currentUser } from '@clerk/nextjs/server';

export type UserRole = 'player' | 'developer' | 'maintainer' | 'administrator' | 'super_admin' | 'creator';

const MAINTAINER_ROLES: UserRole[] = ['maintainer', 'administrator', 'super_admin', 'creator'];

export function isMaintainerOrAbove(role: string | undefined): boolean {
  return role ? MAINTAINER_ROLES.includes(role as UserRole) : false;
}

export async function getUserRole(): Promise<{ userId: string; role: UserRole } | null> {
  const { userId } = await auth();
  if (!userId) return null;

  const user = await currentUser();
  if (!user) return null;

  const role = (user.publicMetadata?.role as UserRole) || 'player';
  return { userId, role };
}
