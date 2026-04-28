import path from 'node:path';

import {
  getOpenCodeModel,
  getOpenCodePackageSpec,
  getOpenCodeRuntimeHome,
} from '@/lib/sandbox';
import type { SandboxProvider, SandboxWorkspace } from '@/lib/sandbox';
import type {
  AgentRunner,
  AgentRuntimeState,
  AgentTurnRunInput,
  AgentTurnRunResult,
} from '@/lib/ai-sessions/runners/types';

function quoteShellPath(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

function getRuntimeDirectories(): {
  home: string;
  config: string;
  data: string;
  cache: string;
  npmCache: string;
} {
  const root = getOpenCodeRuntimeHome();

  return {
    home: path.posix.join(root, 'home'),
    config: path.posix.join(root, 'config'),
    data: path.posix.join(root, 'data'),
    cache: path.posix.join(root, 'cache'),
    npmCache: path.posix.join(root, 'npm-cache'),
  };
}

function buildRuntimeEnv(): Record<string, string> {
  const dirs = getRuntimeDirectories();
  const env: Record<string, string> = {
    HOME: dirs.home,
    XDG_CONFIG_HOME: dirs.config,
    XDG_DATA_HOME: dirs.data,
    XDG_CACHE_HOME: dirs.cache,
    npm_config_cache: dirs.npmCache,
    npm_config_update_notifier: 'false',
    NO_UPDATE_NOTIFIER: '1',
    OPENCODE_CLIENT: 'playmimi',
    OPENCODE_DISABLE_AUTOUPDATE: '1',
  };

  const optionalKeys = [
    'MOONSHOT_API_KEY',
    'KIMI_API_KEY',
    'OPENAI_API_KEY',
    'OPENROUTER_API_KEY',
    'ANTHROPIC_API_KEY',
    'AI_GATEWAY_API_KEY',
  ];

  for (const key of optionalKeys) {
    const value = process.env[key]?.trim();
    if (value) {
      env[key] = value;
    }
  }

  if (env.MOONSHOT_API_KEY) {
    env.MOONSHOTAI_API_KEY ??= env.MOONSHOT_API_KEY;
    env.MOONSHOTAI_CN_API_KEY ??= env.MOONSHOT_API_KEY;
  }

  return env;
}

function requiredAuthEnvForModel(model: string): string | null {
  if (model.startsWith('moonshot/') || model.startsWith('moonshotai/') || model.startsWith('moonshotai-cn/')) {
    return 'MOONSHOT_API_KEY';
  }

  if (model.startsWith('kimi/') || model.startsWith('kimi-coding/')) {
    return 'KIMI_API_KEY';
  }

  return null;
}

function parseJsonLines(output: string): unknown[] {
  const events: unknown[] = [];
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || !(trimmed.startsWith('{') || trimmed.startsWith('['))) {
      continue;
    }

    try {
      events.push(JSON.parse(trimmed) as unknown);
    } catch {
      // Keep parsing the rest; opencode may mix logs with JSON events.
    }
  }

  return events;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function findEventErrorMessage(events: unknown[]): string | null {
  for (const event of events) {
    if (!isRecord(event)) {
      continue;
    }

    if (event.type !== 'error') {
      continue;
    }

    const error = isRecord(event.error) ? event.error : null;
    const data = isRecord(error?.data) ? error.data : null;
    const message = data?.message ?? error?.message;
    return typeof message === 'string' && message.trim()
      ? message.trim()
      : 'opencode emitted an error event.';
  }

  return null;
}

function collectAssistantText(value: unknown, bucket: string[], seen = new Set<unknown>()): void {
  if (value === null || typeof value !== 'object') {
    return;
  }

  if (seen.has(value)) {
    return;
  }
  seen.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      collectAssistantText(item, bucket, seen);
    }
    return;
  }

  if (!isRecord(value)) {
    return;
  }

  const role = typeof value.role === 'string' ? value.role : null;
  const type = typeof value.type === 'string' ? value.type : null;
  const partType = typeof value.partType === 'string' ? value.partType : null;
  const candidate = value.text ?? value.delta ?? value.content;
  if (
    typeof candidate === 'string'
    && candidate.trim()
    && (
      role === 'assistant'
      || type?.includes('assistant')
      || type?.includes('message')
      || partType?.includes('text')
    )
  ) {
    bucket.push(candidate);
  }

  for (const nested of Object.values(value)) {
    collectAssistantText(nested, bucket, seen);
  }
}

function extractAgentText(output: string, events: unknown[]): string {
  const bucket: string[] = [];
  for (const event of events) {
    collectAssistantText(event, bucket);
  }

  const text = bucket.join('').trim();
  return text || output.trim();
}

function extractVersion(output: string): string | null {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.reverse().find((line) => /^\d+\.\d+\.\d+/.test(line)) ?? lines[0] ?? null;
}

function buildOpenCodeCommand(input: {
  model: string;
  executionMode: 'build' | 'plan';
  requestText: string;
}): string[] {
  return [
    'npx',
    '-y',
    getOpenCodePackageSpec(),
    'run',
    '--pure',
    '--format',
    'json',
    '--model',
    input.model,
    '--agent',
    input.executionMode === 'plan' ? 'plan' : 'build',
    ...(input.executionMode === 'build' ? ['--dangerously-skip-permissions'] : []),
    input.requestText,
  ];
}

export class OpenCodeCliRunner implements AgentRunner {
  readonly name = 'opencode-cli';

  async ensureRuntime(provider: SandboxProvider, workspace: SandboxWorkspace): Promise<AgentRuntimeState> {
    const dirs = getRuntimeDirectories();
    const mkdir = await provider.execCommand(workspace, {
      command: 'sh',
      args: ['-lc', `mkdir -p ${Object.values(dirs).map(quoteShellPath).join(' ')}`],
    });

    if (mkdir.status !== 'completed' || (mkdir.exitCode ?? 0) !== 0) {
      return {
        ready: false,
        version: null,
        installedNow: false,
        reason: mkdir.output || 'Failed to prepare opencode runtime directories.',
      };
    }

    const version = await provider.execCommand(workspace, {
      command: 'npx',
      args: ['-y', getOpenCodePackageSpec(), '--version'],
      env: buildRuntimeEnv(),
    });

    if (version.status !== 'completed' || (version.exitCode ?? 0) !== 0) {
      return {
        ready: false,
        version: null,
        installedNow: false,
        reason: version.output || 'Failed to run opencode.',
      };
    }

    return {
      ready: true,
      version: extractVersion(version.output),
      installedNow: false,
      reason: null,
    };
  }

  async runTurn(input: AgentTurnRunInput): Promise<AgentTurnRunResult> {
    const model = getOpenCodeModel();
    const requiredAuthEnv = requiredAuthEnvForModel(model);
    const env = buildRuntimeEnv();
    if (requiredAuthEnv && !env[requiredAuthEnv]) {
      const completedAt = new Date().toISOString();
      return {
        ok: false,
        completedAt,
        runId: input.turnId,
        agentText: '',
        output: '',
        events: [],
        errorCode: 'opencode_auth_missing',
        errorMessage: `${requiredAuthEnv} is required for opencode model ${model}.`,
        model,
        command: [],
      };
    }

    const command = buildOpenCodeCommand({
      model,
      executionMode: input.executionMode,
      requestText: input.requestText,
    });
    const result = await input.provider.execCommand(input.workspace, {
      command: command[0],
      args: command.slice(1),
      env,
    });
    const completedAt = new Date().toISOString();
    const events = parseJsonLines(result.output);
    const agentText = extractAgentText(result.output, events);
    const eventErrorMessage = findEventErrorMessage(events);
    const ok = result.status === 'completed' && (result.exitCode ?? 0) === 0 && !eventErrorMessage;

    return {
      ok,
      completedAt,
      runId: input.turnId,
      agentText,
      output: result.output,
      events,
      errorCode: ok ? null : 'opencode_run_failed',
      errorMessage: ok ? null : (eventErrorMessage ?? (result.output.trim() || `opencode exited with status ${result.status}.`)),
      model,
      command: [...command.slice(0, -1), '[prompt]'],
    };
  }
}
