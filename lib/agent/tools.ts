import { tool } from 'ai';
import { z } from 'zod';
import * as blob from '@/lib/storage';
import { generateImage as aiGenerateImage } from './image';

/**
 * Create Agent Tools
 * @param projectId Current project ID
 * @param currentVersion Current version number
 */
export function createAgentTools(projectId: string, currentVersion: number) {
  return {
    /**
     * Write/Update file
     */
    writeFile: tool({
      description: 'Write or update a file in the project. Used to create HTML, CSS, JS files or asset files.',
      inputSchema: z.object({
        path: z.string().describe('File path, e.g. "index.html", "style.css", "script.js" or "assets/image.png"'),
        content: z.string().describe('File content'),
      }),
      execute: async ({ path, content }: { path: string; content: string }) => {
        const url = await blob.writeFile(projectId, currentVersion, path, content);
        return { success: true, path, url };
      },
    }),

    /**
     * Read file content
     */
    readFile: tool({
      description: 'Read the content of a specified file in the project. Can read files from any version.',
      inputSchema: z.object({
        path: z.string().describe('File path'),
        version: z.number().optional().describe('Version number, defaults to current version if not specified'),
      }),
      execute: async ({ path, version }: { path: string; version?: number }) => {
        const targetVersion = version ?? currentVersion;
        const content = await blob.readFile(projectId, targetVersion, path);

        if (content === null) {
          return { success: false, error: `File not found: ${path}` };
        }

        return { success: true, path, content };
      },
    }),

    /**
     * List all project files
     */
    listFiles: tool({
      description: 'List all files in the project. Can view file list from any version.',
      inputSchema: z.object({
        version: z.number().optional().describe('Version number, defaults to current version if not specified'),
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
     * Delete file
     */
    deleteFile: tool({
      description: 'Delete a specified file from the project. Can only delete files from current version.',
      inputSchema: z.object({
        path: z.string().describe('File path to delete'),
      }),
      execute: async ({ path }: { path: string }) => {
        await blob.deleteFile(projectId, currentVersion, path);
        return { success: true, path, message: `Deleted: ${path}` };
      },
    }),

    /**
     * Generate image
     */
    generateImage: tool({
      description: 'Generate an image using AI and save it to the specified path. Use transparent=true to generate images with transparent background (good for sprites, icons, characters).',
      inputSchema: z.object({
        prompt: z.string().describe('Image description for generation'),
        path: z.string().describe('Save path, e.g. "assets/background.png"'),
        size: z.enum(['256x256', '512x512', '1024x1024']).optional().describe('Image size'),
        transparent: z.boolean().optional().describe('If true, remove background to create transparent PNG (useful for sprites, icons, characters)'),
      }),
      execute: async ({ prompt, path, size, transparent }: { prompt: string; path: string; size?: '256x256' | '512x512' | '1024x1024'; transparent?: boolean }) => {
        try {
          // Auto-detect transparent from prompt if not explicitly set
          const shouldBeTransparent = transparent ?? /transparent/i.test(prompt);

          // Generate image, returns base64 and mimeType
          const imageResult = await aiGenerateImage(prompt, size, shouldBeTransparent);

          // Upload to specified path
          const url = await blob.writeBinaryFile(
            projectId,
            currentVersion,
            path,
            imageResult.base64,
            imageResult.mimeType
          );

          return {
            success: true,
            path,
            url,
            prompt,
            transparent: shouldBeTransparent,
          };
        } catch (error) {
          return {
            success: false,
            error: error instanceof Error ? error.message : 'Image generation failed',
          };
        }
      },
    }),
  };
}

export type AgentTools = ReturnType<typeof createAgentTools>;
