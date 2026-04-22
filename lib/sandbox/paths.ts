import path from 'node:path';

import { getSandboxWorkspaceBasePath } from './config';
import type {
  SandboxDurableProjectVersion,
  SandboxHistoricalPreviewWorkspace,
  SandboxRuntimeWorkspace,
  SandboxWorkspace,
} from './types';

const posixPath = path.posix;

function normalizeIdentifierSegment(value: string | number, label: string): string {
  const normalized = String(value).trim().replace(/[^a-zA-Z0-9._-]+/g, '-');

  if (!normalized || normalized === '.' || normalized === '..') {
    throw new Error(`Invalid sandbox ${label}.`);
  }

  return normalized;
}

export function normalizeSandboxRelativePath(filePath: string): string {
  const trimmed = filePath.trim().replace(/\\+/g, '/');

  if (!trimmed) {
    throw new Error('Sandbox file path cannot be empty.');
  }

  const normalized = posixPath.normalize(trimmed);
  const withoutLeadingSlash = normalized.replace(/^\/+/, '');

  if (
    !withoutLeadingSlash
    || withoutLeadingSlash === '.'
    || withoutLeadingSlash.startsWith('../')
    || withoutLeadingSlash.includes('/../')
  ) {
    throw new Error(`Sandbox file path must stay within the workspace root: ${filePath}`);
  }

  return withoutLeadingSlash;
}

export function getDurableProjectVersionPrefix(project: SandboxDurableProjectVersion): string {
  const projectId = normalizeIdentifierSegment(project.projectId, 'project id');
  const version = normalizeIdentifierSegment(project.projectVersion, 'project version');
  return `projects/${projectId}/v${version}`;
}

export function isSandboxHistoricalPreviewWorkspace(workspace: SandboxRuntimeWorkspace): workspace is SandboxHistoricalPreviewWorkspace {
  return 'projectVersion' in workspace;
}

export function getSandboxLiveWorkspaceRoot(workspace: Pick<SandboxWorkspace, 'projectId' | 'sessionId'>): string {
  const projectId = normalizeIdentifierSegment(workspace.projectId, 'project id');
  const sessionId = normalizeIdentifierSegment(workspace.sessionId, 'session id');

  return posixPath.join(
    getSandboxWorkspaceBasePath(),
    'projects',
    projectId,
    'sessions',
    sessionId,
    'live-workspace',
  );
}

export function getSandboxHistoricalPreviewRoot(workspace: SandboxHistoricalPreviewWorkspace): string {
  const projectId = normalizeIdentifierSegment(workspace.projectId, 'project id');
  const sessionId = normalizeIdentifierSegment(workspace.sessionId, 'session id');
  const version = normalizeIdentifierSegment(workspace.projectVersion, 'project version');

  return posixPath.join(
    getSandboxWorkspaceBasePath(),
    'projects',
    projectId,
    'sessions',
    sessionId,
    'history-preview',
    `v${version}`,
  );
}

export function getSandboxRuntimeRoot(workspace: SandboxRuntimeWorkspace): string {
  return isSandboxHistoricalPreviewWorkspace(workspace)
    ? getSandboxHistoricalPreviewRoot(workspace)
    : getSandboxLiveWorkspaceRoot(workspace);
}

export function getSandboxWorkspaceRoot(workspace: SandboxWorkspace): string {
  return getSandboxLiveWorkspaceRoot(workspace);
}

export function getSandboxSessionRoot(workspace: Pick<SandboxWorkspace, 'projectId' | 'sessionId'>): string {
  const projectId = normalizeIdentifierSegment(workspace.projectId, 'project id');
  const sessionId = normalizeIdentifierSegment(workspace.sessionId, 'session id');

  return posixPath.join(
    getSandboxWorkspaceBasePath(),
    'projects',
    projectId,
    'sessions',
    sessionId,
  );
}

export function getSandboxWorkspaceFilePath(workspace: SandboxRuntimeWorkspace, filePath: string): string {
  return posixPath.join(getSandboxRuntimeRoot(workspace), normalizeSandboxRelativePath(filePath));
}

export function getSandboxWorkspaceDirectoryPath(workspace: SandboxRuntimeWorkspace, directory = '.'): string {
  if (directory === '.' || directory.trim() === '') {
    return getSandboxRuntimeRoot(workspace);
  }

  return posixPath.join(getSandboxRuntimeRoot(workspace), normalizeSandboxRelativePath(directory));
}

export function getSandboxWorkspaceParentDirectoryPath(workspace: SandboxRuntimeWorkspace, filePath: string): string {
  const parentDirectory = posixPath.dirname(normalizeSandboxRelativePath(filePath));

  if (parentDirectory === '.' || parentDirectory === '') {
    return getSandboxRuntimeRoot(workspace);
  }

  return getSandboxWorkspaceDirectoryPath(workspace, parentDirectory);
}

export function isSandboxPathWithinWorkspace(workspace: SandboxRuntimeWorkspace, candidatePath: string): boolean {
  const root = getSandboxRuntimeRoot(workspace);
  const resolved = posixPath.normalize(candidatePath.replace(/\\+/g, '/'));
  return resolved === root || resolved.startsWith(`${root}/`);
}
