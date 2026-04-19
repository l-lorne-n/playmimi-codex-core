import { neon } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';
import * as schema from './schema-pg';

const sqlClient = neon(process.env.DATABASE_URL!);
export const db = drizzle(sqlClient, { schema });

// Export table objects
export const users = schema.users;
export const projects = schema.projects;
export const messages = schema.messages;
export const feedback = schema.feedback;
export const userRateLimits = schema.userRateLimits;
export const codexExecutionEntitlements = schema.codexExecutionEntitlements;
export const hostAuthPendingStates = schema.hostAuthPendingStates;
export const hostBrowserAuthAttempts = schema.hostBrowserAuthAttempts;
export const hostAuthSessions = schema.hostAuthSessions;
export const hostAuthBindings = schema.hostAuthBindings;
export const aiSessions = schema.aiSessions;
export const aiSessionTurns = schema.aiSessionTurns;
export const aiSessionCheckpoints = schema.aiSessionCheckpoints;
export const aiSessionEvents = schema.aiSessionEvents;
export const aiSessionStatusEnum = schema.aiSessionStatusEnum;
export const aiSessionBoxStatusEnum = schema.aiSessionBoxStatusEnum;
export const aiSessionCheckpointStatusEnum = schema.aiSessionCheckpointStatusEnum;
export const aiSessionTurnStatusEnum = schema.aiSessionTurnStatusEnum;
export const codexExecutionEntitlementStatusEnum = schema.codexExecutionEntitlementStatusEnum;
export const hostBrowserAuthAttemptStatusEnum = schema.hostBrowserAuthAttemptStatusEnum;

// Re-export types
export type {
  User, NewUser, Project, NewProject, Message, NewMessage,
  Feedback, NewFeedback, UserRateLimit, NewUserRateLimit,
  CodexExecutionEntitlement, NewCodexExecutionEntitlement, CodexExecutionEntitlementStatus,
  HostAuthPendingState, NewHostAuthPendingState,
  HostBrowserAuthAttempt, NewHostBrowserAuthAttempt, HostBrowserAuthAttemptStatus,
  HostAuthSession, NewHostAuthSession,
  HostAuthBinding, NewHostAuthBinding,
  ToolCall, StoredModelMessage,
  AiSession, NewAiSession, AiSessionTurn, NewAiSessionTurn,
  AiSessionCheckpoint, NewAiSessionCheckpoint, AiSessionEvent, NewAiSessionEvent,
  AiSessionStatus, AiSessionBoxStatus, AiSessionCheckpointStatus, AiSessionTurnStatus,
} from './schema-pg';
