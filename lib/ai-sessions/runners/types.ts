import type { SandboxProvider, SandboxWorkspace } from '@/lib/sandbox';

export type AgentExecutionMode = 'build' | 'plan';
export type AgentSandboxMode = 'danger-full-access' | 'read-only';

export interface AgentRuntimeState {
  ready: boolean;
  version: string | null;
  installedNow: boolean;
  reason: string | null;
}

export interface AgentTurnRunInput {
  provider: SandboxProvider;
  workspace: SandboxWorkspace;
  workspaceRoot: string;
  turnId: string;
  requestText: string;
  resumeSessionId?: string | null;
  requestedModel: string | null;
  executionMode: AgentExecutionMode;
  sandbox: AgentSandboxMode;
}

export interface AgentTurnRunResult {
  ok: boolean;
  completedAt: string;
  runId: string;
  agentText: string;
  output: string;
  events: unknown[];
  errorCode: string | null;
  errorMessage: string | null;
  model: string;
  command: string[];
  opencodeSessionId?: string | null;
  turnRecord?: {
    directory: string;
    statusPath: string;
    stdoutPath: string;
    stderrPath: string;
    status: string | null;
  };
}

export interface AgentRunner {
  readonly name: string;
  ensureRuntime(provider: SandboxProvider, workspace: SandboxWorkspace): Promise<AgentRuntimeState>;
  runTurn(input: AgentTurnRunInput): Promise<AgentTurnRunResult>;
}
