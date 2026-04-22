import { desc, eq } from 'drizzle-orm';

import {
  aiSessionCheckpoints,
  aiSessionEvents,
  aiSessionTurns,
  aiSessions,
  db,
} from '@/lib/db';
import type {
  AiSessionCheckpointRecord,
  AiSessionEventRecord,
  AiSessionRecord,
  AiSessionRepository,
  AiSessionTurnRecord,
  CreateAiSessionCheckpointInput,
  CreateAiSessionEventInput,
  CreateAiSessionInput,
  CreateAiSessionTurnInput,
  UpdateAiSessionCheckpointInput,
  UpdateAiSessionInput,
  UpdateAiSessionTurnInput,
} from '@/lib/ai-sessions/types';

function toAiSessionRecord(row: typeof aiSessions.$inferSelect): AiSessionRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    ownerId: row.ownerId,
    chatEngine: row.chatEngine,
    status: row.status,
    baseVersion: row.baseVersion,
    activeWorkspaceVersion: row.activeWorkspaceVersion,
    latestWorkspaceVersion: row.latestWorkspaceVersion,
    lastCheckpointProjectVersion: row.lastCheckpointProjectVersion,
    boxWorkspaceId: row.boxWorkspaceId,
    boxStatus: row.boxStatus,
    boxRootPath: row.boxRootPath,
    boxWorkingDirectory: row.boxWorkingDirectory,
    codexSessionId: row.codexSessionId,
    codexResumePath: row.codexResumePath,
    lastErrorCode: row.lastErrorCode,
    lastErrorMessage: row.lastErrorMessage,
    lastActiveAt: row.lastActiveAt.toISOString(),
    terminatedAt: row.terminatedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toAiSessionTurnRecord(row: typeof aiSessionTurns.$inferSelect): AiSessionTurnRecord {
  return {
    id: row.id,
    sessionId: row.sessionId,
    projectId: row.projectId,
    baseVersion: row.baseVersion,
    workspaceVersion: row.workspaceVersion,
    requestText: row.requestText,
    requestedModel: row.requestedModel,
    status: row.status,
    codexRunId: row.codexRunId,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    resultSummary: row.resultSummary,
    resultPayload: row.resultPayload ?? {},
    appliedProjectVersion: row.appliedProjectVersion,
    acceptedAt: row.acceptedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toAiSessionCheckpointRecord(row: typeof aiSessionCheckpoints.$inferSelect): AiSessionCheckpointRecord {
  return {
    id: row.id,
    sessionId: row.sessionId,
    projectId: row.projectId,
    baseVersion: row.baseVersion,
    workspaceVersion: row.workspaceVersion,
    targetProjectVersion: row.targetProjectVersion,
    status: row.status,
    intent: row.intent ?? {},
    manifest: row.manifest ?? {},
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toAiSessionEventRecord(row: typeof aiSessionEvents.$inferSelect): AiSessionEventRecord {
  return {
    id: row.id,
    sessionId: row.sessionId,
    projectId: row.projectId,
    type: row.type,
    payload: row.payload ?? {},
    createdAt: row.createdAt.toISOString(),
  };
}

export class DrizzleAiSessionRepository implements AiSessionRepository {
  async createSession(input: CreateAiSessionInput): Promise<AiSessionRecord> {
    const now = input.lastActiveAt ? new Date(input.lastActiveAt) : new Date();
    const [created] = await db.insert(aiSessions).values({
      projectId: input.projectId,
      ownerId: input.ownerId,
      chatEngine: input.chatEngine ?? 'codex',
      status: input.status ?? 'provisioning',
      baseVersion: input.baseVersion,
      activeWorkspaceVersion: input.activeWorkspaceVersion ?? 1,
      latestWorkspaceVersion: input.latestWorkspaceVersion ?? input.activeWorkspaceVersion ?? 1,
      lastCheckpointProjectVersion: input.lastCheckpointProjectVersion ?? null,
      boxWorkspaceId: input.boxWorkspaceId ?? null,
      boxStatus: input.boxStatus ?? 'unassigned',
      boxRootPath: input.boxRootPath ?? null,
      boxWorkingDirectory: input.boxWorkingDirectory ?? null,
      codexSessionId: input.codexSessionId ?? null,
      codexResumePath: input.codexResumePath ?? null,
      lastErrorCode: input.lastErrorCode ?? null,
      lastErrorMessage: input.lastErrorMessage ?? null,
      lastActiveAt: now,
      terminatedAt: input.terminatedAt ? new Date(input.terminatedAt) : null,
      updatedAt: now,
    }).returning();

    return toAiSessionRecord(created);
  }

  async getSession(sessionId: string): Promise<AiSessionRecord | null> {
    const row = await db.query.aiSessions.findFirst({
      where: eq(aiSessions.id, sessionId),
    });

    return row ? toAiSessionRecord(row) : null;
  }

  async listProjectSessions(projectId: string): Promise<AiSessionRecord[]> {
    const rows = await db
      .select()
      .from(aiSessions)
      .where(eq(aiSessions.projectId, projectId))
      .orderBy(desc(aiSessions.createdAt));

    return rows.map(toAiSessionRecord);
  }

  async getLatestProjectSession(projectId: string): Promise<AiSessionRecord | null> {
    const row = await db.query.aiSessions.findFirst({
      where: eq(aiSessions.projectId, projectId),
      orderBy: [desc(aiSessions.createdAt)],
    });

    return row ? toAiSessionRecord(row) : null;
  }

  async updateSession(sessionId: string, input: UpdateAiSessionInput): Promise<AiSessionRecord> {
    const [updated] = await db
      .update(aiSessions)
      .set({
        ...('status' in input ? { status: input.status } : {}),
        ...('baseVersion' in input ? { baseVersion: input.baseVersion } : {}),
        ...('activeWorkspaceVersion' in input ? { activeWorkspaceVersion: input.activeWorkspaceVersion } : {}),
        ...('latestWorkspaceVersion' in input ? { latestWorkspaceVersion: input.latestWorkspaceVersion } : {}),
        ...('lastCheckpointProjectVersion' in input ? { lastCheckpointProjectVersion: input.lastCheckpointProjectVersion ?? null } : {}),
        ...('boxWorkspaceId' in input ? { boxWorkspaceId: input.boxWorkspaceId ?? null } : {}),
        ...('boxStatus' in input ? { boxStatus: input.boxStatus } : {}),
        ...('boxRootPath' in input ? { boxRootPath: input.boxRootPath ?? null } : {}),
        ...('boxWorkingDirectory' in input ? { boxWorkingDirectory: input.boxWorkingDirectory ?? null } : {}),
        ...('codexSessionId' in input ? { codexSessionId: input.codexSessionId ?? null } : {}),
        ...('codexResumePath' in input ? { codexResumePath: input.codexResumePath ?? null } : {}),
        ...('lastErrorCode' in input ? { lastErrorCode: input.lastErrorCode ?? null } : {}),
        ...('lastErrorMessage' in input ? { lastErrorMessage: input.lastErrorMessage ?? null } : {}),
        ...('lastActiveAt' in input ? { lastActiveAt: input.lastActiveAt ? new Date(input.lastActiveAt) : new Date() } : {}),
        ...('terminatedAt' in input ? { terminatedAt: input.terminatedAt ? new Date(input.terminatedAt) : null } : {}),
        updatedAt: new Date(),
      })
      .where(eq(aiSessions.id, sessionId))
      .returning();

    if (!updated) {
      throw new Error(`AI session not found: ${sessionId}`);
    }

    return toAiSessionRecord(updated);
  }

  async createTurn(input: CreateAiSessionTurnInput): Promise<AiSessionTurnRecord> {
    const now = new Date();
    const [created] = await db.insert(aiSessionTurns).values({
      sessionId: input.sessionId,
      projectId: input.projectId,
      baseVersion: input.baseVersion,
      workspaceVersion: input.workspaceVersion,
      requestText: input.requestText,
      requestedModel: input.requestedModel ?? null,
      status: input.status ?? 'accepted',
      codexRunId: input.codexRunId ?? null,
      errorCode: input.errorCode ?? null,
      errorMessage: input.errorMessage ?? null,
      resultSummary: input.resultSummary ?? null,
      resultPayload: input.resultPayload ?? {},
      acceptedAt: input.acceptedAt ? new Date(input.acceptedAt) : now,
      completedAt: input.completedAt ? new Date(input.completedAt) : null,
      updatedAt: now,
    }).returning();

    return toAiSessionTurnRecord(created);
  }

  async getTurn(turnId: string): Promise<AiSessionTurnRecord | null> {
    const row = await db.query.aiSessionTurns.findFirst({
      where: eq(aiSessionTurns.id, turnId),
    });

    return row ? toAiSessionTurnRecord(row) : null;
  }

  async listSessionTurns(sessionId: string): Promise<AiSessionTurnRecord[]> {
    const rows = await db
      .select()
      .from(aiSessionTurns)
      .where(eq(aiSessionTurns.sessionId, sessionId))
      .orderBy(desc(aiSessionTurns.createdAt));

    return rows.map(toAiSessionTurnRecord);
  }

  async updateTurn(turnId: string, input: UpdateAiSessionTurnInput): Promise<AiSessionTurnRecord> {
    const [updated] = await db
      .update(aiSessionTurns)
      .set({
        ...('status' in input ? { status: input.status } : {}),
        ...('codexRunId' in input ? { codexRunId: input.codexRunId ?? null } : {}),
        ...('errorCode' in input ? { errorCode: input.errorCode ?? null } : {}),
        ...('errorMessage' in input ? { errorMessage: input.errorMessage ?? null } : {}),
        ...('resultSummary' in input ? { resultSummary: input.resultSummary ?? null } : {}),
        ...('resultPayload' in input ? { resultPayload: input.resultPayload ?? {} } : {}),
        ...('appliedProjectVersion' in input ? { appliedProjectVersion: input.appliedProjectVersion ?? null } : {}),
        ...('completedAt' in input ? { completedAt: input.completedAt ? new Date(input.completedAt) : null } : {}),
        updatedAt: new Date(),
      })
      .where(eq(aiSessionTurns.id, turnId))
      .returning();

    if (!updated) {
      throw new Error(`AI session turn not found: ${turnId}`);
    }

    return toAiSessionTurnRecord(updated);
  }

  async createCheckpoint(input: CreateAiSessionCheckpointInput): Promise<AiSessionCheckpointRecord> {
    const [created] = await db.insert(aiSessionCheckpoints).values({
      sessionId: input.sessionId,
      projectId: input.projectId,
      baseVersion: input.baseVersion,
      workspaceVersion: input.workspaceVersion,
      targetProjectVersion: input.targetProjectVersion ?? null,
      status: input.status ?? 'pending',
      intent: input.intent ?? {},
      manifest: input.manifest ?? {},
      errorCode: input.errorCode ?? null,
      errorMessage: input.errorMessage ?? null,
      updatedAt: new Date(),
    }).returning();

    return toAiSessionCheckpointRecord(created);
  }

  async getCheckpoint(checkpointId: string): Promise<AiSessionCheckpointRecord | null> {
    const row = await db.query.aiSessionCheckpoints.findFirst({
      where: eq(aiSessionCheckpoints.id, checkpointId),
    });

    return row ? toAiSessionCheckpointRecord(row) : null;
  }

  async listSessionCheckpoints(sessionId: string): Promise<AiSessionCheckpointRecord[]> {
    const rows = await db
      .select()
      .from(aiSessionCheckpoints)
      .where(eq(aiSessionCheckpoints.sessionId, sessionId))
      .orderBy(desc(aiSessionCheckpoints.createdAt));

    return rows.map(toAiSessionCheckpointRecord);
  }

  async updateCheckpoint(checkpointId: string, input: UpdateAiSessionCheckpointInput): Promise<AiSessionCheckpointRecord> {
    const [updated] = await db
      .update(aiSessionCheckpoints)
      .set({
        ...('targetProjectVersion' in input ? { targetProjectVersion: input.targetProjectVersion ?? null } : {}),
        ...('status' in input ? { status: input.status } : {}),
        ...('intent' in input ? { intent: input.intent ?? {} } : {}),
        ...('manifest' in input ? { manifest: input.manifest ?? {} } : {}),
        ...('errorCode' in input ? { errorCode: input.errorCode ?? null } : {}),
        ...('errorMessage' in input ? { errorMessage: input.errorMessage ?? null } : {}),
        updatedAt: new Date(),
      })
      .where(eq(aiSessionCheckpoints.id, checkpointId))
      .returning();

    if (!updated) {
      throw new Error(`AI session checkpoint not found: ${checkpointId}`);
    }

    return toAiSessionCheckpointRecord(updated);
  }

  async appendEvent(input: CreateAiSessionEventInput): Promise<AiSessionEventRecord> {
    const [created] = await db.insert(aiSessionEvents).values({
      sessionId: input.sessionId,
      projectId: input.projectId,
      type: input.type,
      payload: input.payload ?? {},
    }).returning();

    return toAiSessionEventRecord(created);
  }

  async listSessionEvents(sessionId: string): Promise<AiSessionEventRecord[]> {
    const rows = await db
      .select()
      .from(aiSessionEvents)
      .where(eq(aiSessionEvents.sessionId, sessionId))
      .orderBy(desc(aiSessionEvents.createdAt));

    return rows.map(toAiSessionEventRecord);
  }
}
