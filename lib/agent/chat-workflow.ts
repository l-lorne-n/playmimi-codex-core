/**
 * PlayMimi Chat Workflow
 * Resumable AI conversation workflow using Workflow DevKit
 */
import { streamText, stepCountIs } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { getWritable } from "workflow";
import { z } from "zod";
import * as blob from "@/lib/blob";
import { generateImage as aiGenerateImage } from "./image";
import type { ModelMessage } from "ai";
import { MODELS, getModelConfig, DEFAULT_MODEL, type ModelId, type ModelConfig } from "@/lib/models/config";

// Initialize Google AI
const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_AI_API_KEY,
});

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

/**
 * Save Assistant message to database - with automatic retry
 */
async function saveAssistantMessageStep(
  projectId: string,
  content: string,
  toolCalls: ToolCallData[],
  versionCreated: number | undefined,
  versionBefore: number
) {
  "use step";

  const { db, messages } = await import("@/lib/db");

  await db.insert(messages).values({
    projectId,
    role: "assistant",
    content: content || "",
    toolCalls: toolCalls.map(tc => ({
      id: tc.toolCallId,
      toolName: tc.toolName,
      input: tc.args,
    })),
    versionCreated,
    versionBefore,
  });

  console.log("[saveAssistantMessageStep] Assistant message saved to database");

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
    provider: modelConfig.provider,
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
  modelConfig: ModelConfig
): Promise<{
  text: string;
  toolCalls: Array<{ toolCallId: string; toolName: string; args: Record<string, unknown> }>;
  newVersion?: number;
  usage?: { promptTokens: number; completionTokens: number };
}> {
  "use step";

  // Get writable stream (writes SSE format strings)
  const writable = getWritable<string>();
  const writer = writable.getWriter();

  // Version management state
  let workingVersion = version;
  let newVersionCreated: number | undefined = undefined;

  /**
   * Ensure new version is created (called on first write operation)
   * Copy current version to new version and update DB
   */
  async function ensureNewVersion(): Promise<number> {
    if (newVersionCreated !== undefined) {
      return newVersionCreated;
    }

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
  }

  // Define tools
  const tools = {
    plan: {
      description: "Before making significant changes, present a modification plan to the user for approval. User can approve, reject, or request modifications. ALWAYS use this tool before creating or modifying multiple files. After calling this tool, WAIT for user's response before proceeding.",
      inputSchema: z.object({
        title: z.string().describe("Plan title - brief description of what will be done"),
        steps: z.array(z.object({
          action: z.enum(["create", "modify", "delete", "generate_image", "other"]).describe("Action type"),
          target: z.string().describe("Target (file path or description)"),
          description: z.string().describe("Detailed description of this step"),
        })).describe("List of planned steps"),
        summary: z.string().optional().describe("Additional notes, considerations, or technical approach"),
      }),
      execute: async ({ title, steps, summary }: {
        title: string;
        steps: Array<{ action: string; target: string; description: string }>;
        summary?: string;
      }) => {
        // Return the plan summary and wait for user approval
        const stepsText = steps.map((s, i) => `${i + 1}. [${s.action}] ${s.target}: ${s.description}`).join('\n');
        return {
          success: true,
          status: 'waiting_for_approval',
          plan: {
            title,
            steps,
            summary,
          },
          message: `Plan "${title}" has been presented to user. Steps:\n${stepsText}\n\nWaiting for user approval. DO NOT proceed until user responds with approval.`,
        };
      },
    },
    writeFile: {
      description: "Create a new file or completely rewrite an existing file. For existing files, prefer using editFile for incremental modifications.",
      inputSchema: z.object({
        path: z.string().describe("File path"),
        content: z.string().describe("File content"),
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
      description: "Precisely modify code in a file. Use oldString to specify the original text to replace, newString for the new text. Must read the file with readFile before editing.",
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
      description: "Generate an image using AI and save it to the specified path",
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
        return generateImageStep(projectId, workingVersion, prompt, path, size);
      },
    },
  };

  // Use streamText to generate response
  // Select model based on provider and environment
  // gatewayOnly models (like Claude) can only be accessed through gateway
  const useGateway = modelConfig.gatewayOnly || 
    process.env.DEFAULT_AI_PROVIDER === "GATEWAY" || 
    !process.env.DEFAULT_AI_PROVIDER;
  const model = useGateway
    ? modelConfig.gatewayId
    : google(modelConfig.googleSdkId);

  console.log("[generateStep] Using model:", modelConfig.id, "isPaid:", modelConfig.isPaid);

  const result = streamText({
    model,
    system: systemPrompt,
    messages,
    tools,
    stopWhen: stepCountIs(10),
    experimental_telemetry: {
      isEnabled: true,
      functionId: "chat-workflow",
      metadata: {
        projectId,
        modelId: modelConfig.id,
        provider: modelConfig.provider,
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

    console.log("[generateStep] Stream completed, collected:", {
      textLength: fullText.length,
      toolCallsCount: toolCalls.length,
      toolNames: toolCalls.map(tc => tc.toolName),
      newVersion: newVersionCreated,
      usage,
    });

    return { text: fullText, toolCalls, newVersion: newVersionCreated, usage };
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
  selectedModel?: ModelId;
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

  const { messages, systemPrompt, projectId, version, userId, selectedModel } = input;

  // Get model configuration
  const modelConfig = getModelConfig(selectedModel);

  console.log("[chatWorkflow] Starting workflow for project:", projectId, "version:", version, "model:", modelConfig.id);

  // 1. Execute LLM generation step
  const result = await generateStep(systemPrompt, messages, projectId, version, modelConfig);

  console.log("[chatWorkflow] LLM generation completed:", {
    textLength: result.text?.length,
    toolCallsCount: result.toolCalls?.length,
    toolNames: result.toolCalls?.map(tc => tc.toolName),
    newVersion: result.newVersion,
    usage: result.usage,
  });

  // 2. Save assistant message to database (persistence guaranteed by step)
  // Version management is handled in generateStep (new version created on first write)
  console.log("[chatWorkflow] Saving assistant message...");
  await saveAssistantMessageStep(
    projectId,
    result.text,
    result.toolCalls || [],
    result.newVersion,  // Use new version number returned by generateStep
    version
  );

  // 3. Charge billing for paid models
  if (modelConfig.isPaid && result.usage) {
    console.log("[chatWorkflow] Charging billing for paid model...");
    await chargeBillingStep(
      userId,
      projectId, // Using projectId as gameId
      result.usage.promptTokens,
      result.usage.completionTokens,
      modelConfig
    );
  }

  console.log("[chatWorkflow] Workflow completed successfully");

  return result;
}
