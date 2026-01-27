/**
 * PlayMimi Chat Workflow
 * 使用 Workflow DevKit 实现可恢复的 AI 对话流程
 */
import { streamText, stepCountIs } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { getWritable } from "workflow";
import { z } from "zod";
import * as blob from "@/lib/blob";
import { generateImage as aiGenerateImage } from "./image";
import type { ModelMessage } from "ai";
import { MODELS, getModelConfig, DEFAULT_MODEL, type ModelId, type ModelConfig } from "@/lib/models/config";

// 初始化 Google AI
const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_AI_API_KEY,
});

// ============================================
// Step Functions (带自动重试能力)
// ============================================

/**
 * 写入文件 - 带自动重试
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
 * 读取文件 - 带自动重试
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
 * 列出文件 - 带自动重试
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
 * 删除文件 - 带自动重试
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
 * 保存 Assistant 消息到数据库 - 带自动重试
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
 * 更新项目版本号 - 带自动重试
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
 * 生成图片 - 带自动重试
 * @param path 完整文件路径，由 agent 决定（如 "assets/girl.png"）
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
    // 生成图片，返回 base64 和 mimeType
    const imageResult = await aiGenerateImage(prompt, size);

    // 上传到 agent 指定的路径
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
 * LLM 生成步骤 - 带自动重试
 * 版本管理：第一次写操作时创建新版本，后续操作在新版本下进行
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

  // 获取可写流（写入 SSE 格式字符串）
  const writable = getWritable<string>();
  const writer = writable.getWriter();

  // 版本管理状态
  let workingVersion = version;
  let newVersionCreated: number | undefined = undefined;

  /**
   * 确保新版本已创建（首次写操作时调用）
   * 复制当前版本到新版本，并更新 DB
   */
  async function ensureNewVersion(): Promise<number> {
    if (newVersionCreated !== undefined) {
      return newVersionCreated;
    }

    const newVersion = version + 1;
    console.log(`[generateStep] First write detected, creating version ${newVersion}`);

    // 复制当前版本到新版本
    await blob.copyVersion(projectId, version, newVersion);

    // 更新数据库版本号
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

        // 截取指定范围的行
        const endLine = Math.min(startLine + maxLines - 1, totalLines);
        const selectedLines = lines.slice(startLine - 1, endLine);

        // 添加行号并截断过长的行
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
      description: "精确修改文件中的代码。使用 oldString 指定要替换的原文本，newString 指定新文本。修改前必须先用 readFile 读取文件。",
      inputSchema: z.object({
        path: z.string().describe("文件路径"),
        oldString: z.string().describe("要替换的原文本（需在文件中唯一匹配）"),
        newString: z.string().describe("替换后的新文本"),
        replaceAll: z.boolean().optional().describe("是否替换所有匹配项，默认 false"),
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
        // 1. 读取当前文件内容
        const readResult = await readFileStep(projectId, workingVersion, path);
        if (!readResult.success || readResult.content === undefined) {
          return { success: false, error: `文件不存在: ${path}` };
        }

        const content = readResult.content;

        // 2. 精确匹配查找
        const exactMatches: number[] = [];
        let searchIndex = 0;
        while (true) {
          const foundIndex = content.indexOf(oldString, searchIndex);
          if (foundIndex === -1) break;
          exactMatches.push(foundIndex);
          searchIndex = foundIndex + 1;
        }

        // 3. 如果精确匹配失败，尝试模糊匹配（忽略缩进差异）
        let fuzzyMatch = false;
        let normalizedOldString = oldString;
        if (exactMatches.length === 0) {
          // 规范化空白字符进行模糊匹配
          const normalizeWhitespace = (s: string) =>
            s.split('\n').map(line => line.trim()).join('\n');

          const normalizedContent = normalizeWhitespace(content);
          normalizedOldString = normalizeWhitespace(oldString);

          if (normalizedContent.includes(normalizedOldString)) {
            // 找到模糊匹配，尝试在原文中定位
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
                // 找到匹配位置，计算实际的 oldString（保留原始缩进）
                const actualOldLines = lines.slice(i, i + oldLines.length);
                oldString = actualOldLines.join('\n');
                exactMatches.push(content.indexOf(oldString));
                fuzzyMatch = true;
                break;
              }
            }
          }
        }

        // 4. 验证匹配结果
        if (exactMatches.length === 0) {
          // 提供更有帮助的错误信息
          const preview = oldString.slice(0, 100).replace(/\n/g, '\\n');
          return {
            success: false,
            error: `未找到匹配内容: "${preview}${oldString.length > 100 ? '...' : ''}"。请确保 oldString 与文件内容完全一致（包括空格和换行）。建议先使用 readFile 查看文件内容。`
          };
        }

        if (exactMatches.length > 1 && !replaceAll) {
          // 找到多个匹配，需要更多上下文
          const lines = content.split('\n');
          const matchLocations = exactMatches.map(pos => {
            const linesBefore = content.slice(0, pos).split('\n');
            return linesBefore.length;
          });
          return {
            success: false,
            error: `找到 ${exactMatches.length} 个匹配（行 ${matchLocations.join(', ')}）。请提供更多上下文使 oldString 唯一匹配，或设置 replaceAll: true 替换所有匹配。`
          };
        }

        // 5. 执行替换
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

        // 6. 写入文件
        await writeFileStep(projectId, workingVersion, path, newContent);

        // 7. 返回结果摘要
        const oldLines = oldString.split('\n').length;
        const newLines = newString.split('\n').length;
        const lineDiff = newLines - oldLines;

        return {
          success: true,
          path,
          replacementCount,
          fuzzyMatch,
          summary: `已${replaceAll ? '全部' : ''}替换 ${replacementCount} 处匹配。行数变化: ${lineDiff >= 0 ? '+' : ''}${lineDiff}`,
        };
      },
    },
    searchCode: {
      description: "在项目代码中搜索文本或正则表达式，帮助定位代码位置。",
      inputSchema: z.object({
        pattern: z.string().describe("搜索文本或正则表达式"),
        filePattern: z.string().optional().describe("文件过滤模式，如 '*.js' 或 '*.html'"),
      }),
      execute: async ({ pattern, filePattern }: { pattern: string; filePattern?: string }) => {
        // 1. 获取文件列表
        const filesResult = await listFilesStep(projectId, workingVersion);
        if (!filesResult.success) {
          return { success: false, error: "无法获取文件列表" };
        }

        const files = filesResult.files || [];

        // 2. 过滤文件
        let targetFiles = files.map(f => f.path);
        if (filePattern) {
          const regex = new RegExp(
            '^' + filePattern.replace(/\./g, '\\.').replace(/\*/g, '.*') + '$'
          );
          targetFiles = targetFiles.filter(f => regex.test(f));
        }

        // 3. 搜索每个文件
        const results: Array<{ file: string; matches: Array<{ line: number; content: string }> }> = [];
        let searchRegex: RegExp;
        try {
          searchRegex = new RegExp(pattern, 'gi');
        } catch {
          // 如果不是有效正则，当作普通文本搜索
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
              searchRegex.lastIndex = 0; // 重置正则状态
            }
          });

          if (fileMatches.length > 0) {
            results.push({ file: filePath, matches: fileMatches });
          }
        }

        // 4. 格式化输出
        if (results.length === 0) {
          return { success: true, message: `未找到匹配 "${pattern}" 的内容`, matches: [] };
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
      description: "列出项目所有文件",
      inputSchema: z.object({}),
      execute: async () => {
        return listFilesStep(projectId, workingVersion);
      },
    },
    deleteFile: {
      description: "删除项目中的文件",
      inputSchema: z.object({
        path: z.string().describe("文件路径"),
      }),
      execute: async ({ path }: { path: string }) => {
        await ensureNewVersion();
        return deleteFileStep(projectId, workingVersion, path);
      },
    },
    generateImage: {
      description: "使用 AI 生成图片并保存到指定路径",
      inputSchema: z.object({
        prompt: z.string().describe("图片描述"),
        path: z.string().describe("保存路径，如 assets/girl.png"),
        size: z
          .enum(["256x256", "512x512", "1024x1024"])
          .optional()
          .describe("图片尺寸"),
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

  // 使用 streamText 生成响应
  // 根据 provider 和环境选择模型
  // gatewayOnly 模型（如 Claude）只能通过 gateway 访问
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
      isEnabled: true
    }
  });

  // 将流数据写入 workflow 流
  let fullText = "";
  const toolCalls: Array<{
    toolCallId: string;
    toolName: string;
    args: Record<string, unknown>;
  }> = [];

  // 使用 toUIMessageStream 转换为客户端期望的 UIMessageChunk 格式
  const uiStream = result.toUIMessageStream();

  try {
    for await (const chunk of uiStream) {
      // 将 UI 消息块序列化为 SSE 格式写入流
      // HTTP 响应流只接受 string/Buffer/Uint8Array
      await writer.write(`data: ${JSON.stringify(chunk)}\n\n`);

      // 收集完整文本
      if (chunk.type === "text-delta") {
        fullText += chunk.delta;
      }

      // 收集工具调用（tool-input-available 表示工具调用输入已完成）
      if (chunk.type === "tool-input-available") {
        console.log("[generateStep] Tool call detected:", chunk.toolName);
        toolCalls.push({
          toolCallId: chunk.toolCallId,
          toolName: chunk.toolName,
          args: chunk.input as Record<string, unknown>,
        });
      }
    }

    // 发送完成信号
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
    // 确保关闭 writer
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
 * 主聊天 Workflow
 * 可恢复、可重试的 AI 对话流程
 */
export async function chatWorkflow(
  input: ChatWorkflowInput
): Promise<ChatWorkflowResult> {
  "use workflow";

  const { messages, systemPrompt, projectId, version, userId, selectedModel } = input;

  // Get model configuration
  const modelConfig = getModelConfig(selectedModel);

  console.log("[chatWorkflow] Starting workflow for project:", projectId, "version:", version, "model:", modelConfig.id);

  // 1. 执行 LLM 生成步骤
  const result = await generateStep(systemPrompt, messages, projectId, version, modelConfig);

  console.log("[chatWorkflow] LLM generation completed:", {
    textLength: result.text?.length,
    toolCallsCount: result.toolCalls?.length,
    toolNames: result.toolCalls?.map(tc => tc.toolName),
    newVersion: result.newVersion,
    usage: result.usage,
  });

  // 2. 保存 assistant 消息到数据库（由 step 保证持久化）
  // 版本管理已在 generateStep 中处理（首次写操作时创建新版本）
  console.log("[chatWorkflow] Saving assistant message...");
  await saveAssistantMessageStep(
    projectId,
    result.text,
    result.toolCalls || [],
    result.newVersion,  // 使用 generateStep 返回的新版本号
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
