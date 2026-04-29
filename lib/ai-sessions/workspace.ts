import { createHash } from 'node:crypto';
import path from 'node:path';

import { listFiles, readFile, writeFile } from '@/lib/storage';
import { getSandboxProvider, getSandboxRuntimeRoot, getSandboxWorkspaceFilePath, normalizeSandboxRelativePath } from '@/lib/sandbox';
import type { SandboxProvider, SandboxRuntimeWorkspace, SandboxWorkspace, SandboxWorkspaceFile } from '@/lib/sandbox';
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

interface DurableSourceFile {
  path: string;
  content: string;
}

interface WorkspaceSourceFile {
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

function quoteForShell(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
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
    '- historicalPreviewRule: history preview must continue reading durable committed project versions only; selecting an older version never moves the durable head.',
    '- liveWorkspaceRule: Box workspace may be previewed live outside durable history, but workspace state remains mutable and non-authoritative until explicit apply succeeds.',
    '- durableAuthority: durable project versions remain authoritative and append-only.',
    '- applyFreshnessRule: apply is only allowed from the latest completed turn while the session still points at that same workspace version.',
    '- applySnapshotRule: explicit apply creates a NEW durable version from the promotable workspace source snapshot; it never mutates an older durable version in place.',
    '- applyPathScope: source files under the workspace are promotable unless they are contract scaffolding, non-source files, or denylisted runtime/build artifacts.',
    '- denylistedRuntimeArtifacts: node_modules, dist, build, .next, caches, coverage, .codex-turns, .codex-daemon.*, .playmimi-preview, .playmimi-turn-records, and similar runtime scratch files are ignored and never stored durably.',
    '- supportedApplyOperations: create, modify, and delete source files by materializing a fresh durable snapshot from workspace source.',
    '- renameNote: rename is still represented as delete old path + create new path within that new durable snapshot.',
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
    historicalPreviewRule: 'durable-history-reads-committed-project-versions-only',
    liveWorkspaceRule: 'box-workspace-preview-may-read-live-workspace-without-moving-durable-history',
    durableAuthority: 'durable-project-versions',
    applyFreshnessRule: 'latest-completed-turn-and-current-workspace-version-only',
    applySnapshotRule: 'explicit-apply-creates-new-durable-version-from-workspace-source-snapshot',
    promotablePathScope: 'workspace-source-files-minus-runtime-artifacts',
    supportedApplyOperations: ['modify', 'delete', 'create'],
    unsupportedApplyOperations: [],
    denylistedRuntimeArtifacts: [
      'node_modules',
      '.git',
      'dist',
      'build',
      '.next',
      '.cache',
      '.turbo',
      'coverage',
      '.codex-turns',
      '.codex-daemon.*',
      '.playmimi-preview',
      '.playmimi-turn-records',
    ],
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
  '.vite',
  '.output',
  '.vercel',
  '.nyc_output',
  'coverage',
  '.codex-turns',
  '.playmimi-preview',
  '.playmimi-turn-records',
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
  '.eslintcache',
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

async function listWorkspaceFilePaths(
  workspace: SandboxRuntimeWorkspace,
  sandboxProvider: SandboxProvider = getSandboxProvider(),
): Promise<string[]> {
  const workspaceRoot = getSandboxRuntimeRoot(workspace);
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

async function readDurableSourceFiles(projectId: string, durableProjectVersion: number): Promise<DurableSourceFile[]> {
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
    } satisfies DurableSourceFile;
  }));
}

async function readPromotableWorkspaceSourceFiles(
  workspace: SandboxWorkspace,
  sandboxProvider: SandboxProvider = getSandboxProvider(),
): Promise<WorkspaceSourceFile[]> {
  const workspacePaths = await listWorkspaceFilePaths(workspace, sandboxProvider);
  const sourcePaths = workspacePaths.filter((workspacePath) => !WORKSPACE_CONTRACT_PATHS.has(workspacePath) && isEditableWorkspacePath(workspacePath));

  return Promise.all(sourcePaths.map(async (workspacePath) => ({
    path: workspacePath,
    content: await sandboxProvider.readFile(workspace, workspacePath),
  })));
}

async function removePromotableWorkspaceFiles(
  workspace: SandboxRuntimeWorkspace,
  filePaths: string[],
  sandboxProvider: SandboxProvider = getSandboxProvider(),
): Promise<void> {
  if (filePaths.length === 0) {
    return;
  }

  const absolutePaths = sortPaths(filePaths).map(filePath => getSandboxWorkspaceFilePath(workspace, filePath));
  const result = await sandboxProvider.execCommand(workspace, {
    command: 'sh',
    args: ['-lc', `rm -f -- ${absolutePaths.map(quoteForShell).join(' ')}`],
  });

  if (result.status !== 'completed' || (result.exitCode ?? 0) !== 0) {
    throw new Error(`Failed to reset workspace source files: ${result.output}`);
  }
}

export async function materializeDurableProjectWorkspace(input: {
  projectId: string;
  durableProjectVersion: number;
  workspace: SandboxRuntimeWorkspace;
  sandboxProvider?: SandboxProvider;
}): Promise<{ editablePaths: string[]; workspaceRoot: string }> {
  const sandboxProvider = input.sandboxProvider ?? getSandboxProvider();
  const durableFiles = await readDurableSourceFiles(input.projectId, input.durableProjectVersion);
  const editablePaths = durableFiles.map(file => file.path);
  const workspaceRoot = getSandboxRuntimeRoot(input.workspace);
  const existingWorkspacePaths = await listWorkspaceFilePaths(input.workspace, sandboxProvider);
  const existingPromotablePaths = existingWorkspacePaths.filter((workspacePath) => (
    WORKSPACE_CONTRACT_PATHS.has(workspacePath) || isEditableWorkspacePath(workspacePath)
  ));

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

  await removePromotableWorkspaceFiles(input.workspace, existingPromotablePaths, sandboxProvider);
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
  sandboxProvider?: SandboxProvider;
}): Promise<WorkspaceDiffSummary> {
  const sandboxProvider = input.sandboxProvider ?? getSandboxProvider();
  const durableFiles = await readDurableSourceFiles(input.projectId, input.durableProjectVersion);
  const workspaceFiles = await readPromotableWorkspaceSourceFiles(input.workspace, sandboxProvider);
  const durableByPath = new Map(durableFiles.map((file) => [file.path, file]));
  const workspaceByPath = new Map(workspaceFiles.map((file) => [file.path, file]));
  const allPaths = sortPaths([...durableByPath.keys(), ...workspaceByPath.keys()]);
  const entries: WorkspaceDiffEntry[] = [];

  for (const filePath of allPaths) {
    const durableFile = durableByPath.get(filePath) ?? null;
    const workspaceFile = workspaceByPath.get(filePath) ?? null;
    const durableContent = durableFile?.content ?? null;
    const workspaceContent = workspaceFile?.content ?? null;
    const durableHash = durableContent === null ? null : createContentHash(durableContent);
    const workspaceHash = workspaceContent === null ? null : createContentHash(workspaceContent);
    const status: WorkspaceDiffEntry['status'] = durableContent === null
      ? 'added'
      : workspaceContent === null
      ? 'deleted'
      : workspaceContent === durableContent
        ? 'unchanged'
        : 'modified';

    entries.push({
      path: filePath,
      status,
      durableHash,
      workspaceHash,
      durableSize: durableContent === null ? 0 : Buffer.byteLength(durableContent, 'utf8'),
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
    addedPathCount: changedEntries.filter(entry => entry.status === 'added').length,
  };
}

export async function summarizeWorkspaceApplyBoundary(input: {
  projectId: string;
  durableProjectVersion: number;
  workspace: SandboxWorkspace;
  sandboxProvider?: SandboxProvider;
}): Promise<WorkspaceApplyBoundarySummary> {
  const sandboxProvider = input.sandboxProvider ?? getSandboxProvider();
  const durableFiles = await readDurableSourceFiles(input.projectId, input.durableProjectVersion);
  const editablePaths = durableFiles.map(file => file.path);
  const workspacePaths = await listWorkspaceFilePaths(input.workspace, sandboxProvider);

  const unsupportedPaths = workspacePaths.filter((filePath) => {
    if (WORKSPACE_CONTRACT_PATHS.has(filePath)) return false;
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
  targetProjectVersion: number;
  workspace: SandboxWorkspace;
  diff: WorkspaceDiffSummary;
  sandboxProvider?: SandboxProvider;
}): Promise<void> {
  if (input.diff.changedPathCount === 0) {
    return;
  }

  const existingTargetFiles = await listFiles(input.projectId, input.targetProjectVersion);
  if (existingTargetFiles.length > 0) {
    throw new Error(`Durable project version ${input.targetProjectVersion} already exists; refusing to overwrite an existing durable snapshot.`);
  }

  const workspaceFiles = await readPromotableWorkspaceSourceFiles(input.workspace, input.sandboxProvider ?? getSandboxProvider());
  await Promise.all(workspaceFiles.map((workspaceFile) => writeFile(
    input.projectId,
    input.targetProjectVersion,
    workspaceFile.path,
    workspaceFile.content,
  )));
}
