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
    '- applyPathScope: the paths below plus any NEW editable text files created in the workspace may be promoted back into durable project storage during apply.',
    '- supportedApplyOperations: modify existing durable paths, delete existing durable paths, and create new editable text files. Renaming is not promotable (delete old path + create new path produces the same durable outcome).',
    '- nonPromotablePaths: workspace files with non-editable extensions (e.g. binaries) that do not already exist in the durable set are rejected during apply.',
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
    promotablePathScope: 'durable-editable-paths-plus-new-editable-workspace-files',
    supportedApplyOperations: ['modify', 'delete', 'create'],
    unsupportedApplyOperations: ['rename'],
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

// Directories we NEVER descend into while enumerating workspace files.
// node_modules / dist / .git dominate scan time (tens of thousands of files)
// and are never promoted to durable storage. .codex-turns and .codex-daemon.*
// are daemon-internal scratch areas that must not leak into durable versions.
const WORKSPACE_SCAN_EXCLUDED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.cache',
  '.turbo',
  'coverage',
  '.codex-turns',
]);
const WORKSPACE_SCAN_EXCLUDED_FILE_PREFIXES = ['.codex-daemon.'];

// File-name SUFFIXES we never promote. These are build / compile caches
// produced by tooling (tsc --incremental, vite, esbuild, etc.) that show up
// at the workspace root or next to source files. They must not leak into
// durable versions and must not break the apply boundary check when present.
const WORKSPACE_SCAN_EXCLUDED_FILE_SUFFIXES = [
  '.tsbuildinfo', // TypeScript incremental build cache (e.g. tsconfig.tsbuildinfo)
  '.log',
];

// Exact file names we never promote. Local env / lock-step files that some
// tools write into the workspace root.
const WORKSPACE_SCAN_EXCLUDED_FILE_NAMES = new Set<string>([
  '.DS_Store',
  'Thumbs.db',
]);

function shouldSkipWorkspaceDirectory(relativePath: string): boolean {
  const lastSegment = relativePath.split('/').pop() ?? relativePath;
  return WORKSPACE_SCAN_EXCLUDED_DIRS.has(lastSegment);
}

function shouldSkipWorkspaceFile(relativePath: string): boolean {
  const lastSegment = relativePath.split('/').pop() ?? relativePath;
  if (WORKSPACE_SCAN_EXCLUDED_FILE_NAMES.has(lastSegment)) return true;
  if (WORKSPACE_SCAN_EXCLUDED_FILE_PREFIXES.some((prefix) => lastSegment.startsWith(prefix))) return true;
  if (WORKSPACE_SCAN_EXCLUDED_FILE_SUFFIXES.some((suffix) => lastSegment.endsWith(suffix))) return true;
  return false;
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

      // Always honour the directory exclude-list first, even when the provider
      // omits a type discriminator — some sandbox SDKs (e.g. Upstash Box's
      // is_dir-based shape) historically dropped the type field, which would
      // otherwise leak `node_modules` / `dist` / `.codex-turns` into the file
      // set as fake "files" and break the apply boundary check.
      if (shouldSkipWorkspaceDirectory(relativePath)) {
        continue;
      }

      if (entry.type === 'directory') {
        pendingDirectories.push(relativePath);
        continue;
      }

      if (entry.type === 'file') {
        if (shouldSkipWorkspaceFile(relativePath)) continue;
        filePaths.add(relativePath);
        continue;
      }

      // Type unknown. Heuristic: anything with a recognised editable text
      // extension is a file; otherwise treat it as a directory candidate
      // (descend) so we don't accidentally emit unsupported-path errors for
      // real directories like `src` or `game`.
      if (isEditableWorkspacePath(relativePath)) {
        if (shouldSkipWorkspaceFile(relativePath)) continue;
        filePaths.add(relativePath);
      } else {
        pendingDirectories.push(relativePath);
      }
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
  const durablePathSet = new Set(durableFiles.map(file => file.path));
  const entries: WorkspaceDiffEntry[] = [];

  // 1) Compare every durable file against workspace content: modified / deleted / unchanged.
  for (const durableFile of durableFiles) {
    let workspaceContent: string | null = null;

    try {
      workspaceContent = await sandboxProvider.readFile(input.workspace, durableFile.path);
    } catch {
      workspaceContent = null;
    }

    const durableHash = createContentHash(durableFile.content);
    const workspaceHash = workspaceContent === null ? null : createContentHash(workspaceContent);
    const status: WorkspaceDiffEntry['status'] = workspaceContent === null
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

  // 2) Scan the workspace for files that don't exist in the durable set and mark them 'added'.
  //    Only promote editable text files, and ignore the workspace-contract scaffolding paths
  //    (those are generated on every materialization, not user content).
  const workspacePaths = await listWorkspaceFilePaths(input.workspace);
  for (const workspacePath of workspacePaths) {
    if (durablePathSet.has(workspacePath)) continue;
    if (WORKSPACE_CONTRACT_PATHS.has(workspacePath)) continue;
    if (!isEditableWorkspacePath(workspacePath)) continue;

    let workspaceContent: string;
    try {
      workspaceContent = await sandboxProvider.readFile(input.workspace, workspacePath);
    } catch {
      continue;
    }

    entries.push({
      path: workspacePath,
      status: 'added',
      durableHash: null,
      workspaceHash: createContentHash(workspaceContent),
      durableSize: 0,
      workspaceSize: Buffer.byteLength(workspaceContent, 'utf8'),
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
    addedPathCount: changedEntries.filter(entry => entry.status === 'added').length,
  };
}

export async function summarizeWorkspaceApplyBoundary(input: {
  projectId: string;
  durableProjectVersion: number;
  workspace: SandboxWorkspace;
}): Promise<WorkspaceApplyBoundarySummary> {
  const durableFiles = await readDurableWorkspaceFiles(input.projectId, input.durableProjectVersion);
  const editablePaths = durableFiles.map(file => file.path);
  const durableAllowed = new Set([...editablePaths, ...WORKSPACE_CONTRACT_PATHS]);
  const workspacePaths = await listWorkspaceFilePaths(input.workspace);

  // Phase-1b: new files with an editable text extension ARE supported — apply will
  // create them as new durable paths. Only reject workspace entries that we cannot
  // safely promote (non-editable extensions that also don't exist in durable).
  const unsupportedPaths = workspacePaths.filter((filePath) => {
    if (durableAllowed.has(filePath)) return false;
    if (isEditableWorkspacePath(filePath)) return false;
    return true;
  });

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
