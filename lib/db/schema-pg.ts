import { pgEnum, pgTable, text, timestamp, integer, json, uuid, boolean, index } from 'drizzle-orm/pg-core';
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

export const aiSessionStatusEnum = pgEnum('ai_session_status', [
  'provisioning',
  'ready',
  'busy',
  'checkpointing',
  'failed',
  'terminated',
]);

export const aiSessionBoxStatusEnum = pgEnum('ai_session_box_status', [
  'unassigned',
  'provisioning',
  'ready',
  'failed',
  'terminated',
]);

export const aiSessionCheckpointStatusEnum = pgEnum('ai_session_checkpoint_status', [
  'pending',
  'committed',
  'failed',
]);

export const aiSessionTurnStatusEnum = pgEnum('ai_session_turn_status', [
  'accepted',
  'streaming',
  'completed',
  'failed',
  'cancelled',
]);

export const codexExecutionEntitlementStatusEnum = pgEnum('codex_execution_entitlement_status', [
  'active',
  'revoked',
]);

export const hostBrowserAuthAttemptStatusEnum = pgEnum('host_browser_auth_attempt_status', [
  'pending',
  'completed',
  'failed',
  'expired',
]);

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

// codexExecutionEntitlements - durable Codex execution entitlement state.
// This is intentionally separate from provider API keys because Codex execution
// access is an entitlement/binding concept, not a user-managed model API secret.
export const codexExecutionEntitlements = pgTable('codex_execution_entitlements', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.clerkId, { onDelete: 'cascade' }),
  status: codexExecutionEntitlementStatusEnum('status').notNull().default('active'),
  connectionSource: text('connection_source').notNull().default('manual'),
  externalAccountId: text('external_account_id'),
  accountLabel: text('account_label'),
  entitledAt: timestamp('entitled_at').notNull().defaultNow(),
  lastCheckedAt: timestamp('last_checked_at').notNull().defaultNow(),
  revokedAt: timestamp('revoked_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, table => [
  index('codex_execution_entitlements_status_idx').on(table.status, table.updatedAt),
]);

export const hostAuthPendingStates = pgTable('host_auth_pending_states', {
  state: text('state').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.clerkId, { onDelete: 'cascade' }),
  authRequestId: text('auth_request_id').notNull(),
  verifier: text('verifier').notNull(),
  redirectUri: text('redirect_uri').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  expiresAt: timestamp('expires_at').notNull(),
}, table => [
  index('host_auth_pending_states_user_idx').on(table.userId, table.createdAt),
]);

export const hostBrowserAuthAttempts = pgTable('host_browser_auth_attempts', {
  authRequestId: text('auth_request_id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.clerkId, { onDelete: 'cascade' }),
  state: text('state').notNull(),
  authorizeUrl: text('authorize_url').notNull(),
  redirectUri: text('redirect_uri').notNull(),
  status: hostBrowserAuthAttemptStatusEnum('status').notNull().default('pending'),
  authSessionId: text('auth_session_id'),
  accountId: text('account_id'),
  planType: text('plan_type'),
  error: text('error'),
  errorDescription: text('error_description'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  expiresAt: timestamp('expires_at').notNull(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, table => [
  index('host_browser_auth_attempts_user_idx').on(table.userId, table.updatedAt),
  index('host_browser_auth_attempts_state_idx').on(table.state),
]);

export const hostAuthSessions = pgTable('host_auth_sessions', {
  authSessionId: text('auth_session_id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.clerkId, { onDelete: 'cascade' }),
  accessToken: text('access_token').notNull(),
  refreshToken: text('refresh_token').notNull(),
  idToken: text('id_token'),
  bindToken: text('bind_token'),
  bindTokenExpiresAt: timestamp('bind_token_expires_at'),
  expiresAt: timestamp('expires_at').notNull(),
  accountId: text('account_id'),
  planType: text('plan_type'),
  connectionSource: text('connection_source').notNull().default('oauth-browser'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
  revokedAt: timestamp('revoked_at'),
}, table => [
  index('host_auth_sessions_user_idx').on(table.userId, table.updatedAt),
  index('host_auth_sessions_bind_token_idx').on(table.bindToken),
]);

export const hostAuthBindings = pgTable('host_auth_bindings', {
  aiSessionId: uuid('ai_session_id')
    .primaryKey()
    .references(() => aiSessions.id, { onDelete: 'cascade' }),
  userId: text('user_id')
    .notNull()
    .references(() => users.clerkId, { onDelete: 'cascade' }),
  authSessionId: text('auth_session_id')
    .notNull()
    .references(() => hostAuthSessions.authSessionId, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
  revokedAt: timestamp('revoked_at'),
}, table => [
  index('host_auth_bindings_user_idx').on(table.userId, table.updatedAt),
  index('host_auth_bindings_auth_session_idx').on(table.authSessionId),
]);

// aiSessions 表 - durable Codex/Box session metadata for a project.
// baseVersion is the durable project version the session started from.
// active/latestWorkspaceVersion are Box-side working versions only, not durable project versions.
export const aiSessions = pgTable('ai_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  ownerId: text('owner_id').notNull(),
  chatEngine: text('chat_engine', { enum: ['codex'] }).notNull().default('codex'),
  status: aiSessionStatusEnum('status').notNull().default('provisioning'),
  baseVersion: integer('base_version').notNull(),
  activeWorkspaceVersion: integer('active_workspace_version').notNull().default(1),
  latestWorkspaceVersion: integer('latest_workspace_version').notNull().default(1),
  lastCheckpointProjectVersion: integer('last_checkpoint_project_version'),
  boxWorkspaceId: text('box_workspace_id'),
  boxStatus: aiSessionBoxStatusEnum('box_status').notNull().default('unassigned'),
  boxRootPath: text('box_root_path'),
  boxWorkingDirectory: text('box_working_directory'),
  codexSessionId: text('codex_session_id'),
  codexResumePath: text('codex_resume_path'),
  lastErrorCode: text('last_error_code'),
  lastErrorMessage: text('last_error_message'),
  lastActiveAt: timestamp('last_active_at').notNull().defaultNow(),
  terminatedAt: timestamp('terminated_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, table => [
  index('ai_sessions_project_id_idx').on(table.projectId),
  index('ai_sessions_project_status_idx').on(table.projectId, table.status),
]);

export const aiSessionPreviewLeases = pgTable('ai_session_preview_leases', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  sessionId: uuid('session_id')
    .notNull()
    .references(() => aiSessions.id, { onDelete: 'cascade' }),
  ownerId: text('owner_id').notNull(),
  target: text('target', { enum: ['live', 'history'] }).notNull(),
  requestedVersion: integer('requested_version'),
  workspaceRoot: text('workspace_root').notNull(),
  previewPort: integer('preview_port').notNull(),
  supervisorPort: integer('supervisor_port').notNull(),
  previewUrl: text('preview_url'),
  status: text('status', { enum: ['active', 'closed', 'failed'] }).notNull().default('active'),
  closeReason: text('close_reason'),
  startedAt: timestamp('started_at'),
  lastAccessedAt: timestamp('last_accessed_at').notNull().defaultNow(),
  closedAt: timestamp('closed_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, table => [
  index('ai_session_preview_leases_project_idx').on(table.projectId, table.status, table.lastAccessedAt),
  index('ai_session_preview_leases_session_idx').on(table.sessionId, table.status),
  index('ai_session_preview_leases_owner_idx').on(table.ownerId, table.status, table.lastAccessedAt),
]);

// aiSessionTurns 表 - durable turn records against a Box working version.
export const aiSessionTurns = pgTable('ai_session_turns', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id')
    .notNull()
    .references(() => aiSessions.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  baseVersion: integer('base_version').notNull(),
  workspaceVersion: integer('workspace_version').notNull(),
  requestText: text('request_text').notNull(),
  requestedModel: text('requested_model'),
  status: aiSessionTurnStatusEnum('status').notNull().default('accepted'),
  codexRunId: text('codex_run_id'),
  errorCode: text('error_code'),
  errorMessage: text('error_message'),
  resultSummary: text('result_summary'),
  resultPayload: json('result_payload').$type<Record<string, unknown>>(),
  appliedProjectVersion: integer('applied_project_version'),
  acceptedAt: timestamp('accepted_at').notNull().defaultNow(),
  completedAt: timestamp('completed_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, table => [
  index('ai_session_turns_session_id_idx').on(table.sessionId, table.createdAt),
  index('ai_session_turns_session_status_idx').on(table.sessionId, table.status),
]);

// aiSessionCheckpoints 表 - intent and outcome for promoting a Box working version into a durable project version.
export const aiSessionCheckpoints = pgTable('ai_session_checkpoints', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id')
    .notNull()
    .references(() => aiSessions.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  baseVersion: integer('base_version').notNull(),
  workspaceVersion: integer('workspace_version').notNull(),
  targetProjectVersion: integer('target_project_version'),
  status: aiSessionCheckpointStatusEnum('status').notNull().default('pending'),
  intent: json('intent').$type<Record<string, unknown>>(),
  manifest: json('manifest').$type<Record<string, unknown>>(),
  errorCode: text('error_code'),
  errorMessage: text('error_message'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, table => [
  index('ai_session_checkpoints_session_id_idx').on(table.sessionId, table.createdAt),
]);

// aiSessionEvents 表 - append-only lifecycle trail for later recovery and observability.
export const aiSessionEvents = pgTable('ai_session_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id')
    .notNull()
    .references(() => aiSessions.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  payload: json('payload').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, table => [
  index('ai_session_events_session_id_idx').on(table.sessionId, table.createdAt),
]);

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
export type CodexExecutionEntitlement = typeof codexExecutionEntitlements.$inferSelect;
export type NewCodexExecutionEntitlement = typeof codexExecutionEntitlements.$inferInsert;
export type HostAuthPendingState = typeof hostAuthPendingStates.$inferSelect;
export type NewHostAuthPendingState = typeof hostAuthPendingStates.$inferInsert;
export type HostBrowserAuthAttempt = typeof hostBrowserAuthAttempts.$inferSelect;
export type NewHostBrowserAuthAttempt = typeof hostBrowserAuthAttempts.$inferInsert;
export type HostAuthSession = typeof hostAuthSessions.$inferSelect;
export type NewHostAuthSession = typeof hostAuthSessions.$inferInsert;
export type HostAuthBinding = typeof hostAuthBindings.$inferSelect;
export type NewHostAuthBinding = typeof hostAuthBindings.$inferInsert;
export type AiSession = typeof aiSessions.$inferSelect;
export type NewAiSession = typeof aiSessions.$inferInsert;
export type AiSessionPreviewLease = typeof aiSessionPreviewLeases.$inferSelect;
export type NewAiSessionPreviewLease = typeof aiSessionPreviewLeases.$inferInsert;
export type AiSessionTurn = typeof aiSessionTurns.$inferSelect;
export type NewAiSessionTurn = typeof aiSessionTurns.$inferInsert;
export type AiSessionCheckpoint = typeof aiSessionCheckpoints.$inferSelect;
export type NewAiSessionCheckpoint = typeof aiSessionCheckpoints.$inferInsert;
export type AiSessionEvent = typeof aiSessionEvents.$inferSelect;
export type NewAiSessionEvent = typeof aiSessionEvents.$inferInsert;
export type AiSessionStatus = (typeof aiSessionStatusEnum.enumValues)[number];
export type AiSessionBoxStatus = (typeof aiSessionBoxStatusEnum.enumValues)[number];
export type AiSessionCheckpointStatus = (typeof aiSessionCheckpointStatusEnum.enumValues)[number];
export type AiSessionTurnStatus = (typeof aiSessionTurnStatusEnum.enumValues)[number];
export type CodexExecutionEntitlementStatus = (typeof codexExecutionEntitlementStatusEnum.enumValues)[number];
export type HostBrowserAuthAttemptStatus = (typeof hostBrowserAuthAttemptStatusEnum.enumValues)[number];
