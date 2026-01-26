import { tool } from 'ai';
import { z } from 'zod';
import * as blob from '@/lib/blob';
import { generateImage as aiGenerateImage } from './image';

/**
 * 创建 Agent 工具集
 * @param projectId 当前项目 ID
 * @param currentVersion 当前版本号
 */
export function createAgentTools(projectId: string, currentVersion: number) {
  return {
    /**
     * 写入/更新文件
     */
    writeFile: tool({
      description: '写入或更新项目中的文件。用于创建 HTML、CSS、JS 文件或资源文件。',
      inputSchema: z.object({
        path: z.string().describe('文件路径，如 "index.html"、"style.css"、"script.js" 或 "assets/image.png"'),
        content: z.string().describe('文件内容'),
      }),
      execute: async ({ path, content }: { path: string; content: string }) => {
        const url = await blob.writeFile(projectId, currentVersion, path, content);
        return { success: true, path, url };
      },
    }),

    /**
     * 读取文件内容
     */
    readFile: tool({
      description: '读取项目中指定文件的内容。可以读取任何版本的文件。',
      inputSchema: z.object({
        path: z.string().describe('文件路径'),
        version: z.number().optional().describe('版本号，不指定则读取当前版本'),
      }),
      execute: async ({ path, version }: { path: string; version?: number }) => {
        const targetVersion = version ?? currentVersion;
        const content = await blob.readFile(projectId, targetVersion, path);
        
        if (content === null) {
          return { success: false, error: `文件不存在: ${path}` };
        }
        
        return { success: true, path, content };
      },
    }),

    /**
     * 列出项目所有文件
     */
    listFiles: tool({
      description: '列出项目中的所有文件。可以查看任何版本的文件列表。',
      inputSchema: z.object({
        version: z.number().optional().describe('版本号，不指定则列出当前版本'),
      }),
      execute: async ({ version }: { version?: number }) => {
        const targetVersion = version ?? currentVersion;
        const files = await blob.listFiles(projectId, targetVersion);
        
        return {
          success: true,
          version: targetVersion,
          files: files.map((f) => ({ path: f.path, size: f.size })),
        };
      },
    }),

    /**
     * 删除文件
     */
    deleteFile: tool({
      description: '删除项目中的指定文件。只能删除当前版本的文件。',
      inputSchema: z.object({
        path: z.string().describe('要删除的文件路径'),
      }),
      execute: async ({ path }: { path: string }) => {
        await blob.deleteFile(projectId, currentVersion, path);
        return { success: true, path, message: `已删除: ${path}` };
      },
    }),

    /**
     * 生成图片
     */
    generateImage: tool({
      description: '使用 AI 生成图片并保存到项目的 assets 文件夹。',
      inputSchema: z.object({
        prompt: z.string().describe('图片描述，用于生成图片'),
        filename: z.string().describe('保存的文件名，如 "background.png"'),
        size: z.enum(['256x256', '512x512', '1024x1024']).optional().describe('图片尺寸'),
      }),
      execute: async ({ prompt, filename, size }: { prompt: string; filename: string; size?: '256x256' | '512x512' | '1024x1024' }) => {
        try {
          const imageUrl = await aiGenerateImage(prompt, size);
          
          // 下载图片并保存到 Blob
          const response = await fetch(imageUrl);
          const imageBuffer = await response.arrayBuffer();
          const base64 = Buffer.from(imageBuffer).toString('base64');
          const dataUrl = `data:image/png;base64,${base64}`;
          
          // 保存到 assets 文件夹
          const assetPath = `assets/${filename}`;
          const blobUrl = await blob.writeFile(projectId, currentVersion, assetPath, dataUrl);
          
          return {
            success: true,
            path: assetPath,
            url: blobUrl,
            prompt,
          };
        } catch (error) {
          return {
            success: false,
            error: error instanceof Error ? error.message : '图片生成失败',
          };
        }
      },
    }),
  };
}

export type AgentTools = ReturnType<typeof createAgentTools>;
