import { createHash } from "crypto";
import { promises as fs } from "fs";
import path from "path";

export type SkillSource = "playmimi";

export interface SkillInfo {
  name: string;
  description: string;
  location: string;
  source: SkillSource;
}

export interface SkillCatalog {
  playmimi: Record<string, SkillInfo>;
  merged: Record<string, SkillInfo>;
  all: SkillInfo[];
}

export interface PlaymimiSkillsManifest {
  schemaVersion: number;
  packageName: string;
  packageVersion: string;
  description: string;
  notes?: string[];
}

export interface PlaymimiSkillPackageFile {
  absolutePath: string;
  relativePath: string;
  contentHash: string;
}

export interface PlaymimiSkillsPackage {
  rootDir: string;
  manifest: PlaymimiSkillsManifest;
  files: PlaymimiSkillPackageFile[];
  catalog: SkillCatalog;
  manifestHash: string;
  packageHash: string;
}

interface ParsedSkillMarkdown {
  frontmatter: Record<string, string>;
  content: string;
}

const FRONTMATTER_REGEX = /^---\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/;
const PLAYMIMI_SKILLS_DIRNAME = "playmimi_skills";
export const PLAYMIMI_SKILLS_MANIFEST_FILE = "manifest.json";

async function isDirectory(dirPath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(dirPath);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

async function walkSkillFiles(rootDir: string): Promise<string[]> {
  const files: string[] = [];
  const stack: string[] = [rootDir];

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

      if (entry.isFile() && entry.name === "SKILL.md") {
        files.push(fullPath);
      }
    }
  }

  return files;
}

async function walkPackageFiles(rootDir: string): Promise<string[]> {
  const files: string[] = [];
  const stack: string[] = [rootDir];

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
        files.push(fullPath);
      }
    }
  }

  return files;
}

export function resolvePlaymimiSkillsRoot(): string {
  return path.join(process.cwd(), PLAYMIMI_SKILLS_DIRNAME);
}

function stripWrappingQuotes(value: string): string {
  if (value.length < 2) return value;
  if (value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1);
  }
  if (value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1);
  }
  return value;
}

function parseSimpleFrontmatter(frontmatterText: string): Record<string, string> {
  const result: Record<string, string> = {};
  const lines = frontmatterText.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const keyValueMatch = line.match(/^([a-zA-Z_][a-zA-Z0-9_-]*)\s*:\s*(.*)$/);
    if (!keyValueMatch) continue;

    const key = keyValueMatch[1];
    const rawValue = keyValueMatch[2].trim();

    if (rawValue === "|" || rawValue === ">") {
      const blockLines: string[] = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        const candidate = lines[j];
        if (/^\s+/.test(candidate)) {
          blockLines.push(candidate.replace(/^\s{1,2}/, ""));
          i = j;
          continue;
        }
        break;
      }
      result[key] = blockLines.join("\n").trim();
      continue;
    }

    result[key] = stripWrappingQuotes(rawValue);
  }

  return result;
}

function parseSkillMarkdown(rawContent: string): ParsedSkillMarkdown | null {
  const match = rawContent.match(FRONTMATTER_REGEX);
  if (!match) return null;

  const frontmatter = parseSimpleFrontmatter(match[1]);
  const content = match[2].trim();

  return { frontmatter, content };
}

async function readPlaymimiSkillsManifest(skillsRoot: string): Promise<PlaymimiSkillsManifest> {
  const manifestPath = path.join(skillsRoot, PLAYMIMI_SKILLS_MANIFEST_FILE);
  const raw = await fs.readFile(manifestPath, "utf8");
  const manifest = JSON.parse(raw) as PlaymimiSkillsManifest;

  if (!manifest.packageName?.trim() || !manifest.packageVersion?.trim()) {
    throw new Error(`Invalid playmimi skills manifest: ${manifestPath}`);
  }

  return manifest;
}

function computeSha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

async function collectSkillPaths(
  skillsRoot: string,
): Promise<Array<{ location: string; source: SkillSource }>> {
  const skillPaths = await walkSkillFiles(skillsRoot);
  return skillPaths
    .map((location) => ({ location, source: "playmimi" as const }))
    .sort((a, b) => a.location.localeCompare(b.location));
}

async function parseSkillsBySource(
  source: SkillSource,
  skillPaths: Array<{ location: string; source: SkillSource }>,
): Promise<Record<string, SkillInfo>> {
  const skillMap: Record<string, SkillInfo> = {};
  const filteredPaths = skillPaths
    .filter((item) => item.source === source)
    .map((item) => item.location)
    .sort();

  for (const skillPath of filteredPaths) {
    let raw = "";
    try {
      raw = await fs.readFile(skillPath, "utf8");
    } catch {
      continue;
    }

    const parsed = parseSkillMarkdown(raw);
    if (!parsed) continue;

    const name = parsed.frontmatter.name?.trim();
    const description = parsed.frontmatter.description?.trim();
    if (!name || !description) continue;

    skillMap[name] = {
      name,
      description,
      location: skillPath,
      source,
    };
  }

  return skillMap;
}

export async function getSkillCatalog(): Promise<SkillCatalog> {
  const skillsRoot = resolvePlaymimiSkillsRoot();
  const skillPaths = await collectSkillPaths(skillsRoot);
  const playmimi = await parseSkillsBySource("playmimi", skillPaths);
  const merged = {
    ...playmimi,
  };
  const all = Object.values(merged).sort((a, b) => a.name.localeCompare(b.name));

  return {
    playmimi,
    merged,
    all,
  };
}

export async function getAvailableSkills(): Promise<SkillInfo[]> {
  const catalog = await getSkillCatalog();
  return catalog.all;
}

export async function loadSkillContent(skillPath: string): Promise<string> {
  const raw = await fs.readFile(skillPath, "utf8");
  const parsed = parseSkillMarkdown(raw);
  if (!parsed) {
    throw new Error(`Invalid SKILL.md format: ${skillPath}`);
  }
  return parsed.content;
}

export async function getPlaymimiSkillsPackage(): Promise<PlaymimiSkillsPackage> {
  const rootDir = resolvePlaymimiSkillsRoot();
  if (!(await isDirectory(rootDir))) {
    throw new Error(`playmimi skills root not found: ${rootDir}`);
  }

  const manifest = await readPlaymimiSkillsManifest(rootDir);
  const catalog = await getSkillCatalog();
  const manifestHash = computeSha256(JSON.stringify(manifest));

  const files = (await walkPackageFiles(rootDir))
    .filter((absolutePath) => path.basename(absolutePath) !== PLAYMIMI_SKILLS_MANIFEST_FILE)
    .map((absolutePath) => {
      const relativePath = path.relative(rootDir, absolutePath).replace(/\\/g, "/");
      return {
        absolutePath,
        relativePath,
      };
    })
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  const hashedFiles = await Promise.all(
    files.map(async (file) => {
      const content = await fs.readFile(file.absolutePath);
      return {
        ...file,
        contentHash: computeSha256(content),
      };
    }),
  );

  const hash = createHash("sha256");
  hash.update(manifestHash);

  for (const file of hashedFiles) {
    hash.update(file.relativePath);
    hash.update(file.contentHash);
  }

  return {
    rootDir,
    manifest,
    files: hashedFiles,
    catalog,
    manifestHash,
    packageHash: hash.digest("hex"),
  };
}
