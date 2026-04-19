import { db, users } from './index';
import { eq } from 'drizzle-orm';

const LAST_ACTIVE_UPDATE_INTERVAL_MS = 5 * 60 * 1000;

async function upsertTrackedUser(clerkId: string, email?: string | null): Promise<void> {
  const existingUser = await db.query.users.findFirst({
    where: eq(users.clerkId, clerkId),
    columns: {
      clerkId: true,
      email: true,
      lastActiveAt: true,
    },
  });

  if (existingUser) {
    const now = new Date();
    const shouldRefreshLastActive = !existingUser.lastActiveAt
      || now.getTime() - existingUser.lastActiveAt.getTime() >= LAST_ACTIVE_UPDATE_INTERVAL_MS;
    const shouldBackfillEmail = Boolean(email && !existingUser.email);

    if (shouldRefreshLastActive || shouldBackfillEmail) {
      await db.update(users).set({
        ...(shouldRefreshLastActive ? { lastActiveAt: now } : {}),
        ...(shouldBackfillEmail ? { email: email ?? undefined } : {}),
      }).where(eq(users.clerkId, clerkId));
    }
    return;
  }

  await db.insert(users).values({
    clerkId,
    email: email ?? undefined,
  });
  console.log(`[user-tracking] New user recorded: ${clerkId}`);
}

/**
 * 记录用户访问（首次登录或活跃时调用）
 * 使用 upsert 模式：如果用户不存在则创建，存在则更新最后活跃时间
 */
export async function trackUser(clerkId: string, email?: string | null): Promise<void> {
  try {
    await upsertTrackedUser(clerkId, email);
  } catch (error) {
    // 记录失败不应该阻止主流程
    console.error('[user-tracking] Failed to track user:', error);
  }
}

/**
 * 确保 users 表中存在当前 Clerk 用户。
 * 这是带强语义的入口：失败时抛错，让依赖 FK 的受保护流程尽早失败。
 */
export async function ensureTrackedUser(clerkId: string, email?: string | null): Promise<void> {
  await upsertTrackedUser(clerkId, email);
}

/**
 * 检查用户是否已记录
 */
export async function isUserTracked(clerkId: string): Promise<boolean> {
  const user = await db.query.users.findFirst({
    where: eq(users.clerkId, clerkId),
  });
  return !!user;
}
