import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';

// ToolCall 类型 (legacy, for backward compatibility)
export interface ToolCall {
  id: string;
  toolName: string;
  input: Record<string, unknown>;
  output?: unknown;
}

// AI SDK ModelMessage 类型 (用于保存完整的消息历史)
// 这是简化版本，完整版本来自 "ai" 包
export type StoredModelMessage = {
  role: "user" | "assistant" | "tool";
  content: unknown; // string | ContentPart[]
};

// users 表 - 追踪平台用户，便于将来实现邀请制度
export const users = sqliteTable('users', {
  clerkId: text('clerk_id').primaryKey(), // Clerk 用户 ID
  email: text('email'), // 用户邮箱（可选，从 Clerk 获取）
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()), // 首次记录时间
  lastActiveAt: integer('last_active_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()), // 最后活跃时间
  githubTokenEncrypted: text('github_token_encrypted'),
  githubTokenIv: text('github_token_iv'),
  githubUsername: text('github_username'),
  // Custom model provider API keys (AES-256-GCM encrypted)
  anthropicKeyEncrypted: text('anthropic_key_encrypted'),
  anthropicKeyIv: text('anthropic_key_iv'),
  googleKeyEncrypted: text('google_key_encrypted'),
  googleKeyIv: text('google_key_iv'),
  openaiKeyEncrypted: text('openai_key_encrypted'),
  openaiKeyIv: text('openai_key_iv'),
  openrouterKeyEncrypted: text('openrouter_key_encrypted'),
  openrouterKeyIv: text('openrouter_key_iv'),
  // JSON array of enabled custom model IDs, e.g. ["custom:anthropic/claude-sonnet-4", "custom:openai/gpt-4o"]
  enabledCustomModels: text('enabled_custom_models', { mode: 'json' }).$type<string[]>(),
});

// projects 表
export const projects = sqliteTable('projects', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull(), // Clerk 用户 ID
  title: text('title').notNull(),
  isTitleGenerated: integer('is_title_generated', { mode: 'boolean' }).notNull().default(false), // 标题是否已由 AI 生成
  currentVersion: integer('current_version').notNull().default(0),
  publishedVersion: integer('published_version'), // 发布时锁定的版本号
  playkitGameId: text('playkit_game_id').notNull(),
  selectedModel: text('selected_model').notNull().default('gemini-3-flash-paid'), // 选择的 AI 模型
  isPublished: integer('is_published', { mode: 'boolean' }).notNull().default(false),
  isPublicListed: integer('is_public_listed', { mode: 'boolean' }).notNull().default(true),
  publishedAt: integer('published_at', { mode: 'timestamp' }),
  coverUrl: text('cover_url'), // AI 生成的封面图 URL
  viewCount: integer('view_count').notNull().default(0),
  playCount: integer('play_count').notNull().default(0),
  allowRemix: integer('allow_remix', { mode: 'boolean' }).notNull().default(true), // 是否允许他人 Remix
  sourceProjectId: text('source_project_id'), // Remix 来源项目 ID（如果是 remix 的话）
  // 内容审核字段
  shouldFlag: integer('should_flag', { mode: 'boolean' }).notNull().default(false), // 明确违规（色情、法西斯等）
  manualExaminationRequired: integer('manual_examination_required', { mode: 'boolean' }).notNull().default(false), // 需要人工审核
  moderationReason: text('moderation_reason'), // 审核原因说明
  moderatedAt: integer('moderated_at', { mode: 'timestamp' }), // 审核时间
  conventionVer: integer('convention_ver').notNull().default(2), // 项目规范版本：1=legacy, 2=TypeScript
  githubRepo: text('github_repo'),
  githubLastPushedVersion: integer('github_last_pushed_version'),
  githubLastPushedAt: integer('github_last_pushed_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
  deletedAt: integer('deleted_at', { mode: 'timestamp' }), // 软删除时间戳，null 表示未删除
});

// messages 表
export const messages = sqliteTable('messages', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  role: text('role', { enum: ['user', 'assistant'] }).notNull(),
  content: text('content').notNull(),
  toolCalls: text('tool_calls', { mode: 'json' }).$type<ToolCall[]>(), // legacy: 简化的tool call记录
  // 完整的AI SDK消息格式，用于正确重建对话历史（包括tool calls和thought signatures）
  rawMessages: text('raw_messages', { mode: 'json' }).$type<StoredModelMessage[]>(),
  versionCreated: integer('version_created'), // 此消息触发创建的版本号
  versionBefore: integer('version_before'), // 发送消息时的版本号
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
});

// feedback 表 - 用户反馈（点赞和意见）
export const feedback = sqliteTable('feedback', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  type: text('type', { enum: ['like', 'suggestion'] }).notNull(),
  content: text('content'), // 推荐理由或意见内容
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
});

// userRateLimits 表 - 用户发送消息的速率限制
export const userRateLimits = sqliteTable('user_rate_limits', {
  userId: text('user_id').primaryKey(),
  lastFreeMessageAt: integer('last_free_message_at', { mode: 'timestamp' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
});

// 类型导出
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Project = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;
export type Message = typeof messages.$inferSelect;
export type NewMessage = typeof messages.$inferInsert;
export type Feedback = typeof feedback.$inferSelect;
export type NewFeedback = typeof feedback.$inferInsert;
export type UserRateLimit = typeof userRateLimits.$inferSelect;
export type NewUserRateLimit = typeof userRateLimits.$inferInsert;
