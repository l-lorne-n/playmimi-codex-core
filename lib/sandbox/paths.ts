import path from 'node:path';

import { getSandboxWorkspaceBasePath } from './config';
import type { SandboxDurableProjectVersion, SandboxWorkspace } from './types';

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

export function getSandboxWorkspaceRoot(workspace: SandboxWorkspace): string {
  const projectId = normalizeIdentifierSegment(workspace.projectId, 'project id');
  const sessionId = normalizeIdentifierSegment(workspace.sessionId, 'session id');
  const workspaceVersion = normalizeIdentifierSegment(workspace.workspaceVersion, 'workspace version');

  return posixPath.join(
    getSandboxWorkspaceBasePath(),
    'projects',
    projectId,
    'sessions',
    sessionId,
    'workspace-v' + workspaceVersion,
  );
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

export function getSandboxWorkspaceFilePath(workspace: SandboxWorkspace, filePath: string): string {
  return posixPath.join(getSandboxWorkspaceRoot(workspace), normalizeSandboxRelativePath(filePath));
}

export function getSandboxWorkspaceDirectoryPath(workspace: SandboxWorkspace, directory = '.'): string {
  if (directory === '.' || directory.trim() === '') {
    return getSandboxWorkspaceRoot(workspace);
  }

  return posixPath.join(getSandboxWorkspaceRoot(workspace), normalizeSandboxRelativePath(directory));
}

export function getSandboxWorkspaceParentDirectoryPath(workspace: SandboxWorkspace, filePath: string): string {
  const parentDirectory = posixPath.dirname(normalizeSandboxRelativePath(filePath));

  if (parentDirectory === '.' || parentDirectory === '') {
    return getSandboxWorkspaceRoot(workspace);
  }

  return getSandboxWorkspaceDirectoryPath(workspace, parentDirectory);
}

export function isSandboxPathWithinWorkspace(workspace: SandboxWorkspace, candidatePath: string): boolean {
  const root = getSandboxWorkspaceRoot(workspace);
  const resolved = posixPath.normalize(candidatePath.replace(/\\+/g, '/'));
  return resolved === root || resolved.startsWith(`${root}/`);
}
