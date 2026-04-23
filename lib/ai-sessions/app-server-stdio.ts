import type {
  HostTokenBootstrapResponse,
} from '@/lib/host-tokens/types';
import {
  getCodexAppServerModel,
  getCodexAppServerSandboxMode,
} from '@/lib/sandbox';

export type JsonRpcMessage = Record<string, unknown>;

export type HostTokenRuntimeConfig = {
  sessionId: string;
  url: string;
  apiKey?: string;
};

const SUPPORTED_SANDBOX_MODES = new Set(['read-only', 'workspace-write', 'danger-full-access']);

const SANDBOX_POLICY_TYPE_BY_MODE: Record<string, 'readOnly' | 'workspaceWrite' | 'dangerFullAccess'> = {
  'read-only': 'readOnly',
  'workspace-write': 'workspaceWrite',
  'danger-full-access': 'dangerFullAccess',
};

function resolveSandboxMode(override?: string): string {
  const candidate = (override ?? getCodexAppServerSandboxMode()).trim();
  if (!candidate) {
    throw new Error('[codex-sandbox] Sandbox mode is empty. Set CODEX_APP_SERVER_SANDBOX or pass a non-empty sandbox override.');
  }

  if (!SUPPORTED_SANDBOX_MODES.has(candidate)) {
    throw new Error(
      `[codex-sandbox] Unsupported sandbox mode: ${candidate}. Supported modes: ${Array.from(SUPPORTED_SANDBOX_MODES).join(', ')}`,
    );
  }

  return candidate;
}

function toSandboxPolicy(mode: string): { type: 'readOnly' | 'workspaceWrite' | 'dangerFullAccess' } {
  const type = SANDBOX_POLICY_TYPE_BY_MODE[mode];
  if (!type) {
    throw new Error(`[codex-sandbox] Cannot map sandbox mode to turn/start sandboxPolicy.type: ${mode}`);
  }
  return { type };
}

export function createInitializeMessages(): JsonRpcMessage[] {
  return [
    {
      method: 'initialize',
      id: 0,
      params: {
        clientInfo: {
          name: 'playmimi',
          title: 'Playmimi',
          version: '1.0.0',
        },
        capabilities: {
          experimentalApi: true,
        },
      },
    },
    {
      method: 'initialized',
      params: {},
    },
  ];
}

export function createExternalAuthLoginMessage(tokens: HostTokenBootstrapResponse): JsonRpcMessage {
  return {
    method: 'account/login/start',
    id: 1,
    params: {
      type: 'chatgptAuthTokens',
      accessToken: tokens.accessToken,
      chatgptAccountId: tokens.accountId,
      chatgptPlanType: tokens.planType ?? null,
    },
  };
}

export function createThreadStartMessage(
  cwd: string,
  options?: { sandbox?: string },
): JsonRpcMessage {
  const sandbox = resolveSandboxMode(options?.sandbox);

  return {
    method: 'thread/start',
    id: 2,
    params: {
      model: getCodexAppServerModel(),
      cwd,
      approvalPolicy: 'never',
      sandbox,
      serviceName: 'playmimi',
    },
  };
}

export function createTurnStartMessage(
  threadId: string,
  prompt: string,
  cwd: string,
  options?: { sandbox?: string },
): JsonRpcMessage {
  const sandbox = resolveSandboxMode(options?.sandbox);

  return {
    method: 'turn/start',
    id: 3,
    params: {
      threadId,
      cwd,
      approvalPolicy: 'never',
      sandboxPolicy: toSandboxPolicy(sandbox),
      input: [{ type: 'text', text: prompt }],
    },
  };
}

export function findThreadId(messages: JsonRpcMessage[]): string | null {
  for (const message of messages) {
    const result = message.result as { thread?: { id?: string } } | undefined;
    if (result?.thread?.id) {
      return result.thread.id;
    }

    const params = message.params as { thread?: { id?: string } } | undefined;
    if ((message.method === 'thread/started' || message.method === 'thread/resumed') && params?.thread?.id) {
      return params.thread.id;
    }
  }

  return null;
}

export function didAccountLoginSucceed(messages: JsonRpcMessage[]): boolean {
  return messages.some((message) => {
    if (message.method === 'account/login/completed' || message.method === 'account/updated') {
      return true;
    }

    return message.id === 1 && 'result' in message && !('error' in message);
  });
}

export function findJsonRpcError(messages: JsonRpcMessage[]): string | null {
  for (const message of messages) {
    if ('error' in message) {
      const error = message.error as { message?: string } | undefined;
      return error?.message ?? 'Unknown app-server protocol error.';
    }

    if (message.method === 'error' || message.method === 'daemon/error') {
      const params = message.params as { message?: string } | undefined;
      return params?.message ?? 'Unknown app-server notification error.';
    }
  }

  return null;
}

export function findLoginError(messages: JsonRpcMessage[]): string | null {
  for (const message of messages) {
    if (message.id === 1 && 'error' in message) {
      const error = message.error as { message?: string } | undefined;
      return error?.message ?? 'Codex app-server login request failed.';
    }

    if (message.method === 'account/login/completed') {
      const params = message.params as { success?: boolean; error?: string | { message?: string } | null } | undefined;
      if (params?.success === false) {
        if (typeof params.error === 'string') {
          return params.error;
        }

        return params?.error && typeof params.error === 'object' && 'message' in params.error
          ? (params.error.message ?? 'Codex app-server login did not succeed.')
          : 'Codex app-server login did not succeed.';
      }
    }
  }

  return null;
}

export function findThreadStartError(messages: JsonRpcMessage[]): string | null {
  for (const message of messages) {
    if (message.id === 2 && 'error' in message) {
      const error = message.error as { message?: string } | undefined;
      return error?.message ?? 'Codex app-server thread start failed.';
    }
  }

  return null;
}

export function findTurnCompletedStatus(messages: JsonRpcMessage[]): string | null {
  for (const message of messages) {
    if (message.method === 'turn/completed') {
      const params = message.params as { turn?: { status?: string } } | undefined;
      return params?.turn?.status ?? null;
    }
  }

  return null;
}

export function collectAgentMessageText(messages: JsonRpcMessage[]): string {
  return messages
    .filter((message) => message.method === 'item/agentMessage/delta')
    .map((message) => {
      const params = message.params as { delta?: string; text?: string } | undefined;
      return params?.delta ?? params?.text ?? '';
    })
    .join('');
}
