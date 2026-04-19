import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { createHash } from "crypto";
import {
  PLAYMIMI_SKILLS_MANIFEST_FILE,
  getPlaymimiSkillsPackage,
  type PlaymimiSkillPackageFile,
  type PlaymimiSkillsManifest,
  type PlaymimiSkillsPackage,
} from "./skill";

export const PLAYMIMI_CODEX_SKILLS_DIR_ENV = "PLAYMIMI_CODEX_SKILLS_DIR";
export const DEFAULT_PLAYMIMI_CODEX_SKILLS_DIR = path.join(
  os.homedir(),
  ".codex",
  "skills",
  "playmimi",
);
export const PLAYMIMI_CODEX_SYNC_STATE_FILE = ".playmimi-skill-sync.json";
export type PlaymimiSkillSyncReason =
  | "missing-target"
  | "missing-state"
  | "missing-manifest"
  | "manifest-mismatch"
  | "version-mismatch"
  | "hash-mismatch"
  | "missing-file"
  | "file-hash-mismatch"
  | "unexpected-file"
  | "up-to-date";

export interface PlaymimiSkillSyncState {
  packageName: string;
  packageVersion: string;
  manifestHash: string;
  packageHash: string;
  syncedAt: string;
  targetDir: string;
}

export interface PlaymimiSkillSyncPlan {
  needsSync: boolean;
  reason: PlaymimiSkillSyncReason;
  targetDir: string;
  desiredState: PlaymimiSkillSyncState;
  currentState: PlaymimiSkillSyncState | null;
}

export interface EnsurePlaymimiSkillSyncResult {
  targetDir: string;
  synced: boolean;
  reason: PlaymimiSkillSyncPlan["reason"];
  packageVersion: string;
  manifestHash: string;
  packageHash: string;
  fileCount: number;
  stateFile: string;
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function readSyncState(targetDir: string): Promise<PlaymimiSkillSyncState | null> {
  const statePath = path.join(targetDir, PLAYMIMI_CODEX_SYNC_STATE_FILE);
  try {
    const raw = await fs.readFile(statePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<PlaymimiSkillSyncState>;
    if (
      typeof parsed.packageName !== "string"
      || typeof parsed.packageVersion !== "string"
      || typeof parsed.manifestHash !== "string"
      || typeof parsed.packageHash !== "string"
      || typeof parsed.syncedAt !== "string"
      || typeof parsed.targetDir !== "string"
    ) {
      return null;
    }

    return parsed as PlaymimiSkillSyncState;
  } catch {
    return null;
  }
}

async function listRuntimeFiles(targetDir: string): Promise<string[]> {
  const files: string[] = [];
  const stack: string[] = [targetDir];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;

    let entries: Array<import("fs").Dirent> = [];
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;

      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
        continue;
      }

      if (entry.isFile()) {
        files.push(path.relative(targetDir, fullPath).replace(/\\/g, "/"));
      }
    }
  }

  return files.sort((a, b) => a.localeCompare(b));
}

function computeSha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export function buildDesiredSyncState(
  skillPackage: PlaymimiSkillsPackage,
  targetDir: string,
): PlaymimiSkillSyncState {
  return {
    packageName: skillPackage.manifest.packageName,
    packageVersion: skillPackage.manifest.packageVersion,
    manifestHash: skillPackage.manifestHash,
    packageHash: skillPackage.packageHash,
    syncedAt: new Date(0).toISOString(),
    targetDir,
  };
}

async function readRuntimeManifest(targetDir: string): Promise<PlaymimiSkillsManifest | null> {
  const manifestPath = path.join(targetDir, PLAYMIMI_SKILLS_MANIFEST_FILE);
  try {
    const raw = await fs.readFile(manifestPath, "utf8");
    return JSON.parse(raw) as PlaymimiSkillsManifest;
  } catch {
    return null;
  }
}

async function verifyRuntimeFile(targetDir: string, file: PlaymimiSkillPackageFile): Promise<boolean> {
  const targetPath = path.join(targetDir, file.relativePath);

  try {
    const content = await fs.readFile(targetPath);
    return computeSha256(content) === file.contentHash;
  } catch {
    return false;
  }
}

async function planPlaymimiSkillSyncForPackage(
  skillPackage: PlaymimiSkillsPackage,
  targetDir: string,
): Promise<PlaymimiSkillSyncPlan> {
  const desiredState = buildDesiredSyncState(skillPackage, targetDir);

  if (!(await pathExists(targetDir))) {
    return {
      needsSync: true,
      reason: "missing-target",
      targetDir,
      desiredState,
      currentState: null,
    };
  }

  const currentState = await readSyncState(targetDir);
  if (!currentState) {
    return {
      needsSync: true,
      reason: "missing-state",
      targetDir,
      desiredState,
      currentState: null,
    };
  }

  if (currentState.packageVersion !== desiredState.packageVersion) {
    return {
      needsSync: true,
      reason: "version-mismatch",
      targetDir,
      desiredState,
      currentState,
    };
  }

  if (currentState.manifestHash !== desiredState.manifestHash) {
    return {
      needsSync: true,
      reason: "manifest-mismatch",
      targetDir,
      desiredState,
      currentState,
    };
  }

  if (currentState.packageHash !== desiredState.packageHash) {
    return {
      needsSync: true,
      reason: "hash-mismatch",
      targetDir,
      desiredState,
      currentState,
    };
  }

  const runtimeManifest = await readRuntimeManifest(targetDir);
  if (!runtimeManifest) {
    return {
      needsSync: true,
      reason: "missing-manifest",
      targetDir,
      desiredState,
      currentState,
    };
  }

  if (computeSha256(JSON.stringify(runtimeManifest)) !== desiredState.manifestHash) {
    return {
      needsSync: true,
      reason: "manifest-mismatch",
      targetDir,
      desiredState,
      currentState,
    };
  }

  for (const file of skillPackage.files) {
    const targetPath = path.join(targetDir, file.relativePath);
    if (!(await pathExists(targetPath))) {
      return {
        needsSync: true,
        reason: "missing-file",
        targetDir,
        desiredState,
        currentState,
      };
    }

    if (!(await verifyRuntimeFile(targetDir, file))) {
      return {
        needsSync: true,
        reason: "file-hash-mismatch",
        targetDir,
        desiredState,
        currentState,
      };
    }
  }

  const allowedRelativePaths = new Set<string>([
    PLAYMIMI_SKILLS_MANIFEST_FILE,
    PLAYMIMI_CODEX_SYNC_STATE_FILE,
    ...skillPackage.files.map((file) => file.relativePath),
  ]);
  const runtimeFiles = await listRuntimeFiles(targetDir);
  if (runtimeFiles.some((relativePath) => !allowedRelativePaths.has(relativePath))) {
    return {
      needsSync: true,
      reason: "unexpected-file",
      targetDir,
      desiredState,
      currentState,
    };
  }

  return {
    needsSync: false,
    reason: "up-to-date",
    targetDir,
    desiredState,
    currentState,
  };
}

async function removeStaleEntries(targetDir: string, allowedRelativePaths: Set<string>) {
  const stack = [targetDir];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;

    let entries: Array<import("fs").Dirent> = [];
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      const relativePath = path.relative(targetDir, fullPath).replace(/\\/g, "/");

      if (entry.isDirectory()) {
        stack.push(fullPath);
        continue;
      }

      if (!allowedRelativePaths.has(relativePath)) {
        await fs.rm(fullPath, { force: true });
      }
    }
  }
}

async function removeEmptyDirectories(rootDir: string, currentDir: string): Promise<void> {
  let entries: string[] = [];
  try {
    entries = await fs.readdir(currentDir);
  } catch {
    return;
  }

  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry);
    try {
      const stat = await fs.stat(fullPath);
      if (stat.isDirectory()) {
        await removeEmptyDirectories(rootDir, fullPath);
      }
    } catch {
      // Ignore disappearing paths during cleanup.
    }
  }

  if (currentDir === rootDir) {
    return;
  }

  try {
    const remaining = await fs.readdir(currentDir);
    if (remaining.length === 0) {
      await fs.rmdir(currentDir);
    }
  } catch {
    // Ignore cleanup failures.
  }
}

export function resolvePlaymimiCodexSkillsDir(): string {
  const overrideDir = process.env[PLAYMIMI_CODEX_SKILLS_DIR_ENV]?.trim();
  return overrideDir ? path.resolve(overrideDir) : DEFAULT_PLAYMIMI_CODEX_SKILLS_DIR;
}

export async function planPlaymimiSkillSync(): Promise<PlaymimiSkillSyncPlan> {
  const skillPackage = await getPlaymimiSkillsPackage();
  const targetDir = resolvePlaymimiCodexSkillsDir();
  return planPlaymimiSkillSyncForPackage(skillPackage, targetDir);
}

export async function syncPlaymimiSkillsToCodexDir() {
  const skillPackage = await getPlaymimiSkillsPackage();
  const targetDir = resolvePlaymimiCodexSkillsDir();
  const desiredState = buildDesiredSyncState(skillPackage, targetDir);

  await fs.mkdir(targetDir, { recursive: true });

  const allowedRelativePaths = new Set<string>();

  for (const file of skillPackage.files) {
    const targetPath = path.join(targetDir, file.relativePath);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.copyFile(file.absolutePath, targetPath);
    allowedRelativePaths.add(file.relativePath);
  }

  // Copy the manifest for traceability, but Codex still discovers skills from SKILL.md files.
  const manifestTargetPath = path.join(targetDir, PLAYMIMI_SKILLS_MANIFEST_FILE);
  await fs.mkdir(path.dirname(manifestTargetPath), { recursive: true });
  await fs.writeFile(
    manifestTargetPath,
    JSON.stringify(skillPackage.manifest, null, 2) + "\n",
    "utf8",
  );
  allowedRelativePaths.add(PLAYMIMI_SKILLS_MANIFEST_FILE);

  // Only files from playmimi_skills/ are synced. Project workspace artifacts like .mimo/* are excluded by design.
  const syncState: PlaymimiSkillSyncState = {
    ...desiredState,
    syncedAt: new Date().toISOString(),
  };
  const statePath = path.join(targetDir, PLAYMIMI_CODEX_SYNC_STATE_FILE);
  await fs.writeFile(statePath, JSON.stringify(syncState, null, 2) + "\n", "utf8");
  allowedRelativePaths.add(PLAYMIMI_CODEX_SYNC_STATE_FILE);

  await removeStaleEntries(targetDir, allowedRelativePaths);
  await removeEmptyDirectories(targetDir, targetDir);

  const verificationPlan = await planPlaymimiSkillSyncForPackage(skillPackage, targetDir);
  if (verificationPlan.needsSync) {
    throw new Error(
      `Playmimi Codex skills sync verification failed: ${verificationPlan.reason}`,
    );
  }

  return {
    targetDir,
    synced: true,
    packageVersion: skillPackage.manifest.packageVersion,
    manifestHash: skillPackage.manifestHash,
    packageHash: skillPackage.packageHash,
    fileCount: skillPackage.files.length,
    stateFile: statePath,
  };
}

export async function ensurePlaymimiSkillsSyncedToCodexDir(): Promise<EnsurePlaymimiSkillSyncResult> {
  const plan = await planPlaymimiSkillSync();
  if (!plan.needsSync) {
    return {
      targetDir: plan.targetDir,
      synced: false,
      reason: plan.reason,
      packageVersion: plan.desiredState.packageVersion,
      manifestHash: plan.desiredState.manifestHash,
      packageHash: plan.desiredState.packageHash,
      fileCount: (await getPlaymimiSkillsPackage()).files.length,
      stateFile: path.join(plan.targetDir, PLAYMIMI_CODEX_SYNC_STATE_FILE),
    };
  }

  const syncResult = await syncPlaymimiSkillsToCodexDir();
  return {
    ...syncResult,
    reason: plan.reason,
  };
}
