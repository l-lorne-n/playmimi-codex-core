/**
 * 迁移脚本：从 projects 表导入已有用户到 users 表
 *
 * 运行方式：
 * npx tsx scripts/migrate-existing-users.ts
 *
 * 注意：运行前需要先运行 drizzle-kit 生成并应用 users 表的迁移
 */

import { db, projects, users } from '../lib/db';
import { sql } from 'drizzle-orm';

async function migrateExistingUsers() {
  console.log('开始迁移已有用户...');

  try {
    // 从 projects 表中获取所有唯一的 userId
    const result = await db.execute(sql`
      INSERT INTO users (clerk_id, created_at, last_active_at)
      SELECT DISTINCT
        user_id,
        MIN(created_at),
        MAX(updated_at)
      FROM projects
      WHERE user_id IS NOT NULL
      GROUP BY user_id
      ON CONFLICT (clerk_id) DO NOTHING
    `);

    console.log('迁移完成！');

    // 统计结果
    const userCount = await db.execute(sql`SELECT COUNT(*) as count FROM users`);
    console.log(`用户表中共有 ${userCount.rows[0].count} 个用户`);

  } catch (error) {
    console.error('迁移失败:', error);
    process.exit(1);
  }
}

migrateExistingUsers();
