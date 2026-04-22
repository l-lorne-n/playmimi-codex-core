import type {
  AiSessionBoxStatus,
  AiSessionCheckpointStatus,
  AiSessionStatus,
  AiSessionTurnStatus,
} from '@/lib/db';
import type { AgentImagePreviewRecord } from '@/lib/agent/image';

export interface AiSessionRecord {
  id: string;
  projectId: string;
  ownerId: string;
  chatEngine: 'codex';
  status: AiSessionStatus;
  baseVersion: number;
  /** Box-side working version currently considered live inside the workspace. */
  activeWorkspaceVersion: number;
  /** Highest Box-side working version known for the session. */
  latestWorkspaceVersion: number;
  lastCheckpointProjectVersion: number | null;
  boxWorkspaceId: string | null;
  boxStatus: AiSessionBoxStatus;
  boxRootPath: string | null;
  boxWorkingDirectory: string | null;
  codexSessionId: string | null;
  codexResumePath: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastActiveAt: string;
  terminatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AiSessionTurnRecord {
  id: string;
  sessionId: string;
  projectId: string;
  baseVersion: number;
  workspaceVersion: number;
  requestText: string;
  requestedModel: string | null;
  status: AiSessionTurnStatus;
  codexRunId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  resultSummary: string | null;
  resultPayload: Record<string, unknown>;
  appliedProjectVersion: number | null;
  acceptedAt: string;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AiSessionTurnImagePreview = AgentImagePreviewRecord;

export interface AiSessionCheckpointRecord {
  id: string;
  sessionId: string;
  projectId: string;
  baseVersion: number;
  workspaceVersion: number;
  targetProjectVersion: number | null;
  status: AiSessionCheckpointStatus;
  intent: Record<string, unknown>;
  manifest: Record<string, unknown>;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AiSessionCheckpointOutcome = 'applied' | 'no-op';

export type WorkspaceDiffEntryStatus = 'modified' | 'deleted' | 'unchanged' | 'added';

export interface WorkspaceDiffEntry {
  path: string;
  status: WorkspaceDiffEntryStatus;
  durableHash: string | null;
  workspaceHash: string | null;
  durableSize: number;
  workspaceSize: number;
}

export interface WorkspaceDiffSummary {
  editablePaths: string[];
  entries: WorkspaceDiffEntry[];
  changedEntries: WorkspaceDiffEntry[];
  changedPathCount: number;
  deletedPathCount: number;
  modifiedPathCount: number;
  addedPathCount: number;
}

export interface ApplyAiSessionCheckpointInput {
  sessionId: string;
  turnId: string;
  durableProjectVersion: number;
}

export interface ApplyAiSessionCheckpointResult {
  session: AiSessionRecord;
  turn: AiSessionTurnRecord;
  checkpoint: AiSessionCheckpointRecord;
  outcome: AiSessionCheckpointOutcome;
  promotable: boolean;
  targetProjectVersion: number | null;
  durableProjectVersionBefore: number;
  durableProjectVersionAfter: number;
  reason: string;
  diff: WorkspaceDiffSummary;
}

export type AiSessionPreviewTarget = 'live' | 'history';

export interface AiSessionPreviewResult {
  session: AiSessionRecord;
  target: AiSessionPreviewTarget;
  readonly: boolean;
  requestedVersion: number | null;
  durableProjectVersion: number;
  workspaceRoot: string;
  previewPort: number;
  previewUrl: string;
  healthUrl: string;
  runtime: {
    supervisorPort: number;
    status: 'starting' | 'ready' | 'failed';
    childPid: number | null;
    startedAt: string | null;
    manifestHash: string | null;
    installStatus: 'skipped' | 'ran';
    installReason: string;
    command: string[];
    strategy: 'package-dev' | 'next-dev' | 'vite-dev' | 'static-http-server';
    logPath: string;
    error: string | null;
  };
}

export interface AiSessionEventRecord {
  id: string;
  sessionId: string;
  projectId: string;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface CreateAiSessionInput {
  projectId: string;
  ownerId: string;
  baseVersion: number;
  activeWorkspaceVersion?: number;
  latestWorkspaceVersion?: number;
  chatEngine?: 'codex';
  status?: AiSessionStatus;
  lastCheckpointProjectVersion?: number | null;
  boxWorkspaceId?: string | null;
  boxStatus?: AiSessionBoxStatus;
  boxRootPath?: string | null;
  boxWorkingDirectory?: string | null;
  codexSessionId?: string | null;
  codexResumePath?: string | null;
  lastErrorCode?: string | null;
  lastErrorMessage?: string | null;
  lastActiveAt?: string;
  terminatedAt?: string | null;
}

export interface UpdateAiSessionInput {
  status?: AiSessionStatus;
  baseVersion?: number;
  activeWorkspaceVersion?: number;
  latestWorkspaceVersion?: number;
  lastCheckpointProjectVersion?: number | null;
  boxWorkspaceId?: string | null;
  boxStatus?: AiSessionBoxStatus;
  boxRootPath?: string | null;
  boxWorkingDirectory?: string | null;
  codexSessionId?: string | null;
  codexResumePath?: string | null;
  lastErrorCode?: string | null;
  lastErrorMessage?: string | null;
  lastActiveAt?: string;
  terminatedAt?: string | null;
}

export interface CreateAiSessionTurnInput {
  sessionId: string;
  projectId: string;
  baseVersion: number;
  workspaceVersion: number;
  requestText: string;
  requestedModel?: string | null;
  status?: AiSessionTurnStatus;
  codexRunId?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  resultSummary?: string | null;
  resultPayload?: Record<string, unknown>;
  acceptedAt?: string;
  completedAt?: string | null;
}

export interface UpdateAiSessionTurnInput {
  status?: AiSessionTurnStatus;
  codexRunId?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  resultSummary?: string | null;
  resultPayload?: Record<string, unknown>;
  appliedProjectVersion?: number | null;
  completedAt?: string | null;
}

export interface CreateAiSessionCheckpointInput {
  sessionId: string;
  projectId: string;
  baseVersion: number;
  workspaceVersion: number;
  targetProjectVersion?: number | null;
  status?: AiSessionCheckpointStatus;
  intent?: Record<string, unknown>;
  manifest?: Record<string, unknown>;
  errorCode?: string | null;
  errorMessage?: string | null;
}

export interface UpdateAiSessionCheckpointInput {
  targetProjectVersion?: number | null;
  status?: AiSessionCheckpointStatus;
  intent?: Record<string, unknown>;
  manifest?: Record<string, unknown>;
  errorCode?: string | null;
  errorMessage?: string | null;
}

export interface CreateAiSessionEventInput {
  sessionId: string;
  projectId: string;
  type: string;
  payload?: Record<string, unknown>;
}

export interface AiSessionRepository {
  createSession(input: CreateAiSessionInput): Promise<AiSessionRecord>;
  getSession(sessionId: string): Promise<AiSessionRecord | null>;
  listProjectSessions(projectId: string): Promise<AiSessionRecord[]>;
  getLatestProjectSession(projectId: string): Promise<AiSessionRecord | null>;
  updateSession(sessionId: string, input: UpdateAiSessionInput): Promise<AiSessionRecord>;
  createTurn(input: CreateAiSessionTurnInput): Promise<AiSessionTurnRecord>;
  getTurn(turnId: string): Promise<AiSessionTurnRecord | null>;
  listSessionTurns(sessionId: string): Promise<AiSessionTurnRecord[]>;
  updateTurn(turnId: string, input: UpdateAiSessionTurnInput): Promise<AiSessionTurnRecord>;
  createCheckpoint(input: CreateAiSessionCheckpointInput): Promise<AiSessionCheckpointRecord>;
  getCheckpoint(checkpointId: string): Promise<AiSessionCheckpointRecord | null>;
  listSessionCheckpoints(sessionId: string): Promise<AiSessionCheckpointRecord[]>;
  updateCheckpoint(checkpointId: string, input: UpdateAiSessionCheckpointInput): Promise<AiSessionCheckpointRecord>;
  appendEvent(input: CreateAiSessionEventInput): Promise<AiSessionEventRecord>;
  listSessionEvents(sessionId: string): Promise<AiSessionEventRecord[]>;
}
