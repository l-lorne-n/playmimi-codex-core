import { streamText, type CoreMessage } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { auth } from '@clerk/nextjs/server';
import { db, projects, messages } from '@/lib/db';
import { eq } from 'drizzle-orm';
import { createAgentTools } from '@/lib/agent/tools';
import { buildSystemPrompt } from '@/lib/agent/system-prompt';
import * as blob from '@/lib/blob';

// 初始化 Google AI
const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_AI_API_KEY,
});

export async function POST(request: Request) {
  // 验证用户身份
  const { userId } = await auth();
  if (!userId) {
    return new Response('Unauthorized', { status: 401 });
  }

  const body = await request.json();
  const { projectId, message } = body as {
    projectId: string;
    message: string;
  };

  if (!projectId || !message) {
    return new Response('Missing projectId or message', { status: 400 });
  }

  // 获取项目信息
  const project = await db.query.projects.findFirst({
    where: eq(projects.id, projectId),
  });

  if (!project) {
    return new Response('Project not found', { status: 404 });
  }

  if (project.userId !== userId) {
    return new Response('Forbidden', { status: 403 });
  }

  // 获取历史消息
  const historyMessages = await db.query.messages.findMany({
    where: eq(messages.projectId, projectId),
    orderBy: (messages, { asc }) => [asc(messages.createdAt)],
  });

  // 获取当前文件列表
  const files = await blob.listFiles(projectId, project.currentVersion);
  const fileList = files.map((f) => f.path);

  // 构建 System Prompt
  const systemPrompt = buildSystemPrompt({
    gameId: project.playkitGameId,
    currentVersion: project.currentVersion,
    fileList,
  });

  // 构建消息历史
  const coreMessages: CoreMessage[] = historyMessages.map((m) => ({
    role: m.role as 'user' | 'assistant',
    content: m.content,
  }));

  // 添加当前用户消息
  coreMessages.push({ role: 'user', content: message });

  // 保存用户消息到数据库
  await db.insert(messages).values({
    projectId,
    role: 'user',
    content: message,
  });

  // 创建 Agent 工具
  const tools = createAgentTools(projectId, project.currentVersion);

  // 流式生成响应
  const result = streamText({
    model: google('gemini-2.5-flash-preview-05-20'),
    system: systemPrompt,
    messages: coreMessages,
    tools,
    maxSteps: 10, // 允许多步工具调用
    onFinish: async ({ text, toolCalls }) => {
      // 检查是否有文件写入操作
      const hasFileWrite = toolCalls?.some(
        (tc) => tc.toolName === 'writeFile' || tc.toolName === 'deleteFile'
      );

      // 如果有文件变更，创建新版本
      let newVersion: number | undefined;
      if (hasFileWrite) {
        newVersion = project.currentVersion + 1;
        
        // 复制当前版本到新版本
        await blob.copyVersion(projectId, project.currentVersion, newVersion);
        
        // 更新项目版本号
        await db
          .update(projects)
          .set({ 
            currentVersion: newVersion,
            updatedAt: new Date(),
          })
          .where(eq(projects.id, projectId));
      }

      // 保存 AI 响应到数据库
      await db.insert(messages).values({
        projectId,
        role: 'assistant',
        content: text,
        toolCalls: toolCalls?.map((tc) => ({
          id: tc.toolCallId,
          toolName: tc.toolName,
          input: tc.args as Record<string, unknown>,
        })),
        versionCreated: newVersion,
      });
    },
  });

  // 返回流式响应
  return result.toDataStreamResponse();
}
