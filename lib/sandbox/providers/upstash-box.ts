import { Box } from '@upstash/box';
import type { ExecStreamChunk } from '@upstash/box';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

import {
  getAgentRunnerName,
  getCodexRuntimeSkillsDir,
  getCodexAppServerArgs,
  getCodexAppServerCommand,
  getCodexRuntimeBinaryName,
  getCodexRuntimeInstallDir,
  getCodexRuntimeReleaseTag,
  getOpenCodeRuntimeConfigFile,
  getOpenCodeRuntimeSkillsDir,
  getSandboxConfigSnapshot,
  getSandboxReadiness,
  getUpstashBoxApiKey,
  getUpstashBoxId,
  getUpstashBoxName,
} from '../config';
import {
  PLAYMIMI_CODEX_SYNC_STATE_FILE,
  buildOpenCodeSkillPackage,
  buildDesiredSyncState,
  type EnsurePlaymimiSkillSyncResult,
  type PlaymimiOpenCodeSkillPackage,
  type PlaymimiSkillSyncPlan,
  type PlaymimiSkillSyncState,
} from '@/lib/agent/skill-sync';
import {
  PLAYMIMI_SKILLS_MANIFEST_FILE,
  getPlaymimiSkillsPackage,
  type PlaymimiSkillPackageFile,
  type PlaymimiSkillsManifest,
  type PlaymimiSkillsPackage,
} from '@/lib/agent/skill';
import {
  getSandboxRuntimeRoot,
  getSandboxWorkspaceDirectoryPath,
  getSandboxWorkspaceFilePath,
  getSandboxWorkspaceParentDirectoryPath,
  isSandboxPathWithinWorkspace,
} from '../paths';
import type {
  SandboxCodexAppServerConfig,
  SandboxCodexRuntimeState,
  SandboxCommandResult,
  SandboxExecCommand,
  SandboxProviderFileEntry,
  SandboxPreviewUrl,
  SandboxProvider,
  SandboxRuntimeWorkspace,
  SandboxWorkspaceFile,
  SandboxWorkingCopyBinding,
} from '../types';

type UpstashBoxHandle = Box;

type ErrorWithCause = Error & { cause?: unknown };
// Upstash @upstash/box's FileEntry uses snake_case: { name, path, size, is_dir, mod_time }.
// Earlier we mistakenly assumed camelCase + a `type` discriminator, which made every
// directory entry look like a file (type === undefined), and the workspace boundary
// check rejected `node_modules`, `dist`, `src`, `game` etc. as "unsupported non-durable
// paths" because they have no editable extension. Match the real SDK shape here.
type BoxListEntry = {
  name?: string;
  path: string;
  size: number;
  is_dir?: boolean;
  mod_time?: string;
  // Tolerate older / alternative shapes too, just in case.
  modifiedAt?: string;
  type?: 'file' | 'directory';
};

function buildOpenCodeConfigContent(): string {
  return JSON.stringify({
    permission: {
      skill: {
        '*': 'allow',
      },
    },
  }, null, 2) + '\n';
}

export class UpstashBoxExecError extends Error {
  constructor(
    message: string,
    readonly code: 'upstash_box_exec_timeout' | 'upstash_box_exec_stream_failed' | 'upstash_box_exec_failed',
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'UpstashBoxExecError';
  }
}

function quoteShellPath(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

function quoteShellToken(value: string): string {
  if (!value.trim()) {
    throw new Error('Sandbox command tokens cannot be empty.');
  }

  return quoteShellPath(value);
}

function quoteShellEnvAssignments(env: Record<string, string> | undefined): string[] {
  if (!env) {
    return [];
  }

  return Object.entries(env).map(([key, value]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      throw new Error(`Invalid sandbox command env variable name: ${key}`);
    }

    return `${key}=${quoteShellPath(value)}`;
  });
}

function getErrorDetails(error: unknown): string {
  if (error instanceof Error) {
    const withCause = error as ErrorWithCause;
    const causeMessage = withCause.cause instanceof Error
      ? withCause.cause.message
      : typeof withCause.cause === 'string'
        ? withCause.cause
        : null;

    return [error.message, causeMessage].filter(Boolean).join(' ').trim();
  }

  return String(error ?? 'Unknown Upstash Box error');
}

function classifyExecError(error: unknown, phase: 'request' | 'stream'): UpstashBoxExecError {
  const details = getErrorDetails(error);
  const lowered = details.toLowerCase();

  if (
    lowered.includes('timed out')
    || lowered.includes('timeout')
    || lowered.includes('etimedout')
    || lowered.includes('headers timeout')
    || lowered.includes('body timeout')
    || lowered.includes('abort')
  ) {
    return new UpstashBoxExecError(`Upstash Box command timed out during ${phase}.`, 'upstash_box_exec_timeout', { cause: error });
  }

  if (
    phase === 'stream'
    || lowered.includes('stream')
    || lowered.includes('terminated')
    || lowered.includes('premature close')
    || lowered.includes('socket hang up')
    || lowered.includes('unexpected end')
  ) {
    return new UpstashBoxExecError(`Upstash Box command stream failed during ${phase}.`, 'upstash_box_exec_stream_failed', { cause: error });
  }

  return new UpstashBoxExecError(`Upstash Box command failed during ${phase}: ${details}`, 'upstash_box_exec_failed', { cause: error });
}

async function normalizeStreamRunResult(run: {
  status: SandboxCommandResult['status'];
  result: string;
  exitCode?: number | null;
  [Symbol.asyncIterator](): AsyncIterableIterator<ExecStreamChunk>;
}): Promise<SandboxCommandResult> {
  let output = '';

  try {
    for await (const chunk of run) {
      if (chunk.type === 'output') {
        output += chunk.data;
      }
    }
  } catch (error) {
    throw classifyExecError(error, 'stream');
  }

  return {
    output: run.result || output,
    status: run.status,
    exitCode: run.exitCode ?? null,
  };
}

export class UpstashBoxProvider implements SandboxProvider {
  readonly name = 'upstash-box' as const;

  private cachedBox: Promise<UpstashBoxHandle> | null = null;
  private runtimeStatePromise: Promise<SandboxCodexRuntimeState> | null = null;
  private runtimeSkillSyncPromise: Promise<EnsurePlaymimiSkillSyncResult> | null = null;
  private resolvedRuntimeBinaryPath: string | null = null;

  getReadiness() {
    return getSandboxReadiness();
  }

  getConfigSnapshot() {
    return getSandboxConfigSnapshot();
  }

  async ensureCodexRuntime(): Promise<SandboxCodexRuntimeState> {
    if (!this.runtimeStatePromise) {
      this.runtimeStatePromise = this.ensureCodexRuntimeImpl().catch((error) => {
        this.runtimeStatePromise = null;
        throw error;
      });
    }

    return this.runtimeStatePromise;
  }

  async ensurePlaymimiSkills(): Promise<EnsurePlaymimiSkillSyncResult> {
    if (!this.runtimeSkillSyncPromise) {
      this.runtimeSkillSyncPromise = this.ensurePlaymimiSkillsImpl().catch((error) => {
        this.runtimeSkillSyncPromise = null;
        throw error;
      });
    }

    return this.runtimeSkillSyncPromise;
  }

  getDefaultCodexAppServerConfig(): SandboxCodexAppServerConfig {
    const configuredCommand = getCodexAppServerCommand();
    const command = configuredCommand === 'codex'
      ? (this.resolvedRuntimeBinaryPath ?? configuredCommand)
      : configuredCommand;

    if (!command) {
      throw new Error('CODEX_APP_SERVER_COMMAND is not configured.');
    }

    return {
      command,
      args: getCodexAppServerArgs(),
    };
  }

  async connect(): Promise<UpstashBoxHandle> {
    const apiKey = getUpstashBoxApiKey();
    const boxId = getUpstashBoxId();
    const boxName = getUpstashBoxName();

    if (!apiKey) {
      throw new Error('UPSTASH_BOX_API_KEY is not configured.');
    }

    if (boxId) {
      return Box.get(boxId, { apiKey });
    }

    if (boxName) {
      return Box.getByName(boxName, { apiKey });
    }

    throw new Error('UPSTASH_BOX_ID or UPSTASH_BOX_NAME must be configured.');
  }

  async getBoxHandle(): Promise<UpstashBoxHandle> {
    if (!this.cachedBox) {
      this.cachedBox = this.connect().catch((error) => {
        this.cachedBox = null;
        throw error;
      });
    }

    return this.cachedBox;
  }

  async materializeWorkspace(binding: SandboxWorkingCopyBinding, files: SandboxWorkspaceFile[]): Promise<void> {
    const workspaceRoot = getSandboxRuntimeRoot(binding.workspace);
    const box = await this.getBoxHandle();

    await this.ensureDirectories(box, [workspaceRoot, ...files.map(file => getSandboxWorkspaceParentDirectoryPath(binding.workspace, file.path))]);

    await Promise.all(
      files.map((file) => box.files.write({
        path: getSandboxWorkspaceFilePath(binding.workspace, file.path),
        content: file.content,
      })),
    );
  }

  async writeFile(workspace: SandboxRuntimeWorkspace, filePath: string, content: string): Promise<void> {
    const box = await this.getBoxHandle();
    const absolutePath = getSandboxWorkspaceFilePath(workspace, filePath);

    await this.ensureDirectories(box, [getSandboxWorkspaceParentDirectoryPath(workspace, filePath)]);
    await box.files.write({ path: absolutePath, content });
  }

  async readFile(workspace: SandboxRuntimeWorkspace, filePath: string): Promise<string> {
    const box = await this.getBoxHandle();
    return box.files.read(getSandboxWorkspaceFilePath(workspace, filePath));
  }

  async listFiles(workspace: SandboxRuntimeWorkspace, directory = '.'): Promise<SandboxProviderFileEntry[]> {
    const box = await this.getBoxHandle();
    const entries = await box.files.list(getSandboxWorkspaceDirectoryPath(workspace, directory));

    return entries.map((entry) => {
      const normalizedEntry = entry as BoxListEntry;

      // Prefer the SDK's `is_dir` flag; fall back to a legacy `type` field if present.
      const resolvedType: 'file' | 'directory' | undefined =
        typeof normalizedEntry.is_dir === 'boolean'
          ? (normalizedEntry.is_dir ? 'directory' : 'file')
          : normalizedEntry.type;

      return {
        path: normalizedEntry.path,
        type: resolvedType,
        size: normalizedEntry.size,
        modifiedAt: normalizedEntry.mod_time ?? normalizedEntry.modifiedAt,
      };
    });
  }

  async execCommand(workspace: SandboxRuntimeWorkspace, command: SandboxExecCommand): Promise<SandboxCommandResult> {
    const box = await this.getBoxHandle();
    const cwd = command.cwd
      ? getSandboxWorkspaceDirectoryPath(workspace, command.cwd)
      : getSandboxRuntimeRoot(workspace);

    if (!isSandboxPathWithinWorkspace(workspace, cwd)) {
      throw new Error(`Sandbox command cwd escapes workspace root: ${cwd}`);
    }

    if (!command.command.trim()) {
      throw new Error('Sandbox command cannot be empty.');
    }

    const shellCommand = [
      ...quoteShellEnvAssignments(command.env),
      ...[command.command, ...(command.args ?? [])].map(quoteShellToken),
    ].join(' ');

    let run: Awaited<ReturnType<typeof box.exec.stream>>;

    try {
      run = await box.exec.stream(`cd ${quoteShellPath(cwd)} && ${shellCommand}`);
    } catch (error) {
      throw classifyExecError(error, 'request');
    }

    return normalizeStreamRunResult(run);
  }

  async getPreviewUrl(port: number): Promise<SandboxPreviewUrl> {
    if (!Number.isInteger(port) || port <= 0) {
      throw new Error(`Invalid preview port: ${port}`);
    }

    const box = await this.getBoxHandle();
    const preview = await (box as unknown as {
      getPreviewUrl: (previewPort: number) => Promise<{
        url: string;
        token?: string;
        username?: string;
        password?: string;
      }>;
    }).getPreviewUrl(port);

    return {
      port,
      url: preview.url,
      token: preview.token ?? null,
      username: preview.username ?? null,
      password: preview.password ?? null,
    };
  }

  private async ensureDirectories(box: UpstashBoxHandle, directories: string[]): Promise<void> {
    const uniqueDirectories = [...new Set(directories.filter(Boolean))];

    if (uniqueDirectories.length === 0) {
      return;
    }

    await box.exec.command(`mkdir -p ${uniqueDirectories.map(quoteShellPath).join(' ')}`);
  }

  private async execRawCommand(command: string): Promise<SandboxCommandResult> {
    const box = await this.getBoxHandle();
    let run: Awaited<ReturnType<typeof box.exec.stream>>;

    try {
      run = await box.exec.stream(command);
    } catch (error) {
      throw classifyExecError(error, 'request');
    }

    return normalizeStreamRunResult(run);
  }

  private computeSha256(value: string | Buffer): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private async boxPathExists(targetPath: string): Promise<boolean> {
    const result = await this.execRawCommand(`sh -lc ${quoteShellPath(`test -e ${quoteShellPath(targetPath)}`)}`).catch(() => null);
    return result?.status === 'completed';
  }

  private async readBoxJsonFile<T>(filePath: string): Promise<T | null> {
    const box = await this.getBoxHandle();

    try {
      const raw = await box.files.read(filePath);
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  private async readBoxManifest(targetDir: string): Promise<PlaymimiSkillsManifest | null> {
    return this.readBoxJsonFile<PlaymimiSkillsManifest>(path.posix.join(targetDir, PLAYMIMI_SKILLS_MANIFEST_FILE));
  }

  private async readBoxSyncState(targetDir: string): Promise<PlaymimiSkillSyncState | null> {
    const parsed = await this.readBoxJsonFile<Partial<PlaymimiSkillSyncState>>(
      path.posix.join(targetDir, PLAYMIMI_CODEX_SYNC_STATE_FILE),
    );

    if (
      !parsed
      || typeof parsed.packageName !== 'string'
      || typeof parsed.packageVersion !== 'string'
      || typeof parsed.manifestHash !== 'string'
      || typeof parsed.packageHash !== 'string'
      || typeof parsed.syncedAt !== 'string'
      || typeof parsed.targetDir !== 'string'
    ) {
      return null;
    }

    return parsed as PlaymimiSkillSyncState;
  }

  private async verifyBoxRuntimeFile(targetDir: string, file: PlaymimiSkillPackageFile): Promise<boolean> {
    const box = await this.getBoxHandle();

    try {
      const content = await box.files.read(path.posix.join(targetDir, file.relativePath));
      return this.computeSha256(content) === file.contentHash;
    } catch {
      return false;
    }
  }

  private async listBoxRuntimeFiles(targetDir: string): Promise<string[]> {
    const list = await this.execRawCommand(`sh -lc ${quoteShellPath(`if [ -d ${quoteShellPath(targetDir)} ]; then find ${quoteShellPath(targetDir)} -type f | sort; fi`)}`).catch(() => null);

    if (list?.status !== 'completed') {
      return [];
    }

    return list.output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((absolutePath) => path.posix.relative(targetDir, absolutePath))
      .sort((a, b) => a.localeCompare(b));
  }

  private async planPlaymimiSkillRuntimeSync(
    skillPackage: PlaymimiSkillsPackage,
    targetDir: string,
  ): Promise<PlaymimiSkillSyncPlan> {
    const desiredState = buildDesiredSyncState(skillPackage, targetDir);

    if (!(await this.boxPathExists(targetDir))) {
      return {
        needsSync: true,
        reason: 'missing-target',
        targetDir,
        desiredState,
        currentState: null,
      };
    }

    const currentState = await this.readBoxSyncState(targetDir);
    if (!currentState) {
      return {
        needsSync: true,
        reason: 'missing-state',
        targetDir,
        desiredState,
        currentState: null,
      };
    }

    if (currentState.packageVersion !== desiredState.packageVersion) {
      return {
        needsSync: true,
        reason: 'version-mismatch',
        targetDir,
        desiredState,
        currentState,
      };
    }

    if (currentState.manifestHash !== desiredState.manifestHash) {
      return {
        needsSync: true,
        reason: 'manifest-mismatch',
        targetDir,
        desiredState,
        currentState,
      };
    }

    if (currentState.packageHash !== desiredState.packageHash) {
      return {
        needsSync: true,
        reason: 'hash-mismatch',
        targetDir,
        desiredState,
        currentState,
      };
    }

    // Critical-path fast path: the sync state is written only after a completed
    // skill package upload and verification pass. When all package hashes match,
    // trust that marker instead of re-reading and hashing every runtime skill file
    // on every Codex session warmup.
    return {
      needsSync: false,
      reason: 'up-to-date',
      targetDir,
      desiredState,
      currentState,
    };

  }

  private async planOpenCodeSkillRuntimeSync(
    skillPackage: PlaymimiOpenCodeSkillPackage,
    targetDir: string,
  ): Promise<PlaymimiSkillSyncPlan> {
    const desiredState: PlaymimiSkillSyncState = {
      packageName: skillPackage.manifest.packageName,
      packageVersion: skillPackage.manifest.packageVersion,
      manifestHash: skillPackage.manifestHash,
      packageHash: skillPackage.packageHash,
      syncedAt: new Date(0).toISOString(),
      targetDir,
    };

    if (!(await this.boxPathExists(targetDir))) {
      return {
        needsSync: true,
        reason: 'missing-target',
        targetDir,
        desiredState,
        currentState: null,
      };
    }

    const currentState = await this.readBoxSyncState(targetDir);
    if (!currentState) {
      return {
        needsSync: true,
        reason: 'missing-state',
        targetDir,
        desiredState,
        currentState: null,
      };
    }

    if (currentState.packageVersion !== desiredState.packageVersion) {
      return {
        needsSync: true,
        reason: 'version-mismatch',
        targetDir,
        desiredState,
        currentState,
      };
    }

    if (currentState.manifestHash !== desiredState.manifestHash) {
      return {
        needsSync: true,
        reason: 'manifest-mismatch',
        targetDir,
        desiredState,
        currentState,
      };
    }

    if (currentState.packageHash !== desiredState.packageHash) {
      return {
        needsSync: true,
        reason: 'hash-mismatch',
        targetDir,
        desiredState,
        currentState,
      };
    }

    return {
      needsSync: false,
      reason: 'up-to-date',
      targetDir,
      desiredState,
      currentState,
    };
  }

  private async ensurePlaymimiSkillsImpl(): Promise<EnsurePlaymimiSkillSyncResult> {
    const skillPackage = await getPlaymimiSkillsPackage();
    const isOpenCodeRunner = getAgentRunnerName() === 'opencode-cli';
    const targetDir = isOpenCodeRunner ? getOpenCodeRuntimeSkillsDir() : getCodexRuntimeSkillsDir();
    const openCodeSkillPackage = isOpenCodeRunner ? await buildOpenCodeSkillPackage(skillPackage) : null;
    const plan = openCodeSkillPackage
      ? await this.planOpenCodeSkillRuntimeSync(openCodeSkillPackage, targetDir)
      : await this.planPlaymimiSkillRuntimeSync(skillPackage, targetDir);
    const openCodeConfigFile = isOpenCodeRunner ? getOpenCodeRuntimeConfigFile() : null;
    const hasOpenCodeConfig = openCodeConfigFile ? await this.boxPathExists(openCodeConfigFile) : true;

    if (!plan.needsSync && hasOpenCodeConfig) {
      return {
        targetDir,
        synced: false,
        reason: plan.reason,
        packageVersion: plan.desiredState.packageVersion,
        manifestHash: plan.desiredState.manifestHash,
        packageHash: plan.desiredState.packageHash,
        fileCount: openCodeSkillPackage?.files.length ?? skillPackage.files.length,
        stateFile: path.posix.join(targetDir, PLAYMIMI_CODEX_SYNC_STATE_FILE),
      };
    }

    const reset = await this.execRawCommand(`sh -lc ${quoteShellPath(`rm -rf ${quoteShellPath(targetDir)} && mkdir -p ${quoteShellPath(targetDir)}`)}`);
    if (reset.status !== 'completed') {
      throw new Error(reset.output || `Failed to prepare Codex skills directory in Upstash Box: ${targetDir}`);
    }

    const box = await this.getBoxHandle();
    const desiredState = plan.desiredState;

    await this.ensureDirectories(box, [
      targetDir,
      ...(openCodeConfigFile ? [path.posix.dirname(openCodeConfigFile)] : []),
      ...(openCodeSkillPackage
        ? openCodeSkillPackage.files.map((file) => path.posix.dirname(path.posix.join(targetDir, file.relativePath)))
        : skillPackage.files.map((file) => path.posix.dirname(path.posix.join(targetDir, file.relativePath)))),
    ]);

    if (openCodeSkillPackage) {
      await Promise.all(openCodeSkillPackage.files.map(async (file) => {
        await box.files.write({
          path: path.posix.join(targetDir, file.relativePath),
          content: file.content,
        });
      }));
    } else {
      await Promise.all(skillPackage.files.map(async (file) => {
        const content = await fs.readFile(file.absolutePath, 'utf8');
        await box.files.write({
          path: path.posix.join(targetDir, file.relativePath),
          content,
        });
      }));
    }

    await box.files.write({
      path: path.posix.join(targetDir, PLAYMIMI_SKILLS_MANIFEST_FILE),
      content: JSON.stringify(skillPackage.manifest, null, 2) + '\n',
    });

    const syncState: PlaymimiSkillSyncState = {
      ...desiredState,
      syncedAt: new Date().toISOString(),
    };
    await box.files.write({
      path: path.posix.join(targetDir, PLAYMIMI_CODEX_SYNC_STATE_FILE),
      content: JSON.stringify(syncState, null, 2) + '\n',
    });

    if (openCodeConfigFile) {
      await box.files.write({
        path: openCodeConfigFile,
        content: buildOpenCodeConfigContent(),
      });
    }

    const verificationPlan = openCodeSkillPackage
      ? await this.planOpenCodeSkillRuntimeSync(openCodeSkillPackage, targetDir)
      : await this.planPlaymimiSkillRuntimeSync(skillPackage, targetDir);
    if (verificationPlan.needsSync) {
      throw new Error(`Playmimi runtime skill sync verification failed in Upstash Box: ${verificationPlan.reason}`);
    }

    return {
      targetDir,
      synced: true,
      reason: plan.reason,
      packageVersion: skillPackage.manifest.packageVersion,
      manifestHash: desiredState.manifestHash,
      packageHash: desiredState.packageHash,
      fileCount: openCodeSkillPackage?.files.length ?? skillPackage.files.length,
      stateFile: path.posix.join(targetDir, PLAYMIMI_CODEX_SYNC_STATE_FILE),
    };
  }

  private async ensureCodexRuntimeImpl(): Promise<SandboxCodexRuntimeState> {
    const installDir = getCodexRuntimeInstallDir();
    const releaseTag = getCodexRuntimeReleaseTag();

    const existingPathCheck = await this.execRawCommand('sh -lc "if command -v codex >/dev/null 2>&1; then codex --version; else exit 42; fi"').catch(() => null);

    if (existingPathCheck?.status === 'completed') {
      this.resolvedRuntimeBinaryPath = 'codex';
      return {
        ready: true,
        binaryPath: 'codex',
        installedNow: false,
        version: existingPathCheck.output.trim() || null,
        reason: null,
        platform: null,
        assetName: null,
      };
    }

    const platformProbe = await this.execRawCommand('sh -lc "uname -s && uname -m"');
    const platform = platformProbe.output
      .split(/\r?\n/)
      .map((part) => part.trim())
      .filter(Boolean)
      .join(' ');

    const assetName = this.selectCodexAssetName(platform);
    const binaryName = this.selectCodexBinaryName(platform) ?? getCodexRuntimeBinaryName();
    const binaryPath = `${installDir}/bin/${binaryName}`;

    if (!assetName) {
      return {
        ready: false,
        binaryPath: null,
        installedNow: false,
        version: null,
        reason: `Unsupported Box platform for Codex runtime: ${platform || 'unknown'}`,
        platform: platform || null,
        assetName: null,
      };
    }

    const existingInstalledBinary = await this.execRawCommand(`sh -lc ${quoteShellPath(`if [ -x ${quoteShellPath(binaryPath)} ]; then ${quoteShellPath(binaryPath)} --version; else exit 42; fi`)}`).catch(() => null);

    if (existingInstalledBinary?.status === 'completed') {
      this.resolvedRuntimeBinaryPath = binaryPath;
      return {
        ready: true,
        binaryPath,
        installedNow: false,
        version: existingInstalledBinary.output.trim() || null,
        reason: null,
        platform: platform || null,
        assetName,
      };
    }

    if (!releaseTag) {
      return {
        ready: false,
        binaryPath: null,
        installedNow: false,
        version: null,
        reason: 'Codex runtime is not available on PATH and CODEX_RUNTIME_RELEASE_TAG is not configured for Box provisioning.',
        platform: platform || null,
        assetName,
      };
    }

    const assetUrl = `https://github.com/openai/codex/releases/download/${releaseTag}/${assetName}`;
    const install = await this.execRawCommand(`sh -lc ${quoteShellPath([
      `rm -rf ${quoteShellPath(`${installDir}/bin`)}`,
      `mkdir -p ${quoteShellPath(`${installDir}/bin`)}`,
      `curl -fsSL ${quoteShellPath(assetUrl)} -o ${quoteShellPath(`${installDir}/codex.tar.gz`)}`,
      `tar -xzf ${quoteShellPath(`${installDir}/codex.tar.gz`)} -C ${quoteShellPath(`${installDir}/bin`)}`,
      `chmod +x ${quoteShellPath(binaryPath)}`,
      `${quoteShellPath(binaryPath)} --version`,
    ].join(' && '))}`);

    if (install.status !== 'completed') {
      const lowered = install.output.toLowerCase();
      const reason = lowered.includes('exec format error')
        ? 'Codex runtime binary format does not match the Box platform.'
        : lowered.includes('glibc_') || lowered.includes('version `glibc')
          ? 'Codex runtime binary requires a newer glibc than the Box provides; use the musl build.'
          : install.output || 'Failed to provision Codex runtime in Upstash Box.';

      return {
        ready: false,
        binaryPath: null,
        installedNow: false,
        version: null,
        reason,
        platform: platform || null,
        assetName,
      };
    }

    this.resolvedRuntimeBinaryPath = binaryPath;
    return {
      ready: true,
      binaryPath,
      installedNow: true,
      version: install.output.trim() || null,
      reason: null,
      platform: platform || null,
      assetName,
    };
  }

  private selectCodexAssetName(platform: string): string | null {
    const normalized = platform.toLowerCase();
    if (normalized.includes('linux') && normalized.includes('x86_64')) {
      return 'codex-x86_64-unknown-linux-musl.tar.gz';
    }
    if (normalized.includes('linux') && normalized.includes('aarch64')) {
      return 'codex-aarch64-unknown-linux-musl.tar.gz';
    }
    return null;
  }

  private selectCodexBinaryName(platform: string): string | null {
    const normalized = platform.toLowerCase();
    if (normalized.includes('linux') && normalized.includes('x86_64')) {
      return 'codex-x86_64-unknown-linux-musl';
    }
    if (normalized.includes('linux') && normalized.includes('aarch64')) {
      return 'codex-aarch64-unknown-linux-musl';
    }
    return null;
  }
}
