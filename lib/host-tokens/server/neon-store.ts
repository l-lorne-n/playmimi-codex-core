import { desc, eq } from 'drizzle-orm';

import {
  aiSessions,
  db,
  hostAuthBindings,
  hostAuthPendingStates,
  hostAuthSessions,
  hostBrowserAuthAttempts,
} from '@/lib/db';
import type {
  AiSessionBinding,
  BrowserAuthAttempt,
  HostAuthSession,
  PendingOAuthState,
} from '@/lib/host-tokens/server/store';

export class NeonHostTokenStore {
  async init(): Promise<void> {}

  async savePendingState(state: PendingOAuthState): Promise<void> {
    await db
      .insert(hostAuthPendingStates)
      .values({
        state: state.state,
        userId: state.userId,
        authRequestId: state.authRequestId,
        verifier: state.verifier,
        redirectUri: state.redirectUri,
        createdAt: new Date(state.createdAt),
        expiresAt: new Date(state.expiresAt),
      })
      .onConflictDoUpdate({
        target: hostAuthPendingStates.state,
        set: {
          userId: state.userId,
          authRequestId: state.authRequestId,
          verifier: state.verifier,
          redirectUri: state.redirectUri,
          createdAt: new Date(state.createdAt),
          expiresAt: new Date(state.expiresAt),
        },
      });
  }

  async consumePendingState(state: string): Promise<PendingOAuthState | undefined> {
    const current = await db.query.hostAuthPendingStates.findFirst({ where: eq(hostAuthPendingStates.state, state) });
    if (!current) {
      return undefined;
    }

    await db.delete(hostAuthPendingStates).where(eq(hostAuthPendingStates.state, state));

    return {
      userId: current.userId,
      authRequestId: current.authRequestId,
      state: current.state,
      verifier: current.verifier,
      redirectUri: current.redirectUri,
      createdAt: current.createdAt.getTime(),
      expiresAt: current.expiresAt.getTime(),
    };
  }

  async saveBrowserAuthAttempt(attempt: BrowserAuthAttempt): Promise<void> {
    await db
      .insert(hostBrowserAuthAttempts)
      .values({
        authRequestId: attempt.authRequestId,
        userId: attempt.userId,
        state: attempt.state,
        authorizeUrl: attempt.authorizeUrl,
        redirectUri: attempt.redirectUri,
        status: attempt.status,
        authSessionId: attempt.authSessionId ?? null,
        accountId: attempt.accountId ?? null,
        planType: attempt.planType ?? null,
        error: attempt.error ?? null,
        errorDescription: attempt.errorDescription ?? null,
        createdAt: new Date(attempt.createdAt),
        expiresAt: new Date(attempt.expiresAt),
        updatedAt: new Date(attempt.updatedAt),
      })
      .onConflictDoUpdate({
        target: hostBrowserAuthAttempts.authRequestId,
        set: {
          userId: attempt.userId,
          state: attempt.state,
          authorizeUrl: attempt.authorizeUrl,
          redirectUri: attempt.redirectUri,
          status: attempt.status,
          authSessionId: attempt.authSessionId ?? null,
          accountId: attempt.accountId ?? null,
          planType: attempt.planType ?? null,
          error: attempt.error ?? null,
          errorDescription: attempt.errorDescription ?? null,
          expiresAt: new Date(attempt.expiresAt),
          updatedAt: new Date(attempt.updatedAt),
        },
      });
  }

  async getBrowserAuthAttempt(authRequestId: string): Promise<BrowserAuthAttempt | undefined> {
    const row = await db.query.hostBrowserAuthAttempts.findFirst({ where: eq(hostBrowserAuthAttempts.authRequestId, authRequestId) });
    return row ? this.toBrowserAuthAttempt(row) : undefined;
  }

  async getBrowserAuthAttemptByState(state: string): Promise<BrowserAuthAttempt | undefined> {
    const row = await db.query.hostBrowserAuthAttempts.findFirst({ where: eq(hostBrowserAuthAttempts.state, state) });
    return row ? this.toBrowserAuthAttempt(row) : undefined;
  }

  async saveAuthSession(session: HostAuthSession): Promise<void> {
    await db
      .insert(hostAuthSessions)
      .values({
        authSessionId: session.authSessionId,
        userId: session.userId,
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        idToken: session.idToken ?? null,
        bindToken: session.bindToken ?? null,
        bindTokenExpiresAt: session.bindTokenExpiresAt ? new Date(session.bindTokenExpiresAt) : null,
        expiresAt: new Date(session.expiresAt),
        accountId: session.accountId ?? null,
        planType: session.planType ?? null,
        connectionSource: session.connectionSource ?? 'oauth-browser',
        createdAt: new Date(session.createdAt),
        updatedAt: new Date(session.updatedAt),
        revokedAt: session.revokedAt ? new Date(session.revokedAt) : null,
      })
      .onConflictDoUpdate({
        target: hostAuthSessions.authSessionId,
        set: {
          userId: session.userId,
          accessToken: session.accessToken,
          refreshToken: session.refreshToken,
          idToken: session.idToken ?? null,
          bindToken: session.bindToken ?? null,
          bindTokenExpiresAt: session.bindTokenExpiresAt ? new Date(session.bindTokenExpiresAt) : null,
          expiresAt: new Date(session.expiresAt),
          accountId: session.accountId ?? null,
          planType: session.planType ?? null,
          connectionSource: session.connectionSource ?? 'oauth-browser',
          updatedAt: new Date(session.updatedAt),
          revokedAt: session.revokedAt ? new Date(session.revokedAt) : null,
        },
      });
  }

  async getAuthSession(authSessionId: string): Promise<HostAuthSession | undefined> {
    const row = await db.query.hostAuthSessions.findFirst({ where: eq(hostAuthSessions.authSessionId, authSessionId) });
    return row ? this.toHostAuthSession(row) : undefined;
  }

  async getLatestActiveAuthSession(userId: string): Promise<HostAuthSession | undefined> {
    const row = await db.query.hostAuthSessions.findFirst({
      where: (table, { and, eq, isNull }) => and(eq(table.userId, userId), isNull(table.revokedAt)),
      orderBy: [desc(hostAuthSessions.updatedAt)],
    });
    return row ? this.toHostAuthSession(row) : undefined;
  }

  async revokeAllUserAuthSessions(userId: string, revokedAt: number): Promise<void> {
    const activeSessions = await db
      .select({ authSessionId: hostAuthSessions.authSessionId })
      .from(hostAuthSessions)
      .where(eq(hostAuthSessions.userId, userId));

    await db.update(hostAuthSessions)
      .set({ revokedAt: new Date(revokedAt), updatedAt: new Date(revokedAt) })
      .where(eq(hostAuthSessions.userId, userId));

    for (const session of activeSessions) {
      await this.revokeBindingsForAuthSession(session.authSessionId, revokedAt);
    }
  }

  async saveBinding(binding: AiSessionBinding): Promise<void> {
    await db
      .insert(hostAuthBindings)
      .values({
        aiSessionId: binding.aiSessionId,
        userId: binding.userId,
        authSessionId: binding.authSessionId,
        createdAt: new Date(binding.createdAt),
        updatedAt: new Date(binding.updatedAt),
        revokedAt: binding.revokedAt ? new Date(binding.revokedAt) : null,
      })
      .onConflictDoUpdate({
        target: hostAuthBindings.aiSessionId,
        set: {
          userId: binding.userId,
          authSessionId: binding.authSessionId,
          updatedAt: new Date(binding.updatedAt),
          revokedAt: binding.revokedAt ? new Date(binding.revokedAt) : null,
        },
      });
  }

  async getBinding(aiSessionId: string): Promise<AiSessionBinding | undefined> {
    const row = await db.query.hostAuthBindings.findFirst({ where: eq(hostAuthBindings.aiSessionId, aiSessionId) });

    return row
      ? {
          aiSessionId: row.aiSessionId,
          userId: row.userId,
          authSessionId: row.authSessionId,
          createdAt: row.createdAt.getTime(),
          updatedAt: row.updatedAt.getTime(),
          revokedAt: row.revokedAt?.getTime(),
        }
      : undefined;
  }

  async revokeBindingsForAuthSession(authSessionId: string, revokedAt: number): Promise<void> {
    await db.update(hostAuthBindings)
      .set({ revokedAt: new Date(revokedAt), updatedAt: new Date(revokedAt) })
      .where(eq(hostAuthBindings.authSessionId, authSessionId));
  }

  async getAiSessionOwnerId(aiSessionId: string): Promise<string | undefined> {
    const row = await db.query.aiSessions.findFirst({
      where: eq(aiSessions.id, aiSessionId),
      columns: { ownerId: true },
    });
    return row?.ownerId;
  }

  private toBrowserAuthAttempt(input: typeof hostBrowserAuthAttempts.$inferSelect): BrowserAuthAttempt {
    return {
      authRequestId: input.authRequestId,
      userId: input.userId,
      state: input.state,
      authorizeUrl: input.authorizeUrl,
      redirectUri: input.redirectUri,
      status: input.status,
      authSessionId: input.authSessionId ?? undefined,
      accountId: input.accountId ?? undefined,
      planType: input.planType,
      error: input.error ?? undefined,
      errorDescription: input.errorDescription ?? undefined,
      createdAt: input.createdAt.getTime(),
      expiresAt: input.expiresAt.getTime(),
      updatedAt: input.updatedAt.getTime(),
    };
  }

  private toHostAuthSession(input: typeof hostAuthSessions.$inferSelect): HostAuthSession {
    return {
      authSessionId: input.authSessionId,
      userId: input.userId,
      accessToken: input.accessToken,
      refreshToken: input.refreshToken,
      idToken: input.idToken ?? undefined,
      bindToken: input.bindToken ?? undefined,
      bindTokenExpiresAt: input.bindTokenExpiresAt?.getTime(),
      expiresAt: input.expiresAt.getTime(),
      accountId: input.accountId ?? undefined,
      planType: input.planType,
      connectionSource: input.connectionSource,
      createdAt: input.createdAt.getTime(),
      updatedAt: input.updatedAt.getTime(),
      revokedAt: input.revokedAt?.getTime(),
    };
  }
}
