import path from 'node:path';

import {
  getOpenCodeRuntimeConfigDir,
  getOpenCodeRuntimeConfigFile,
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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
    OPENCODE_CONFIG: getOpenCodeRuntimeConfigFile(),
    OPENCODE_CONFIG_DIR: getOpenCodeRuntimeConfigDir(),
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

type OpenCodeTurnRecordStatus = {
  phase: 'queued' | 'running' | 'completed' | 'failed';
  turnId: string;
  pid?: number | null;
  exitCode?: number | null;
  startedAt?: string;
  completedAt?: string;
  error?: string | null;
};

const OPENCODE_TURN_RECORDS_DIR = '.playmimi-turn-records';
const OPENCODE_TURN_POLL_TIMEOUT_MS = 10 * 60 * 1000;
const OPENCODE_TURN_POLL_INTERVAL_MS = 1_000;

function normalizeTurnRecordId(turnId: string): string {
  return turnId.trim().replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'unknown-turn';
}

function getTurnRecordDir(turnId: string): string {
  return path.posix.join(OPENCODE_TURN_RECORDS_DIR, normalizeTurnRecordId(turnId));
}

function buildTurnRecordSupervisorScript(): string {
  return String.raw`
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';

const recordDir = process.argv[2];
if (!recordDir) {
  throw new Error('turn record directory argument is required');
}

const commandPath = join(recordDir, 'command.json');
const stdoutPath = join(recordDir, 'stdout.jsonl');
const stderrPath = join(recordDir, 'stderr.log');
const statusPath = join(recordDir, 'status.json');
const resultPath = join(recordDir, 'result.json');
const commandSpec = JSON.parse(await readFile(commandPath, 'utf8'));

async function writeJson(filePath, value) {
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(value, null, 2) + '\n');
}

async function writeStatus(update) {
  await writeJson(statusPath, {
    turnId: commandSpec.turnId,
    updatedAt: new Date().toISOString(),
    ...update,
  });
}

await writeStatus({
  phase: 'running',
  startedAt: new Date().toISOString(),
  pid: null,
  error: null,
});

try {
  const child = spawn(commandSpec.command, commandSpec.args, {
    cwd: commandSpec.cwd || process.cwd(),
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  await writeStatus({
    phase: 'running',
    startedAt: new Date().toISOString(),
    pid: child.pid ?? null,
    error: null,
  });

  child.stdout.on('data', chunk => {
    void appendFile(stdoutPath, chunk);
  });
  child.stderr.on('data', chunk => {
    void appendFile(stderrPath, chunk);
  });

  child.on('error', error => {
    void writeStatus({
      phase: 'failed',
      completedAt: new Date().toISOString(),
      exitCode: null,
      error: error instanceof Error ? error.message : String(error),
    });
  });

  child.on('close', code => {
    const completedAt = new Date().toISOString();
    const phase = code === 0 ? 'completed' : 'failed';
    void writeJson(resultPath, {
      phase,
      completedAt,
      exitCode: code,
    }).finally(() => writeStatus({
      phase,
      completedAt,
      exitCode: code,
      error: code === 0 ? null : 'opencode exited with code ' + code,
    }));
  });
} catch (error) {
  const completedAt = new Date().toISOString();
  const message = error instanceof Error ? error.message : String(error);
  await writeJson(resultPath, {
    phase: 'failed',
    completedAt,
    exitCode: null,
    error: message,
  });
  await writeStatus({
    phase: 'failed',
    completedAt,
    exitCode: null,
    error: message,
  });
}
`;
}

function parseTurnRecordStatus(raw: string | null): OpenCodeTurnRecordStatus | null {
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<OpenCodeTurnRecordStatus>;
    if (
      parsed.phase !== 'queued'
      && parsed.phase !== 'running'
      && parsed.phase !== 'completed'
      && parsed.phase !== 'failed'
    ) {
      return null;
    }
    return {
      phase: parsed.phase,
      turnId: typeof parsed.turnId === 'string' ? parsed.turnId : 'unknown-turn',
      pid: typeof parsed.pid === 'number' ? parsed.pid : null,
      exitCode: typeof parsed.exitCode === 'number' ? parsed.exitCode : null,
      startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : undefined,
      completedAt: typeof parsed.completedAt === 'string' ? parsed.completedAt : undefined,
      error: typeof parsed.error === 'string' ? parsed.error : null,
    };
  } catch {
    return null;
  }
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
      || type === 'text'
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

function collectOpenCodeSessionIds(value: unknown, bucket: string[], seen = new Set<unknown>()): void {
  if (value === null || typeof value !== 'object') {
    return;
  }

  if (seen.has(value)) {
    return;
  }
  seen.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      collectOpenCodeSessionIds(item, bucket, seen);
    }
    return;
  }

  if (!isRecord(value)) {
    return;
  }

  for (const [key, nested] of Object.entries(value)) {
    if (
      typeof nested === 'string'
      && /^ses_[a-zA-Z0-9]+$/.test(nested)
      && /(^id$|session|sessionid|session_id)/i.test(key)
    ) {
      bucket.push(nested);
    }

    collectOpenCodeSessionIds(nested, bucket, seen);
  }
}

function extractOpenCodeSessionId(
  events: unknown[],
  fallback?: string | null,
  output?: string,
): string | null {
  const bucket: string[] = [];
  for (const event of events) {
    collectOpenCodeSessionIds(event, bucket);
  }

  const outputMatch = output?.match(/\bses_[a-zA-Z0-9]+\b/)?.[0] ?? null;
  return bucket[0] ?? outputMatch ?? fallback ?? null;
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
  resumeSessionId?: string | null;
}): string[] {
  return [
    'npx',
    '-y',
    getOpenCodePackageSpec(),
    'run',
    '--format',
    'json',
    '--model',
    input.model,
    '--agent',
    input.executionMode === 'plan' ? 'plan' : 'build',
    ...(input.resumeSessionId ? ['--session', input.resumeSessionId] : []),
    ...(input.executionMode === 'build' ? ['--dangerously-skip-permissions'] : []),
    input.requestText,
  ];
}

type OpenCodeTurnRecordReadResult = {
  status: OpenCodeTurnRecordStatus;
  stdout: string;
  stderr: string;
  output: string;
  record: NonNullable<AgentTurnRunResult['turnRecord']>;
};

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
      resumeSessionId: input.resumeSessionId,
    });
    const result = await this.runTurnWithRecordFiles(input, command, env);
    const completedAt = new Date().toISOString();
    const events = parseJsonLines(result.output);
    const agentText = extractAgentText(result.output, events);
    const opencodeSessionId = extractOpenCodeSessionId(events, input.resumeSessionId, result.output);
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
      opencodeSessionId,
      turnRecord: result.turnRecord,
    };
  }

  async readTurnRecordResult(input: Pick<AgentTurnRunInput, 'provider' | 'workspace' | 'turnId'>): Promise<AgentTurnRunResult | null> {
    const record = await this.readTurnRecord(input);
    if (!record || (record.status.phase !== 'completed' && record.status.phase !== 'failed')) {
      return null;
    }

    const model = getOpenCodeModel();
    const events = parseJsonLines(record.output);
    const agentText = extractAgentText(record.output, events);
    const opencodeSessionId = extractOpenCodeSessionId(events, null, record.output);
    const eventErrorMessage = findEventErrorMessage(events);
    const ok = record.status.phase === 'completed' && (record.status.exitCode ?? 0) === 0 && !eventErrorMessage;
    const completedAt = record.status.completedAt ?? new Date().toISOString();

    return {
      ok,
      completedAt,
      runId: input.turnId,
      agentText,
      output: record.output,
      events,
      errorCode: ok ? null : 'opencode_run_failed',
      errorMessage: ok
        ? null
        : ((eventErrorMessage ?? record.status.error ?? record.output.trim()) || 'opencode turn failed.'),
      model,
      command: [],
      opencodeSessionId,
      turnRecord: record.record,
    };
  }

  private async readOptionalFile(input: AgentTurnRunInput, relativePath: string): Promise<string | null> {
    try {
      return await input.provider.readFile(input.workspace, relativePath);
    } catch {
      return null;
    }
  }

  private async readTurnRecord(
    input: Pick<AgentTurnRunInput, 'provider' | 'workspace' | 'turnId'>,
  ): Promise<OpenCodeTurnRecordReadResult | null> {
    const recordDir = getTurnRecordDir(input.turnId);
    const statusPath = path.posix.join(recordDir, 'status.json');
    const stdoutPath = path.posix.join(recordDir, 'stdout.jsonl');
    const stderrPath = path.posix.join(recordDir, 'stderr.log');
    const readOptional = async (relativePath: string): Promise<string | null> => {
      try {
        return await input.provider.readFile(input.workspace, relativePath);
      } catch {
        return null;
      }
    };

    const status = parseTurnRecordStatus(await readOptional(statusPath));
    if (!status) {
      return null;
    }

    const [stdout, stderr] = await Promise.all([
      readOptional(stdoutPath),
      readOptional(stderrPath),
    ]);
    const output = [stdout, stderr].filter((part): part is string => Boolean(part)).join('\n').trim();

    return {
      status,
      stdout: stdout ?? '',
      stderr: stderr ?? '',
      output,
      record: {
        directory: recordDir,
        statusPath,
        stdoutPath,
        stderrPath,
        status: status.phase,
      },
    };
  }

  private async runTurnWithRecordFiles(
    input: AgentTurnRunInput,
    command: string[],
    env: Record<string, string>,
  ): Promise<{
    output: string;
    status: 'completed' | 'failed' | 'running' | 'cancelled' | 'detached';
    exitCode?: number | null;
    turnRecord?: AgentTurnRunResult['turnRecord'];
  }> {
    const recordDir = getTurnRecordDir(input.turnId);
    const commandPath = path.posix.join(recordDir, 'command.json');
    const requestPath = path.posix.join(recordDir, 'request.json');
    const scriptPath = path.posix.join(recordDir, 'run.mjs');
    const statusPath = path.posix.join(recordDir, 'status.json');
    const stdoutPath = path.posix.join(recordDir, 'stdout.jsonl');
    const stderrPath = path.posix.join(recordDir, 'stderr.log');
    const launcherLogPath = path.posix.join(recordDir, 'launcher.log');

    const prepare = await input.provider.execCommand(input.workspace, {
      command: 'sh',
      args: ['-lc', `rm -rf ${quoteShellPath(recordDir)} && mkdir -p ${quoteShellPath(recordDir)}`],
    });
    if (prepare.status !== 'completed' || (prepare.exitCode ?? 0) !== 0) {
      return {
        output: prepare.output || 'Failed to prepare opencode turn record directory.',
        status: 'failed',
        exitCode: prepare.exitCode ?? null,
        turnRecord: {
          directory: recordDir,
          statusPath,
          stdoutPath,
          stderrPath,
          status: null,
        },
      };
    }

    await Promise.all([
      input.provider.writeFile(input.workspace, requestPath, JSON.stringify({
        turnId: input.turnId,
        requestedModel: input.requestedModel,
        runtimeModel: getOpenCodeModel(),
        executionMode: input.executionMode,
        sandbox: input.sandbox,
        workspaceRoot: input.workspaceRoot,
        requestText: input.requestText,
        createdAt: new Date().toISOString(),
      }, null, 2) + '\n'),
      input.provider.writeFile(input.workspace, commandPath, JSON.stringify({
        turnId: input.turnId,
        command: command[0],
        args: command.slice(1),
        cwd: input.workspaceRoot,
        createdAt: new Date().toISOString(),
      }, null, 2) + '\n'),
      input.provider.writeFile(input.workspace, scriptPath, buildTurnRecordSupervisorScript()),
      input.provider.writeFile(input.workspace, statusPath, JSON.stringify({
        phase: 'queued',
        turnId: input.turnId,
        updatedAt: new Date().toISOString(),
      }, null, 2) + '\n'),
    ]);

    const launchScript = [
      `nohup node ${quoteShellPath(scriptPath)} ${quoteShellPath(recordDir)} > ${quoteShellPath(launcherLogPath)} 2>&1 &`,
      'printf "%s" "$!"',
    ].join(' ');

    let launchError: string | null = null;
    const launch = await input.provider.execCommand(input.workspace, {
      command: 'sh',
      args: ['-lc', launchScript],
      env,
    }).catch((error) => {
      launchError = error instanceof Error ? error.message : String(error);
      return null;
    });

    if (launch && (launch.status !== 'completed' || (launch.exitCode ?? 0) !== 0)) {
      launchError = launch.output || `Failed to launch opencode turn supervisor with status ${launch.status}.`;
    }

    const startedAt = Date.now();
    let latestStatus: OpenCodeTurnRecordStatus | null = null;
    while (Date.now() - startedAt < OPENCODE_TURN_POLL_TIMEOUT_MS) {
      latestStatus = parseTurnRecordStatus(await this.readOptionalFile(input, statusPath));
      if (latestStatus?.phase === 'completed' || latestStatus?.phase === 'failed') {
        break;
      }

      if (launchError && Date.now() - startedAt > 5_000 && !latestStatus) {
        break;
      }

      await delay(OPENCODE_TURN_POLL_INTERVAL_MS);
    }

    const [stdout, stderr, launcherLog] = await Promise.all([
      this.readOptionalFile(input, stdoutPath),
      this.readOptionalFile(input, stderrPath),
      this.readOptionalFile(input, launcherLogPath),
    ]);
    const output = [stdout, stderr, launcherLog && launchError ? `launcher: ${launcherLog}` : null]
      .filter((part): part is string => Boolean(part))
      .join('\n')
      .trim();
    const turnRecord = {
      directory: recordDir,
      statusPath,
      stdoutPath,
      stderrPath,
      status: latestStatus?.phase ?? null,
    };

    if (latestStatus?.phase === 'completed') {
      return {
        output,
        status: 'completed',
        exitCode: latestStatus.exitCode ?? 0,
        turnRecord,
      };
    }

    if (latestStatus?.phase === 'failed') {
      return {
        output: output || latestStatus.error || 'opencode turn failed.',
        status: 'failed',
        exitCode: latestStatus.exitCode ?? 1,
        turnRecord,
      };
    }

    if (launchError) {
      return {
        output: output || `opencode turn supervisor launch failed: ${launchError}`,
        status: 'failed',
        exitCode: null,
        turnRecord,
      };
    }

    return {
      output: output || `opencode turn did not finish within ${OPENCODE_TURN_POLL_TIMEOUT_MS}ms. Last status: ${latestStatus?.phase ?? 'unknown'}.`,
      status: 'failed',
      exitCode: null,
      turnRecord,
    };
  }
}
