import { promises as fs } from "fs";
import path from "path";

export type SkillSource = "prefab" | "homebrew";

export interface SkillInfo {
  name: string;
  description: string;
  location: string;
  source: SkillSource;
}

export interface SkillCatalog {
  prefab: Record<string, SkillInfo>;
  homebrew: Record<string, SkillInfo>;
  merged: Record<string, SkillInfo>;
  all: SkillInfo[];
}

interface ParsedSkillMarkdown {
  frontmatter: Record<string, string>;
  content: string;
}

const FRONTMATTER_REGEX = /^---\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/;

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

async function resolveSkillsRoot(): Promise<string> {
  if (process.env.MIMO_SKILLS_DIR?.trim()) {
    return path.resolve(process.env.MIMO_SKILLS_DIR.trim());
  }

  const lower = path.join(process.cwd(), "skills");
  if (await isDirectory(lower)) return lower;

  return path.join(process.cwd(), "Skills");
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

async function collectSkillPaths(): Promise<Array<{ location: string; source: SkillSource }>> {
  const skillsRoot = await resolveSkillsRoot();
  const prefabRoot = path.join(skillsRoot, "prefab");
  const homebrewRoot = path.join(skillsRoot, "homebrew");

  const prefabPaths = (await isDirectory(prefabRoot))
    ? await walkSkillFiles(prefabRoot)
    : [];
  const homebrewPaths = (await isDirectory(homebrewRoot))
    ? await walkSkillFiles(homebrewRoot)
    : [];

  return [
    ...prefabPaths.map((location) => ({ location, source: "prefab" as const })),
    ...homebrewPaths.map((location) => ({ location, source: "homebrew" as const })),
  ];
}

async function parseSkillsBySource(source: SkillSource): Promise<Record<string, SkillInfo>> {
  const skillMap: Record<string, SkillInfo> = {};
  const skillPaths = await collectSkillPaths();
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
  const prefab = await parseSkillsBySource("prefab");
  const homebrew = await parseSkillsBySource("homebrew");
  const merged = {
    ...prefab,
    ...homebrew,
  };
  const all = Object.values(merged).sort((a, b) => a.name.localeCompare(b.name));

  return {
    prefab,
    homebrew,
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
