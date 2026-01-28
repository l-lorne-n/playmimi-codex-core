import { db } from './index';
import { users } from './schema';
import { eq } from 'drizzle-orm';

/**
 * 记录用户访问（首次登录或活跃时调用）
 * 使用 upsert 模式：如果用户不存在则创建，存在则更新最后活跃时间
 */
export async function trackUser(clerkId: string, email?: string | null): Promise<void> {
  try {
    // 检查用户是否存在
    const existingUser = await db.query.users.findFirst({
      where: eq(users.clerkId, clerkId),
    });

    if (existingUser) {
      // 更新最后活跃时间
      await db.update(users).set({
        lastActiveAt: new Date(),
        // 如果之前没有邮箱，现在有了，也更新
        ...(email && !existingUser.email ? { email } : {}),
      }).where(eq(users.clerkId, clerkId));
    } else {
      // 创建新用户记录
      await db.insert(users).values({
        clerkId,
        email: email ?? undefined,
      });
      console.log(`[user-tracking] New user recorded: ${clerkId}`);
    }
  } catch (error) {
    // 记录失败不应该阻止主流程
    console.error('[user-tracking] Failed to track user:', error);
  }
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
