import { randomUUID } from 'node:crypto';

import { and, eq } from 'drizzle-orm';

import { generateAgentImagePreview, type AgentImagePreviewRecord, type AgentImageSize } from '@/lib/agent/image';
import * as projectStorage from '@/lib/storage';
import { DrizzleAiSessionRepository } from '@/lib/ai-sessions/repository';
import {
  callCodexAppServerDaemon,
  ensureCodexAppServerDaemon,
  getCodexAppServerDaemonHealth,
  getCodexAppServerDaemonTurnMessages,
  getCodexAppServerDaemonTurnResult,
  getCodexAppServerDaemonTurnStatus,
  submitCodexAppServerDaemonTurn,
} from '@/lib/ai-sessions/app-server-daemon';
import {
  ensureAiSessionHistoricalPreview,
  ensureAiSessionLivePreview,
  PreviewRuntimeError,
} from '@/lib/ai-sessions/preview-runtime';
import {
  cleanupExpiredPreviewLeases,
  cleanupProjectPreviews,
  cleanupReplacedLivePreviews,
  enforceHistoryPreviewBudget,
  ensurePreviewStartupSweep,
  recordPreviewLease,
} from '@/lib/ai-sessions/preview-lifecycle';
import {
  collectAgentMessageText,
  createExternalAuthLoginMessage,
  createInitializeMessages,
  createThreadStartMessage,
  createTurnStartMessage,
  didAccountLoginSucceed,
  findJsonRpcError,
  findLoginError,
  findThreadId,
  findThreadStartError,
  findTurnCompletedStatus,
  type HostTokenRuntimeConfig,
  type JsonRpcMessage,
} from '@/lib/ai-sessions/app-server-stdio';
import { OpenCodeCliRunner } from '@/lib/ai-sessions/runners/opencode-cli';
import type {
  ApplyAiSessionCheckpointInput,
  ApplyAiSessionCheckpointResult,
  AiSessionCheckpointRecord,
  AiSessionEventRecord,
  AiSessionPreviewResult,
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
  WorkspaceDiffSummary,
} from '@/lib/ai-sessions/types';
import {
  computeWorkspaceDiff,
  promoteWorkspaceDiffToDurableVersion,
  summarizeWorkspaceApplyBoundary,
} from '@/lib/ai-sessions/workspace';
import { db, projects, messages as messagesTable } from '@/lib/db';
import { HostTokenServiceClient } from '@/lib/host-tokens/client';
import { getHostTokenService } from '@/lib/host-tokens/server';
import {
  getAgentRunnerName,
  getCodexAppServerModel,
  getOpenCodeModel,
  getSandboxProviderForSandboxName,
  getSandboxProviderName,
  getSandboxSessionRoot,
  getSandboxWorkspaceRoot,
  getVercelSandboxNameForAiSession,
} from '@/lib/sandbox';
import type { SandboxProvider, SandboxWorkspace, SandboxWorkspaceFile } from '@/lib/sandbox/types';

type TurnTerminalStatus = Extract<AiSessionTurnRecord['status'], 'completed' | 'failed' | 'cancelled'>;
type CodexExecutionMode = 'build' | 'plan';
type CodexSandboxMode = 'danger-full-access' | 'read-only';
const MAX_CODEX_IMAGE_PREVIEWS = 2;
const MAX_CODEX_IMAGE_PREVIEW_BYTES = 5 * 1024 * 1024;
const CODEX_WORKSPACE_HYDRATION_MARKER_PATH = '.codex-daemon.hydration.json';
const CODEX_DAEMON_BUSY_WAIT_MS = 90_000;
const CODEX_DAEMON_BUSY_POLL_MS = 1_000;
const codexRuntimeEnsureLocks = new Map<string, Promise<AiSessionRecord>>();
const openCodeCliRunner = new OpenCodeCliRunner();

interface CodexWorkspaceHydrationMarker {
  projectId: string;
  baseVersion: number;
  workspaceVersion: number;
  workspaceRoot: string;
  sessionRoot: string;
  fileCount: number;
  hydratedAt: string;
}

export interface CodexRuntimeModelSelection {
  requestedModel: string | null;
  runtimeModel: string;
  selectionMode: 'fixed-runtime';
  selectionHonored: false;
  systemPromptForwarded: false;
  disclosure: string;
}

export function buildCodexRuntimeModelSelection(requestedModel: string | null): CodexRuntimeModelSelection {
  const runner = getAgentRunnerName();
  const runtimeModel = runner === 'opencode-cli' ? getOpenCodeModel() : getCodexAppServerModel();

  return {
    requestedModel,
    runtimeModel,
    selectionMode: 'fixed-runtime',
    selectionHonored: false,
    systemPromptForwarded: false,
    disclosure: runner === 'opencode-cli'
      ? `Codex chat is currently routed through opencode CLI with the fixed runtime model ${runtimeModel}. The Playmimi-selected model is recorded for audit/UI continuity only.`
      : `Codex chat currently runs the Box app-server with the fixed runtime model ${runtimeModel}. The Playmimi-selected model is recorded for audit/UI continuity only, and the legacy host system prompt is not forwarded into Codex thread startup.`,
  };
}

function shouldAssignPerSessionSandbox(): boolean {
  return getSandboxProviderName() === 'vercel-sandbox';
}

function getSessionSandboxName(
  session: Pick<AiSessionRecord, 'ownerId' | 'projectId' | 'id' | 'boxWorkspaceId'> & {
    boxWorkingDirectory?: string | null;
  },
): string | null {
  if (!shouldAssignPerSessionSandbox()) {
    return null;
  }

  if (
    session.boxWorkspaceId
    && (!session.boxWorkingDirectory || session.boxWorkingDirectory.startsWith('/vercel/sandbox/'))
  ) {
    return session.boxWorkspaceId;
  }

  return getVercelSandboxNameForAiSession({
    ownerId: session.ownerId,
    projectId: session.projectId,
    sessionId: session.id,
  });
}

function getSandboxProviderForSession(
  session: Pick<AiSessionRecord, 'ownerId' | 'projectId' | 'id' | 'boxWorkspaceId'> & {
    boxWorkingDirectory?: string | null;
  },
): SandboxProvider {
  return getSandboxProviderForSandboxName(getSessionSandboxName(session));
}

class ApplyCheckpointConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApplyCheckpointConflictError';
  }
}

export function isApplyCheckpointConflictError(error: unknown): error is ApplyCheckpointConflictError {
  return error instanceof ApplyCheckpointConflictError;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTerminalTurnStatus(status: AiSessionTurnRecord['status']): status is TurnTerminalStatus {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

function normalizeExecutionMode(executionMode: CodexExecutionMode | undefined): CodexExecutionMode {
  return executionMode === 'plan' ? 'plan' : 'build';
}

function createTimingLogger(scope: string, context: Record<string, unknown> = {}) {
  const startedAt = Date.now();
  let previousAt = startedAt;

  return (label: string, details: Record<string, unknown> = {}) => {
    const now = Date.now();
    console.log(`[timing:${scope}] ${label}`, {
      stepMs: now - previousAt,
      totalMs: now - startedAt,
      ...context,
      ...details,
    });
    previousAt = now;
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveCodexSandbox(mode: CodexExecutionMode): CodexSandboxMode {
  return mode === 'plan' ? 'read-only' : 'danger-full-access';
}

function isAgentImageSize(value: unknown): value is AgentImageSize {
  return value === '256x256' || value === '512x512' || value === '1024x1024';
}

function normalizeStringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function normalizeBooleanValue(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function parseEmbeddedValue(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }

  const trimmed = value.trim();
  if (!(trimmed.startsWith('{') || trimmed.startsWith('['))) {
    return value;
  }

  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

function collectNestedRecords(value: unknown, bucket: Record<string, unknown>[], seen = new Set<unknown>()): void {
  const parsedValue = parseEmbeddedValue(value);
  if (seen.has(parsedValue)) {
    return;
  }

  if (Array.isArray(parsedValue)) {
    seen.add(parsedValue);
    for (const entry of parsedValue) {
      collectNestedRecords(entry, bucket, seen);
    }
    return;
  }

  if (!isRecord(parsedValue)) {
    return;
  }

  seen.add(parsedValue);
  bucket.push(parsedValue);
  for (const nestedValue of Object.values(parsedValue)) {
    collectNestedRecords(nestedValue, bucket, seen);
  }
}

function getToolNameFromRecord(record: Record<string, unknown>): string | null {
  const directToolName = normalizeStringValue(record.toolName)
    ?? normalizeStringValue(record.name)
    ?? normalizeStringValue(record.tool)
    ?? normalizeStringValue(record.functionName);

  if (directToolName) {
    return directToolName;
  }

  const functionRecord = parseEmbeddedValue(record.function);
  if (isRecord(functionRecord)) {
    return normalizeStringValue(functionRecord.name);
  }

  return null;
}

function getToolCallArgs(record: Record<string, unknown>): Record<string, unknown> | null {
  const directCandidates = [
    record.args,
    record.arguments,
    record.input,
    record.parameters,
    record.params,
    record.payload,
  ];

  for (const candidate of directCandidates) {
    const parsed = parseEmbeddedValue(candidate);
    if (isRecord(parsed)) {
      return parsed;
    }
  }

  const functionRecord = parseEmbeddedValue(record.function);
  if (isRecord(functionRecord)) {
    const parsed = parseEmbeddedValue(functionRecord.arguments);
    if (isRecord(parsed)) {
      return parsed;
    }
  }

  return null;
}

function extractCodexImagePreviewCandidates(messages: JsonRpcMessage[]): Array<{
  toolCallId: string | null;
  prompt: string;
  path: string | null;
  size?: AgentImageSize;
  transparent?: boolean;
}> {
  const records: Record<string, unknown>[] = [];
  collectNestedRecords(messages, records);

  const deduped = new Map<string, {
    toolCallId: string | null;
    prompt: string;
    path: string | null;
    size?: AgentImageSize;
    transparent?: boolean;
  }>();

  for (const record of records) {
    const toolName = getToolNameFromRecord(record)?.toLowerCase();
    if (toolName !== 'generateimage' && toolName !== 'generate_image') {
      continue;
    }

    const args = getToolCallArgs(record);
    if (!args) {
      continue;
    }

    const prompt = normalizeStringValue(args.prompt);
    if (!prompt) {
      continue;
    }

    const path = normalizeStringValue(args.path)
      ?? normalizeStringValue(args.assetPath)
      ?? normalizeStringValue(args.outputPath);
    const sizeValue = args.size ?? args.imageSize;
    const toolCallId = normalizeStringValue(record.toolCallId)
      ?? normalizeStringValue(record.id)
      ?? normalizeStringValue(record.callId);
    const candidate = {
      toolCallId,
      prompt,
      path,
      size: isAgentImageSize(sizeValue) ? sizeValue : undefined,
      transparent: normalizeBooleanValue(args.transparent),
    };

    const dedupeKey = `${candidate.toolCallId ?? ''}|${candidate.path ?? ''}|${candidate.prompt}`;
    if (!deduped.has(dedupeKey)) {
      deduped.set(dedupeKey, candidate);
    }
  }

  return Array.from(deduped.values()).slice(0, MAX_CODEX_IMAGE_PREVIEWS);
}

async function buildCodexImagePreviews(messages: JsonRpcMessage[]): Promise<AgentImagePreviewRecord[]> {
  const candidates = extractCodexImagePreviewCandidates(messages);
  if (candidates.length === 0) {
    return [];
  }

  const results = await Promise.allSettled(candidates.map((candidate) => generateAgentImagePreview({
    prompt: candidate.prompt,
    path: candidate.path,
    size: candidate.size,
    transparent: candidate.transparent,
    source: 'codex-host-tool',
    toolCallId: candidate.toolCallId,
  })));

  return results
    .flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
    .filter((preview) => preview.image.byteSize <= MAX_CODEX_IMAGE_PREVIEW_BYTES);
}

function getTurnImagePreviews(turn: AiSessionTurnRecord): AgentImagePreviewRecord[] {
  const payload = isRecord(turn.resultPayload) ? turn.resultPayload : null;
  const rawPreviews = payload?.imagePreviews;
  return Array.isArray(rawPreviews) ? rawPreviews as AgentImagePreviewRecord[] : [];
}

function getSessionWorkspace(session: Pick<AiSessionRecord, 'projectId' | 'id' | 'activeWorkspaceVersion'>): SandboxWorkspace {
  return {
    projectId: session.projectId,
    sessionId: session.id,
    workspaceVersion: session.activeWorkspaceVersion,
  };
}

function getTurnPhase(turn: AiSessionTurnRecord): string | null {
  const payload = isRecord(turn.resultPayload) ? turn.resultPayload : null;
  return typeof payload?.phase === 'string' ? payload.phase : null;
}

function getTurnSortTimestamp(turn: AiSessionTurnRecord): string {
  return turn.completedAt ?? turn.acceptedAt;
}

function getJsonRpcErrorMessage(message: JsonRpcMessage): string | null {
  const error = isRecord(message.error) ? message.error : null;
  const rawMessage = error?.message;
  return typeof rawMessage === 'string' && rawMessage.trim() ? rawMessage.trim() : null;
}

function isAlreadyInitializedDaemonResponse(response: {
  ok: boolean;
  error?: string;
  messages: JsonRpcMessage[];
  state?: { initialized?: boolean; threadId?: string | null };
}): response is typeof response & { state: { initialized: true; threadId: string } } {
  if (response.ok || !response.state?.initialized || !response.state.threadId) {
    return false;
  }

  const directError = response.error?.trim().toLowerCase();
  if (directError === 'already initialized') {
    return true;
  }

  return response.messages.some((message) => getJsonRpcErrorMessage(message)?.toLowerCase() === 'already initialized');
}

function buildCheckpointNoopReason(turn: AiSessionTurnRecord, diff: WorkspaceDiffSummary, durableProjectVersion: number): string {
  if (turn.status !== 'completed') {
    return `Turn ended as ${turn.status}. Turn completion alone never promotes Box state, and this turn has no promotable durable workspace output.`;
  }

  return `No promotable workspace source changes were detected between durable project version ${durableProjectVersion} and workspace version ${turn.workspaceVersion}. Checked ${diff.entries.length} source path(s); project.currentVersion remains unchanged until a future explicit apply produces a real durable snapshot.`;
}

function buildCheckpointAppliedReason(diff: WorkspaceDiffSummary, targetProjectVersion: number): string {
  return `Created durable project version ${targetProjectVersion} from ${diff.entries.length} workspace source path(s), with ${diff.changedPathCount} path change(s) relative to the previous durable head. Historical preview can now read the newly committed durable snapshot.`;
}

function mergeTurnPayload(turn: AiSessionTurnRecord, updates: Record<string, unknown>): Record<string, unknown> {
  return {
    ...(turn.resultPayload ?? {}),
    ...updates,
  };
}

function truncateSummary(text: string | null | undefined, fallback: string): string {
  const trimmed = text?.trim();
  if (!trimmed) {
    return fallback;
  }
  return trimmed.length > 5000 ? trimmed.slice(0, 5000) : trimmed;
}

async function loadWorkspaceFiles(projectId: string, version: number): Promise<SandboxWorkspaceFile[]> {
  const files = await projectStorage.listFiles(projectId, version);
  const hydrated = await Promise.all(files.map(async (file) => {
    const content = await projectStorage.readFile(projectId, version, file.path);
    if (content === null) {
      return null;
    }

    return {
      path: file.path,
      content,
    } satisfies SandboxWorkspaceFile;
  }));

  return hydrated.filter((file): file is SandboxWorkspaceFile => file !== null);
}

function buildHostTokenRuntimeConfig(sessionId: string): HostTokenRuntimeConfig {
  const client = HostTokenServiceClient.fromEnv();
  return {
    sessionId,
    url: client.getBaseUrl(),
    apiKey: client.getApiKey(),
  };
}

function parseHydrationMarker(raw: string): CodexWorkspaceHydrationMarker | null {
  try {
    const parsed = JSON.parse(raw) as Partial<CodexWorkspaceHydrationMarker>;
    if (
      typeof parsed.projectId !== 'string'
      || typeof parsed.baseVersion !== 'number'
      || typeof parsed.workspaceVersion !== 'number'
      || typeof parsed.workspaceRoot !== 'string'
      || typeof parsed.sessionRoot !== 'string'
      || typeof parsed.fileCount !== 'number'
      || typeof parsed.hydratedAt !== 'string'
    ) {
      return null;
    }

    return parsed as CodexWorkspaceHydrationMarker;
  } catch {
    return null;
  }
}

function doesHydrationMarkerMatch(input: {
  marker: CodexWorkspaceHydrationMarker;
  session: AiSessionRecord;
  workspaceRoot: string;
  sessionRoot: string;
}): boolean {
  return input.marker.projectId === input.session.projectId
    && input.marker.baseVersion === input.session.baseVersion
    && input.marker.workspaceVersion === input.session.activeWorkspaceVersion
    && input.marker.workspaceRoot === input.workspaceRoot
    && input.marker.sessionRoot === input.sessionRoot;
}

export function createAiSessionService(repository: AiSessionRepository = new DrizzleAiSessionRepository()) {
  async function getReusableSessionForProject(input: {
    projectId: string;
    ownerId: string;
    baseVersion: number;
  }): Promise<AiSessionRecord | null> {
    const sessions = await repository.listProjectSessions(input.projectId);

    return sessions.find((session) => (
      session.ownerId === input.ownerId
      && session.baseVersion === input.baseVersion
      && session.terminatedAt === null
      && session.status !== 'terminated'
      && session.status !== 'failed'
    )) ?? null;
  }

  async function getPreferredActiveSessionForProject(input: {
    projectId: string;
    ownerId: string;
  }): Promise<AiSessionRecord | null> {
    const sessions = await repository.listProjectSessions(input.projectId);

    return sessions
      .filter((session) => (
        session.ownerId === input.ownerId
        && session.terminatedAt === null
        && session.status !== 'terminated'
        && session.status !== 'failed'
      ))
      .sort((left, right) => right.lastActiveAt.localeCompare(left.lastActiveAt))[0] ?? null;
  }

  async function createSession(input: CreateAiSessionInput): Promise<AiSessionRecord> {
    const created = await repository.createSession({
      ...input,
      chatEngine: input.chatEngine ?? 'codex',
      status: input.status ?? 'provisioning',
      activeWorkspaceVersion: input.activeWorkspaceVersion ?? 1,
      latestWorkspaceVersion: input.latestWorkspaceVersion ?? input.activeWorkspaceVersion ?? 1,
      lastActiveAt: input.lastActiveAt ?? new Date().toISOString(),
    });

    const sandboxName = getSessionSandboxName(created);
    if (!sandboxName || created.boxWorkspaceId === sandboxName) {
      return created;
    }

    return repository.updateSession(created.id, {
      boxWorkspaceId: sandboxName,
    });
  }

  async function getSession(sessionId: string): Promise<AiSessionRecord | null> {
    return repository.getSession(sessionId);
  }

  async function ensureSessionSandboxIdentity(session: AiSessionRecord): Promise<AiSessionRecord> {
    const sandboxName = getSessionSandboxName(session);
    if (!sandboxName || session.boxWorkspaceId === sandboxName) {
      return session;
    }

    return repository.updateSession(session.id, {
      boxWorkspaceId: sandboxName,
    });
  }

  async function getLatestProjectSession(projectId: string): Promise<AiSessionRecord | null> {
    return repository.getLatestProjectSession(projectId);
  }

  async function listProjectSessions(projectId: string): Promise<AiSessionRecord[]> {
    return repository.listProjectSessions(projectId);
  }

  async function terminateProjectSessions(
    projectId: string,
    updates: Pick<UpdateAiSessionInput, 'lastErrorCode' | 'lastErrorMessage'> = {},
  ): Promise<AiSessionRecord[]> {
    const sessions = await repository.listProjectSessions(projectId);
    const terminationTime = new Date().toISOString();

    return Promise.all(
      sessions
        .filter((session) => session.terminatedAt === null && session.status !== 'terminated')
        .map((session) => repository.updateSession(session.id, {
          status: 'terminated',
          terminatedAt: terminationTime,
          lastActiveAt: terminationTime,
          ...updates,
        })),
    );
  }

  async function rebaseSessionToProjectVersion(input: {
    sessionId: string;
    projectVersion: number;
    reason: string;
  }): Promise<AiSessionRecord> {
    const loadedSession = await repository.getSession(input.sessionId);
    if (!loadedSession) {
      throw new Error(`AI session not found: ${input.sessionId}`);
    }
    const session = await ensureSessionSandboxIdentity(loadedSession);

    if (session.status === 'busy' || session.status === 'checkpointing') {
      throw new Error(`Cannot change Codex base version while session ${session.id} is ${session.status}.`);
    }

    if (session.terminatedAt !== null || session.status === 'terminated' || session.status === 'failed') {
      throw new Error(`Cannot change Codex base version for unusable session ${session.id}.`);
    }

    const nextWorkspaceVersion = session.activeWorkspaceVersion + 1;
    const rebased = await repository.updateSession(session.id, {
      status: 'provisioning',
      baseVersion: input.projectVersion,
      activeWorkspaceVersion: nextWorkspaceVersion,
      latestWorkspaceVersion: Math.max(session.latestWorkspaceVersion, nextWorkspaceVersion),
      boxStatus: 'unassigned',
      boxWorkingDirectory: null,
      lastCheckpointProjectVersion: null,
      lastErrorCode: null,
      lastErrorMessage: null,
    });

    const hydrated = await hydrateSessionWorkspace(rebased);

    await appendEvent({
      sessionId: session.id,
      projectId: session.projectId,
      type: 'codex.session.base-version.changed',
      payload: {
        previousBaseVersion: session.baseVersion,
        baseVersion: input.projectVersion,
        previousWorkspaceVersion: session.activeWorkspaceVersion,
        workspaceVersion: hydrated.activeWorkspaceVersion,
        reason: input.reason,
      },
    });

    return hydrated;
  }

  async function touchSession(sessionId: string, updates: UpdateAiSessionInput = {}): Promise<AiSessionRecord> {
    return repository.updateSession(sessionId, {
      ...updates,
      lastActiveAt: updates.lastActiveAt ?? new Date().toISOString(),
    });
  }

  async function recordTurn(input: CreateAiSessionTurnInput): Promise<AiSessionTurnRecord> {
    return repository.createTurn({
      ...input,
      status: input.status ?? 'accepted',
      acceptedAt: input.acceptedAt ?? new Date().toISOString(),
    });
  }

  async function getTurn(turnId: string): Promise<AiSessionTurnRecord | null> {
    return repository.getTurn(turnId);
  }

  async function updateTurn(turnId: string, input: UpdateAiSessionTurnInput): Promise<AiSessionTurnRecord> {
    return repository.updateTurn(turnId, input);
  }

  async function listTurns(sessionId: string): Promise<AiSessionTurnRecord[]> {
    return repository.listSessionTurns(sessionId);
  }

  async function createCheckpointIntent(input: CreateAiSessionCheckpointInput): Promise<AiSessionCheckpointRecord> {
    return repository.createCheckpoint({
      ...input,
      status: input.status ?? 'pending',
      intent: input.intent ?? {},
      manifest: input.manifest ?? {},
    });
  }

  async function getCheckpoint(checkpointId: string): Promise<AiSessionCheckpointRecord | null> {
    return repository.getCheckpoint(checkpointId);
  }

  async function updateCheckpoint(checkpointId: string, input: UpdateAiSessionCheckpointInput): Promise<AiSessionCheckpointRecord> {
    return repository.updateCheckpoint(checkpointId, input);
  }

  async function listCheckpoints(sessionId: string): Promise<AiSessionCheckpointRecord[]> {
    return repository.listSessionCheckpoints(sessionId);
  }

  async function appendEvent(input: CreateAiSessionEventInput): Promise<AiSessionEventRecord | null> {
    // ai_session_events is a diagnostic/audit trail, not authoritative state.
    // A failed insert (e.g. Neon ECONNRESET on a cross-border connection) must
    // NOT blow up the surrounding operation (bootstrap, turn submit, apply).
    // The Neon client already retries transient errors at the transport level
    // (see lib/db/index.ts); if it still fails after that, we swallow it.
    try {
      return await repository.appendEvent(input);
    } catch (err) {
      console.warn('[ai-sessions] appendEvent failed (swallowed, non-critical)', {
        sessionId: input.sessionId,
        type: input.type,
        message: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }

  async function listEvents(sessionId: string): Promise<AiSessionEventRecord[]> {
    return repository.listSessionEvents(sessionId);
  }

  async function hydrateSessionWorkspace(session: AiSessionRecord): Promise<AiSessionRecord> {
    const sessionWithSandbox = await ensureSessionSandboxIdentity(session);
    const sandboxProvider = getSandboxProviderForSession(sessionWithSandbox);
    const workspace = getSessionWorkspace(sessionWithSandbox);
    const workspaceRoot = getSandboxWorkspaceRoot(workspace);
    const sessionRoot = getSandboxSessionRoot(workspace);
    const files = await loadWorkspaceFiles(sessionWithSandbox.projectId, sessionWithSandbox.baseVersion);

    await sandboxProvider.materializeWorkspace({
      durableProject: {
        projectId: sessionWithSandbox.projectId,
        projectVersion: sessionWithSandbox.baseVersion,
      },
      workspace,
    }, files);

    const marker: CodexWorkspaceHydrationMarker = {
      projectId: sessionWithSandbox.projectId,
      baseVersion: sessionWithSandbox.baseVersion,
      workspaceVersion: sessionWithSandbox.activeWorkspaceVersion,
      workspaceRoot,
      sessionRoot,
      fileCount: files.length,
      hydratedAt: new Date().toISOString(),
    };
    await sandboxProvider.writeFile(workspace, CODEX_WORKSPACE_HYDRATION_MARKER_PATH, JSON.stringify(marker, null, 2) + '\n');

    await appendEvent({
      sessionId: sessionWithSandbox.id,
      projectId: sessionWithSandbox.projectId,
      type: 'codex.workspace.hydrated',
      payload: {
        baseVersion: sessionWithSandbox.baseVersion,
        workspaceVersion: sessionWithSandbox.activeWorkspaceVersion,
        workspaceRoot,
        sessionRoot,
        sandboxName: getSessionSandboxName(sessionWithSandbox),
        fileCount: files.length,
      },
    });

    return touchSession(sessionWithSandbox.id, {
      status: 'ready',
      boxStatus: 'ready',
      boxRootPath: sessionRoot,
      boxWorkingDirectory: workspaceRoot,
      latestWorkspaceVersion: Math.max(sessionWithSandbox.latestWorkspaceVersion, sessionWithSandbox.activeWorkspaceVersion),
      lastErrorCode: null,
      lastErrorMessage: null,
    });
  }

  async function ensureCodexSessionRuntime(
    sessionId: string,
    options?: { sandbox?: string },
  ): Promise<AiSessionRecord> {
    const existing = codexRuntimeEnsureLocks.get(sessionId);
    if (existing) {
      return existing;
    }

    const promise = ensureCodexSessionRuntimeUnlocked(sessionId, options);
    codexRuntimeEnsureLocks.set(sessionId, promise);

    try {
      return await promise;
    } finally {
      if (codexRuntimeEnsureLocks.get(sessionId) === promise) {
        codexRuntimeEnsureLocks.delete(sessionId);
      }
    }
  }

  async function ensureCodexSessionRuntimeUnlocked(
    sessionId: string,
    options?: { sandbox?: string },
  ): Promise<AiSessionRecord> {
    const timing = createTimingLogger('codex-runtime', { sessionId });
    const loadedSession = await getSession(sessionId);
    if (!loadedSession) {
      throw new Error(`AI session not found: ${sessionId}`);
    }
    const session = await ensureSessionSandboxIdentity(loadedSession);
    timing('session.loaded', { status: session.status, boxStatus: session.boxStatus });

    const sandboxProvider = getSandboxProviderForSession(session);
    const runtimeState = await sandboxProvider.ensureCodexRuntime();
    timing('runtime.ensured', { ready: runtimeState.ready, installedNow: runtimeState.installedNow });
    if (!runtimeState.ready) {
      await touchSession(sessionId, {
        status: 'failed',
        boxStatus: 'failed',
        lastErrorCode: 'codex_runtime_unavailable',
        lastErrorMessage: runtimeState.reason,
      });
      throw new Error(runtimeState.reason ?? 'Codex runtime is unavailable in the configured Box sandbox.');
    }

    let readySession = session;
    const workspace = getSessionWorkspace(session);
    const workspaceRoot = getSandboxWorkspaceRoot(workspace);
    let skillSync;

    try {
      skillSync = await sandboxProvider.ensurePlaymimiSkills();
      timing('skills.ensured', { synced: skillSync.synced, reason: skillSync.reason, fileCount: skillSync.fileCount });
    } catch (error) {
      const errorMessage = error instanceof Error
        ? error.message
        : 'Failed to sync playmimi Codex skills into the Upstash Box runtime.';
      await touchSession(sessionId, {
        status: 'failed',
        boxStatus: 'failed',
        lastErrorCode: 'codex_skills_sync_failed',
        lastErrorMessage: errorMessage,
      });
      throw error;
    }

    const health = await getCodexAppServerDaemonHealth(sandboxProvider, workspace).catch(() => null);
    timing('daemon.health.checked', { healthy: Boolean(health), initialized: health?.initialized ?? false });

    if (
      session.boxStatus !== 'ready'
      || session.boxWorkingDirectory !== workspaceRoot
      || !health
    ) {
      const sessionRoot = getSandboxSessionRoot(workspace);
      const marker = await sandboxProvider.readFile(workspace, CODEX_WORKSPACE_HYDRATION_MARKER_PATH)
        .then(parseHydrationMarker)
        .catch(() => null);

      if (marker && doesHydrationMarkerMatch({ marker, session, workspaceRoot, sessionRoot })) {
        readySession = await touchSession(session.id, {
          status: 'ready',
          boxStatus: 'ready',
          boxRootPath: sessionRoot,
          boxWorkingDirectory: workspaceRoot,
          latestWorkspaceVersion: Math.max(session.latestWorkspaceVersion, session.activeWorkspaceVersion),
          lastErrorCode: null,
          lastErrorMessage: null,
        });
        await appendEvent({
          sessionId: session.id,
          projectId: session.projectId,
          type: 'codex.workspace.hydration.skipped',
          payload: {
            reason: 'matching-marker',
            baseVersion: session.baseVersion,
            workspaceVersion: session.activeWorkspaceVersion,
            workspaceRoot,
            markerHydratedAt: marker.hydratedAt,
            markerFileCount: marker.fileCount,
          },
        });
        timing('workspace.hydration.skipped', { reason: 'matching-marker', fileCount: marker.fileCount });
      } else {
        readySession = await hydrateSessionWorkspace(session);
        timing('workspace.hydrated');
      }
    } else {
      timing('workspace.hydration.skipped', { reason: 'session-and-daemon-ready' });
    }

    const hostTokenService = getHostTokenService();
    await hostTokenService.init();
    const latestHostSession = await hostTokenService.getLatestSessionForUser(readySession.ownerId);
    timing('host_token.latest_session.loaded', { hasSession: Boolean(latestHostSession?.bindToken) });

    if (!latestHostSession?.bindToken) {
      await touchSession(readySession.id, {
        status: 'failed',
        lastErrorCode: 'host_token_bind_missing',
        lastErrorMessage: 'No active host-token bindToken is available for this user.',
      });
      throw new Error('No active Codex host-token session is available; connect Codex execution again.');
    }

    const bootstrapTokens = await hostTokenService.bootstrapWithBindToken(readySession.id, latestHostSession.bindToken);
    timing('host_token.bootstrapped.local');

    const appServerConfig = sandboxProvider.getDefaultCodexAppServerConfig();
    const hostTokenRuntime = buildHostTokenRuntimeConfig(readySession.id);
    await ensureCodexAppServerDaemon(sandboxProvider, workspace, appServerConfig, hostTokenRuntime, {
      forceRestart: skillSync.synced && Boolean(health),
    });
    timing('daemon.ensured', { restartedForSkillSync: skillSync.synced && Boolean(health) });

    if (skillSync.synced) {
      await appendEvent({
        sessionId: readySession.id,
        projectId: readySession.projectId,
        type: 'codex.skills.synced',
        payload: {
          runtime: 'upstash-box',
          targetDir: skillSync.targetDir,
          reason: skillSync.reason,
          packageVersion: skillSync.packageVersion,
          manifestHash: skillSync.manifestHash,
          packageHash: skillSync.packageHash,
          fileCount: skillSync.fileCount,
        },
      });
    }

    const freshHealth = await getCodexAppServerDaemonHealth(sandboxProvider, workspace);
    let threadId = freshHealth?.threadId ?? readySession.codexSessionId;
    timing('daemon.fresh_health.checked', { initialized: freshHealth?.initialized ?? false, hasThreadId: Boolean(threadId) });

    if (!freshHealth?.initialized || !threadId) {
      const initResponse = await callCodexAppServerDaemon(sandboxProvider, workspace, {
        phase: 'init',
        messages: [
          ...createInitializeMessages(),
          createExternalAuthLoginMessage(bootstrapTokens),
          createThreadStartMessage(workspaceRoot, { sandbox: options?.sandbox }),
        ],
        stopOnMethods: ['thread/started'],
        timeoutMs: 90_000,
      });
      timing('daemon.thread_init.completed', { ok: initResponse.ok });

      if (isAlreadyInitializedDaemonResponse(initResponse)) {
        threadId = initResponse.state.threadId;
        await appendEvent({
          sessionId: readySession.id,
          projectId: readySession.projectId,
          type: 'codex.transport.initialized.reused',
          payload: {
            reason: 'already-initialized',
            threadId,
            workspaceVersion: readySession.activeWorkspaceVersion,
            workspaceRoot,
          },
        });
      } else {
        if (!initResponse.ok && initResponse.code === 'daemon_busy') {
          const deadline = Date.now() + CODEX_DAEMON_BUSY_WAIT_MS;
          timing('daemon.thread_init.busy_wait.started');

          while (Date.now() < deadline) {
            await delay(CODEX_DAEMON_BUSY_POLL_MS);
            const busyHealth = await getCodexAppServerDaemonHealth(sandboxProvider, workspace).catch(() => null);
            if (busyHealth?.initialized && busyHealth.threadId) {
              threadId = busyHealth.threadId;
              timing('daemon.thread_init.busy_wait.completed', { hasThreadId: true });
              await appendEvent({
                sessionId: readySession.id,
                projectId: readySession.projectId,
                type: 'codex.transport.initialized.reused',
                payload: {
                  reason: 'daemon-busy-wait',
                  threadId,
                  workspaceVersion: readySession.activeWorkspaceVersion,
                  workspaceRoot,
                },
              });
              break;
            }
          }

          if (!threadId) {
            throw new Error('Codex daemon is still initializing (daemon_busy). Please retry in a moment.');
          }
        } else {
          const initError = findJsonRpcError(initResponse.messages)
            ?? findLoginError(initResponse.messages)
            ?? findThreadStartError(initResponse.messages)
            ?? (!didAccountLoginSucceed(initResponse.messages) ? 'Codex daemon login did not complete successfully.' : null);

          if (!initResponse.ok || initError) {
            await touchSession(readySession.id, {
              status: 'failed',
              lastErrorCode: initResponse.code ?? 'codex_daemon_init_failed',
              lastErrorMessage: initError ?? initResponse.error ?? 'Codex daemon initialization failed.',
            });
            throw new Error(initError ?? initResponse.error ?? 'Codex daemon initialization failed.');
          }

          threadId = findThreadId(initResponse.messages);
          if (!threadId) {
            await touchSession(readySession.id, {
              status: 'failed',
              lastErrorCode: 'codex_thread_missing',
              lastErrorMessage: 'Codex daemon initialization completed without a thread id.',
            });
            throw new Error('Codex daemon initialized without a resumable thread id.');
          }

          await appendEvent({
            sessionId: readySession.id,
            projectId: readySession.projectId,
            type: 'codex.transport.initialized',
            payload: {
              threadId,
              workspaceVersion: readySession.activeWorkspaceVersion,
              workspaceRoot,
            },
          });
        }
      }
    }

    const finalSession = await touchSession(readySession.id, {
      status: 'ready',
      boxStatus: 'ready',
      boxRootPath: getSandboxSessionRoot(workspace),
      boxWorkingDirectory: workspaceRoot,
      codexSessionId: threadId,
      codexResumePath: `/api/chat/codex/sessions/${readySession.id}`,
      lastErrorCode: null,
      lastErrorMessage: null,
    });
    timing('session.ready.persisted');
    return finalSession;
  }

  async function ensureSessionWorkspace(sessionId: string): Promise<AiSessionRecord> {
    const loadedSession = await getSession(sessionId);
    if (!loadedSession) {
      throw new Error(`AI session not found: ${sessionId}`);
    }
    const sessionWithSandbox = await ensureSessionSandboxIdentity(loadedSession);
    const workspace = getSessionWorkspace(sessionWithSandbox);
    const workspaceRoot = getSandboxWorkspaceRoot(workspace);

    if (sessionWithSandbox.boxStatus === 'ready' && sessionWithSandbox.boxWorkingDirectory === workspaceRoot) {
      return sessionWithSandbox;
    }

    return hydrateSessionWorkspace(sessionWithSandbox);
  }

  async function ensureOpenCodeSessionRuntime(sessionId: string): Promise<AiSessionRecord> {
    const timing = createTimingLogger('opencode-runtime', { sessionId });
    const session = await ensureSessionSandboxIdentity(await ensureSessionWorkspace(sessionId));
    const sandboxProvider = getSandboxProviderForSession(session);
    const workspace = getSessionWorkspace(session);
    const workspaceRoot = getSandboxWorkspaceRoot(workspace);
    const runtimeState = await openCodeCliRunner.ensureRuntime(sandboxProvider, workspace);
    timing('runtime.ensured', { ready: runtimeState.ready, version: runtimeState.version });

    if (!runtimeState.ready) {
      await touchSession(session.id, {
        status: 'failed',
        boxStatus: 'failed',
        lastErrorCode: 'opencode_runtime_unavailable',
        lastErrorMessage: runtimeState.reason,
      });
      throw new Error(runtimeState.reason ?? 'opencode runtime is unavailable in the configured sandbox.');
    }

    let skillSync;
    try {
      skillSync = await sandboxProvider.ensurePlaymimiSkills();
      timing('skills.ensured', { synced: skillSync.synced, reason: skillSync.reason, fileCount: skillSync.fileCount });
    } catch (error) {
      const errorMessage = error instanceof Error
        ? error.message
        : 'Failed to sync playmimi skills into the opencode sandbox runtime.';
      await touchSession(session.id, {
        status: 'failed',
        boxStatus: 'failed',
        lastErrorCode: 'opencode_skills_sync_failed',
        lastErrorMessage: errorMessage,
      });
      throw error;
    }

    const readySession = await touchSession(session.id, {
      status: 'ready',
      boxStatus: 'ready',
      boxRootPath: getSandboxSessionRoot(workspace),
      boxWorkingDirectory: workspaceRoot,
      codexResumePath: `/api/chat/codex/sessions/${session.id}`,
      lastErrorCode: null,
      lastErrorMessage: null,
    });

    await appendEvent({
      sessionId: readySession.id,
      projectId: readySession.projectId,
      type: 'opencode.runtime.ready',
      payload: {
        runner: openCodeCliRunner.name,
        version: runtimeState.version,
        workspaceVersion: readySession.activeWorkspaceVersion,
        workspaceRoot,
      },
    });

    if (skillSync.synced) {
      await appendEvent({
        sessionId: readySession.id,
        projectId: readySession.projectId,
        type: 'opencode.skills.synced',
        payload: {
          runtime: getSandboxProviderName(),
          targetDir: skillSync.targetDir,
          reason: skillSync.reason,
          packageVersion: skillSync.packageVersion,
          manifestHash: skillSync.manifestHash,
          packageHash: skillSync.packageHash,
          fileCount: skillSync.fileCount,
        },
      });
    }

    timing('session.ready.persisted');
    return readySession;
  }

  async function ensureSessionPreview(input: {
    sessionId: string;
    durableProjectVersion: number;
    previewVersion?: number | null;
  }): Promise<AiSessionPreviewResult> {
    if (input.previewVersion == null) {
      const session = await ensureSessionWorkspace(input.sessionId);
      const sandboxProvider = getSandboxProviderForSession(session);
      await ensurePreviewStartupSweep(session.ownerId);
      await cleanupExpiredPreviewLeases(session.ownerId);
      await cleanupReplacedLivePreviews({
        projectId: session.projectId,
        ownerId: session.ownerId,
        keepSessionId: session.id,
      });
      const preview = await ensureAiSessionLivePreview({
        session,
        durableProjectVersion: input.durableProjectVersion,
        sandboxProvider,
      });
      await recordPreviewLease(preview);
      return preview;
    }

    const loadedSession = await getSession(input.sessionId);
    if (!loadedSession) {
      throw new Error(`AI session not found: ${input.sessionId}`);
    }
    const session = await ensureSessionSandboxIdentity(loadedSession);
    const sandboxProvider = getSandboxProviderForSession(session);

    await ensurePreviewStartupSweep(session.ownerId);
    await cleanupExpiredPreviewLeases(session.ownerId);
    await enforceHistoryPreviewBudget({
      projectId: session.projectId,
      ownerId: session.ownerId,
      sessionId: session.id,
      requestedVersion: input.previewVersion,
    });
    const preview = await ensureAiSessionHistoricalPreview({
      session,
      durableProjectVersion: input.durableProjectVersion,
      previewVersion: input.previewVersion,
      sandboxProvider,
    });
    await recordPreviewLease(preview);
    return preview;
  }

  async function cleanupProjectPreviewRuntime(input: {
    projectId: string;
    ownerId: string;
    reason?: 'project-switch' | 'startup-sweep' | 'ttl-expired';
  }): Promise<{ shutdownCount: number; failedCount: number; skippedCount: number }> {
    return cleanupProjectPreviews({
      projectId: input.projectId,
      ownerId: input.ownerId,
      reason: input.reason ?? 'project-switch',
    });
  }

  function normalizeOpenCodeSessionId(value: string | null | undefined): string | null {
    const trimmed = value?.trim();
    return trimmed && /^ses_[a-zA-Z0-9]+$/.test(trimmed) ? trimmed : null;
  }

  async function findLatestOpenCodeSessionIdForWorkspace(
    provider: SandboxProvider,
    workspace: SandboxWorkspace,
    workspaceRoot: string,
  ): Promise<string | null> {
    const script = String.raw`
import json
import os
import sqlite3
import sys

workspace_root = sys.argv[1]
db_path = '/vercel/sandbox/.mimo-agent/opencode/data/opencode/opencode.db'

if not os.path.exists(db_path):
    print(json.dumps({"sessionId": None}))
    sys.exit(0)

con = sqlite3.connect('file:' + db_path + '?mode=ro', uri=True)
con.row_factory = sqlite3.Row
has_session_table = con.execute(
    "select 1 from sqlite_master where type='table' and name='session'"
).fetchone()

session_id = None
if has_session_table:
    columns = {row[1] for row in con.execute('pragma table_info("session")')}
    if 'id' in columns and 'directory' in columns and 'time_created' in columns:
        row = con.execute(
            'select id from session where directory = ? order by time_created desc limit 1',
            (workspace_root,),
        ).fetchone()
        if row:
            session_id = row['id']
    if session_id is None and 'id' in columns and 'time_created' in columns:
        row = con.execute('select id from session order by time_created desc limit 1').fetchone()
        if row:
            session_id = row['id']

con.close()
print(json.dumps({"sessionId": session_id}))
`;

    const result = await provider.execCommand(workspace, {
      command: 'python3',
      args: ['-c', script, workspaceRoot],
      cwd: workspaceRoot,
    }).catch(() => null);

    if (!result || result.status !== 'completed') {
      return null;
    }

    try {
      const parsed = JSON.parse(result.output.trim()) as { sessionId?: unknown };
      return normalizeOpenCodeSessionId(typeof parsed.sessionId === 'string' ? parsed.sessionId : null);
    } catch {
      return null;
    }
  }

  function buildOpenCodeTurnRequestText(input: {
    session: AiSessionRecord;
    workspaceRoot: string;
    requestText: string;
    resumeSessionId: string | null;
  }): string {
    return [
      '<playmimi-context>',
      `aiSessionId: ${input.session.id}`,
      `durableBaseVersion: ${input.session.baseVersion}`,
      `workspaceVersion: ${input.session.activeWorkspaceVersion}`,
      `workspaceRoot: ${input.workspaceRoot}`,
      input.resumeSessionId
        ? `opencodeSessionId: ${input.resumeSessionId}`
        : 'opencodeSessionId: new-session',
      'The files in workspaceRoot are the source of truth. If prior conversation context conflicts with the current files, inspect the current files and follow them.',
      '</playmimi-context>',
      '',
      input.requestText,
    ].join('\n');
  }

  async function submitOpenCodeCliTurn(input: {
    sessionId: string;
    requestText: string;
    requestedModel: string | null;
    executionMode?: 'build' | 'plan';
  }): Promise<{ session: AiSessionRecord; turn: AiSessionTurnRecord }> {
    const timing = createTimingLogger('opencode-submit', { sessionId: input.sessionId });
    const executionMode = normalizeExecutionMode(input.executionMode);
    const sandbox = resolveCodexSandbox(executionMode);
    const session = await ensureOpenCodeSessionRuntime(input.sessionId);
    timing('runtime.ready', { sessionStatus: session.status, boxStatus: session.boxStatus });

    const liveTurn = (await listTurns(session.id)).find((turn) => !isTerminalTurnStatus(turn.status));
    if (liveTurn) {
      throw new Error(`An opencode turn is already in progress for session ${session.id}.`);
    }

    const workspace = getSessionWorkspace(session);
    const workspaceRoot = getSandboxWorkspaceRoot(workspace);
    const sandboxProvider = getSandboxProviderForSession(session);
    let resumeSessionId = normalizeOpenCodeSessionId(session.codexSessionId);
    if (!resumeSessionId) {
      resumeSessionId = await findLatestOpenCodeSessionIdForWorkspace(sandboxProvider, workspace, workspaceRoot);
      if (resumeSessionId) {
        await touchSession(session.id, { codexSessionId: resumeSessionId });
        await appendEvent({
          sessionId: session.id,
          projectId: session.projectId,
          type: 'opencode.session.adopted',
          payload: {
            opencodeSessionId: resumeSessionId,
            workspaceRoot,
            reason: 'recovered-from-opencode-db',
          },
        });
      }
    }
    const runId = randomUUID();
    const modelSelection = buildCodexRuntimeModelSelection(input.requestedModel);
    const turn = await recordTurn({
      sessionId: session.id,
      projectId: session.projectId,
      baseVersion: session.baseVersion,
      workspaceVersion: session.activeWorkspaceVersion,
      requestText: input.requestText,
      requestedModel: input.requestedModel,
      status: 'accepted',
      codexRunId: runId,
      resultSummary: 'opencode CLI turn accepted.',
      resultPayload: {
        phase: 'opencode-cli-accepted',
        engine: 'opencode',
        runner: openCodeCliRunner.name,
        executionMode,
        workspaceRoot,
        sandbox,
        modelSelection,
        opencode: {
          phase: 'accepted',
          resumedFromSessionId: resumeSessionId,
          messages: [],
        },
      },
    });
    timing('turn.recorded', { turnId: turn.id });

    await touchSession(session.id, {
      status: 'busy',
      lastErrorCode: null,
      lastErrorMessage: null,
    });

    const run = await openCodeCliRunner.runTurn({
      provider: sandboxProvider,
      workspace,
      workspaceRoot,
      turnId: turn.id,
      requestText: buildOpenCodeTurnRequestText({
        session,
        workspaceRoot,
        requestText: input.requestText,
        resumeSessionId,
      }),
      resumeSessionId,
      requestedModel: input.requestedModel,
      executionMode,
      sandbox,
    });
    timing('opencode.run.completed', { ok: run.ok, model: run.model });

    if (run.ok) {
      const readySession = await touchSession(session.id, {
        status: 'ready',
        codexSessionId: run.opencodeSessionId ?? resumeSessionId,
        lastErrorCode: null,
        lastErrorMessage: null,
      });

      const completedTurn = await updateTurn(turn.id, {
        status: 'completed',
        errorCode: null,
        errorMessage: null,
        completedAt: run.completedAt,
        resultSummary: truncateSummary(run.agentText, 'opencode CLI turn completed successfully.'),
        resultPayload: mergeTurnPayload(turn, {
          phase: 'opencode-cli-completed',
          engine: 'opencode',
          runner: openCodeCliRunner.name,
          turnStatus: 'completed',
          agentText: run.agentText,
          opencode: {
            phase: 'completed',
            runId: run.runId,
            model: run.model,
            sessionId: run.opencodeSessionId ?? resumeSessionId,
            resumedFromSessionId: resumeSessionId,
            command: run.command,
            turnRecord: run.turnRecord ?? null,
            events: run.events.slice(0, 200),
            output: run.output.slice(0, 200_000),
          },
        }),
      });

      await appendEvent({
        sessionId: session.id,
        projectId: session.projectId,
        type: 'opencode.turn.completed',
        payload: {
          turnId: completedTurn.id,
          runId,
          workspaceVersion: completedTurn.workspaceVersion,
          executionMode,
          sandbox,
          requestedModel: input.requestedModel,
          runtimeModel: run.model,
          opencodeSessionId: run.opencodeSessionId ?? resumeSessionId,
          resumedFromSessionId: resumeSessionId,
        },
      });

      return {
        session: readySession,
        turn: await persistPlanTurnAssistantMessage({
          session: readySession,
          turn: completedTurn,
          agentText: run.agentText,
          completedAt: run.completedAt,
        }),
      };
    }

    const failureMessage = run.errorMessage ?? 'opencode CLI turn failed.';
    const failedTurn = await updateTurn(turn.id, {
      status: 'failed',
      errorCode: run.errorCode ?? 'opencode_run_failed',
      errorMessage: failureMessage,
      completedAt: run.completedAt,
      resultSummary: truncateSummary(run.agentText || failureMessage, 'opencode CLI turn failed.'),
      resultPayload: mergeTurnPayload(turn, {
        phase: 'opencode-cli-failed',
        engine: 'opencode',
        runner: openCodeCliRunner.name,
        turnStatus: 'failed',
        agentText: run.agentText,
        opencode: {
          phase: 'failed',
          runId: run.runId,
          model: run.model,
          sessionId: run.opencodeSessionId ?? resumeSessionId,
          resumedFromSessionId: resumeSessionId,
          command: run.command,
          turnRecord: run.turnRecord ?? null,
          events: run.events.slice(0, 200),
          output: run.output.slice(0, 200_000),
        },
      }),
    });

    const readySession = await touchSession(session.id, {
      status: 'ready',
      codexSessionId: run.opencodeSessionId ?? resumeSessionId,
      lastErrorCode: failedTurn.errorCode,
      lastErrorMessage: failedTurn.errorMessage,
    });

    await appendEvent({
      sessionId: session.id,
      projectId: session.projectId,
      type: 'opencode.turn.failed',
      payload: {
        turnId: failedTurn.id,
        runId,
        workspaceVersion: failedTurn.workspaceVersion,
        executionMode,
        sandbox,
        requestedModel: input.requestedModel,
        runtimeModel: run.model,
        opencodeSessionId: run.opencodeSessionId ?? resumeSessionId,
        resumedFromSessionId: resumeSessionId,
        errorCode: failedTurn.errorCode,
        errorMessage: failedTurn.errorMessage,
      },
    });

    return {
      session: readySession,
      turn: failedTurn,
    };
  }

  async function submitCodexTurn(input: {
    sessionId: string;
    requestText: string;
    requestedModel: string | null;
    executionMode?: 'build' | 'plan';
  }): Promise<{ session: AiSessionRecord; turn: AiSessionTurnRecord }> {
    if (getAgentRunnerName() === 'opencode-cli') {
      return submitOpenCodeCliTurn(input);
    }

    const timing = createTimingLogger('codex-submit', { sessionId: input.sessionId });
    const executionMode = normalizeExecutionMode(input.executionMode);
    const sandbox = resolveCodexSandbox(executionMode);
    const session = await ensureCodexSessionRuntime(input.sessionId, { sandbox });
    timing('runtime.ready', { sessionStatus: session.status, boxStatus: session.boxStatus });
    const liveTurn = (await listTurns(session.id)).find((turn) => !isTerminalTurnStatus(turn.status));
    timing('live_turn.checked', { hasLiveTurn: Boolean(liveTurn) });
    if (liveTurn) {
      throw new Error(`A Codex turn is already in progress for session ${session.id}.`);
    }

    if (!session.codexSessionId) {
      throw new Error('Codex session thread is not initialized.');
    }

    const workspace = getSessionWorkspace(session);
    const workspaceRoot = getSandboxWorkspaceRoot(workspace);
    const sandboxProvider = getSandboxProviderForSession(session);
    const runId = randomUUID();
    const modelSelection = buildCodexRuntimeModelSelection(input.requestedModel);
    const turn = await recordTurn({
      sessionId: session.id,
      projectId: session.projectId,
      baseVersion: session.baseVersion,
      workspaceVersion: session.activeWorkspaceVersion,
      requestText: input.requestText,
      requestedModel: input.requestedModel,
      status: 'accepted',
      codexRunId: runId,
      resultSummary: 'Codex turn accepted and queued on the Box-resident daemon.',
      resultPayload: {
        phase: 'phase1-daemon-accepted',
        engine: 'codex',
        executionMode,
        threadId: session.codexSessionId,
        workspaceRoot,
        sandbox,
        modelSelection,
        daemon: {
          phase: 'submitted',
          messages: [],
          turnStatus: null,
        },
      },
    });
    timing('turn.recorded', { turnId: turn.id });

    const submitResponse = await submitCodexAppServerDaemonTurn(sandboxProvider, workspace, {
      turnId: turn.id,
      phase: 'turn',
      messages: [createTurnStartMessage(session.codexSessionId, input.requestText, workspaceRoot, { sandbox })],
      stopOnMethods: ['turn/completed'],
      timeoutMs: 10 * 60 * 1000,
    });
    timing('daemon.turn_submitted', { ok: submitResponse.ok, deduplicated: submitResponse.deduplicated ?? false });

    if (!submitResponse.ok) {
      const failedTurn = await updateTurn(turn.id, {
        status: 'failed',
        errorCode: submitResponse.code ?? 'codex_daemon_turn_submit_failed',
        errorMessage: submitResponse.error ?? 'Failed to submit turn to Codex daemon.',
        completedAt: new Date().toISOString(),
        resultSummary: submitResponse.error ?? 'Failed to submit turn to Codex daemon.',
        resultPayload: mergeTurnPayload(turn, {
          phase: 'phase1-daemon-submit-failed',
          daemon: {
            phase: 'failed',
            submit: submitResponse.turn,
            messages: [],
          },
        }),
      });

      await touchSession(session.id, {
        status: 'ready',
        lastErrorCode: failedTurn.errorCode,
        lastErrorMessage: failedTurn.errorMessage,
      });

      throw new Error(failedTurn.errorMessage ?? 'Failed to submit turn to Codex daemon.');
    }

    const updatedTurn = await updateTurn(turn.id, {
      resultPayload: mergeTurnPayload(turn, {
        daemon: {
          phase: submitResponse.turn.phase,
          submit: submitResponse.turn,
          messages: [],
          turnStatus: null,
        },
      }),
    });

    await appendEvent({
      sessionId: session.id,
      projectId: session.projectId,
      type: submitResponse.deduplicated ? 'codex.turn.submit.deduplicated' : 'codex.turn.submit.accepted',
      payload: {
        turnId: updatedTurn.id,
        runId,
        workspaceVersion: updatedTurn.workspaceVersion,
        executionMode,
        sandbox,
        requestedModel: input.requestedModel,
        runtimeModel: modelSelection.runtimeModel,
        selectionHonored: modelSelection.selectionHonored,
        threadId: session.codexSessionId,
      },
    });

    const busySession = await touchSession(session.id, {
      status: 'busy',
      lastErrorCode: null,
      lastErrorMessage: null,
    });

    return {
      session: busySession,
      turn: updatedTurn,
    };
  }

  function isPlanOnlyTurn(turn: AiSessionTurnRecord): boolean {
    const payload = isRecord(turn.resultPayload) ? turn.resultPayload : null;
    return payload?.executionMode === 'plan';
  }

  function getPersistedMessageId(turn: AiSessionTurnRecord): string | null {
    const payload = isRecord(turn.resultPayload) ? turn.resultPayload : null;
    const persistedMessageId = payload?.persistedMessageId;
    return typeof persistedMessageId === 'string' && persistedMessageId.trim()
      ? persistedMessageId.trim()
      : null;
  }

  async function persistPlanTurnAssistantMessage(input: {
    session: AiSessionRecord;
    turn: AiSessionTurnRecord;
    agentText: string;
    completedAt: string;
  }): Promise<AiSessionTurnRecord> {
    if (!isPlanOnlyTurn(input.turn)) {
      return input.turn;
    }

    if (!input.agentText.trim()) {
      return input.turn;
    }

    if (getPersistedMessageId(input.turn)) {
      return input.turn;
    }

    const [inserted] = await db
      .insert(messagesTable)
      .values({
        projectId: input.session.projectId,
        role: 'assistant',
        content: `${input.agentText.trim()}\n`,
        versionBefore: input.session.baseVersion,
        toolCalls: [],
      })
      .returning({ id: messagesTable.id });

    // Touch project updatedAt so it stays fresh in the sidebar ordering.
    await db.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, input.session.projectId));

    if (!inserted?.id) {
      return input.turn;
    }

    return updateTurn(input.turn.id, {
      resultPayload: mergeTurnPayload(input.turn, {
        persistedMessageId: inserted.id,
        persistedToMessagesAt: input.completedAt,
      }),
    });
  }

  async function syncOpenCodeCliTurn(
    session: AiSessionRecord,
    turn: AiSessionTurnRecord,
  ): Promise<AiSessionTurnRecord> {
    const sandboxProvider = getSandboxProviderForSession(session);
    const workspace = getSessionWorkspace(session);
    const run = await openCodeCliRunner.readTurnRecordResult({
      provider: sandboxProvider,
      workspace,
      turnId: turn.id,
    }).catch((error) => {
      console.warn('[opencode-sync] failed to read turn record', {
        sessionId: session.id,
        turnId: turn.id,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    });

    if (!run) {
      return turn;
    }

    const payload = isRecord(turn.resultPayload) ? turn.resultPayload : null;
    const opencodePayload = isRecord(payload?.opencode) ? payload.opencode : null;
    const executionMode = payload?.executionMode === 'plan' ? 'plan' : 'build';
    const sandbox = payload?.sandbox === 'read-only' ? 'read-only' : 'danger-full-access';
    const runId = turn.codexRunId ?? turn.id;
    const resumedFromSessionId = normalizeOpenCodeSessionId(
      typeof opencodePayload?.resumedFromSessionId === 'string'
        ? opencodePayload.resumedFromSessionId
        : session.codexSessionId,
    );

    if (run.ok) {
      const readySession = await touchSession(session.id, {
        status: 'ready',
        codexSessionId: run.opencodeSessionId ?? resumedFromSessionId,
        lastErrorCode: null,
        lastErrorMessage: null,
      });

      const completedTurn = await updateTurn(turn.id, {
        status: 'completed',
        errorCode: null,
        errorMessage: null,
        completedAt: run.completedAt,
        resultSummary: truncateSummary(run.agentText, 'opencode CLI turn completed successfully.'),
        resultPayload: mergeTurnPayload(turn, {
          phase: 'opencode-cli-completed',
          engine: 'opencode',
          runner: openCodeCliRunner.name,
          turnStatus: 'completed',
          agentText: run.agentText,
          opencode: {
            phase: 'completed',
            runId: run.runId,
            model: run.model,
            sessionId: run.opencodeSessionId ?? resumedFromSessionId,
            resumedFromSessionId,
            command: run.command,
            turnRecord: run.turnRecord ?? null,
            events: run.events.slice(0, 200),
            output: run.output.slice(0, 200_000),
          },
        }),
      });

      await appendEvent({
        sessionId: session.id,
        projectId: session.projectId,
        type: 'opencode.turn.completed',
        payload: {
          turnId: completedTurn.id,
          runId,
          workspaceVersion: completedTurn.workspaceVersion,
          executionMode,
          sandbox,
          requestedModel: turn.requestedModel,
          runtimeModel: run.model,
          opencodeSessionId: run.opencodeSessionId ?? resumedFromSessionId,
          resumedFromSessionId,
          recoveredFromTurnRecord: true,
        },
      });

      return persistPlanTurnAssistantMessage({
        session: readySession,
        turn: completedTurn,
        agentText: run.agentText,
        completedAt: run.completedAt,
      });
    }

    const failureMessage = run.errorMessage ?? 'opencode CLI turn failed.';
    const failedTurn = await updateTurn(turn.id, {
      status: 'failed',
      errorCode: run.errorCode ?? 'opencode_run_failed',
      errorMessage: failureMessage,
      completedAt: run.completedAt,
      resultSummary: truncateSummary(run.agentText || failureMessage, 'opencode CLI turn failed.'),
      resultPayload: mergeTurnPayload(turn, {
        phase: 'opencode-cli-failed',
        engine: 'opencode',
        runner: openCodeCliRunner.name,
        turnStatus: 'failed',
        agentText: run.agentText,
        opencode: {
          phase: 'failed',
          runId: run.runId,
          model: run.model,
          sessionId: run.opencodeSessionId ?? resumedFromSessionId,
          resumedFromSessionId,
          command: run.command,
          turnRecord: run.turnRecord ?? null,
          events: run.events.slice(0, 200),
          output: run.output.slice(0, 200_000),
        },
      }),
    });

    await touchSession(session.id, {
      status: 'ready',
      codexSessionId: run.opencodeSessionId ?? resumedFromSessionId,
      lastErrorCode: failedTurn.errorCode,
      lastErrorMessage: failedTurn.errorMessage,
    });

    await appendEvent({
      sessionId: session.id,
      projectId: session.projectId,
      type: 'opencode.turn.failed',
      payload: {
        turnId: failedTurn.id,
        runId,
        workspaceVersion: failedTurn.workspaceVersion,
        executionMode,
        sandbox,
        requestedModel: turn.requestedModel,
        runtimeModel: run.model,
        opencodeSessionId: run.opencodeSessionId ?? resumedFromSessionId,
        resumedFromSessionId,
        errorCode: failedTurn.errorCode,
        errorMessage: failedTurn.errorMessage,
        recoveredFromTurnRecord: true,
      },
    });

    return failedTurn;
  }

  async function syncCodexTurn(sessionId: string, turnId: string): Promise<AiSessionTurnRecord> {
    const session = await getSession(sessionId);
    if (!session) {
      throw new Error(`AI session not found: ${sessionId}`);
    }

    const turn = await getTurn(turnId);
    if (!turn || turn.sessionId !== sessionId) {
      throw new Error(`AI session turn not found: ${turnId}`);
    }

    if (isTerminalTurnStatus(turn.status)) {
      return turn;
    }

    const existingPayload = isRecord(turn.resultPayload) ? turn.resultPayload : null;
    if (existingPayload?.engine === 'opencode') {
      return syncOpenCodeCliTurn(session, turn);
    }

    const sandboxProvider = getSandboxProviderForSession(session);
    const workspace = getSessionWorkspace(session);
    const daemonStatus = await getCodexAppServerDaemonTurnStatus(sandboxProvider, workspace, turn.id).catch(() => null);
    if (!daemonStatus) {
      return turn;
    }

    if (daemonStatus.phase === 'submitted') {
      return updateTurn(turn.id, {
        status: 'accepted',
        resultPayload: mergeTurnPayload(turn, {
          daemon: {
            phase: 'submitted',
            status: daemonStatus,
          },
        }),
      });
    }

    if (daemonStatus.phase === 'running') {
      await touchSession(session.id, { status: 'busy' });
      return updateTurn(turn.id, {
        status: 'streaming',
        resultSummary: 'Codex Box daemon is executing the turn.',
        resultPayload: mergeTurnPayload(turn, {
          phase: 'phase1-daemon-running',
          daemon: {
            phase: 'running',
            status: daemonStatus,
          },
        }),
      });
    }

    const daemonResult = await getCodexAppServerDaemonTurnResult(sandboxProvider, workspace, turn.id).catch((err) => {
      console.error('[codex-sync] failed to fetch daemon turn result', { turnId: turn.id, err });
      return daemonStatus;
    });
    const daemonMessages = await getCodexAppServerDaemonTurnMessages(sandboxProvider, workspace, turn.id).catch((err) => {
      console.error('[codex-sync] failed to fetch daemon turn messages', { turnId: turn.id, err });
      return [];
    });
    const messages = daemonMessages ?? [];
    const imagePreviews = await buildCodexImagePreviews(messages);
    const protocolError = findJsonRpcError(messages);
    const turnStatus = findTurnCompletedStatus(messages);
    const agentText = collectAgentMessageText(messages);
    const terminalAt = daemonResult?.completedAt ?? new Date().toISOString();

    if (daemonResult?.phase === 'completed' && !protocolError && turnStatus && turnStatus !== 'interrupted') {
      await touchSession(session.id, {
        status: 'ready',
        codexSessionId: daemonResult.state.threadId ?? session.codexSessionId,
        lastErrorCode: null,
        lastErrorMessage: null,
      });

      const completedTurn = await updateTurn(turn.id, {
        status: 'completed',
        errorCode: null,
        errorMessage: null,
        completedAt: terminalAt,
        resultSummary: truncateSummary(agentText, 'Codex daemon turn completed successfully.'),
        resultPayload: mergeTurnPayload(turn, {
          phase: 'phase1-daemon-completed',
          threadId: daemonResult.state.threadId ?? session.codexSessionId,
          turnStatus,
          agentText,
          imagePreviews,
          daemon: {
            phase: daemonResult.phase,
            result: daemonResult,
            messages,
            turnStatus,
          },
        }),
      });

      return persistPlanTurnAssistantMessage({
        session,
        turn: completedTurn,
        agentText,
        completedAt: terminalAt,
      });
    }

    const failureCode = daemonResult?.code ?? 'codex_daemon_turn_failed';
    const failureMessage = protocolError
      ?? daemonResult?.error
      ?? (turnStatus === 'interrupted'
        ? 'Codex daemon turn was interrupted.'
        : 'Codex daemon turn failed.');

    await touchSession(session.id, {
      status: 'ready',
      codexSessionId: null,
      lastErrorCode: failureCode,
      lastErrorMessage: failureMessage,
    });

    return updateTurn(turn.id, {
      status: 'failed',
      errorCode: failureCode,
      errorMessage: failureMessage,
      completedAt: terminalAt,
      resultSummary: truncateSummary(agentText || failureMessage, 'Codex daemon turn failed.'),
      resultPayload: mergeTurnPayload(turn, {
        phase: 'phase1-daemon-failed',
        turnStatus,
        agentText,
        imagePreviews,
        daemon: {
          phase: daemonResult?.phase ?? 'failed',
          result: daemonResult,
          messages,
          turnStatus,
        },
      }),
    });
  }

  async function applyCheckpointForTurn(input: ApplyAiSessionCheckpointInput): Promise<ApplyAiSessionCheckpointResult> {
    const loadedSession = await repository.getSession(input.sessionId);
    if (!loadedSession) {
      throw new Error(`AI session not found: ${input.sessionId}`);
    }
    const session = await ensureSessionSandboxIdentity(loadedSession);
    const sandboxProvider = getSandboxProviderForSession(session);

    if (session.baseVersion > input.durableProjectVersion) {
      throw new ApplyCheckpointConflictError(
        `Apply is blocked because session ${session.id} is pinned to durable v${session.baseVersion} but the project head is v${input.durableProjectVersion}. Refresh and retry Apply from the latest durable version.`,
      );
    }

    const turn = await repository.getTurn(input.turnId);
    if (!turn || turn.sessionId !== input.sessionId) {
      throw new Error(`AI session turn not found: ${input.turnId}`);
    }

    if (turn.status !== 'completed') {
      throw new ApplyCheckpointConflictError(`Apply is only allowed for a completed Codex turn. Turn ${turn.id} is currently ${turn.status}.`);
    }

    if (turn.baseVersion !== session.baseVersion) {
      throw new ApplyCheckpointConflictError(`Apply is blocked because turn ${turn.id} was created from durable v${turn.baseVersion} but session ${session.id} is now based on v${session.baseVersion}.`);
    }

    if (session.status !== 'ready') {
      throw new ApplyCheckpointConflictError(`Apply is only allowed while the Codex session is ready. Session ${session.id} is currently ${session.status}.`);
    }

    const sessionTurns = await repository.listSessionTurns(session.id);
    const liveTurn = sessionTurns.find((candidate) => candidate.id !== turn.id && !isTerminalTurnStatus(candidate.status));
    if (liveTurn) {
      throw new ApplyCheckpointConflictError(`Apply is blocked because a newer workspace state may still be mutating. Turn ${liveTurn.id} is still ${liveTurn.status}.`);
    }

    const latestCompletedTurn = sessionTurns
      .filter((candidate) => candidate.status === 'completed')
      .sort((left, right) => getTurnSortTimestamp(right).localeCompare(getTurnSortTimestamp(left)))[0] ?? null;

    if (!latestCompletedTurn || latestCompletedTurn.id !== turn.id) {
      throw new ApplyCheckpointConflictError(`Apply is only allowed for the latest completed Codex turn. Turn ${turn.id} is stale relative to completed turn ${latestCompletedTurn?.id ?? 'unknown'}.`);
    }

    if (session.activeWorkspaceVersion !== turn.workspaceVersion || session.latestWorkspaceVersion !== turn.workspaceVersion) {
      throw new ApplyCheckpointConflictError(`Apply is blocked because session ${session.id} no longer points at workspace version ${turn.workspaceVersion}. Current session workspace is active=${session.activeWorkspaceVersion}, latest=${session.latestWorkspaceVersion}.`);
    }

    const workspace = {
      projectId: session.projectId,
      sessionId: session.id,
      workspaceVersion: turn.workspaceVersion,
    };
    const baselineProjectVersion = turn.baseVersion;
    const workspaceBoundary = await summarizeWorkspaceApplyBoundary({
      projectId: session.projectId,
      durableProjectVersion: baselineProjectVersion,
      workspace,
      sandboxProvider,
    });

    if (workspaceBoundary.unsupportedPaths.length > 0) {
      throw new ApplyCheckpointConflictError(`Apply is blocked because workspace version ${turn.workspaceVersion} contains non-source files outside the durable source contract (${workspaceBoundary.unsupportedPaths.join(', ')}). Explicit apply only stores promotable workspace source files and always drops denylisted runtime/build artifacts.`);
    }

    const turnPhase = getTurnPhase(turn);
    const checkpointIntent = await repository.createCheckpoint({
      sessionId: session.id,
      projectId: session.projectId,
      baseVersion: session.baseVersion,
      workspaceVersion: turn.workspaceVersion,
      status: 'pending',
      intent: {
        mode: 'explicit-apply',
        turnId: turn.id,
        turnStatus: turn.status,
        turnPhase,
        baselineProjectVersion,
        requestedDurableProjectVersion: input.durableProjectVersion,
        lastCheckpointProjectVersion: session.lastCheckpointProjectVersion,
        boxRootPath: session.boxRootPath,
        historicalPreviewRule: 'durable-history-reads-committed-project-versions-only',
        applySnapshotRule: 'workspace-source-snapshot-to-new-durable-version',
        editablePathConstraint: 'workspace-source-files-minus-runtime-artifacts',
        supportedWorkspaceMutations: 'modify-delete-create',
        unsupportedWorkspaceMutations: 'non-source-files-rejected-runtime-artifacts-ignored',
        applyFreshnessRule: 'latest-completed-turn-and-current-workspace-version-only',
        turnCompletionDoesNotPromote: true,
      },
      manifest: {},
    });

    await repository.updateSession(session.id, {
      status: 'checkpointing',
      lastErrorCode: null,
      lastErrorMessage: null,
    });

    try {
      const diff = await computeWorkspaceDiff({
        projectId: session.projectId,
        durableProjectVersion: baselineProjectVersion,
        workspace,
        sandboxProvider,
      });

      if (diff.changedPathCount === 0) {
        const reason = buildCheckpointNoopReason(turn, diff, baselineProjectVersion);
        const checkpoint = await repository.updateCheckpoint(checkpointIntent.id, {
          status: 'committed',
          targetProjectVersion: null,
          manifest: {
            outcome: 'no-op',
            promotable: false,
            reason,
            diff,
            baselineProjectVersion,
            durableProjectVersionBefore: input.durableProjectVersion,
            durableProjectVersionAfter: input.durableProjectVersion,
            targetProjectVersion: null,
            turnId: turn.id,
            workspaceVersion: turn.workspaceVersion,
            daemonExecution: turnPhase === 'phase1-daemon-completed',
            turnCompletionDoesNotPromote: true,
          },
          errorCode: null,
          errorMessage: null,
        });

        const readySession = await repository.updateSession(session.id, {
          status: 'ready',
          lastErrorCode: null,
          lastErrorMessage: null,
        });

        await repository.appendEvent({
          sessionId: session.id,
          projectId: session.projectId,
          type: 'codex.checkpoint.committed.noop',
          payload: {
            checkpointId: checkpoint.id,
            turnId: turn.id,
            workspaceVersion: turn.workspaceVersion,
            baselineProjectVersion,
            durableProjectVersionBefore: input.durableProjectVersion,
            durableProjectVersionAfter: input.durableProjectVersion,
            reason,
            diff,
            turnStatus: turn.status,
            turnPhase,
          },
        });

        return {
          session: readySession,
          turn,
          checkpoint,
          outcome: 'no-op',
          promotable: false,
          targetProjectVersion: null,
          durableProjectVersionBefore: input.durableProjectVersion,
          durableProjectVersionAfter: input.durableProjectVersion,
          reason,
          diff,
        };
      }

      const targetProjectVersion = input.durableProjectVersion + 1;
      await promoteWorkspaceDiffToDurableVersion({
        projectId: session.projectId,
        targetProjectVersion,
        workspace,
        diff,
        sandboxProvider,
      });

      const [updatedProject] = await db
        .update(projects)
        .set({
          currentVersion: targetProjectVersion,
          updatedAt: new Date(),
        })
        .where(and(
          eq(projects.id, session.projectId),
          eq(projects.currentVersion, input.durableProjectVersion),
        ))
        .returning({
          id: projects.id,
          currentVersion: projects.currentVersion,
        });

      if (!updatedProject) {
        throw new Error(`Durable project version advanced while applying workspace ${turn.workspaceVersion}; refusing to move preview to a stale checkpoint.`);
      }

      await repository.updateTurn(turn.id, {
        appliedProjectVersion: targetProjectVersion,
      });

      const reason = buildCheckpointAppliedReason(diff, targetProjectVersion);
      const checkpoint = await repository.updateCheckpoint(checkpointIntent.id, {
        status: 'committed',
        targetProjectVersion,
        manifest: {
          outcome: 'applied',
          promotable: true,
          reason,
          diff,
          durableProjectVersionBefore: input.durableProjectVersion,
          durableProjectVersionAfter: targetProjectVersion,
          baselineProjectVersion,
          targetProjectVersion,
          turnId: turn.id,
          workspaceVersion: turn.workspaceVersion,
          daemonExecution: turnPhase === 'phase1-daemon-completed',
          turnCompletionDoesNotPromote: true,
        },
        errorCode: null,
        errorMessage: null,
      });

      const readySession = await repository.updateSession(session.id, {
        status: 'ready',
        baseVersion: targetProjectVersion,
        lastCheckpointProjectVersion: targetProjectVersion,
        lastErrorCode: null,
        lastErrorMessage: null,
      });

      await repository.appendEvent({
        sessionId: session.id,
        projectId: session.projectId,
        type: 'codex.checkpoint.committed.applied',
        payload: {
          checkpointId: checkpoint.id,
          turnId: turn.id,
          workspaceVersion: turn.workspaceVersion,
          baselineProjectVersion,
          durableProjectVersionBefore: input.durableProjectVersion,
          durableProjectVersionAfter: targetProjectVersion,
          targetProjectVersion,
          reason,
          diff,
          turnStatus: turn.status,
          turnPhase,
        },
      });

      return {
        session: readySession,
        turn,
        checkpoint,
        outcome: 'applied',
        promotable: true,
        targetProjectVersion,
        durableProjectVersionBefore: input.durableProjectVersion,
        durableProjectVersionAfter: targetProjectVersion,
        reason,
        diff,
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown apply/checkpoint failure.';

      await repository.updateCheckpoint(checkpointIntent.id, {
        status: 'failed',
        targetProjectVersion: null,
        manifest: {
          outcome: 'failed',
          durableProjectVersionBefore: input.durableProjectVersion,
          durableProjectVersionAfter: input.durableProjectVersion,
          baselineProjectVersion,
          turnId: turn.id,
          workspaceVersion: turn.workspaceVersion,
          turnCompletionDoesNotPromote: true,
        },
        errorCode: 'apply_checkpoint_failed',
        errorMessage,
      });

      await repository.updateSession(session.id, {
        status: 'ready',
        lastErrorCode: 'apply_checkpoint_failed',
        lastErrorMessage: errorMessage,
      });

      await repository.appendEvent({
        sessionId: session.id,
        projectId: session.projectId,
        type: 'codex.checkpoint.failed',
        payload: {
          checkpointId: checkpointIntent.id,
          turnId: turn.id,
          workspaceVersion: turn.workspaceVersion,
          baselineProjectVersion,
          durableProjectVersionBefore: input.durableProjectVersion,
          durableProjectVersionAfter: input.durableProjectVersion,
          errorCode: 'apply_checkpoint_failed',
          errorMessage,
          turnStatus: turn.status,
          turnPhase,
        },
      });

      throw error;
    }
  }

  return {
    getReusableSessionForProject,
    getPreferredActiveSessionForProject,
    createSession,
    getSession,
    getLatestProjectSession,
    listProjectSessions,
    terminateProjectSessions,
    rebaseSessionToProjectVersion,
    touchSession,
    recordTurn,
    getTurn,
    updateTurn,
    listTurns,
    getTurnImagePreviews,
    createCheckpointIntent,
    getCheckpoint,
    updateCheckpoint,
    listCheckpoints,
    appendEvent,
    listEvents,
    ensureSessionWorkspace,
    ensureSessionPreview,
    cleanupProjectPreviewRuntime,
    ensureCodexSessionRuntime,
    submitCodexTurn,
    syncCodexTurn,
    applyCheckpointForTurn,
  };
}

export function isPreviewRuntimeError(error: unknown): error is PreviewRuntimeError {
  return error instanceof PreviewRuntimeError;
}
