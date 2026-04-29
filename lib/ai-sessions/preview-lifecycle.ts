import { and, asc, eq, isNull, lt, ne } from 'drizzle-orm';
import * as Sentry from '@sentry/nextjs';

import { aiSessionPreviewLeases, aiSessions, db } from '@/lib/db';
import type { AiSessionPreviewLease } from '@/lib/db';
import type { AiSessionPreviewResult, AiSessionPreviewTarget } from '@/lib/ai-sessions/types';
import { shutdownAiSessionPreviewSupervisor } from '@/lib/ai-sessions/preview-runtime';
import { getSandboxProviderForSandboxName, getSandboxProviderName, getSandboxWorkspaceBasePath } from '@/lib/sandbox';

const PREVIEW_LIFECYCLE_LOG_PREFIX = '[preview-lifecycle]';
const MAX_HISTORY_PREVIEWS_PER_PROJECT = 3;
const PREVIEW_LEASE_TTL_MS = 60 * 60 * 1000;
const previewLifecycleGlobal = globalThis as typeof globalThis & {
  __playmimiPreviewProcessStartedAt?: Date;
};
previewLifecycleGlobal.__playmimiPreviewProcessStartedAt ??= new Date();
const PREVIEW_PROCESS_STARTED_AT = previewLifecycleGlobal.__playmimiPreviewProcessStartedAt;

let globalStartupSweepPromise: Promise<void> | null = null;
const startupSweepPromises = new Map<string, Promise<void>>();

type PreviewCleanupReason =
  | 'startup-sweep'
  | 'project-switch'
  | 'history-budget'
  | 'ttl-expired'
  | 'live-replaced';

type CloseLeaseResult =
  | 'shutdown-ok'
  | 'already-dead'
  | 'identity-mismatch'
  | 'provider-mismatch'
  | 'shutdown-failed';

function logPreviewLifecycle(
  event: string,
  details: Record<string, unknown> = {},
  level: 'info' | 'warn' | 'error' = 'info',
) {
  const logger = level === 'error' ? console.error : level === 'warn' ? console.warn : console.info;
  logger(`${PREVIEW_LIFECYCLE_LOG_PREFIX} ${event}`, details);
  const { logger: sentryLogger } = Sentry;
  if (level === 'error') {
    sentryLogger.error(event, details);
  } else if (level === 'warn') {
    sentryLogger.warn(event, details);
  } else {
    sentryLogger.info(event, details);
  }
}

function cleanupEventPrefix(reason: PreviewCleanupReason): string {
  switch (reason) {
    case 'startup-sweep':
      return 'startup.sweep';
    case 'project-switch':
      return 'project.cleanup';
    case 'history-budget':
      return 'history.lru';
    case 'ttl-expired':
      return 'ttl.expired';
    case 'live-replaced':
      return 'live.replaced';
  }
}

function leaseIdentity(lease: AiSessionPreviewLease) {
  return {
    leaseId: lease.id,
    projectId: lease.projectId,
    sessionId: lease.sessionId,
    target: lease.target,
    version: lease.requestedVersion,
    previewPort: lease.previewPort,
    supervisorPort: lease.supervisorPort,
    workspaceRoot: lease.workspaceRoot,
  };
}

function leaseAgeMs(lease: AiSessionPreviewLease, now = Date.now()): number {
  return Math.max(0, now - lease.lastAccessedAt.getTime());
}

function normalizeWorkspaceRoot(value: string): string {
  return value.replace(/\/+$/, '');
}

function leaseBelongsToCurrentProvider(lease: AiSessionPreviewLease): {
  belongs: boolean;
  currentProvider: string;
  currentWorkspaceRoot: string;
} {
  const currentProvider = getSandboxProviderName();
  const currentWorkspaceRoot = normalizeWorkspaceRoot(getSandboxWorkspaceBasePath());
  const leaseWorkspaceRoot = normalizeWorkspaceRoot(lease.workspaceRoot);

  return {
    belongs: leaseWorkspaceRoot === currentWorkspaceRoot
      || leaseWorkspaceRoot.startsWith(`${currentWorkspaceRoot}/`),
    currentProvider,
    currentWorkspaceRoot,
  };
}

async function closeLease(
  lease: AiSessionPreviewLease,
  reason: PreviewCleanupReason,
): Promise<CloseLeaseResult> {
  const eventPrefix = cleanupEventPrefix(reason);
  logPreviewLifecycle(`${eventPrefix}.shutdown.begin`, {
    ...leaseIdentity(lease),
    ageMs: leaseAgeMs(lease),
    reason,
  });

  const ownership = leaseBelongsToCurrentProvider(lease);
  if (!ownership.belongs) {
    const now = new Date();
    await db
      .update(aiSessionPreviewLeases)
      .set({
        status: 'closed',
        closeReason: reason,
        closedAt: now,
        updatedAt: now,
      })
      .where(eq(aiSessionPreviewLeases.id, lease.id));

    logPreviewLifecycle(`${eventPrefix}.shutdown.done`, {
      ...leaseIdentity(lease),
      reason,
      result: 'provider-mismatch',
      currentProvider: ownership.currentProvider,
      currentWorkspaceRoot: ownership.currentWorkspaceRoot,
      error: 'Preview lease workspace is owned by a different sandbox provider.',
    });

    return 'provider-mismatch';
  }

  const shutdown = await shutdownAiSessionPreviewSupervisor({
    projectId: lease.projectId,
    sessionId: lease.sessionId,
    target: lease.target as AiSessionPreviewTarget,
    requestedVersion: lease.requestedVersion,
    previewPort: lease.previewPort,
    supervisorPort: lease.supervisorPort,
    workspaceRoot: lease.workspaceRoot,
    sandboxProvider: getSandboxProviderForSandboxName(
      (await db.query.aiSessions.findFirst({
        where: eq(aiSessions.id, lease.sessionId),
      }))?.boxWorkspaceId ?? null,
    ),
  });

  const now = new Date();
  await db
    .update(aiSessionPreviewLeases)
    .set({
      status: shutdown.result === 'shutdown-failed' ? 'failed' : 'closed',
      closeReason: reason,
      closedAt: now,
      updatedAt: now,
    })
    .where(eq(aiSessionPreviewLeases.id, lease.id));

  const level = shutdown.result === 'shutdown-failed' || shutdown.result === 'identity-mismatch'
    ? 'warn'
    : 'info';
  logPreviewLifecycle(`${eventPrefix}.shutdown.done`, {
    ...leaseIdentity(lease),
    reason,
    result: shutdown.result,
    healthStatus: shutdown.health?.status ?? null,
    childPid: shutdown.health?.childPid ?? null,
    error: shutdown.error,
  }, level);

  return shutdown.result;
}

export async function recordPreviewLease(preview: AiSessionPreviewResult): Promise<void> {
  const now = new Date();
  const existing = await db.query.aiSessionPreviewLeases.findFirst({
    where: and(
      eq(aiSessionPreviewLeases.projectId, preview.session.projectId),
      eq(aiSessionPreviewLeases.sessionId, preview.session.id),
      eq(aiSessionPreviewLeases.target, preview.target),
      preview.requestedVersion === null
        ? isNull(aiSessionPreviewLeases.requestedVersion)
        : eq(aiSessionPreviewLeases.requestedVersion, preview.requestedVersion),
      eq(aiSessionPreviewLeases.status, 'active'),
    ),
  });

  if (existing) {
    await db
      .update(aiSessionPreviewLeases)
      .set({
        ownerId: preview.session.ownerId,
        workspaceRoot: preview.workspaceRoot,
        previewPort: preview.previewPort,
        supervisorPort: preview.runtime.supervisorPort,
        previewUrl: preview.previewUrl,
        startedAt: preview.runtime.startedAt ? new Date(preview.runtime.startedAt) : existing.startedAt,
        lastAccessedAt: now,
        updatedAt: now,
      })
      .where(eq(aiSessionPreviewLeases.id, existing.id));
    return;
  }

  await db.insert(aiSessionPreviewLeases).values({
    projectId: preview.session.projectId,
    sessionId: preview.session.id,
    ownerId: preview.session.ownerId,
    target: preview.target,
    requestedVersion: preview.requestedVersion,
    workspaceRoot: preview.workspaceRoot,
    previewPort: preview.previewPort,
    supervisorPort: preview.runtime.supervisorPort,
    previewUrl: preview.previewUrl,
    status: 'active',
    startedAt: preview.runtime.startedAt ? new Date(preview.runtime.startedAt) : now,
    lastAccessedAt: now,
    updatedAt: now,
  });

  logPreviewLifecycle('lease.recorded', {
    projectId: preview.session.projectId,
    sessionId: preview.session.id,
    target: preview.target,
    version: preview.requestedVersion,
    previewPort: preview.previewPort,
    supervisorPort: preview.runtime.supervisorPort,
    workspaceRoot: preview.workspaceRoot,
  });
}

export async function cleanupProjectPreviews(input: {
  projectId: string;
  ownerId: string;
  reason: Extract<PreviewCleanupReason, 'project-switch' | 'startup-sweep' | 'ttl-expired'>;
}): Promise<{ shutdownCount: number; failedCount: number; skippedCount: number }> {
  const leases = await db.query.aiSessionPreviewLeases.findMany({
    where: and(
      eq(aiSessionPreviewLeases.projectId, input.projectId),
      eq(aiSessionPreviewLeases.ownerId, input.ownerId),
      eq(aiSessionPreviewLeases.status, 'active'),
    ),
    orderBy: [asc(aiSessionPreviewLeases.lastAccessedAt)],
  });

  const eventPrefix = cleanupEventPrefix(input.reason);
  logPreviewLifecycle(`${eventPrefix}.begin`, {
    projectId: input.projectId,
    ownerId: input.ownerId,
    activeLeaseCount: leases.length,
  });

  let shutdownCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  for (const lease of leases) {
    const result = await closeLease(lease, input.reason);
    if (result === 'shutdown-ok' || result === 'already-dead') {
      shutdownCount += 1;
    } else if (result === 'identity-mismatch' || result === 'provider-mismatch') {
      skippedCount += 1;
    } else {
      failedCount += 1;
    }
  }

  logPreviewLifecycle(`${eventPrefix}.done`, {
    projectId: input.projectId,
    ownerId: input.ownerId,
    activeLeaseCount: leases.length,
    shutdownCount,
    failedCount,
    skippedCount,
  }, failedCount > 0 || skippedCount > 0 ? 'warn' : 'info');

  return { shutdownCount, failedCount, skippedCount };
}

export async function enforceHistoryPreviewBudget(input: {
  projectId: string;
  ownerId: string;
  sessionId: string;
  requestedVersion: number;
}): Promise<void> {
  const leases = await db.query.aiSessionPreviewLeases.findMany({
    where: and(
      eq(aiSessionPreviewLeases.projectId, input.projectId),
      eq(aiSessionPreviewLeases.ownerId, input.ownerId),
      eq(aiSessionPreviewLeases.target, 'history'),
      eq(aiSessionPreviewLeases.status, 'active'),
    ),
    orderBy: [asc(aiSessionPreviewLeases.lastAccessedAt)],
  });
  const currentLease = leases.find((lease) => (
    lease.sessionId === input.sessionId
    && lease.requestedVersion === input.requestedVersion
  ));

  if (currentLease || leases.length < MAX_HISTORY_PREVIEWS_PER_PROJECT) {
    return;
  }

  const evictCount = leases.length - MAX_HISTORY_PREVIEWS_PER_PROJECT + 1;
  const evictions = leases.slice(0, evictCount);
  logPreviewLifecycle('history.budget.exceeded', {
    projectId: input.projectId,
    ownerId: input.ownerId,
    sessionId: input.sessionId,
    requestedVersion: input.requestedVersion,
    activeVersions: leases.map((lease) => lease.requestedVersion),
    maxHistoryPreviews: MAX_HISTORY_PREVIEWS_PER_PROJECT,
    evictVersions: evictions.map((lease) => lease.requestedVersion),
  });

  for (const lease of evictions) {
    await closeLease(lease, 'history-budget');
  }

  logPreviewLifecycle('history.budget.done', {
    projectId: input.projectId,
    ownerId: input.ownerId,
    requestedVersion: input.requestedVersion,
    evictedCount: evictions.length,
  });
}

export async function cleanupReplacedLivePreviews(input: {
  projectId: string;
  ownerId: string;
  keepSessionId: string;
}): Promise<void> {
  const leases = await db.query.aiSessionPreviewLeases.findMany({
    where: and(
      eq(aiSessionPreviewLeases.projectId, input.projectId),
      eq(aiSessionPreviewLeases.ownerId, input.ownerId),
      eq(aiSessionPreviewLeases.target, 'live'),
      eq(aiSessionPreviewLeases.status, 'active'),
      ne(aiSessionPreviewLeases.sessionId, input.keepSessionId),
    ),
    orderBy: [asc(aiSessionPreviewLeases.lastAccessedAt)],
  });

  for (const lease of leases) {
    await closeLease(lease, 'live-replaced');
  }
}

export async function cleanupExpiredPreviewLeases(ownerId: string): Promise<void> {
  const cutoff = Date.now() - PREVIEW_LEASE_TTL_MS;
  const leases = await db.query.aiSessionPreviewLeases.findMany({
    where: and(
      eq(aiSessionPreviewLeases.ownerId, ownerId),
      eq(aiSessionPreviewLeases.status, 'active'),
    ),
    orderBy: [asc(aiSessionPreviewLeases.lastAccessedAt)],
  });
  const expired = leases.filter((lease) => lease.target === 'history' && lease.lastAccessedAt.getTime() < cutoff);
  if (expired.length === 0) {
    return;
  }

  logPreviewLifecycle('ttl.expired.begin', {
    ownerId,
    expiredCount: expired.length,
    ttlMs: PREVIEW_LEASE_TTL_MS,
  });

  for (const lease of expired) {
    await closeLease(lease, 'ttl-expired');
  }

  logPreviewLifecycle('ttl.expired.done', {
    ownerId,
    expiredCount: expired.length,
  });
}

export function ensurePreviewStartupSweep(ownerId: string): Promise<void> {
  const existing = startupSweepPromises.get(ownerId);
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    if (globalStartupSweepPromise) {
      await globalStartupSweepPromise;
    }
    await runPreviewStartupSweep(ownerId);
  })();
  startupSweepPromises.set(ownerId, promise);
  return promise;
}

async function runPreviewStartupSweep(ownerId: string): Promise<void> {
  return (async () => {
    const leases = await db.query.aiSessionPreviewLeases.findMany({
      where: and(
        eq(aiSessionPreviewLeases.ownerId, ownerId),
        eq(aiSessionPreviewLeases.status, 'active'),
        lt(aiSessionPreviewLeases.lastAccessedAt, PREVIEW_PROCESS_STARTED_AT),
      ),
      orderBy: [asc(aiSessionPreviewLeases.lastAccessedAt)],
    });

    logPreviewLifecycle('startup.sweep.begin', {
      ownerId,
      activeLeaseCount: leases.length,
    });

    let shutdownCount = 0;
    let failedCount = 0;
    let skippedCount = 0;
    for (const lease of leases) {
      const result = await closeLease(lease, 'startup-sweep');
      if (result === 'shutdown-ok' || result === 'already-dead') {
        shutdownCount += 1;
      } else if (result === 'identity-mismatch' || result === 'provider-mismatch') {
        skippedCount += 1;
      } else {
        failedCount += 1;
      }
    }

    logPreviewLifecycle('startup.sweep.done', {
      ownerId,
      activeLeaseCount: leases.length,
      shutdownCount,
      failedCount,
      skippedCount,
    }, failedCount > 0 || skippedCount > 0 ? 'warn' : 'info');
  })().catch((error) => {
    logPreviewLifecycle('startup.sweep.failed', {
      ownerId,
      error: error instanceof Error ? error.message : String(error),
    }, 'error');
  });
}

export function ensureGlobalPreviewStartupSweep(): Promise<void> {
  if (globalStartupSweepPromise) {
    return globalStartupSweepPromise;
  }

  globalStartupSweepPromise = (async () => {
    const leases = await db.query.aiSessionPreviewLeases.findMany({
      where: and(
        eq(aiSessionPreviewLeases.status, 'active'),
        lt(aiSessionPreviewLeases.lastAccessedAt, PREVIEW_PROCESS_STARTED_AT),
      ),
      orderBy: [asc(aiSessionPreviewLeases.lastAccessedAt)],
    });

    logPreviewLifecycle('startup.sweep.begin', {
      scope: 'global',
      activeLeaseCount: leases.length,
    });

    let shutdownCount = 0;
    let failedCount = 0;
    let skippedCount = 0;
    for (const lease of leases) {
      const result = await closeLease(lease, 'startup-sweep');
      if (result === 'shutdown-ok' || result === 'already-dead') {
        shutdownCount += 1;
      } else if (result === 'identity-mismatch' || result === 'provider-mismatch') {
        skippedCount += 1;
      } else {
        failedCount += 1;
      }
    }

    logPreviewLifecycle('startup.sweep.done', {
      scope: 'global',
      activeLeaseCount: leases.length,
      shutdownCount,
      failedCount,
      skippedCount,
    }, failedCount > 0 || skippedCount > 0 ? 'warn' : 'info');
  })().catch((error) => {
    logPreviewLifecycle('startup.sweep.failed', {
      scope: 'global',
      error: error instanceof Error ? error.message : String(error),
    }, 'error');
  });

  return globalStartupSweepPromise;
}
