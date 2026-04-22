import type { Box, ExecStreamChunk } from '@upstash/box';
import type { EnsurePlaymimiSkillSyncResult } from '@/lib/agent/skill-sync';

export type SandboxProviderName = 'upstash-box';

export interface SandboxDurableProjectVersion {
  projectId: string;
  projectVersion: number | string;
}

export interface SandboxWorkspace {
  projectId: string;
  sessionId: string;
  workspaceVersion: number | string;
}

export interface SandboxHistoricalPreviewWorkspace {
  projectId: string;
  sessionId: string;
  projectVersion: number | string;
}

export type SandboxRuntimeWorkspace = SandboxWorkspace | SandboxHistoricalPreviewWorkspace;

export interface SandboxWorkingCopyBinding {
  durableProject: SandboxDurableProjectVersion;
  workspace: SandboxRuntimeWorkspace;
}

export interface SandboxWorkspaceFile {
  path: string;
  content: string;
}

export interface SandboxExecCommand {
  command: string;
  args?: string[];
  cwd?: string;
}

export interface SandboxCommandResult {
  output: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'detached';
  exitCode?: number | null;
}

export interface SandboxReadiness {
  provider: SandboxProviderName;
  supported: boolean;
  configured: boolean;
  reason: string | null;
  boxId: string | null;
  boxName: string | null;
}

export interface SandboxConfigSnapshot {
  provider: SandboxProviderName;
  workspaceRoot: string;
  configured: boolean;
  boxId: string | null;
  boxName: string | null;
}

export interface SandboxCodexRuntimeState {
  ready: boolean;
  binaryPath: string | null;
  installedNow: boolean;
  version: string | null;
  reason: string | null;
  platform: string | null;
  assetName: string | null;
}

export interface SandboxCodexAppServerConfig {
  command: string;
  args: string[];
}

export type UpstashBoxHandle = Box;
export type UpstashBoxExecChunk = ExecStreamChunk;

export interface SandboxProviderFileEntry {
  path: string;
  type?: 'file' | 'directory';
  size: number;
  modifiedAt?: string;
}

export interface SandboxPreviewUrl {
  port: number;
  url: string;
  token?: string | null;
  username?: string | null;
  password?: string | null;
}

export interface SandboxProvider {
  readonly name: SandboxProviderName;

  getReadiness(): SandboxReadiness;
  getConfigSnapshot(): SandboxConfigSnapshot;
  ensureCodexRuntime(): Promise<SandboxCodexRuntimeState>;
  ensurePlaymimiSkills(): Promise<EnsurePlaymimiSkillSyncResult>;
  getDefaultCodexAppServerConfig(): SandboxCodexAppServerConfig;
  connect(): Promise<UpstashBoxHandle>;
  getBoxHandle(): Promise<UpstashBoxHandle>;
  materializeWorkspace(binding: SandboxWorkingCopyBinding, files: SandboxWorkspaceFile[]): Promise<void>;
  writeFile(workspace: SandboxRuntimeWorkspace, filePath: string, content: string): Promise<void>;
  readFile(workspace: SandboxRuntimeWorkspace, filePath: string): Promise<string>;
  listFiles(workspace: SandboxRuntimeWorkspace, directory?: string): Promise<SandboxProviderFileEntry[]>;
  execCommand(workspace: SandboxRuntimeWorkspace, command: SandboxExecCommand): Promise<SandboxCommandResult>;
  getPreviewUrl(port: number): Promise<SandboxPreviewUrl>;
}
