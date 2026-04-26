import { neon } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';
import * as schema from './schema-pg';
import { retryTransient } from '@/lib/retry';

const rawSqlClient = neon(process.env.DATABASE_URL!);

// Wrap the Neon HTTP client so every query transparently retries on transient
// TCP/TLS resets (the dev box in mainland China hits Neon us-east-1 via a flaky
// cross-border link). Only fetch-layer errors are retried — real SQL errors
// (constraint violations, syntax, etc.) still propagate immediately.
//
// drizzle-orm/neon-http does `client.query ?? client` and uses `.query` when it
// exists — so we must wrap the `.query` method (and `.transaction` for batch()),
// not just the function-call path.
type NeonQueryFn = typeof rawSqlClient;

const METHODS_TO_RETRY = new Set(['query', 'transaction']);

const sqlClient: NeonQueryFn = new Proxy(rawSqlClient, {
  apply(target, thisArg, args: Parameters<NeonQueryFn>) {
    // Template-tag / direct-function invocation path: `sql\`...\`` or `sql(str, params, opts)`.
    return retryTransient(
      () => Reflect.apply(target, thisArg, args) as ReturnType<NeonQueryFn>,
      { label: 'neon-db' },
    );
  },
  get(target, prop, receiver) {
    const value = Reflect.get(target, prop, receiver);
    if (typeof prop === 'string' && METHODS_TO_RETRY.has(prop) && typeof value === 'function') {
      // Wrap `.query(...)` and `.transaction(...)` with retry. Bind `this` to the
      // raw client so internal state access inside Neon's implementation works.
      return (...args: unknown[]) =>
        retryTransient(
          () => (value as (...a: unknown[]) => unknown).apply(target, args) as Promise<unknown>,
          { label: `neon-db.${prop}` },
        );
    }
    return value;
  },
}) as NeonQueryFn;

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
export const aiSessionPreviewLeases = schema.aiSessionPreviewLeases;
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
  AiSession, NewAiSession, AiSessionPreviewLease, NewAiSessionPreviewLease,
  AiSessionTurn, NewAiSessionTurn,
  AiSessionCheckpoint, NewAiSessionCheckpoint, AiSessionEvent, NewAiSessionEvent,
  AiSessionStatus, AiSessionBoxStatus, AiSessionCheckpointStatus, AiSessionTurnStatus,
} from './schema-pg';
