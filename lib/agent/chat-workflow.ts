/**
 * Mimo Chat Workflow
 * Resumable AI conversation workflow using Workflow DevKit
 */
import { streamText, generateText, stepCountIs } from "ai";
import { getWritable } from "workflow";
import { z } from "zod";
import * as blob from "@/lib/storage";
import { generateImage as aiGenerateImage } from "./image";
import { getSkillCatalog, loadSkillContent } from "./skill";
import type { ModelMessage } from "ai";
import { getModelConfig, type ModelConfig, type AnyModelId, type AnyModelConfig, type CustomModelConfig, isCustomModelId, buildCustomModelConfig } from "@/lib/models/config";
import { resolveModel, getUtilityModel, resolveCustomModel, type UserApiKeys } from "@/lib/models/providers";
import { API_KEY_PROVIDERS } from "@/lib/models/provider-registry";
import { compactProjectContext, shouldCompactByUsage, type ContextLimits } from "./context-compaction";

// ============================================
// Step Functions (with automatic retry capability)
// ============================================

/**
 * Write file - with automatic retry
 */
async function writeFileStep(
  projectId: string,
  version: number,
  path: string,
  content: string
) {
  "use step";
  const url = await blob.writeFile(projectId, version, path, content);
  return { success: true, path, url };
}

/**
 * Read file - with automatic retry
 */
async function readFileStep(
  projectId: string,
  version: number,
  path: string
) {
  "use step";
  const content = await blob.readFile(projectId, version, path);
  if (content === null) {
    return { success: false, error: `File not found: ${path}` };
  }
  return { success: true, path, content };
}

/**
 * List files - with automatic retry
 */
async function listFilesStep(projectId: string, version: number) {
  "use step";
  const files = await blob.listFiles(projectId, version);
  return {
    success: true,
    version,
    files: files.map((f) => ({ path: f.path, size: f.size })),
  };
}

/**
 * Delete file - with automatic retry
 */
async function deleteFileStep(
  projectId: string,
  version: number,
  path: string
) {
  "use step";
  await blob.deleteFile(projectId, version, path);
  return { success: true, path, message: `Deleted: ${path}` };
}

/**
 * Tool call data type
 */
interface ToolCallData {
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
}

export type ExecutionMode = 'build' | 'plan';

/**
 * Save Assistant message to database - with automatic retry
 * Now also saves rawMessages for complete tool call history (including thought signatures)
 */
async function saveAssistantMessageStep(
  projectId: string,
  content: string,
  toolCalls: ToolCallData[],
  rawMessages: ModelMessage[] | undefined,
  versionCreated: number | undefined,
  versionBefore: number
) {
  "use step";

  const { db, messages, projects } = await import("@/lib/db");
  const { eq } = await import("drizzle-orm");

  await db.insert(messages).values({
    projectId,
    role: "assistant",
    content: content || "",
    toolCalls: toolCalls.map(tc => ({
      id: tc.toolCallId,
      toolName: tc.toolName,
      input: tc.args,
    })),
    // Store complete AI SDK messages for proper multi-turn reconstruction
    // This preserves thought signatures needed by Gemini 3 models
    rawMessages: rawMessages as unknown as import("@/lib/db").StoredModelMessage[],
    versionCreated,
    versionBefore,
  });

  // Touch project updatedAt so sidebar ordering stays fresh
  await db.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, projectId));

  console.log("[saveAssistantMessageStep] Assistant message saved to database, rawMessages:", rawMessages?.length || 0);

  return { success: true };
}

/**
 * Update project version number - with automatic retry
 */
async function updateProjectVersionStep(
  projectId: string,
  newVersion: number
) {
  "use step";

  const { db, projects } = await import("@/lib/db");
  const { eq } = await import("drizzle-orm");

  await db.update(projects).set({
    currentVersion: newVersion,
    updatedAt: new Date(),
  }).where(eq(projects.id, projectId));

  console.log("[updateProjectVersionStep] Version updated to:", newVersion);

  return { success: true, newVersion };
}

/**
 * Compact rolling context summary - with automatic retry
 */
async function compactContextStep(
  projectId: string
) {
  "use step";
  const { db, projects } = await import("@/lib/db");
  const { eq } = await import("drizzle-orm");
  const project = await db.query.projects.findFirst({
    where: eq(projects.id, projectId),
    columns: {
      contextSummary: true,
      contextSummaryCutoffAt: true,
    },
  });

  if (!project) {
    return { success: false, error: "Project not found" };
  }

  const result = await compactProjectContext({
    projectId,
    existingSummary: project.contextSummary,
    existingCutoffAt: project.contextSummaryCutoffAt,
  });

  return { success: true, updated: result.updated };
}

/**
 * Generate image - with automatic retry
 * @param path Full file path, determined by agent (e.g. "assets/girl.png")
 */
async function generateImageStep(
  projectId: string,
  version: number,
  prompt: string,
  path: string,
  size?: "256x256" | "512x512" | "1024x1024"
) {
  "use step";
  try {
    // Generate image, returns base64 and mimeType
    const imageResult = await aiGenerateImage(prompt, size);

    // Upload to agent-specified path
    const url = await blob.writeBinaryFile(
      projectId,
      version,
      path,
      imageResult.base64,
      imageResult.mimeType
    );

    console.log(`[generateImageStep] Image saved: ${path} -> ${url}`);

    return {
      success: true,
      path,
      url,
      prompt,
      usage: `Image saved! Use "${path}" in your code:
- HTML: <img src="${path}" alt="...">
- CSS: background-image: url('${path}')
- JS: const img = new Image(); img.src = '${path}';`
    };
  } catch (error) {
    console.error(`[generateImageStep] Error:`, error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Image generation failed",
    };
  }
}

/**
 * Image billing step - charge user wallet for image generation
 * Fixed cost: 0.05 USD per image
 */
async function chargeImageBillingStep(
  userId: string,
  gameId: string,
) {
  "use step";

  const PLAYKIT_API = process.env.NEXT_PUBLIC_ENVIRONMENT === 'STAGING'
    ? 'https://lab-staging.playkit.ai'
    : 'https://api.playkit.ai';

  const billingPayload = {
    userId,
    gameId,
    billingMode: 'call',
    amountUsd: 0.05,
    callCount: 1,
    description: 'Mimo AI: Image Generation',
  };

  console.log("[chargeImageBillingStep] Charging wallet:", billingPayload);

  try {
    const response = await fetch(`${PLAYKIT_API}/api/service/charge-wallet`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.MACHINE_VERIFICATION_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(billingPayload),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("[chargeImageBillingStep] Failed to charge wallet:", response.status, errorText);
      return { success: false, error: errorText };
    }

    const result = await response.json();
    console.log("[chargeImageBillingStep] Wallet charged successfully:", result);
    return { success: true, result };
  } catch (error) {
    console.error("[chargeImageBillingStep] Error charging wallet:", error);
    return { success: false, error: error instanceof Error ? error.message : "Unknown error" };
  }
}

/**
 * Fetch and decrypt user's custom model API keys from database.
 * Reads from the providerConfigs JSON column, decrypting only the active key per provider.
 */
async function fetchUserApiKeysStep(userId: string): Promise<UserApiKeys> {
  "use step";

  const { db, users } = await import("@/lib/db");
  const { eq } = await import("drizzle-orm");
  const { decrypt } = await import("@/lib/crypto");

  const user = await db.query.users.findFirst({
    where: eq(users.clerkId, userId),
    columns: {
      providerConfigs: true,
    },
  });

  if (!user) throw new Error('User not found');

  const configs = user.providerConfigs ?? {};
  const keys: UserApiKeys = {};
  const providers = API_KEY_PROVIDERS;

  for (const provider of providers) {
    const config = configs[provider];
    if (!config?.apiKeys?.length) continue;
    const activeKey = config.apiKeys.find(k => k.isActive) ?? config.apiKeys[0];
    if (activeKey?.encrypted && activeKey?.iv) {
      keys[provider] = decrypt(activeKey.encrypted, activeKey.iv);
    }
  }

  return keys;
}

/**
 * Billing step - charge user wallet for paid models
 */
async function chargeBillingStep(
  userId: string,
  gameId: string,
  promptTokens: number,
  completionTokens: number,
  modelConfig: ModelConfig
) {
  "use step";

  // Skip billing for free models
  if (!modelConfig.isPaid) {
    console.log("[chargeBillingStep] Skipping billing for free model:", modelConfig.id);
    return { success: true, skipped: true };
  }

  const PLAYKIT_API = process.env.NEXT_PUBLIC_ENVIRONMENT === 'STAGING'
    ? 'https://lab-staging.playkit.ai'
    : 'https://api.playkit.ai';

  const billingPayload = {
    userId,
    gameId,
    billingMode: 'token',
    promptTokens,
    completionTokens,
    description:"Mimo AI:"+modelConfig.displayName,
    modelName: modelConfig.displayName,
    inputCostUsdPerMtok: modelConfig.inputCostUsdPerMtok,
    outputCostUsdPerMtok: modelConfig.outputCostUsdPerMtok,
  };

  console.log("[chargeBillingStep] Charging wallet:", billingPayload);

  try {
    const response = await fetch(`${PLAYKIT_API}/api/service/charge-wallet`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.MACHINE_VERIFICATION_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(billingPayload),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("[chargeBillingStep] Failed to charge wallet:", response.status, errorText);
      // Don't throw - we don't want to block the user's chat if billing fails
      return { success: false, error: errorText };
    }

    const result = await response.json();
    console.log("[chargeBillingStep] Wallet charged successfully:", result);
    return { success: true, result };
  } catch (error) {
    console.error("[chargeBillingStep] Error charging wallet:", error);
    return { success: false, error: error instanceof Error ? error.message : "Unknown error" };
  }
}

/**
 * LLM generation step - with automatic retry
 * Version management: Create new version on first write operation, subsequent operations work in new version
 */
async function generateStep(
  systemPrompt: string,
  messages: ModelMessage[],
  projectId: string,
  version: number,
  modelConfig: AnyModelConfig,
  userId: string,
  conventionVer?: number,
  userApiKeys?: UserApiKeys,
  executionMode: ExecutionMode = 'build'
): Promise<{
  text: string;
  toolCalls: Array<{ toolCallId: string; toolName: string; args: Record<string, unknown> }>;
  newVersion?: number;
  usage?: { promptTokens: number; completionTokens: number };
  // 完整的AI SDK消息格式，用于保存到数据库（包括thought signatures等）
  responseMessages?: ModelMessage[];
}> {
  "use step";

  console.log('[generateStep] Starting with version:', version, 'projectId:', projectId);

  // Get writable stream (writes SSE format strings)
  const writable = getWritable<string>();
  const writer = writable.getWriter();

  // Version management state
  let workingVersion = version;
  let newVersionCreated: number | undefined = undefined;
  let versionCreationPromise: Promise<number> | undefined = undefined;

  /**
   * Ensure new version is created (called on first write operation)
   * Copy current version to new version and update DB
   *
   * Uses promise deduplication to prevent race conditions when multiple
   * tool calls execute concurrently (AI SDK runs tool executions via Promise.all).
   * Without this, concurrent calls could each trigger copyVersion, causing
   * the second copy to overwrite files written by the first tool call.
   */
  async function ensureNewVersion(): Promise<number> {
    if (newVersionCreated !== undefined) {
      return newVersionCreated;
    }

    if (!versionCreationPromise) {
      versionCreationPromise = (async () => {
        const newVersion = version + 1;
        console.log(`[generateStep] First write detected, creating version ${newVersion}`);

        // Copy current version to new version
        await blob.copyVersion(projectId, version, newVersion);

        // Update database version number
        const { db, projects } = await import("@/lib/db");
        const { eq } = await import("drizzle-orm");
        await db.update(projects).set({
          currentVersion: newVersion,
          updatedAt: new Date(),
        }).where(eq(projects.id, projectId));

        workingVersion = newVersion;
        newVersionCreated = newVersion;

        console.log(`[generateStep] Version ${newVersion} created and DB updated`);
        return newVersion;
      })();
    }

    return versionCreationPromise;
  }

  const skillCatalog = await getSkillCatalog();
  const discoveredSkills = skillCatalog.all;
  const availableSkillsDescription =
    discoveredSkills.length === 0
      ? "Load a skill to get specialized instructions. No skills are currently available."
      : [
          "Load a skill to get detailed instructions for a specific task.",
          "Use this when a task matches one of the available skills.",
          "Only the skills listed here are available:",
          "<available_skills>",
          ...discoveredSkills.flatMap((skill) => [
            "  <skill>",
            `    <name>${skill.name}</name>`,
            `    <description>${skill.description}</description>`,
            "  </skill>",
          ]),
          "</available_skills>",
        ].join(" ");

  // Define tools
  const tools = {
    writeFile: {
      description: "创建新文件。修改现有文件必须用editFile。创建新项目前应先调用game_design和architect工具规划。",
      inputSchema: z.object({
        path: z.string().describe("File path"),
        content: z.string().describe("Complete file content"),
      }),
      execute: async ({ path, content }: { path: string; content: string }) => {
        await ensureNewVersion();
        return writeFileStep(projectId, workingVersion, path, content);
      },
    },
    readFile: {
      description: "Read a file from the project, returns content with line numbers. Supports reading large files in chunks.",
      inputSchema: z.object({
        path: z.string().describe("File path"),
        offset: z.number().optional().describe("Starting line number (1-based), defaults to beginning"),
        limit: z.number().optional().describe("Number of lines to read, defaults to 500"),
      }),
      execute: async ({ path, offset, limit }: { path: string; offset?: number; limit?: number }) => {
        const result = await readFileStep(projectId, workingVersion, path);
        if (!result.success || !result.content) {
          return result;
        }

        const lines = result.content.split('\n');
        const totalLines = lines.length;
        const startLine = Math.max(1, offset || 1);
        const maxLines = limit || 500;
        const maxLineLength = 2000;

        // Extract specified range of lines
        const endLine = Math.min(startLine + maxLines - 1, totalLines);
        const selectedLines = lines.slice(startLine - 1, endLine);

        // Add line numbers and truncate overly long lines
        const numberedContent = selectedLines.map((line, index) => {
          const lineNum = String(startLine + index).padStart(3, '0');
          const truncatedLine = line.length > maxLineLength
            ? line.slice(0, maxLineLength) + '... [truncated]'
            : line;
          return `${lineNum}| ${truncatedLine}`;
        }).join('\n');

        return {
          success: true,
          path,
          content: numberedContent,
          totalLines,
          startLine,
          endLine,
          hasMore: endLine < totalLines,
        };
      },
    },
    editFile: {
      description: "精确修改现有文件（主要工具）。用oldString指定要替换的原文，newString指定新内容。必须先用readFile读取文件。",
      inputSchema: z.object({
        path: z.string().describe("File path"),
        oldString: z.string().describe("Original text to replace (must uniquely match in file)"),
        newString: z.string().describe("New text to replace with"),
        replaceAll: z.boolean().optional().describe("Whether to replace all matches, defaults to false"),
      }),
      execute: async ({
        path,
        oldString,
        newString,
        replaceAll
      }: {
        path: string;
        oldString: string;
        newString: string;
        replaceAll?: boolean;
      }) => {
        // 1. Read current file content
        const readResult = await readFileStep(projectId, workingVersion, path);
        if (!readResult.success || readResult.content === undefined) {
          return { success: false, error: `File not found: ${path}` };
        }

        const content = readResult.content;

        // 2. Find exact matches
        const exactMatches: number[] = [];
        let searchIndex = 0;
        while (true) {
          const foundIndex = content.indexOf(oldString, searchIndex);
          if (foundIndex === -1) break;
          exactMatches.push(foundIndex);
          searchIndex = foundIndex + 1;
        }

        // 3. If exact match fails, try fuzzy matching (ignoring indentation differences)
        let fuzzyMatch = false;
        let normalizedOldString = oldString;
        if (exactMatches.length === 0) {
          // Normalize whitespace for fuzzy matching
          const normalizeWhitespace = (s: string) =>
            s.split('\n').map(line => line.trim()).join('\n');

          const normalizedContent = normalizeWhitespace(content);
          normalizedOldString = normalizeWhitespace(oldString);

          if (normalizedContent.includes(normalizedOldString)) {
            // Found fuzzy match, try to locate in original content
            const lines = content.split('\n');
            const oldLines = oldString.split('\n').map(l => l.trim());

            for (let i = 0; i <= lines.length - oldLines.length; i++) {
              let match = true;
              for (let j = 0; j < oldLines.length; j++) {
                if (lines[i + j].trim() !== oldLines[j]) {
                  match = false;
                  break;
                }
              }
              if (match) {
                // Found match position, calculate actual oldString (preserving original indentation)
                const actualOldLines = lines.slice(i, i + oldLines.length);
                oldString = actualOldLines.join('\n');
                exactMatches.push(content.indexOf(oldString));
                fuzzyMatch = true;
                break;
              }
            }
          }
        }

        // 4. Validate match results
        if (exactMatches.length === 0) {
          // Provide helpful error message
          const preview = oldString.slice(0, 100).replace(/\n/g, '\\n');
          return {
            success: false,
            error: `No match found: "${preview}${oldString.length > 100 ? '...' : ''}". Ensure oldString exactly matches the file content (including spaces and newlines). Use readFile first to view file content.`
          };
        }

        if (exactMatches.length > 1 && !replaceAll) {
          // Found multiple matches, need more context
          const lines = content.split('\n');
          const matchLocations = exactMatches.map(pos => {
            const linesBefore = content.slice(0, pos).split('\n');
            return linesBefore.length;
          });
          return {
            success: false,
            error: `Found ${exactMatches.length} matches (lines ${matchLocations.join(', ')}). Provide more context to make oldString unique, or set replaceAll: true to replace all matches.`
          };
        }

        // 5. Execute replacement
        await ensureNewVersion();
        let newContent: string;
        let replacementCount: number;

        if (replaceAll) {
          newContent = content.split(oldString).join(newString);
          replacementCount = exactMatches.length;
        } else {
          newContent = content.slice(0, exactMatches[0]) + newString + content.slice(exactMatches[0] + oldString.length);
          replacementCount = 1;
        }

        // 6. Write file
        await writeFileStep(projectId, workingVersion, path, newContent);

        // 7. Return result summary
        const oldLines = oldString.split('\n').length;
        const newLines = newString.split('\n').length;
        const lineDiff = newLines - oldLines;

        return {
          success: true,
          path,
          replacementCount,
          fuzzyMatch,
          summary: `Replaced ${replacementCount} match${replacementCount > 1 ? 'es' : ''}${replaceAll ? ' (all)' : ''}. Line change: ${lineDiff >= 0 ? '+' : ''}${lineDiff}`,
        };
      },
    },
    searchCode: {
      description: "Search for text or regex patterns in project code to locate code positions.",
      inputSchema: z.object({
        pattern: z.string().describe("Search text or regular expression"),
        filePattern: z.string().optional().describe("File filter pattern, e.g. '*.js' or '*.html'"),
      }),
      execute: async ({ pattern, filePattern }: { pattern: string; filePattern?: string }) => {
        // 1. Get file list
        const filesResult = await listFilesStep(projectId, workingVersion);
        if (!filesResult.success) {
          return { success: false, error: "Failed to get file list" };
        }

        const files = filesResult.files || [];

        // 2. Filter files
        let targetFiles = files.map(f => f.path);
        if (filePattern) {
          const regex = new RegExp(
            '^' + filePattern.replace(/\./g, '\\.').replace(/\*/g, '.*') + '$'
          );
          targetFiles = targetFiles.filter(f => regex.test(f));
        }

        // 3. Search each file
        const results: Array<{ file: string; matches: Array<{ line: number; content: string }> }> = [];
        let searchRegex: RegExp;
        try {
          searchRegex = new RegExp(pattern, 'gi');
        } catch {
          // If not a valid regex, treat as plain text search
          searchRegex = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
        }

        for (const filePath of targetFiles) {
          const readResult = await readFileStep(projectId, workingVersion, filePath);
          if (!readResult.success || !readResult.content) continue;

          const lines = readResult.content.split('\n');
          const fileMatches: Array<{ line: number; content: string }> = [];

          lines.forEach((line, index) => {
            if (searchRegex.test(line)) {
              fileMatches.push({
                line: index + 1,
                content: line.trim().slice(0, 100) + (line.trim().length > 100 ? '...' : ''),
              });
              searchRegex.lastIndex = 0; // Reset regex state
            }
          });

          if (fileMatches.length > 0) {
            results.push({ file: filePath, matches: fileMatches });
          }
        }

        // 4. Format output
        if (results.length === 0) {
          return { success: true, message: `No matches found for "${pattern}"`, matches: [] };
        }

        const totalMatches = results.reduce((sum, r) => sum + r.matches.length, 0);
        let output = `Found ${totalMatches} matches in ${results.length} files:\n\n`;

        for (const result of results) {
          output += `${result.file}:\n`;
          for (const match of result.matches) {
            output += `  Line ${match.line}: ${match.content}\n`;
          }
          output += '\n';
        }

        return { success: true, output, results, totalMatches };
      },
    },
    listFiles: {
      description: "List all files in the project",
      inputSchema: z.object({}),
      execute: async () => {
        return listFilesStep(projectId, workingVersion);
      },
    },
    deleteFile: {
      description: "Delete a file from the project",
      inputSchema: z.object({
        path: z.string().describe("File path"),
      }),
      execute: async ({ path }: { path: string }) => {
        await ensureNewVersion();
        return deleteFileStep(projectId, workingVersion, path);
      },
    },
    generateImage: {
      description: "生成AI图片并保存。如果项目有.mimo/art-style.md，请参考其中的风格指南确保视觉一致性。",
      inputSchema: z.object({
        prompt: z.string().describe("Image description"),
        path: z.string().describe("Save path, e.g. assets/girl.png"),
        size: z
          .enum(["256x256", "512x512", "1024x1024"])
          .optional()
          .describe("Image size"),
      }),
      execute: async ({
        prompt,
        path,
        size,
      }: {
        prompt: string;
        path: string;
        size?: "256x256" | "512x512" | "1024x1024";
      }) => {
        await ensureNewVersion();
        const result = await generateImageStep(projectId, workingVersion, prompt, path, size);

        // Charge for image generation if successful
        if (result.success) {
          await chargeImageBillingStep(userId, projectId);
        }

        return result;
      },
    },

    // ============================================
    // 专业化 Agent 工具
    // .mimo/* files are workspace planning artifacts for one project.
    // They are intentionally separate from the global playmimi_skills/ Codex package.
    // ============================================

    game_design: {
      description: "调用游戏设计师Agent，根据用户需求生成游戏设计文档。在创建新游戏前调用。",
      inputSchema: z.object({
        userRequest: z.string().describe("用户的游戏需求描述"),
        genre: z.string().optional().describe("游戏类型"),
      }),
      execute: async ({ userRequest, genre }: { userRequest: string; genre?: string }) => {
        const designPrompt = `You are a professional game designer. Create a concise game design document.

User Request: ${userRequest}
${genre ? `Genre: ${genre}` : ''}

Write a clear game design document covering:
- Game concept (what is this game about)
- Core mechanics (what can the player do)
- Win/lose conditions
- Game entities (player, enemies, items, etc.)
- Scenes or levels
- UI elements needed

Be practical and focus on what can be implemented. Keep it concise.`;

        try {
          const result = await generateText({
            model: getUtilityModel(),
            prompt: designPrompt,
          });

          const design = result.text;

          await ensureNewVersion();
          await writeFileStep(projectId, workingVersion, ".mimo/game-design.md", design);

          return {
            success: true,
            message: "Game design document created",
            design: design,
            savedTo: ".mimo/game-design.md"
          };
        } catch (error) {
          return {
            success: false,
            error: `Failed to generate game design: ${error instanceof Error ? error.message : 'Unknown error'}`
          };
        }
      },
    },

    architect: {
      description: "调用架构师Agent，根据游戏设计生成项目文件结构。在game_design后调用。",
      inputSchema: z.object({
        gameDesign: z.string().describe("game_design工具的输出内容"),
      }),
      execute: async ({ gameDesign }: { gameDesign: string }) => {
        const architectPrompt = `You are a software architect. Design the file structure for this game.

Game Design:
${gameDesign}

RULES:
- Each file should be under 150 lines
- Each file has one clear responsibility
- For complex games, split into modules

Write a clear architecture document covering:
- List of files to create and what each file does
- How files depend on each other
- Suggested order to develop them

Keep it practical and straightforward.`;

        try {
          const result = await generateText({
            model: getUtilityModel(),
            prompt: architectPrompt,
          });

          const architecture = result.text;

          await ensureNewVersion();
          await writeFileStep(projectId, workingVersion, ".mimo/architecture.md", architecture);

          return {
            success: true,
            message: "Architecture document created",
            architecture: architecture,
            savedTo: ".mimo/architecture.md"
          };
        } catch (error) {
          return {
            success: false,
            error: `Failed to generate architecture: ${error instanceof Error ? error.message : 'Unknown error'}`
          };
        }
      },
    },

    art_design: {
      description: "调用美术总监Agent，确定游戏的视觉风格。输出纯文本艺术设计理念。",
      inputSchema: z.object({
        gameDesignJson: z.string().describe("game_design工具输出的JSON字符串"),
        stylePreference: z.string().optional().describe("用户偏好的风格"),
      }),
      execute: async ({ gameDesignJson, stylePreference }: { gameDesignJson: string; stylePreference?: string }) => {
        const artPrompt = `You are a creative game art director. Design a unique visual identity for this game.

Game Design: ${gameDesignJson}
${stylePreference ? `User Style Preference: ${stylePreference}` : ''}

Write a concise art direction document (in plain text) covering:
- Overall visual style and mood
- Color palette and why
- Character visual design
- Environment/background style
- UI design approach
- Key visual principles for consistency

Be creative and specific. This will guide all visual assets for the game.`;

        try {
          const result = await generateText({
            model: getUtilityModel(),
            prompt: artPrompt,
          });

          const artStyle = result.text;

          await ensureNewVersion();
          await writeFileStep(projectId, workingVersion, ".mimo/art-style.md", artStyle);

          return {
            success: true,
            message: "Art style guide created",
            artStyle: artStyle,
            savedTo: ".mimo/art-style.md"
          };
        } catch (error) {
          return {
            success: false,
            error: `Failed to generate art style: ${error instanceof Error ? error.message : 'Unknown error'}`
          };
        }
      },
    },

    character_design: {
      description: "调用角色设计师Agent，设计游戏中角色的性格、对话风格和说话语气。在game_design后调用。",
      inputSchema: z.object({
        gameDesign: z.string().describe("game_design工具的输出内容"),
        characters: z.string().optional().describe("需要设计的角色列表，逗号分隔"),
      }),
      execute: async ({ gameDesign, characters }: { gameDesign: string; characters?: string }) => {
        const characterPrompt = `You are a character designer and narrative writer. Design detailed character profiles for this game.

Game Design:
${gameDesign}
${characters ? `Characters to design: ${characters}` : ''}

For each character in the game, write a detailed profile covering:

1. **Basic Info**
   - Name and role in the game
   - Background and motivation

2. **Personality Traits**
   - Core personality (e.g., cheerful, serious, mysterious)
   - Strengths and flaws
   - How they react under pressure

3. **Dialogue Style**
   - Speaking tone (formal, casual, poetic, etc.)
   - Vocabulary level and word choices
   - Catchphrases or verbal tics
   - Example dialogue lines (3-5 examples)

4. **Interaction Patterns**
   - How they address the player
   - How they react to different situations (success, failure, danger)
   - Relationship dynamics with other characters

Be creative and make each character distinct and memorable.`;

        try {
          const result = await generateText({
            model: getUtilityModel(),
            prompt: characterPrompt,
          });

          const characterDesign = result.text;

          await ensureNewVersion();
          await writeFileStep(projectId, workingVersion, ".mimo/character-design.md", characterDesign);

          return {
            success: true,
            message: "Character design document created",
            characterDesign: characterDesign,
            savedTo: ".mimo/character-design.md"
          };
        } catch (error) {
          return {
            success: false,
            error: `Failed to generate character design: ${error instanceof Error ? error.message : 'Unknown error'}`
          };
        }
      },
    },

    prompt_engineering: {
      description: "调用提示词工程师Agent，根据游戏设计、美术风格和角色设计，生成AI交互的提示词规范。确保游戏中AI的回复格式和风格一致。",
      inputSchema: z.object({
        gameDesign: z.string().describe("game_design工具的输出内容"),
        artStyle: z.string().optional().describe("art_design工具的输出内容"),
        characterDesign: z.string().optional().describe("character_design工具的输出内容"),
      }),
      execute: async ({ gameDesign, artStyle, characterDesign }: { gameDesign: string; artStyle?: string; characterDesign?: string }) => {
        const promptEngPrompt = `You are a prompt engineering expert for AI-powered games. Create comprehensive prompt guidelines.

Game Design:
${gameDesign}

${artStyle ? `Art Style:\n${artStyle}\n` : ''}
${characterDesign ? `Character Design:\n${characterDesign}\n` : ''}

Create a detailed prompt engineering guide covering:

1. **Response Format Standards**
   - JSON schema for structured responses (if applicable)
   - Text formatting rules (markdown, plain text, etc.)
   - Length guidelines for different response types

2. **Tone and Voice Guidelines**
   - Overall narrative tone for the game
   - How to maintain consistency across interactions
   - Language style (formal, casual, dramatic, etc.)

3. **Character Voice Templates**
   - System prompt template for each character
   - Example prompts and expected responses
   - How characters should address the player

4. **Context Management**
   - What context to include in prompts
   - How to handle game state in prompts
   - Memory and continuity guidelines

5. **Edge Case Handling**
   - How to handle unexpected player input
   - Fallback responses
   - Error recovery patterns

6. **Example Prompts**
   - 3-5 complete prompt examples for common scenarios
   - Expected output format for each

Make it practical and directly usable for implementation.`;

        try {
          const result = await generateText({
            model: getUtilityModel(),
            prompt: promptEngPrompt,
          });

          const promptGuide = result.text;

          await ensureNewVersion();
          await writeFileStep(projectId, workingVersion, ".mimo/prompt-engineering.md", promptGuide);

          return {
            success: true,
            message: "Prompt engineering guide created",
            promptGuide: promptGuide,
            savedTo: ".mimo/prompt-engineering.md"
          };
        } catch (error) {
          return {
            success: false,
            error: `Failed to generate prompt engineering guide: ${error instanceof Error ? error.message : 'Unknown error'}`
          };
        }
      },
    },

    // Convention v2+ tools (TypeScript project support)
    ...(conventionVer && conventionVer >= 2 ? {
      initialize_project: {
        description: "Initialize a new project from a template. Call this first when creating a new game. Available templates: react, react_pixijs, react_threejs.",
        inputSchema: z.object({
          template: z.enum(["react", "react_pixijs", "react_threejs"]),
        }),
        execute: async ({ template }: { template: string }) => {
          // 1. Check existing files (exclude .mimo/)
          const existingFiles = await listFilesStep(projectId, workingVersion);
          const nonMimoFiles = (existingFiles.files || []).filter(
            (f: { path: string }) => !f.path.startsWith('.mimo/')
          );

          if (nonMimoFiles.length > 0) {
            return {
              success: false,
              error: `Project already has ${nonMimoFiles.length} files. initialize_project can only be used on empty projects.`,
            };
          }

          // 2. Create new version
          await ensureNewVersion();

          // 3. Copy sample files
          try {
            const result = await blob.copySampleToProject(template, projectId, workingVersion);
            return {
              success: true,
              template,
              copiedFiles: result.copiedFiles,
              message: `Project initialized with "${template}" template. ${result.copiedFiles.length} files copied.`,
            };
          } catch (error) {
            return {
              success: false,
              error: `Failed to initialize project: ${error instanceof Error ? error.message : 'Unknown error'}`,
            };
          }
        },
      },

      tsc_check: {
        description: "Run TypeScript type checking on project files. Call after making changes to .ts/.tsx files to verify there are no type errors.",
        inputSchema: z.object({}),
        execute: async () => {
          try {
            const { runTscCheck } = await import('@/lib/agent/tsc-check');
            const result = await runTscCheck(projectId, workingVersion);

            if (result.filesChecked === 0) {
              return {
                success: true,
                message: "No TypeScript files found in the project.",
                filesChecked: 0,
              };
            }

            if (result.success) {
              return {
                success: true,
                message: `Type check passed! ${result.filesChecked} files checked, no errors.`,
                filesChecked: result.filesChecked,
              };
            }

            // Format diagnostics for the agent (limit to 50)
            const displayDiagnostics = result.diagnostics.slice(0, 50);
            const diagnosticLines = displayDiagnostics.map(
              (d) => `${d.file}:${d.line}:${d.column} - ${d.severity} TS${d.code}: ${d.message}`
            );

            return {
              success: false,
              message: `Type check failed: ${result.errorCount} error(s), ${result.warningCount} warning(s) in ${result.filesChecked} files.`,
              diagnostics: diagnosticLines.join('\n'),
              errorCount: result.errorCount,
              warningCount: result.warningCount,
              filesChecked: result.filesChecked,
              truncated: result.diagnostics.length > 50,
            };
          } catch (error) {
            return {
              success: false,
              error: `tsc_check failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
            };
          }
        },
      },
    } : {}),
    skill: {
      description: availableSkillsDescription,
      inputSchema: z.object({
        name: z.string().describe("The skill name from the available_skills list"),
      }),
      execute: async ({ name }: { name: string }) => {
        const skill = skillCatalog.merged[name];
        if (!skill) {
          return {
            success: false,
            error: `Skill "${name}" not found.`,
            availableSkills: discoveredSkills.map((item) => item.name),
          };
        }

        try {
          const content = await loadSkillContent(skill.location);
          return {
            success: true,
            name: skill.name,
            description: skill.description,
            source: skill.source,
            baseDirectory: skill.location.replace(/[\\\/]SKILL\.md$/i, ""),
            content,
          };
        } catch (error) {
          return {
            success: false,
            error: error instanceof Error ? error.message : "Failed to load skill",
          };
        }
      },
    },
  };

  const isPlanMode = executionMode === 'plan';

  // Use streamText to generate response
  const isCustom = modelConfig.isCustom === true;
  const model = isCustom
    ? resolveCustomModel(modelConfig as CustomModelConfig, userApiKeys!)
    : resolveModel(modelConfig as ModelConfig);

  console.log("[generateStep] Using model:", modelConfig.id, "isPaid:", modelConfig.isPaid, "isCustom:", isCustom);

  // Plan mode is chat-only: do not expose any tool calls that can write or mutate project state.
  // This ensures we can still persist messages while preventing durable version bumps and blob writes.
  const planSafeTools = Object.fromEntries(
    Object.entries(tools).filter(([key]) => key === 'readFile' || key === 'listFiles' || key === 'loadSkill')
  );

  // Remove generateImage tool for free models and custom models (user's key doesn't cover our image gen)
  const availableTools = isPlanMode
    ? planSafeTools
    : ((isCustom || !modelConfig.isPaid)
        ? Object.fromEntries(Object.entries(tools).filter(([key]) => key !== 'generateImage'))
        : tools);

  const result = streamText({
    model,
    system: systemPrompt,
    messages,
    tools: availableTools,
    stopWhen: stepCountIs(10),
    experimental_telemetry: {
      isEnabled: true,
      functionId: "chat-workflow",
      metadata: {
        projectId,
        modelId: modelConfig.id,
      },
      recordInputs: true,
      recordOutputs: true,
    },
  });

  // Write stream data to workflow stream
  let fullText = "";
  const toolCalls: Array<{
    toolCallId: string;
    toolName: string;
    args: Record<string, unknown>;
  }> = [];

  // Use toUIMessageStream to convert to UIMessageChunk format expected by client
  const uiStream = result.toUIMessageStream();

  try {
    for await (const chunk of uiStream) {
      // Serialize UI message chunk to SSE format and write to stream
      // HTTP response stream only accepts string/Buffer/Uint8Array
      await writer.write(`data: ${JSON.stringify(chunk)}\n\n`);

      // Collect full text
      if (chunk.type === "text-delta") {
        fullText += chunk.delta;
      }

      // Collect tool calls (tool-input-available indicates tool call input is complete)
      if (chunk.type === "tool-input-available") {
        console.log("[generateStep] Tool call detected:", chunk.toolName);
        toolCalls.push({
          toolCallId: chunk.toolCallId,
          toolName: chunk.toolName,
          args: chunk.input as Record<string, unknown>,
        });
      }
    }

    // Send completion signal
    await writer.write(`data: [DONE]\n\n`);

    // Get token usage from the result
    // AI SDK uses inputTokens/outputTokens, we map to promptTokens/completionTokens for billing
    const finalUsage = await result.usage;
    const usage = (finalUsage && finalUsage.inputTokens !== undefined && finalUsage.outputTokens !== undefined) ? {
      promptTokens: finalUsage.inputTokens,
      completionTokens: finalUsage.outputTokens,
    } : undefined;

    // Get the complete response messages (includes tool calls with thought signatures for Gemini)
    // This is critical for multi-turn tool calling with Gemini 3 models
    const responseData = await result.response;
    const responseMessages = responseData?.messages as ModelMessage[] | undefined;

    console.log("[generateStep] Stream completed, collected:", {
      textLength: fullText.length,
      toolCallsCount: toolCalls.length,
      toolNames: toolCalls.map(tc => tc.toolName),
      newVersion: newVersionCreated,
      usage,
      responseMessagesCount: responseMessages?.length,
    });

    return { text: fullText, toolCalls, newVersion: newVersionCreated, usage, responseMessages };
  } finally {
    // Ensure writer is closed
    await writer.close();
  }
}

// ============================================
// Main Workflow
// ============================================

export interface ChatWorkflowInput {
  messages: ModelMessage[];
  systemPrompt: string;
  projectId: string;
  version: number;
  userId: string;
  selectedModel?: AnyModelId;
  conventionVer?: number;
  isCustomModel?: boolean;
  contextLimits?: ContextLimits;
  customModelBaseUrl?: string;
  executionMode?: ExecutionMode;
}

export interface ChatWorkflowResult {
  text: string;
  toolCalls: Array<{
    toolCallId: string;
    toolName: string;
    args: Record<string, unknown>;
  }>;
}

/**
 * Main Chat Workflow
 * Resumable and retryable AI conversation workflow
 */
export async function chatWorkflow(
  input: ChatWorkflowInput
): Promise<ChatWorkflowResult> {
  "use workflow";

  const {
    messages,
    systemPrompt,
    projectId,
    version,
    userId,
    selectedModel,
    conventionVer,
    isCustomModel,
    contextLimits,
    customModelBaseUrl,
    executionMode = 'build',
  } = input;

  // Get model configuration
  let modelConfig: AnyModelConfig;
  let userApiKeys: UserApiKeys | undefined;

  if (isCustomModel && selectedModel && isCustomModelId(selectedModel)) {
    modelConfig = buildCustomModelConfig(selectedModel, {
      contextLength: contextLimits?.contextLength,
      maxOutputTokens: contextLimits?.maxOutputTokens,
      baseUrl: customModelBaseUrl,
    });
    userApiKeys = await fetchUserApiKeysStep(userId);
  } else {
    modelConfig = getModelConfig(selectedModel);
  }

  console.log("[chatWorkflow] Starting workflow for project:", projectId, "version:", version, "model:", modelConfig.id, "isCustom:", isCustomModel, "conventionVer:", conventionVer);

  // 1. Execute LLM generation step
  const result = await generateStep(systemPrompt, messages, projectId, version, modelConfig, userId, conventionVer, userApiKeys, executionMode);

  console.log("[chatWorkflow] LLM generation completed:", {
    textLength: result.text?.length,
    toolCallsCount: result.toolCalls?.length,
    toolNames: result.toolCalls?.map(tc => tc.toolName),
    newVersion: result.newVersion,
    usage: result.usage,
  });

  // 2. Save assistant message to database (persistence guaranteed by step)
  // Version management is handled in generateStep (new version created on first write)
  // Now also saves rawMessages for complete tool call history (including thought signatures)
  console.log("[chatWorkflow] Saving assistant message...");
  await saveAssistantMessageStep(
    projectId,
    result.text,
    result.toolCalls || [],
    result.responseMessages,  // Complete AI SDK messages for multi-turn reconstruction
    result.newVersion,  // Use new version number returned by generateStep
    version
  );

  // 3. Charge billing for paid official models (skip for custom models)
  if (!isCustomModel && modelConfig.isPaid && result.usage) {
    console.log("[chatWorkflow] Charging billing for paid model...");
    await chargeBillingStep(
      userId,
      projectId, // Using projectId as gameId
      result.usage.promptTokens,
      result.usage.completionTokens,
      modelConfig
    );
  }

  // 4. Post-usage compaction guard
  if (contextLimits && result.usage) {
    const overflow = shouldCompactByUsage({
      promptTokens: result.usage.promptTokens,
      completionTokens: result.usage.completionTokens,
      limits: contextLimits,
    });
    if (overflow) {
      console.log("[chatWorkflow] Post-usage compaction triggered");
      await compactContextStep(projectId);
    }
  }

  console.log("[chatWorkflow] Workflow completed successfully");

  return result;
}
