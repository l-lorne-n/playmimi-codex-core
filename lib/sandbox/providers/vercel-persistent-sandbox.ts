import { Sandbox } from '@vercel/sandbox';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

import {
  getCodexAppServerArgs,
  getCodexAppServerCommand,
  getCodexRuntimeBinaryName,
  getCodexRuntimeInstallDir,
  getCodexRuntimeReleaseTag,
  getCodexRuntimeSkillsDir,
  getAgentRunnerName,
  getOpenCodeRuntimeConfigFile,
  getOpenCodeRuntimeSkillsDir,
  getSandboxConfigSnapshot,
  getSandboxReadiness,
  getVercelSandboxAccessTokenAuth,
  getVercelSandboxName,
  getVercelSandboxPorts,
  getVercelSandboxRuntime,
  getVercelSandboxTimeoutMs,
  getVercelSandboxVcpus,
} from '../config';
import {
  getSandboxRuntimeRoot,
  getSandboxWorkspaceDirectoryPath,
  getSandboxWorkspaceFilePath,
  getSandboxWorkspaceParentDirectoryPath,
  isSandboxPathWithinWorkspace,
} from '../paths';
import {
  PLAYMIMI_CODEX_SYNC_STATE_FILE,
  buildOpenCodeSkillPackage,
  buildDesiredSyncState,
  type EnsurePlaymimiSkillSyncResult,
  type PlaymimiSkillSyncState,
} from '@/lib/agent/skill-sync';
import {
  PLAYMIMI_SKILLS_MANIFEST_FILE,
  getPlaymimiSkillsPackage,
} from '@/lib/agent/skill';
import type {
  SandboxCodexAppServerConfig,
  SandboxCodexRuntimeState,
  SandboxCommandResult,
  SandboxExecCommand,
  SandboxPreviewUrl,
  SandboxProvider,
  SandboxProviderFileEntry,
  SandboxRuntimeWorkspace,
  SandboxWorkspaceFile,
  SandboxWorkingCopyBinding,
} from '../types';

type VercelSandboxHandle = Awaited<ReturnType<typeof Sandbox.create>>;

type VercelCommandLike = Awaited<ReturnType<VercelSandboxHandle['runCommand']>>;

type ErrorWithCause = Error & { cause?: unknown };

type ExistingSkillState = Partial<PlaymimiSkillSyncState> | null;

export class VercelSandboxExecError extends Error {
  constructor(
    message: string,
    readonly code: 'vercel_sandbox_exec_failed' | 'vercel_sandbox_exec_timeout',
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'VercelSandboxExecError';
  }
}

function quoteShellPath(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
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

  return String(error ?? 'Unknown Vercel Sandbox error');
}

function classifyExecError(error: unknown): VercelSandboxExecError {
  const details = getErrorDetails(error);
  const lowered = details.toLowerCase();

  if (
    lowered.includes('timed out')
    || lowered.includes('timeout')
    || lowered.includes('etimedout')
    || lowered.includes('abort')
  ) {
    return new VercelSandboxExecError('Vercel Sandbox command timed out.', 'vercel_sandbox_exec_timeout', { cause: error });
  }

  return new VercelSandboxExecError(`Vercel Sandbox command failed: ${details}`, 'vercel_sandbox_exec_failed', { cause: error });
}

async function commandOutput(command: VercelCommandLike): Promise<string> {
  if ('output' in command && typeof command.output === 'function') {
    return command.output('both');
  }

  if ('stdout' in command && typeof command.stdout === 'function') {
    const [stdout, stderr] = await Promise.all([
      command.stdout().catch(() => ''),
      'stderr' in command && typeof command.stderr === 'function' ? command.stderr().catch(() => '') : Promise.resolve(''),
    ]);
    return `${stdout}${stderr}`;
  }

  return '';
}

function normalizeCommandResult(command: VercelCommandLike, output: string): SandboxCommandResult {
  if (!('exitCode' in command) || command.exitCode === null) {
    return {
      output,
      status: 'running',
      exitCode: null,
    };
  }

  return {
    output,
    status: command.exitCode === 0 ? 'completed' : 'failed',
    exitCode: command.exitCode,
  };
}

function parseFindLine(line: string): SandboxProviderFileEntry | null {
  const [entryPath, type, size, modifiedAtRaw] = line.split('\t');
  if (!entryPath || !type) {
    return null;
  }

  return {
    path: entryPath,
    type: type === 'd' ? 'directory' : 'file',
    size: Number.parseInt(size || '0', 10) || 0,
    modifiedAt: modifiedAtRaw ? new Date(Number.parseFloat(modifiedAtRaw) * 1000).toISOString() : undefined,
  };
}

function isSkillStateCurrent(state: ExistingSkillState, desiredState: ReturnType<typeof buildDesiredSyncState>): boolean {
  return Boolean(
    state
    && state.packageVersion === desiredState.packageVersion
    && state.manifestHash === desiredState.manifestHash
    && state.packageHash === desiredState.packageHash,
  );
}

function buildOpenCodeConfigContent(): string {
  return JSON.stringify({
    permission: {
      skill: {
        '*': 'allow',
      },
    },
  }, null, 2) + '\n';
}

export class VercelPersistentSandboxProvider implements SandboxProvider {
  readonly name = 'vercel-sandbox' as const;

  private cachedSandbox: Promise<VercelSandboxHandle> | null = null;
  private runtimeStatePromise: Promise<SandboxCodexRuntimeState> | null = null;
  private runtimeSkillSyncPromise: Promise<EnsurePlaymimiSkillSyncResult> | null = null;
  private resolvedRuntimeBinaryPath: string | null = null;

  constructor(private readonly sandboxName = getVercelSandboxName()) {}

  getReadiness() {
    return {
      ...getSandboxReadiness(),
      vercelSandboxName: this.sandboxName,
    };
  }

  getConfigSnapshot() {
    return {
      ...getSandboxConfigSnapshot(),
      vercelSandboxName: this.sandboxName,
    };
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

  async connect(): Promise<VercelSandboxHandle> {
    const name = this.sandboxName;
    const auth = getVercelSandboxAccessTokenAuth() ?? {};

    try {
      return await Sandbox.get({ name, ...auth }) as VercelSandboxHandle;
    } catch {
      return Sandbox.create({
        name,
        persistent: true,
        snapshotExpiration: 7 * 24 * 60 * 60 * 1000,
        timeout: getVercelSandboxTimeoutMs(),
        runtime: getVercelSandboxRuntime(),
        resources: { vcpus: getVercelSandboxVcpus() },
        ports: getVercelSandboxPorts(),
        tags: {
          app: 'playmimi',
          provider: 'vercel-sandbox',
        },
        ...auth,
      }) as Promise<VercelSandboxHandle>;
    }
  }

  async getSandboxHandle(): Promise<VercelSandboxHandle> {
    if (!this.cachedSandbox) {
      this.cachedSandbox = this.connect().catch((error) => {
        this.cachedSandbox = null;
        throw error;
      });
    }

    return this.cachedSandbox;
  }

  async materializeWorkspace(binding: SandboxWorkingCopyBinding, files: SandboxWorkspaceFile[]): Promise<void> {
    const workspaceRoot = getSandboxRuntimeRoot(binding.workspace);
    const sandbox = await this.getSandboxHandle();

    await this.ensureDirectories([
      workspaceRoot,
      ...files.map(file => getSandboxWorkspaceParentDirectoryPath(binding.workspace, file.path)),
    ]);

    await sandbox.writeFiles(files.map((file) => ({
      path: getSandboxWorkspaceFilePath(binding.workspace, file.path),
      content: file.content,
    })));
  }

  async writeFile(workspace: SandboxRuntimeWorkspace, filePath: string, content: string): Promise<void> {
    const sandbox = await this.getSandboxHandle();
    await this.ensureDirectories([getSandboxWorkspaceParentDirectoryPath(workspace, filePath)]);
    await sandbox.writeFiles([{
      path: getSandboxWorkspaceFilePath(workspace, filePath),
      content,
    }]);
  }

  async readFile(workspace: SandboxRuntimeWorkspace, filePath: string): Promise<string> {
    const sandbox = await this.getSandboxHandle();
    const buffer = await sandbox.readFileToBuffer({ path: getSandboxWorkspaceFilePath(workspace, filePath) });
    if (!buffer) {
      throw new Error(`Vercel Sandbox file not found: ${filePath}`);
    }

    return buffer.toString('utf8');
  }

  async listFiles(workspace: SandboxRuntimeWorkspace, directory = '.'): Promise<SandboxProviderFileEntry[]> {
    const targetPath = getSandboxWorkspaceDirectoryPath(workspace, directory);
    const result = await this.execRawCommand(
      `if [ -d ${quoteShellPath(targetPath)} ]; then find ${quoteShellPath(targetPath)} -maxdepth 1 -mindepth 1 -printf '%p\t%y\t%s\t%T@\\n'; fi`,
    );

    if (result.status !== 'completed') {
      return [];
    }

    return result.output
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter(Boolean)
      .map(parseFindLine)
      .filter((entry): entry is SandboxProviderFileEntry => Boolean(entry))
      .sort((left, right) => {
        if (left.type !== right.type) {
          return left.type === 'directory' ? -1 : 1;
        }
        return left.path.localeCompare(right.path);
      });
  }

  async execCommand(workspace: SandboxRuntimeWorkspace, command: SandboxExecCommand): Promise<SandboxCommandResult> {
    const cwd = command.cwd
      ? command.cwd.startsWith('/')
        ? path.posix.normalize(command.cwd)
        : getSandboxWorkspaceDirectoryPath(workspace, command.cwd)
      : getSandboxRuntimeRoot(workspace);

    if (!isSandboxPathWithinWorkspace(workspace, cwd)) {
      throw new Error(`Sandbox command cwd escapes workspace root: ${cwd}`);
    }

    if (!command.command.trim()) {
      throw new Error('Sandbox command cannot be empty.');
    }

    const sandbox = await this.getSandboxHandle();
    let run: VercelCommandLike;

    try {
      run = await sandbox.runCommand({
        cmd: command.command,
        args: command.args ?? [],
        cwd,
        ...(command.detached ? { detached: true } : {}),
        ...(command.env ? { env: command.env } : {}),
      });
    } catch (error) {
      throw classifyExecError(error);
    }

    if (command.detached) {
      return {
        output: '',
        status: 'detached',
        exitCode: null,
      };
    }

    return normalizeCommandResult(run, await commandOutput(run));
  }

  async getPreviewUrl(port: number): Promise<SandboxPreviewUrl> {
    if (!Number.isInteger(port) || port <= 0) {
      throw new Error(`Invalid preview port: ${port}`);
    }

    const sandbox = await this.getSandboxHandle();

    try {
      return {
        port,
        url: sandbox.domain(port),
        token: null,
        username: null,
        password: null,
      };
    } catch (error) {
      throw new Error(
        `Vercel Sandbox port ${port} is not exposed. Configure VERCEL_SANDBOX_PORTS with up to four ports before creating the sandbox.`,
        { cause: error },
      );
    }
  }

  private async ensureDirectories(directories: string[]): Promise<void> {
    const uniqueDirectories = [...new Set(directories.filter(Boolean))];
    if (uniqueDirectories.length === 0) {
      return;
    }

    const result = await this.execRawCommand(`mkdir -p ${uniqueDirectories.map(quoteShellPath).join(' ')}`);
    if (result.status !== 'completed') {
      throw new Error(result.output || 'Failed to create directories in Vercel Sandbox.');
    }
  }

  private async execRawCommand(command: string): Promise<SandboxCommandResult> {
    const sandbox = await this.getSandboxHandle();
    let run: VercelCommandLike;

    try {
      run = await sandbox.runCommand({
        cmd: 'sh',
        args: ['-lc', command],
      });
    } catch (error) {
      throw classifyExecError(error);
    }

    return normalizeCommandResult(run, await commandOutput(run));
  }

  private computeSha256(value: string | Buffer): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private async sandboxPathExists(targetPath: string): Promise<boolean> {
    const result = await this.execRawCommand(`test -e ${quoteShellPath(targetPath)}`).catch(() => null);
    return result?.status === 'completed';
  }

  private async readSandboxJsonFile<T>(filePath: string): Promise<T | null> {
    const sandbox = await this.getSandboxHandle();

    try {
      const buffer = await sandbox.readFileToBuffer({ path: filePath });
      if (!buffer) {
        return null;
      }

      return JSON.parse(buffer.toString('utf8')) as T;
    } catch {
      return null;
    }
  }

  private async ensurePlaymimiSkillsImpl(): Promise<EnsurePlaymimiSkillSyncResult> {
    const skillPackage = await getPlaymimiSkillsPackage();
    const isOpenCodeRunner = getAgentRunnerName() === 'opencode-cli';
    const targetDir = isOpenCodeRunner ? getOpenCodeRuntimeSkillsDir() : getCodexRuntimeSkillsDir();
    const openCodeSkillPackage = isOpenCodeRunner ? await buildOpenCodeSkillPackage(skillPackage) : null;
    const desiredState = openCodeSkillPackage
      ? {
          packageName: skillPackage.manifest.packageName,
          packageVersion: skillPackage.manifest.packageVersion,
          manifestHash: openCodeSkillPackage.manifestHash,
          packageHash: openCodeSkillPackage.packageHash,
          syncedAt: new Date(0).toISOString(),
          targetDir,
        } satisfies PlaymimiSkillSyncState
      : buildDesiredSyncState(skillPackage, targetDir);
    const stateFile = path.posix.join(targetDir, PLAYMIMI_CODEX_SYNC_STATE_FILE);
    const currentState = await this.readSandboxJsonFile<ExistingSkillState>(stateFile);
    const openCodeConfigFile = isOpenCodeRunner ? getOpenCodeRuntimeConfigFile() : null;
    const hasOpenCodeConfig = openCodeConfigFile ? await this.sandboxPathExists(openCodeConfigFile) : true;

    if (isSkillStateCurrent(currentState, desiredState) && hasOpenCodeConfig) {
      return {
        targetDir,
        synced: false,
        reason: 'up-to-date',
        packageVersion: desiredState.packageVersion,
        manifestHash: desiredState.manifestHash,
        packageHash: desiredState.packageHash,
        fileCount: openCodeSkillPackage?.files.length ?? skillPackage.files.length,
        stateFile,
      };
    }

    const reset = await this.execRawCommand(`rm -rf ${quoteShellPath(targetDir)} && mkdir -p ${quoteShellPath(targetDir)}`);
    if (reset.status !== 'completed') {
      throw new Error(reset.output || `Failed to prepare Codex skills directory in Vercel Sandbox: ${targetDir}`);
    }

    const sandbox = await this.getSandboxHandle();
    const files = openCodeSkillPackage
      ? openCodeSkillPackage.files.map((file) => ({
          path: path.posix.join(targetDir, file.relativePath),
          content: file.content,
        }))
      : await Promise.all(skillPackage.files.map(async (file) => ({
          path: path.posix.join(targetDir, file.relativePath),
          content: await fs.readFile(file.absolutePath, 'utf8'),
        })));

    await sandbox.writeFiles([
      ...files,
      {
        path: path.posix.join(targetDir, PLAYMIMI_SKILLS_MANIFEST_FILE),
        content: JSON.stringify(skillPackage.manifest, null, 2) + '\n',
      },
      {
        path: stateFile,
        content: JSON.stringify({
          ...desiredState,
          syncedAt: new Date().toISOString(),
        } satisfies PlaymimiSkillSyncState, null, 2) + '\n',
      },
      ...(openCodeConfigFile ? [{
        path: openCodeConfigFile,
        content: buildOpenCodeConfigContent(),
      }] : []),
    ]);

    return {
      targetDir,
      synced: true,
      reason: currentState ? 'hash-mismatch' : 'missing-state',
      packageVersion: skillPackage.manifest.packageVersion,
      manifestHash: desiredState.manifestHash,
      packageHash: desiredState.packageHash,
      fileCount: openCodeSkillPackage?.files.length ?? skillPackage.files.length,
      stateFile,
    };
  }

  private async ensureCodexRuntimeImpl(): Promise<SandboxCodexRuntimeState> {
    const installDir = getCodexRuntimeInstallDir();
    const releaseTag = getCodexRuntimeReleaseTag();

    const existingPathCheck = await this.execRawCommand('if command -v codex >/dev/null 2>&1; then codex --version; else exit 42; fi').catch(() => null);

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

    const platformProbe = await this.execRawCommand('uname -s && uname -m');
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
        reason: `Unsupported Vercel Sandbox platform for Codex runtime: ${platform || 'unknown'}`,
        platform: platform || null,
        assetName: null,
      };
    }

    if (await this.sandboxPathExists(binaryPath)) {
      const existingInstalledBinary = await this.execRawCommand(`${quoteShellPath(binaryPath)} --version`).catch(() => null);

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
    }

    if (!releaseTag) {
      return {
        ready: false,
        binaryPath: null,
        installedNow: false,
        version: null,
        reason: 'Codex runtime is not available on PATH and CODEX_RUNTIME_RELEASE_TAG is not configured for Vercel Sandbox provisioning.',
        platform: platform || null,
        assetName,
      };
    }

    const assetUrl = `https://github.com/openai/codex/releases/download/${releaseTag}/${assetName}`;
    const install = await this.execRawCommand([
      `rm -rf ${quoteShellPath(`${installDir}/bin`)}`,
      `mkdir -p ${quoteShellPath(`${installDir}/bin`)}`,
      `curl -fsSL ${quoteShellPath(assetUrl)} -o ${quoteShellPath(`${installDir}/codex.tar.gz`)}`,
      `tar -xzf ${quoteShellPath(`${installDir}/codex.tar.gz`)} -C ${quoteShellPath(`${installDir}/bin`)}`,
      `chmod +x ${quoteShellPath(binaryPath)}`,
      `${quoteShellPath(binaryPath)} --version`,
    ].join(' && '));

    if (install.status !== 'completed') {
      const lowered = install.output.toLowerCase();
      const reason = lowered.includes('exec format error')
        ? 'Codex runtime binary format does not match the Vercel Sandbox platform.'
        : lowered.includes('glibc_') || lowered.includes('version `glibc')
          ? 'Codex runtime binary requires a newer glibc than the sandbox provides; use the musl build.'
          : install.output || 'Failed to provision Codex runtime in Vercel Sandbox.';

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

    if (normalized.includes('linux') && (normalized.includes('x86_64') || normalized.includes('amd64'))) {
      return 'codex-x86_64-unknown-linux-musl.tar.gz';
    }

    if (normalized.includes('linux') && (normalized.includes('aarch64') || normalized.includes('arm64'))) {
      return 'codex-aarch64-unknown-linux-musl.tar.gz';
    }

    return null;
  }

  private selectCodexBinaryName(platform: string): string | null {
    const normalized = platform.toLowerCase();

    if (normalized.includes('linux') && (normalized.includes('x86_64') || normalized.includes('amd64'))) {
      return 'codex-x86_64-unknown-linux-musl';
    }

    if (normalized.includes('linux') && (normalized.includes('aarch64') || normalized.includes('arm64'))) {
      return 'codex-aarch64-unknown-linux-musl';
    }

    return null;
  }
}
