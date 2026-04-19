import { db, codexExecutionEntitlements } from '@/lib/db';
import { eq } from 'drizzle-orm';

export interface CodexExecutionEntitlementStatusView {
  providerId: 'codex';
  connected: boolean;
  status: 'active' | 'revoked' | 'missing';
  accountLabel: string | null;
  externalAccountId: string | null;
  connectionSource: string | null;
  entitledAt: string | null;
  lastCheckedAt: string | null;
  revokedAt: string | null;
}

export interface GrantCodexExecutionEntitlementInput {
  userId: string;
  connectionSource: string;
  accountLabel?: string | null;
  externalAccountId?: string | null;
}

function toStatusView(row: typeof codexExecutionEntitlements.$inferSelect | null): CodexExecutionEntitlementStatusView {
  if (!row) {
    return {
      providerId: 'codex',
      connected: false,
      status: 'missing',
      accountLabel: null,
      externalAccountId: null,
      connectionSource: null,
      entitledAt: null,
      lastCheckedAt: null,
      revokedAt: null,
    };
  }

  const connected = row.status === 'active' && row.revokedAt === null;

  return {
    providerId: 'codex',
    connected,
    status: connected ? 'active' : 'revoked',
    accountLabel: row.accountLabel,
    externalAccountId: row.externalAccountId,
    connectionSource: row.connectionSource,
    entitledAt: row.entitledAt?.toISOString() ?? null,
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

export async function getCodexExecutionEntitlement(userId: string): Promise<CodexExecutionEntitlementStatusView> {
  const row = await db.query.codexExecutionEntitlements.findFirst({
    where: eq(codexExecutionEntitlements.userId, userId),
  });

  return toStatusView(row ?? null);
}

export async function grantCodexExecutionEntitlement(
  input: GrantCodexExecutionEntitlementInput,
): Promise<CodexExecutionEntitlementStatusView> {
  const now = new Date();

  await db.insert(codexExecutionEntitlements)
    .values({
      userId: input.userId,
      status: 'active',
      connectionSource: input.connectionSource,
      accountLabel: input.accountLabel ?? null,
      externalAccountId: input.externalAccountId ?? null,
      entitledAt: now,
      lastCheckedAt: now,
      revokedAt: null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: codexExecutionEntitlements.userId,
      set: {
        status: 'active',
        connectionSource: input.connectionSource,
        accountLabel: input.accountLabel ?? null,
        externalAccountId: input.externalAccountId ?? null,
        entitledAt: now,
        lastCheckedAt: now,
        revokedAt: null,
        updatedAt: now,
      },
    });

  return getCodexExecutionEntitlement(input.userId);
}

export async function markCodexExecutionEntitlementChecked(userId: string): Promise<CodexExecutionEntitlementStatusView> {
  const current = await db.query.codexExecutionEntitlements.findFirst({
    where: eq(codexExecutionEntitlements.userId, userId),
  });

  if (!current) {
    return toStatusView(null);
  }

  await db.update(codexExecutionEntitlements)
    .set({
      lastCheckedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(codexExecutionEntitlements.userId, userId));

  return getCodexExecutionEntitlement(userId);
}

export async function revokeCodexExecutionEntitlement(userId: string): Promise<CodexExecutionEntitlementStatusView> {
  const now = new Date();

  await db.insert(codexExecutionEntitlements)
    .values({
      userId,
      status: 'revoked',
      connectionSource: 'manual-revoke',
      entitledAt: now,
      lastCheckedAt: now,
      revokedAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: codexExecutionEntitlements.userId,
      set: {
        status: 'revoked',
        revokedAt: now,
        lastCheckedAt: now,
        updatedAt: now,
      },
    });

  return getCodexExecutionEntitlement(userId);
}

export function isCodexExecutionBootstrapAllowed(): boolean {
  return process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
}
