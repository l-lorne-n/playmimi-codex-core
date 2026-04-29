import { start } from "workflow/api";
import type { ModelMessage, UIMessage } from "ai";
import { chatWorkflow } from "@/lib/agent/chat-workflow";
import { createAiSessionService } from "@/lib/ai-sessions";
import { buildCodexRuntimeModelSelection } from "@/lib/ai-sessions/service";
import {
  CHAT_ENGINE_IDS,
  CODEX_CHAT_LIFECYCLE,
  CODEX_ENGINE_CAPABILITIES,
  buildCodexTurnReferences,
  isChatEngineId,
  type ChatExecutionMode,
  type ChatEngineAcceptedPayload,
  type ChatEngineErrorPayload,
  type ChatEngineId,
  type CodexSandboxMode,
} from "@/lib/chat-engine-contract";
import type { AnyModelId } from "@/lib/models/config";
import type { ContextLimits } from "@/lib/agent/context-compaction";
import { getAgentRunnerName, getSandboxProvider, getSandboxWorkspaceRoot } from "@/lib/sandbox";

export { CHAT_ENGINE_IDS, isChatEngineId } from "@/lib/chat-engine-contract";
export type { ChatEngineAcceptedPayload, ChatEngineErrorPayload, ChatEngineId, ChatEngineFileApplyMode, ChatEngineTurnReferences, ChatEngineTurnState } from "@/lib/chat-engine-contract";

/**
 * Compatibility boundary between the product-facing chat route and execution backends.
 *
 * Route-owned responsibilities:
 * - auth, project ownership, request/model validation, message parsing, context assembly
 * - durable user/assistant message lifecycle and durable project-version authority
 *
 * Engine-owned responsibilities:
 * - start a turn and return either a stream response or a stable accepted/error payload
 * - map future cancellation/resume handles without exposing raw engine protocol to the UI
 *
 * Contract notes for rollout:
 * - turn states use a small stable enum: accepted → streaming → completed / failed / cancelled
 * - non-stream responses must use ChatEngineAcceptedPayload or ChatEngineErrorPayload
 * - file apply remains host-controlled; engines must not assume direct durable-version authority
 * - cancellation/resume identifiers stay adapter-defined so Codex can replace workflow later
 */
export interface ChatEngineExecutionContext {
  projectId: string;
  userId: string;
  version: number;
  requestText: string;
  selectedModel: AnyModelId;
  conventionVer: number;
  isCustomModel: boolean;
  contextLimits: ContextLimits;
  customModelBaseUrl?: string;
  systemPrompt: string;
  coreMessages: ModelMessage[];
  incomingMessages: UIMessage[];
  codexSessionId?: string;
  executionMode?: 'build' | 'plan';
}

export interface ChatEngineExecutionResult {
  response: Response;
}

interface ChatEngineAdapter {
  readonly engine: ChatEngineId;
  execute(context: ChatEngineExecutionContext): Promise<ChatEngineExecutionResult>;
}

interface ChatEngineSelectionSuccess {
  ok: true;
  engine: ChatEngineId;
  adapter: ChatEngineAdapter;
}

interface ChatEngineSelectionFailure {
  ok: false;
  status: number;
  payload: ChatEngineErrorPayload;
}

export type ChatEngineSelection = ChatEngineSelectionSuccess | ChatEngineSelectionFailure;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeExecutionMode(mode: ChatExecutionMode | undefined): ChatExecutionMode {
  return mode === 'plan' ? 'plan' : 'build';
}

function resolveSandboxFromMode(mode: ChatExecutionMode): CodexSandboxMode {
  return mode === 'plan' ? 'read-only' : 'danger-full-access';
}

function parseAcceptedTurnMetadata(
  turnPayload: unknown,
  fallbackMode: ChatExecutionMode,
): { executionMode: ChatExecutionMode; sandbox: CodexSandboxMode } {
  if (!isRecord(turnPayload)) {
    return {
      executionMode: fallbackMode,
      sandbox: resolveSandboxFromMode(fallbackMode),
    };
  }

  const rawMode = turnPayload.executionMode;
  const executionMode = rawMode === 'plan' || rawMode === 'build' ? rawMode : fallbackMode;
  const rawSandbox = turnPayload.sandbox;
  const sandbox = rawSandbox === 'read-only' || rawSandbox === 'workspace-write' || rawSandbox === 'danger-full-access'
    ? rawSandbox
    : resolveSandboxFromMode(executionMode);

  return {
    executionMode,
    sandbox,
  };
}

function parseBooleanFlag(value: string | undefined): boolean {
  if (!value) {
    return false;
  }

  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

export function buildChatEngineErrorResponse(payload: ChatEngineErrorPayload, status: number): Response {
  return Response.json(payload, { status });
}

function buildChatEngineAcceptedResponse(payload: ChatEngineAcceptedPayload, status = 202): Response {
  return Response.json(payload, { status });
}

function getAvailableChatEngines(codexEnabled: boolean): readonly ChatEngineId[] {
  return codexEnabled ? CHAT_ENGINE_IDS : ["legacy"];
}

export function buildCodexEntitlementRequiredError(): ChatEngineErrorPayload {
  return {
    ok: false,
    type: "chat_engine_error",
    error: {
      code: "chat_engine_entitlement_required",
      message: "Connect Codex execution in Settings → Providers before using the Codex chat engine.",
      requestedEngine: "codex",
      engine: "codex",
      supportedEngines: CHAT_ENGINE_IDS,
      availableEngines: CHAT_ENGINE_IDS,
      retryable: false,
      action: {
        type: "open_settings",
        href: "/settings?section=providers",
        label: "Open provider settings",
        provider: "codex",
      },
    },
  };
}

const legacyChatEngineAdapter: ChatEngineAdapter = {
  engine: "legacy",
  async execute(context) {
    const run = await start(chatWorkflow, [{
      messages: context.coreMessages,
      systemPrompt: context.systemPrompt,
      projectId: context.projectId,
      version: context.version,
      userId: context.userId,
      selectedModel: context.selectedModel,
      conventionVer: context.conventionVer,
      isCustomModel: context.isCustomModel,
      contextLimits: context.contextLimits,
      customModelBaseUrl: context.customModelBaseUrl,
      executionMode: context.executionMode ?? 'build',
    }]);

    return {
      response: new Response(run.readable, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
          "x-workflow-run-id": run.runId,
          "x-chat-engine": "legacy",
        },
      }),
    };
  },
};

const codexChatEngineAdapter: ChatEngineAdapter = {
  engine: "codex",
  async execute(context) {
    const aiSessions = createAiSessionService();
    try {
      if (context.codexSessionId) {
        console.log('[codex-adapter] codexSessionId pinned by client', {
          projectId: context.projectId,
          sessionId: context.codexSessionId,
        });
      }

      let session = context.codexSessionId
        ? await aiSessions.getSession(context.codexSessionId)
        : await aiSessions.getPreferredActiveSessionForProject({
          projectId: context.projectId,
          ownerId: context.userId,
        });

      let reusedSession = Boolean(session);

      if (context.codexSessionId) {
        if (!session || session.projectId !== context.projectId || session.ownerId !== context.userId) {
          console.warn('[codex-adapter] pinned codexSessionId not found for project/user', {
            projectId: context.projectId,
            sessionId: context.codexSessionId,
          });
          return {
            response: buildChatEngineErrorResponse({
              ok: false,
              type: 'chat_engine_error',
              error: {
                code: 'codex_session_not_found',
                message: 'Codex session not found for this project.',
                requestedEngine: 'codex',
                engine: 'codex',
                supportedEngines: CHAT_ENGINE_IDS,
                availableEngines: CHAT_ENGINE_IDS,
                retryable: false,
              },
            }, 404),
          };
        }

        if (session.terminatedAt !== null || session.status === 'terminated' || session.status === 'failed') {
          console.warn('[codex-adapter] pinned codexSessionId is unusable', {
            projectId: context.projectId,
            sessionId: session.id,
            status: session.status,
            terminatedAt: session.terminatedAt,
          });
          return {
            response: buildChatEngineErrorResponse({
              ok: false,
              type: 'chat_engine_error',
              error: {
                code: 'codex_session_unusable',
                message: 'Codex session is no longer usable. Please refresh and try again.',
                requestedEngine: 'codex',
                engine: 'codex',
                supportedEngines: CHAT_ENGINE_IDS,
                availableEngines: CHAT_ENGINE_IDS,
                retryable: false,
              },
            }, 409),
          };
        }

        if (session.baseVersion > context.version) {
          console.warn('[codex-adapter] pinned codexSessionId baseVersion is ahead of durable head', {
            projectId: context.projectId,
            sessionId: session.id,
            sessionBaseVersion: session.baseVersion,
            projectVersion: context.version,
          });
          return {
            response: buildChatEngineErrorResponse({
              ok: false,
              type: 'chat_engine_error',
              error: {
                code: 'codex_session_unusable',
                message: `Codex session is pinned to durable v${session.baseVersion} but project is at v${context.version}. Refresh to continue.`,
                requestedEngine: 'codex',
                engine: 'codex',
                supportedEngines: CHAT_ENGINE_IDS,
                availableEngines: CHAT_ENGINE_IDS,
                retryable: false,
              },
            }, 409),
          };
        }
      }

      if (!context.codexSessionId && session && session.baseVersion > context.version) {
        console.warn('[codex-adapter] reusable codex session baseVersion is ahead of durable head', {
          projectId: context.projectId,
          sessionId: session.id,
          sessionBaseVersion: session.baseVersion,
          projectVersion: context.version,
        });
        session = null;
        reusedSession = false;
      }

      if (!session) {
        reusedSession = false;
        session = await aiSessions.createSession({
          projectId: context.projectId,
          ownerId: context.userId,
          baseVersion: context.version,
          status: "provisioning",
          activeWorkspaceVersion: 1,
          latestWorkspaceVersion: 1,
          boxStatus: "unassigned",
        });
      }

      if (reusedSession && (session.status === 'busy' || session.status === 'checkpointing')) {
        return {
          response: buildChatEngineErrorResponse({
            ok: false,
            type: 'chat_engine_error',
            error: {
              code: 'codex_session_not_ready',
              message: `Codex session is not ready (status: ${session.status}). Please retry in a moment.`,
              requestedEngine: 'codex',
              engine: 'codex',
              supportedEngines: CHAT_ENGINE_IDS,
              availableEngines: CHAT_ENGINE_IDS,
              retryable: true,
            },
          }, 409),
        };
      }

      const requestedExecutionMode = normalizeExecutionMode(context.executionMode);
      const submission = await aiSessions.submitCodexTurn({
        sessionId: session.id,
        requestText: context.requestText,
        requestedModel: context.selectedModel,
        executionMode: requestedExecutionMode,
      });

      console.log('[codex-adapter] submission ids', {
        sessionId: submission.session.id,
        turnId: submission.turn.id,
        turnSessionId: submission.turn.sessionId,
        status: submission.turn.status,
      });
      const references = buildCodexTurnReferences(submission.session.id, submission.turn.id);
      const turn = await aiSessions.updateTurn(submission.turn.id, {
        resultPayload: {
          ...(submission.turn.resultPayload ?? {}),
          references,
        },
      });
      const turnExecution = parseAcceptedTurnMetadata(turn.resultPayload, requestedExecutionMode);

      if (turnExecution.executionMode === 'build' && turnExecution.sandbox !== 'danger-full-access') {
        console.error('[codex-adapter] build turn sandbox mismatch', {
          requestedExecutionMode,
          resolvedExecutionMode: turnExecution.executionMode,
          resolvedSandbox: turnExecution.sandbox,
          sessionId: submission.session.id,
          turnId: turn.id,
        });
        return {
          response: buildChatEngineErrorResponse({
            ok: false,
            type: 'chat_engine_error',
            error: {
              code: 'chat_engine_execution_failed',
              message: 'Codex build mode failed to acquire danger-full-access sandbox.',
              requestedEngine: 'codex',
              engine: 'codex',
              supportedEngines: CHAT_ENGINE_IDS,
              availableEngines: CHAT_ENGINE_IDS,
              retryable: true,
            },
          }, 500),
        };
      }

      const workspaceRoot = getSandboxWorkspaceRoot({
        projectId: submission.session.projectId,
        sessionId: submission.session.id,
        workspaceVersion: submission.session.activeWorkspaceVersion,
      });
      const sandboxConfig = getSandboxProvider().getConfigSnapshot();
      const modelSelection = buildCodexRuntimeModelSelection(context.selectedModel);
      const engineDisplayName = getAgentRunnerName() === 'opencode-cli'
        ? (sandboxConfig.provider === 'vercel-sandbox' ? 'Vercel OpenCode' : 'OpenCode')
        : 'Codex';
      const sessionSurface = sandboxConfig.provider === 'vercel-sandbox'
        ? 'Vercel sandbox session'
        : 'Box-resident session';

      return {
        response: buildChatEngineAcceptedResponse({
          ok: true,
          type: "chat_engine_accepted",
          engine: "codex",
          executionMode: turnExecution.executionMode,
          sandbox: turnExecution.sandbox,
          message: (turnExecution.executionMode === 'plan')
            ? `${engineDisplayName} Plan: chat-only turn accepted (read-only sandbox). Apply is disabled.`
            : (reusedSession
              ? `${engineDisplayName} turn accepted and linked to the active ${sessionSurface}.`
              : `${engineDisplayName} turn accepted and ${sessionSurface} initialized.`),
          session: {
            id: submission.session.id,
            status: reusedSession ? "reused" : "accepted",
            baseVersion: submission.session.baseVersion,
            workspaceVersion: submission.session.activeWorkspaceVersion,
            latestWorkspaceVersion: submission.session.latestWorkspaceVersion,
            resumePath: submission.session.codexResumePath,
            sandbox: {
              provider: sandboxConfig.provider,
              configured: sandboxConfig.configured,
              workspaceRoot,
              boxStatus: submission.session.boxStatus,
              boxRootPath: submission.session.boxRootPath,
              boxWorkingDirectory: submission.session.boxWorkingDirectory,
              boxWorkspaceId: submission.session.boxWorkspaceId,
            },
          },
          turn: {
            id: turn.id,
            sessionId: submission.session.id,
            state: turn.status,
            runId: turn.codexRunId ?? turn.id,
            resumePath: references.turnPath,
            resultPath: references.resultPath,
            eventsPath: references.eventsPath,
            applyPath: references.applyPath,
          },
          references,
          modelSelection,
          capabilities: CODEX_ENGINE_CAPABILITIES,
          lifecycle: CODEX_CHAT_LIFECYCLE,
        }),
      };
    } catch (error) {
      if (error instanceof Error && (
        error.message.includes('already in progress')
        || error.message.includes('daemon_busy')
        || error.message.includes('still initializing')
      )) {
        return {
          response: buildChatEngineErrorResponse({
            ok: false,
            type: 'chat_engine_error',
            error: {
              code: 'codex_session_not_ready',
              message: error.message,
              requestedEngine: 'codex',
              engine: 'codex',
              supportedEngines: CHAT_ENGINE_IDS,
              availableEngines: CHAT_ENGINE_IDS,
              retryable: true,
            },
          }, 409),
        };
      }
      return {
        response: buildChatEngineErrorResponse({
          ok: false,
          type: "chat_engine_error",
          error: {
            code: "chat_engine_execution_failed",
            message: error instanceof Error ? error.message : "Codex execution failed.",
            requestedEngine: "codex",
            engine: "codex",
            supportedEngines: CHAT_ENGINE_IDS,
            availableEngines: CHAT_ENGINE_IDS,
            retryable: true,
          },
        }, 500),
      };
    }
  },
};

export function selectChatEngine(requestedEngine: string | null | undefined): ChatEngineSelection {
  const codexEnabled = parseBooleanFlag(process.env.PLAYMIMI_ENABLE_CODEX_CHAT_ENGINE);
  const availableEngines = getAvailableChatEngines(codexEnabled);
  const defaultEngine = codexEnabled && process.env.PLAYMIMI_DEFAULT_CHAT_ENGINE?.trim().toLowerCase() === "codex"
    ? "codex"
    : "legacy";
  const normalizedEngine = requestedEngine?.trim().toLowerCase() || defaultEngine;

  if (!isChatEngineId(normalizedEngine)) {
    return {
      ok: false,
      status: 400,
      payload: {
        ok: false,
        type: "chat_engine_error",
        error: {
          code: "invalid_chat_engine",
          message: `Unsupported chat engine: ${requestedEngine ?? normalizedEngine}`,
          requestedEngine: requestedEngine ?? normalizedEngine,
          supportedEngines: CHAT_ENGINE_IDS,
          availableEngines,
          retryable: false,
        },
      },
    };
  }

  if (normalizedEngine === "codex" && !codexEnabled) {
    return {
      ok: false,
      status: 403,
      payload: {
        ok: false,
        type: "chat_engine_error",
        error: {
          code: "chat_engine_disabled",
          message: "Codex chat engine rollout is disabled for this environment.",
          requestedEngine: normalizedEngine,
          engine: "codex",
          supportedEngines: CHAT_ENGINE_IDS,
          availableEngines,
          retryable: false,
        },
      },
    };
  }

  return normalizedEngine === "codex"
    ? { ok: true, engine: "codex", adapter: codexChatEngineAdapter }
    : { ok: true, engine: "legacy", adapter: legacyChatEngineAdapter };
}
