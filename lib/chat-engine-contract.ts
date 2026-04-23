export const CHAT_ENGINE_IDS = ['legacy', 'codex'] as const;

export type ChatEngineId = (typeof CHAT_ENGINE_IDS)[number];
export type ChatEngineTurnState = 'accepted' | 'streaming' | 'completed' | 'failed' | 'cancelled';
export type ChatEngineFileApplyMode = 'workflow-managed' | 'host-managed' | 'not-supported';
export type ChatEnginePromotablePathScope = 'workspace-source-files-only';
export type ChatExecutionMode = 'build' | 'plan';
export type CodexSandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access';

export interface ChatEngineWorkspaceApplyCapabilities {
  promotablePathScope: ChatEnginePromotablePathScope;
  supportsNewFiles: true;
  supportsRename: false;
  supportsDelete: true;
}

export interface ChatEngineTurnReferences {
  sessionPath: string;
  turnPath: string;
  resultPath: string;
  eventsPath: string;
  applyPath: string;
}

export interface ChatEngineErrorPayload {
  ok: false;
  type: 'chat_engine_error';
  error: {
    code:
      | 'invalid_chat_engine'
      | 'chat_engine_disabled'
      | 'chat_engine_execution_failed'
      | 'chat_engine_entitlement_required'
      | 'codex_session_not_ready'
      | 'codex_session_not_found'
      | 'codex_session_unusable';
    message: string;
    requestedEngine?: string;
    engine?: ChatEngineId;
    supportedEngines: readonly ChatEngineId[];
    availableEngines?: readonly ChatEngineId[];
    retryable: boolean;
    action?: {
      type: 'open_settings';
      href: string;
      label: string;
      provider?: string;
    };
  };
}

export interface ChatEngineLifecycleDescriptor {
  parityKey: 'phase1-task8';
  acceptedState: 'accepted';
  progressStates: readonly ChatEngineTurnState[];
  terminalStates: readonly ChatEngineTurnState[];
  requiresExplicitApply: true;
  applyRequiresLatestCompletedTurn: true;
  applyRejectsWorkspaceDrift: true;
  resultPathMatchesTurnPath: true;
  previewCurrentTarget: 'live-workspace';
  historicalPreviewReadsDurableSnapshotsOnly: true;
  publishWorkflowUnaffected: true;
}

export interface CodexModelSelectionDescriptor {
  requestedModel: string | null;
  runtimeModel: string;
  selectionMode: 'fixed-runtime';
  selectionHonored: false;
  systemPromptForwarded: false;
  disclosure: string;
}

export interface ChatEngineAcceptedPayload {
  ok: true;
  type: 'chat_engine_accepted';
  engine: 'codex';
  executionMode: ChatExecutionMode;
  sandbox: CodexSandboxMode;
  message: string;
  session: {
    id: string;
    status: 'accepted' | 'reused';
    baseVersion: number;
    workspaceVersion: number;
    latestWorkspaceVersion: number;
    resumePath: string | null;
    sandbox: {
      provider: string;
      configured: boolean;
      workspaceRoot: string;
      boxStatus: string;
      boxRootPath: string | null;
      boxWorkingDirectory: string | null;
      boxWorkspaceId: string | null;
    };
  };
  turn: {
    id: string;
    sessionId: string;
    state: ChatEngineTurnState;
    runId: string;
    resumePath: string;
    resultPath: string;
    eventsPath: string;
    applyPath: string;
  };
  references: ChatEngineTurnReferences;
  modelSelection: CodexModelSelectionDescriptor;
  capabilities: {
    streaming: boolean;
    cancellation: boolean;
    fileApply: ChatEngineFileApplyMode;
    workspaceApply: ChatEngineWorkspaceApplyCapabilities;
  };
  lifecycle: ChatEngineLifecycleDescriptor;
}

export interface CodexTurnEventsPayload {
  ok: true;
  engine: 'codex';
  modelSelection: CodexModelSelectionDescriptor;
  capabilities: ChatEngineAcceptedPayload['capabilities'];
  lifecycle: ChatEngineLifecycleDescriptor;
  references: ChatEngineTurnReferences;
  session: {
    id: string;
    status: string;
  };
  turn: {
    id: string;
    sessionId: string;
    state: ChatEngineTurnState;
    acceptedAt: string;
    completedAt: string | null;
    resultSummary: string | null;
    errorCode: string | null;
    errorMessage: string | null;
    imagePreviews: unknown[];
  };
  events: Array<{
    id: string;
    cursor: string;
    sequence: number;
    kind: 'status' | 'text-delta';
    status?: ChatEngineTurnState;
    message: string;
    deltaText?: string;
  }>;
  cursor: string | null;
  done: boolean;
  pollAfterMs: number | null;
}

export interface CodexTurnApplyPayload {
  ok: true;
  engine: 'codex';
  modelSelection: CodexModelSelectionDescriptor;
  capabilities: ChatEngineAcceptedPayload['capabilities'];
  lifecycle: ChatEngineLifecycleDescriptor;
  references: ChatEngineTurnReferences;
  session: {
    id: string;
    status: string;
    baseVersion: number;
    lastCheckpointProjectVersion: number | null;
  };
  turn: {
    id: string;
    status: ChatEngineTurnState;
    workspaceVersion: number;
  };
  checkpoint: unknown;
  diff: unknown;
  apply: {
    outcome: 'applied' | 'no-op';
    promotable: boolean;
    targetProjectVersion: number | null;
    durableProjectVersionBefore: number;
    durableProjectVersionAfter: number;
    reason: string;
  };
}

export const CODEX_ENGINE_CAPABILITIES = Object.freeze({
  streaming: false,
  cancellation: false,
  fileApply: 'host-managed' as const,
  workspaceApply: {
    promotablePathScope: 'workspace-source-files-only' as const,
    supportsNewFiles: true as const,
    supportsRename: false as const,
    supportsDelete: true as const,
  },
});

export const CODEX_CHAT_LIFECYCLE = Object.freeze({
  parityKey: 'phase1-task8' as const,
  acceptedState: 'accepted' as const,
  progressStates: ['accepted', 'streaming'] as const,
  terminalStates: ['completed', 'failed', 'cancelled'] as const,
  requiresExplicitApply: true as const,
  applyRequiresLatestCompletedTurn: true as const,
  applyRejectsWorkspaceDrift: true as const,
  resultPathMatchesTurnPath: true as const,
  previewCurrentTarget: 'live-workspace' as const,
  historicalPreviewReadsDurableSnapshotsOnly: true as const,
  publishWorkflowUnaffected: true as const,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTurnState(value: unknown): value is ChatEngineTurnState {
  return value === 'accepted' || value === 'streaming' || value === 'completed' || value === 'failed' || value === 'cancelled';
}

function isExecutionMode(value: unknown): value is ChatExecutionMode {
  return value === 'build' || value === 'plan';
}

function isCodexSandboxMode(value: unknown): value is CodexSandboxMode {
  return value === 'read-only' || value === 'workspace-write' || value === 'danger-full-access';
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

export function isChatEngineId(value: string): value is ChatEngineId {
  return (CHAT_ENGINE_IDS as readonly string[]).includes(value);
}

export function buildCodexSessionResumePath(sessionId: string): string {
  return `/api/chat/codex/sessions/${sessionId}`;
}

export function buildCodexSessionPreviewPath(sessionId: string): string {
  return `${buildCodexSessionResumePath(sessionId)}/preview`;
}

export function buildCodexTurnResumePath(sessionId: string, turnId: string): string {
  return `${buildCodexSessionResumePath(sessionId)}/turns/${turnId}`;
}

export function buildCodexTurnEventsPath(sessionId: string, turnId: string): string {
  return `${buildCodexTurnResumePath(sessionId, turnId)}/events`;
}

export function buildCodexTurnApplyPath(sessionId: string, turnId: string): string {
  return `${buildCodexTurnResumePath(sessionId, turnId)}/apply`;
}

export function buildCodexTurnReferences(sessionId: string, turnId: string): ChatEngineTurnReferences {
  const turnPath = buildCodexTurnResumePath(sessionId, turnId);

  return {
    sessionPath: buildCodexSessionResumePath(sessionId),
    turnPath,
    resultPath: turnPath,
    eventsPath: buildCodexTurnEventsPath(sessionId, turnId),
    applyPath: buildCodexTurnApplyPath(sessionId, turnId),
  };
}

function hasCodexReferences(value: unknown): value is ChatEngineTurnReferences {
  return isRecord(value)
    && typeof value.sessionPath === 'string'
    && typeof value.turnPath === 'string'
    && typeof value.resultPath === 'string'
    && typeof value.eventsPath === 'string'
    && typeof value.applyPath === 'string';
}

function hasCodexLifecycle(value: unknown): value is ChatEngineLifecycleDescriptor {
  return isRecord(value)
    && value.parityKey === CODEX_CHAT_LIFECYCLE.parityKey
    && value.acceptedState === CODEX_CHAT_LIFECYCLE.acceptedState
    && value.requiresExplicitApply === true
    && value.applyRequiresLatestCompletedTurn === true
    && value.applyRejectsWorkspaceDrift === true
    && value.resultPathMatchesTurnPath === true
    && value.previewCurrentTarget === 'live-workspace'
    && value.historicalPreviewReadsDurableSnapshotsOnly === true
    && value.publishWorkflowUnaffected === true
    && isStringArray(value.progressStates)
    && isStringArray(value.terminalStates);
}

function hasCodexCapabilities(value: unknown): value is ChatEngineAcceptedPayload['capabilities'] {
  return isRecord(value)
    && value.streaming === CODEX_ENGINE_CAPABILITIES.streaming
    && value.cancellation === CODEX_ENGINE_CAPABILITIES.cancellation
    && value.fileApply === CODEX_ENGINE_CAPABILITIES.fileApply
    && isRecord(value.workspaceApply)
    && value.workspaceApply.promotablePathScope === CODEX_ENGINE_CAPABILITIES.workspaceApply.promotablePathScope
    && value.workspaceApply.supportsNewFiles === CODEX_ENGINE_CAPABILITIES.workspaceApply.supportsNewFiles
    && value.workspaceApply.supportsRename === CODEX_ENGINE_CAPABILITIES.workspaceApply.supportsRename
    && value.workspaceApply.supportsDelete === CODEX_ENGINE_CAPABILITIES.workspaceApply.supportsDelete;
}

function hasCodexModelSelection(value: unknown): value is CodexModelSelectionDescriptor {
  return isRecord(value)
    && (value.requestedModel === null || typeof value.requestedModel === 'string')
    && typeof value.runtimeModel === 'string'
    && value.selectionMode === 'fixed-runtime'
    && value.selectionHonored === false
    && value.systemPromptForwarded === false
    && typeof value.disclosure === 'string';
}

export function isChatEngineAcceptedPayload(value: unknown): value is ChatEngineAcceptedPayload {
  return isRecord(value)
    && value.ok === true
    && value.type === 'chat_engine_accepted'
    && value.engine === 'codex'
    && isExecutionMode(value.executionMode)
    && isCodexSandboxMode(value.sandbox)
    && isRecord(value.session)
    && typeof value.session.id === 'string'
    && isRecord(value.turn)
    && typeof value.turn.id === 'string'
    && typeof value.turn.sessionId === 'string'
    && isTurnState(value.turn.state)
    && typeof value.turn.runId === 'string'
    && typeof value.turn.resumePath === 'string'
    && typeof value.turn.resultPath === 'string'
    && typeof value.turn.eventsPath === 'string'
    && typeof value.turn.applyPath === 'string'
    && hasCodexModelSelection(value.modelSelection)
    && hasCodexCapabilities(value.capabilities)
    && hasCodexLifecycle(value.lifecycle)
    && hasCodexReferences(value.references);
}

export function isChatEngineErrorPayload(value: unknown): value is ChatEngineErrorPayload {
  return isRecord(value)
    && value.ok === false
    && value.type === 'chat_engine_error'
    && isRecord(value.error)
    && typeof value.error.message === 'string';
}

export function isCodexTurnEventsPayload(value: unknown): value is CodexTurnEventsPayload {
  return isRecord(value)
    && value.ok === true
    && value.engine === 'codex'
    && isRecord(value.turn)
    && typeof value.turn.id === 'string'
    && typeof value.turn.sessionId === 'string'
    && isTurnState(value.turn.state)
    && Array.isArray(value.events)
    && value.events.every((event) => isRecord(event) && typeof event.id === 'string' && typeof event.cursor === 'string' && typeof event.message === 'string')
    && hasCodexModelSelection(value.modelSelection)
    && hasCodexCapabilities(value.capabilities)
    && hasCodexLifecycle(value.lifecycle)
    && hasCodexReferences(value.references);
}

export function isCodexTurnApplyPayload(value: unknown): value is CodexTurnApplyPayload {
  return isRecord(value)
    && value.ok === true
    && value.engine === 'codex'
    && isRecord(value.apply)
    && (value.apply.outcome === 'applied' || value.apply.outcome === 'no-op')
    && typeof value.apply.promotable === 'boolean'
    && typeof value.apply.reason === 'string'
    && hasCodexModelSelection(value.modelSelection)
    && hasCodexCapabilities(value.capabilities)
    && hasCodexLifecycle(value.lifecycle)
    && hasCodexReferences(value.references);
}
