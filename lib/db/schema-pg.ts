import { pgTable, text, timestamp, integer, json, uuid, boolean } from 'drizzle-orm/pg-core';
import type { ProviderConfigMap, CustomModelProfileMap } from '@/lib/models/provider-config-types';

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
export const users = pgTable('users', {
  clerkId: text('clerk_id').primaryKey(), // Clerk 用户 ID
  email: text('email'), // 用户邮箱（可选，从 Clerk 获取）
  createdAt: timestamp('created_at').notNull().defaultNow(), // 首次记录时间
  lastActiveAt: timestamp('last_active_at').notNull().defaultNow(), // 最后活跃时间
  githubTokenEncrypted: text('github_token_encrypted'),
  githubTokenIv: text('github_token_iv'),
  githubUsername: text('github_username'),
  // Provider configurations: multi-key support, local models, etc.
  providerConfigs: json('provider_configs').$type<ProviderConfigMap>(),
  // JSON array of enabled custom model IDs, e.g. ["custom:anthropic/claude-sonnet-4", "custom:openai/gpt-4o"]
  enabledCustomModels: json('enabled_custom_models').$type<string[]>(),
  // Pre-determined model window metadata at configuration time.
  customModelProfiles: json('custom_model_profiles').$type<CustomModelProfileMap>(),
});

// projects 表
export const projects = pgTable('projects', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: text('user_id').notNull(), // Clerk 用户 ID
  title: text('title').notNull(),
  isTitleGenerated: boolean('is_title_generated').notNull().default(false), // 标题是否已由 AI 生成
  currentVersion: integer('current_version').notNull().default(0),
  publishedVersion: integer('published_version'), // 发布时锁定的版本号
  playkitGameId: text('playkit_game_id').notNull(),
  selectedModel: text('selected_model').notNull().default('gemini-3-flash-paid'), // 选择的 AI 模型
  imageGenEnabled: boolean('image_gen_enabled').notNull().default(true),
  aiGameplayEnabled: boolean('ai_gameplay_enabled').notNull().default(true),
  isPublished: boolean('is_published').notNull().default(false),
  isPublicListed: boolean('is_public_listed').notNull().default(true),
  publishedAt: timestamp('published_at'),
  coverUrl: text('cover_url'), // AI 生成的封面图 URL
  viewCount: integer('view_count').notNull().default(0),
  playCount: integer('play_count').notNull().default(0),
  allowRemix: boolean('allow_remix').notNull().default(true), // 是否允许他人 Remix
  sourceProjectId: uuid('source_project_id'), // Remix 来源项目 ID（如果是 remix 的话）
  // 内容审核字段
  shouldFlag: boolean('should_flag').notNull().default(false), // 明确违规（色情、法西斯等）
  manualExaminationRequired: boolean('manual_examination_required').notNull().default(false), // 需要人工审核
  moderationReason: text('moderation_reason'), // 审核原因说明
  moderatedAt: timestamp('moderated_at'), // 审核时间
  conventionVer: integer('convention_ver').notNull().default(2), // 项目规范版本：1=legacy, 2=TypeScript
  githubRepo: text('github_repo'),
  githubLastPushedVersion: integer('github_last_pushed_version'),
  githubLastPushedAt: timestamp('github_last_pushed_at'),
  // Rolling context compaction state for infinite chat.
  contextSummary: text('context_summary'),
  contextSummaryCutoffAt: timestamp('context_summary_cutoff_at'),
  contextSummaryUpdatedAt: timestamp('context_summary_updated_at'),
  contextCompactionCount: integer('context_compaction_count').notNull().default(0),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
  deletedAt: timestamp('deleted_at'), // 软删除时间戳，null 表示未删除
});

// messages 表
export const messages = pgTable('messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  role: text('role', { enum: ['user', 'assistant'] }).notNull(),
  content: text('content').notNull(),
  toolCalls: json('tool_calls').$type<ToolCall[]>(), // legacy: 简化的tool call记录
  // 完整的AI SDK消息格式，用于正确重建对话历史（包括tool calls和thought signatures）
  rawMessages: json('raw_messages').$type<StoredModelMessage[]>(),
  versionCreated: integer('version_created'), // 此消息触发创建的版本号
  versionBefore: integer('version_before'), // 发送消息时的版本号
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// feedback 表 - 用户反馈（点赞和意见）
export const feedback = pgTable('feedback', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  type: text('type', { enum: ['like', 'suggestion'] }).notNull(),
  content: text('content'), // 推荐理由或意见内容
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// userRateLimits 表 - 用户发送消息的速率限制
export const userRateLimits = pgTable('user_rate_limits', {
  userId: text('user_id').primaryKey(),
  lastFreeMessageAt: timestamp('last_free_message_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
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
