import { createHash } from 'node:crypto';
import path from 'node:path';

import { deleteFile, listFiles, readFile, writeFile, copyVersion } from '@/lib/storage';
import { getSandboxProvider, getSandboxWorkspaceRoot, normalizeSandboxRelativePath } from '@/lib/sandbox';
import type { SandboxWorkspace, SandboxWorkspaceFile } from '@/lib/sandbox';
import type { WorkspaceDiffEntry, WorkspaceDiffSummary } from '@/lib/ai-sessions/types';

const WORKSPACE_CONTRACT_MARKDOWN_PATH = 'WORKSPACE_CONTRACT.md';
const WORKSPACE_CONTRACT_JSON_PATH = '.playmimi-workspace.json';
const WORKSPACE_CONTRACT_PATHS = new Set([WORKSPACE_CONTRACT_MARKDOWN_PATH, WORKSPACE_CONTRACT_JSON_PATH]);
const EDITABLE_TEXT_EXTENSIONS = new Set([
  '.css',
  '.html',
  '.js',
  '.json',
  '.jsx',
  '.md',
  '.mjs',
  '.svg',
  '.ts',
  '.tsx',
  '.txt',
  '.xml',
  '.yaml',
  '.yml',
]);

interface DurableWorkspaceFile {
  path: string;
  content: string;
}

export interface WorkspaceApplyBoundarySummary {
  editablePaths: string[];
  unsupportedPaths: string[];
}

function createContentHash(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function sortPaths(paths: Iterable<string>): string[] {
  return [...new Set([...paths].map(path => normalizeSandboxRelativePath(path)))].sort((left, right) => left.localeCompare(right));
}

function isEditableWorkspacePath(filePath: string): boolean {
  const normalizedPath = normalizeSandboxRelativePath(filePath);
  const extension = path.posix.extname(normalizedPath).toLowerCase();
  return EDITABLE_TEXT_EXTENSIONS.has(extension);
}

function buildWorkspaceContractMarkdown(input: {
  projectId: string;
  durableProjectVersion: number;
  workspaceRoot: string;
  editablePaths: string[];
}): string {
  return [
    '# Playmimi Workspace Contract',
    '',
    `- projectId: ${input.projectId}`,
    `- durableProjectVersion: ${input.durableProjectVersion}`,
    `- workspaceRoot: ${input.workspaceRoot}`,
    '- previewRule: preview must continue reading the last committed durable project version until explicit apply succeeds.',
    '- durableAuthority: Box workspace is mutable only; durable project versions remain authoritative and append-only.',
    '- applyFreshnessRule: apply is only allowed from the latest completed turn while the session still points at that same workspace version.',
    '- applyPathScope: only the paths below may be promoted back into durable project storage during apply.',
    '- unsupportedApplyOperations: creating new files or renaming paths is not promotable in phase-1 parity; apply rejects those workspace states instead of guessing intent.',
    '',
    ...input.editablePaths.map(path => `  - ${path}`),
  ].join('\n');
}

function buildWorkspaceContractJson(input: {
  projectId: string;
  durableProjectVersion: number;
  workspaceRoot: string;
  editablePaths: string[];
}): string {
  return JSON.stringify({
    projectId: input.projectId,
    durableProjectVersion: input.durableProjectVersion,
    workspaceRoot: input.workspaceRoot,
    previewRule: 'durable-project-version-only-until-apply-succeeds',
    durableAuthority: 'durable-project-versions',
    applyFreshnessRule: 'latest-completed-turn-and-current-workspace-version-only',
    promotablePathScope: 'durable-editable-paths-only',
    unsupportedApplyOperations: ['create', 'rename'],
    editablePaths: input.editablePaths,
  }, null, 2);
}

function toWorkspaceRelativePath(workspaceRoot: string, filePath: string): string {
  const normalizedPath = filePath.trim().replace(/\\+/g, '/');
  const relativePath = normalizedPath === workspaceRoot
    ? '.'
    : normalizedPath.startsWith(`${workspaceRoot}/`)
      ? normalizedPath.slice(workspaceRoot.length + 1)
      : normalizedPath;

  return normalizeSandboxRelativePath(relativePath);
}

async function listWorkspaceFilePaths(workspace: SandboxWorkspace): Promise<string[]> {
  const sandboxProvider = getSandboxProvider();
  const workspaceRoot = getSandboxWorkspaceRoot(workspace);
  const filePaths = new Set<string>();
  const pendingDirectories = ['.'];
  const visitedDirectories = new Set<string>();

  while (pendingDirectories.length > 0) {
    const directory = pendingDirectories.pop() ?? '.';
    if (visitedDirectories.has(directory)) {
      continue;
    }

    visitedDirectories.add(directory);
    const entries = await sandboxProvider.listFiles(workspace, directory);

    for (const entry of entries) {
      const relativePath = toWorkspaceRelativePath(workspaceRoot, entry.path);
      if (entry.type === 'directory') {
        pendingDirectories.push(relativePath);
        continue;
      }

      filePaths.add(relativePath);
    }
  }

  return sortPaths(filePaths);
}

async function readDurableWorkspaceFiles(projectId: string, durableProjectVersion: number): Promise<DurableWorkspaceFile[]> {
  const durableEntries = await listFiles(projectId, durableProjectVersion);
  const editablePaths = sortPaths(durableEntries.map(file => file.path).filter(isEditableWorkspacePath));

  return Promise.all(editablePaths.map(async (path) => {
    const content = await readFile(projectId, durableProjectVersion, path);
    if (content === null) {
      throw new Error(`Durable project file missing during workspace materialization: ${projectId}@${durableProjectVersion}:${path}`);
    }

    return {
      path,
      content,
    } satisfies DurableWorkspaceFile;
  }));
}

export async function materializeDurableProjectWorkspace(input: {
  projectId: string;
  durableProjectVersion: number;
  workspace: SandboxWorkspace;
}): Promise<{ editablePaths: string[]; workspaceRoot: string }> {
  const sandboxProvider = getSandboxProvider();
  const durableFiles = await readDurableWorkspaceFiles(input.projectId, input.durableProjectVersion);
  const editablePaths = durableFiles.map(file => file.path);
  const workspaceRoot = getSandboxWorkspaceRoot(input.workspace);

  const files: SandboxWorkspaceFile[] = [
    ...durableFiles,
    {
      path: WORKSPACE_CONTRACT_MARKDOWN_PATH,
      content: buildWorkspaceContractMarkdown({
        projectId: input.projectId,
        durableProjectVersion: input.durableProjectVersion,
        workspaceRoot,
        editablePaths,
      }),
    },
    {
      path: WORKSPACE_CONTRACT_JSON_PATH,
      content: buildWorkspaceContractJson({
        projectId: input.projectId,
        durableProjectVersion: input.durableProjectVersion,
        workspaceRoot,
        editablePaths,
      }),
    },
  ];

  await sandboxProvider.materializeWorkspace({
    durableProject: {
      projectId: input.projectId,
      projectVersion: input.durableProjectVersion,
    },
    workspace: input.workspace,
  }, files);

  return {
    editablePaths,
    workspaceRoot,
  };
}

export async function computeWorkspaceDiff(input: {
  projectId: string;
  durableProjectVersion: number;
  workspace: SandboxWorkspace;
}): Promise<WorkspaceDiffSummary> {
  const sandboxProvider = getSandboxProvider();
  const durableFiles = await readDurableWorkspaceFiles(input.projectId, input.durableProjectVersion);
  const entries: WorkspaceDiffEntry[] = [];

  for (const durableFile of durableFiles) {
    let workspaceContent: string | null = null;

    try {
      workspaceContent = await sandboxProvider.readFile(input.workspace, durableFile.path);
    } catch {
      workspaceContent = null;
    }

    const durableHash = createContentHash(durableFile.content);
    const workspaceHash = workspaceContent === null ? null : createContentHash(workspaceContent);
    const status = workspaceContent === null
      ? 'deleted'
      : workspaceContent === durableFile.content
        ? 'unchanged'
        : 'modified';

    entries.push({
      path: durableFile.path,
      status,
      durableHash,
      workspaceHash,
      durableSize: Buffer.byteLength(durableFile.content, 'utf8'),
      workspaceSize: workspaceContent === null ? 0 : Buffer.byteLength(workspaceContent, 'utf8'),
    });
  }

  const changedEntries = entries.filter(entry => entry.status !== 'unchanged');

  return {
    editablePaths: durableFiles.map(file => file.path),
    entries,
    changedEntries,
    changedPathCount: changedEntries.length,
    deletedPathCount: changedEntries.filter(entry => entry.status === 'deleted').length,
    modifiedPathCount: changedEntries.filter(entry => entry.status === 'modified').length,
  };
}

export async function summarizeWorkspaceApplyBoundary(input: {
  projectId: string;
  durableProjectVersion: number;
  workspace: SandboxWorkspace;
}): Promise<WorkspaceApplyBoundarySummary> {
  const durableFiles = await readDurableWorkspaceFiles(input.projectId, input.durableProjectVersion);
  const editablePaths = durableFiles.map(file => file.path);
  const allowedPaths = new Set([...editablePaths, ...WORKSPACE_CONTRACT_PATHS]);
  const workspacePaths = await listWorkspaceFilePaths(input.workspace);
  const unsupportedPaths = workspacePaths.filter((filePath) => !allowedPaths.has(filePath));

  return {
    editablePaths,
    unsupportedPaths,
  };
}

export async function promoteWorkspaceDiffToDurableVersion(input: {
  projectId: string;
  durableProjectVersion: number;
  targetProjectVersion: number;
  workspace: SandboxWorkspace;
  diff: WorkspaceDiffSummary;
}): Promise<void> {
  await copyVersion(input.projectId, input.durableProjectVersion, input.targetProjectVersion);

  const sandboxProvider = getSandboxProvider();

  for (const entry of input.diff.changedEntries) {
    if (entry.status === 'deleted') {
      await deleteFile(input.projectId, input.targetProjectVersion, entry.path);
      continue;
    }

    const workspaceContent = await sandboxProvider.readFile(input.workspace, entry.path);
    await writeFile(input.projectId, input.targetProjectVersion, entry.path, workspaceContent);
  }
}
