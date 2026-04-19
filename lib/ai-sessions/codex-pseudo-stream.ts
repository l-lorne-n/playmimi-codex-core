import type { AiSessionEventRecord, AiSessionRecord, AiSessionTurnRecord, CreateAiSessionEventInput } from '@/lib/ai-sessions/types';
import type { ChatEngineTurnState } from '@/lib/chat-engine';

export type CodexPseudoEventKind = 'status' | 'text-delta';

export interface CodexPseudoStreamSeedEvent {
  sequence: number;
  kind: CodexPseudoEventKind;
  availableAfterMs: number;
  status?: ChatEngineTurnState;
  message: string;
  deltaText?: string;
}

export interface CodexPseudoStreamSeed {
  phase: 'phase1-pseudo-stream';
  terminalState: Extract<ChatEngineTurnState, 'completed' | 'failed' | 'cancelled'>;
  terminalMessage: string;
  completionAfterMs: number;
  events: CodexPseudoStreamSeedEvent[];
}

interface BuildCodexPseudoStreamSeedInput {
  reusedSession: boolean;
  sessionId: string;
  workspaceVersion: number;
  requestedModel: string | null;
  sandboxProvider: string;
  sandboxConfigured: boolean;
  workspaceRoot: string;
}

export interface CodexTurnFeedEvent {
  id: string;
  cursor: string;
  sequence: number;
  kind: CodexPseudoEventKind;
  status?: ChatEngineTurnState;
  message: string;
  deltaText?: string;
  createdAt: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asPseudoEvent(payload: Record<string, unknown>): CodexPseudoStreamSeedEvent | null {
  const sequence = typeof payload.sequence === 'number' ? payload.sequence : Number(payload.sequence);
  const availableAfterMs = typeof payload.availableAfterMs === 'number'
    ? payload.availableAfterMs
    : Number(payload.availableAfterMs);
  const kind = payload.kind;
  const message = payload.message;
  const status = payload.status;
  const deltaText = payload.deltaText;

  if (!Number.isFinite(sequence) || !Number.isFinite(availableAfterMs)) {
    return null;
  }

  if ((kind !== 'status' && kind !== 'text-delta') || typeof message !== 'string') {
    return null;
  }

  return {
    sequence,
    availableAfterMs,
    kind,
    message,
    status: typeof status === 'string' ? status as ChatEngineTurnState : undefined,
    deltaText: typeof deltaText === 'string' ? deltaText : undefined,
  };
}

export function buildCodexPseudoStreamSeed(input: BuildCodexPseudoStreamSeedInput): CodexPseudoStreamSeed {
  const sessionDescriptor = input.reusedSession
    ? 'Attached to the active persisted Codex session.'
    : 'Created a new persisted Codex session for this project.';
  const placeholderText = [
    'Phase 1 Codex transport is active, but live Codex daemon execution is not wired yet.',
    'This turn is replaying persisted session/turn metadata only, so no new assistant generation or file application occurred.',
    'Turn completion alone does not create a new durable project version. Box state can only cross into project.currentVersion through an explicit apply/checkpoint action.',
    `Session ${input.sessionId} is parked at workspace version ${input.workspaceVersion}${input.requestedModel ? ` using model ${input.requestedModel}` : ''}.`,
    input.sandboxConfigured
      ? `Sandbox provider ${input.sandboxProvider} is configured at ${input.workspaceRoot}.`
      : `Sandbox provider ${input.sandboxProvider} is not configured yet, so execution cannot proceed beyond acceptance.`,
  ].join('\n\n');

  return {
    phase: 'phase1-pseudo-stream',
    terminalState: 'completed',
    terminalMessage: 'Codex turn closed cleanly with a phase-1 placeholder result because live execution is not implemented yet.',
    completionAfterMs: 1800,
    events: [
      {
        sequence: 1,
        kind: 'status',
        status: 'accepted',
        message: sessionDescriptor,
        availableAfterMs: 0,
      },
      {
        sequence: 2,
        kind: 'status',
        status: 'streaming',
        message: 'Replaying persisted turn metadata to provide an honest phase-1 pseudo-stream.',
        availableAfterMs: 350,
      },
      {
        sequence: 3,
        kind: 'text-delta',
        message: 'Delivered phase-1 Codex placeholder transcript.',
        deltaText: `${placeholderText}\n\n`,
        availableAfterMs: 950,
      },
      {
        sequence: 4,
        kind: 'status',
        status: 'completed',
        message: 'Reached terminal placeholder state; polling can stop safely.',
        availableAfterMs: 1800,
      },
    ],
  };
}

export function buildCodexPseudoStreamEventInputs(input: {
  sessionId: string;
  projectId: string;
  turnId: string;
  seed: CodexPseudoStreamSeed;
}): CreateAiSessionEventInput[] {
  return input.seed.events.map((event) => ({
    sessionId: input.sessionId,
    projectId: input.projectId,
    type: `codex.turn.${event.kind}`,
    payload: {
      turnId: input.turnId,
      phase: input.seed.phase,
      sequence: event.sequence,
      kind: event.kind,
      status: event.status,
      message: event.message,
      deltaText: event.deltaText,
      availableAfterMs: event.availableAfterMs,
    },
  }));
}

export function getCodexPseudoStreamSeed(turn: AiSessionTurnRecord): CodexPseudoStreamSeed | null {
  const payload = isRecord(turn.resultPayload) ? turn.resultPayload : null;
  const pseudoStream = payload && isRecord(payload.pseudoStream) ? payload.pseudoStream : null;

  if (!pseudoStream) {
    return null;
  }

  const phase = pseudoStream.phase;
  const terminalState = pseudoStream.terminalState;
  const terminalMessage = pseudoStream.terminalMessage;
  const completionAfterMs = typeof pseudoStream.completionAfterMs === 'number'
    ? pseudoStream.completionAfterMs
    : Number(pseudoStream.completionAfterMs);
  const rawEvents = Array.isArray(pseudoStream.events) ? pseudoStream.events : null;

  if (
    phase !== 'phase1-pseudo-stream'
    || (terminalState !== 'completed' && terminalState !== 'failed' && terminalState !== 'cancelled')
    || typeof terminalMessage !== 'string'
    || !Number.isFinite(completionAfterMs)
    || !rawEvents
  ) {
    return null;
  }

  const events = rawEvents
    .map((event) => (isRecord(event) ? asPseudoEvent(event) : null))
    .filter((event): event is CodexPseudoStreamSeedEvent => event !== null)
    .sort((left, right) => left.sequence - right.sequence);

  return {
    phase,
    terminalState,
    terminalMessage,
    completionAfterMs,
    events,
  };
}

export function getElapsedTurnMs(turn: AiSessionTurnRecord, now = new Date()): number {
  return Math.max(0, now.getTime() - new Date(turn.acceptedAt).getTime());
}

export function getCodexFeedState(turn: AiSessionTurnRecord, seed: CodexPseudoStreamSeed, elapsedMs: number): ChatEngineTurnState {
  if (turn.status === 'failed' || turn.status === 'cancelled' || turn.status === 'completed') {
    return turn.status;
  }

  if (elapsedMs >= seed.completionAfterMs) {
    return seed.terminalState;
  }

  const hasStreamingEvent = seed.events.some((event) => event.status === 'streaming' && elapsedMs >= event.availableAfterMs);
  return hasStreamingEvent ? 'streaming' : 'accepted';
}

export function getCodexReleasedFeedEvents(input: {
  turn: AiSessionTurnRecord;
  events: AiSessionEventRecord[];
  cursor?: string | null;
  now?: Date;
}): { feedEvents: CodexTurnFeedEvent[]; nextCursor: string | null } {
  const seed = getCodexPseudoStreamSeed(input.turn);
  if (!seed) {
    return { feedEvents: [], nextCursor: input.cursor ?? null };
  }

  const elapsedMs = getElapsedTurnMs(input.turn, input.now);
  const sortedEvents = input.events
    .filter((event) => {
      const payload = isRecord(event.payload) ? event.payload : null;
      const eventTurnId = payload?.turnId;
      const availableAfterMs = payload?.availableAfterMs;

      return eventTurnId === input.turn.id
        && typeof availableAfterMs === 'number'
        && elapsedMs >= availableAfterMs;
    })
    .sort((left, right) => {
      const leftPayload = left.payload as Record<string, unknown>;
      const rightPayload = right.payload as Record<string, unknown>;
      const leftSequence = typeof leftPayload.sequence === 'number' ? leftPayload.sequence : 0;
      const rightSequence = typeof rightPayload.sequence === 'number' ? rightPayload.sequence : 0;

      if (leftSequence !== rightSequence) {
        return leftSequence - rightSequence;
      }

      return left.createdAt.localeCompare(right.createdAt);
    });

  const cursorIndex = input.cursor
    ? sortedEvents.findIndex((event) => event.id === input.cursor)
    : -1;
  const releasedEvents = cursorIndex >= 0 ? sortedEvents.slice(cursorIndex + 1) : sortedEvents;

  const feedEvents = releasedEvents.map((event) => {
    const payload = event.payload as Record<string, unknown>;
    return {
      id: event.id,
      cursor: event.id,
      sequence: typeof payload.sequence === 'number' ? payload.sequence : 0,
      kind: payload.kind === 'text-delta' ? 'text-delta' : 'status',
      status: typeof payload.status === 'string' ? payload.status as ChatEngineTurnState : undefined,
      message: typeof payload.message === 'string' ? payload.message : event.type,
      deltaText: typeof payload.deltaText === 'string' ? payload.deltaText : undefined,
      createdAt: event.createdAt,
    } satisfies CodexTurnFeedEvent;
  });

  return {
    feedEvents,
    nextCursor: feedEvents.at(-1)?.cursor ?? input.cursor ?? null,
  };
}

export function buildCodexPseudoTranscript(turn: AiSessionTurnRecord, now?: Date): string {
  const seed = getCodexPseudoStreamSeed(turn);
  if (!seed) {
    return turn.resultSummary ?? '';
  }

  const elapsedMs = getElapsedTurnMs(turn, now);
  const transcript = seed.events
    .filter((event) => elapsedMs >= event.availableAfterMs)
    .sort((left, right) => left.sequence - right.sequence)
    .map((event) => event.kind === 'text-delta'
      ? (event.deltaText ?? '')
      : formatCodexPseudoEventLine(event.message, event.status))
    .join('');

  if (transcript.trim()) {
    return transcript.trim();
  }

  return turn.resultSummary ?? '';
}

function formatCodexPseudoEventLine(message: string, status?: ChatEngineTurnState): string {
  const prefix = status ? `[${status}] ` : '';
  return `${prefix}${message}\n\n`;
}

export async function syncCodexPseudoTurnState(input: {
  aiSessions: {
    updateTurn(turnId: string, updates: Partial<Pick<AiSessionTurnRecord, 'status' | 'errorCode' | 'errorMessage' | 'resultSummary' | 'completedAt'>> & { resultPayload?: Record<string, unknown> }): Promise<AiSessionTurnRecord>;
    touchSession(sessionId: string, updates?: { status?: AiSessionRecord['status']; lastErrorCode?: string | null; lastErrorMessage?: string | null }): Promise<AiSessionRecord>;
  };
  session: AiSessionRecord;
  turn: AiSessionTurnRecord;
  now?: Date;
}): Promise<AiSessionTurnRecord> {
  const seed = getCodexPseudoStreamSeed(input.turn);
  if (!seed) {
    return input.turn;
  }

  const elapsedMs = getElapsedTurnMs(input.turn, input.now);
  const derivedState = getCodexFeedState(input.turn, seed, elapsedMs);

  if (derivedState === input.turn.status) {
    return input.turn;
  }

  if (derivedState === 'streaming') {
    await input.aiSessions.touchSession(input.session.id, { status: 'busy' });
    return input.aiSessions.updateTurn(input.turn.id, {
      status: 'streaming',
      resultSummary: 'Codex phase-1 pseudo-stream is replaying persisted metadata.',
    });
  }

  const completedAt = new Date(new Date(input.turn.acceptedAt).getTime() + seed.completionAfterMs).toISOString();
  await input.aiSessions.touchSession(input.session.id, {
    status: 'ready',
    lastErrorCode: derivedState === 'completed' ? null : input.turn.errorCode,
    lastErrorMessage: derivedState === 'completed' ? null : input.turn.errorMessage,
  });

  return input.aiSessions.updateTurn(input.turn.id, {
    status: derivedState,
    resultSummary: seed.terminalMessage,
    completedAt,
    ...(derivedState === 'completed'
      ? { errorCode: null, errorMessage: null }
      : {}),
  });
}
