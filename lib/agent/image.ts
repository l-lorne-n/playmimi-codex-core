import { generateText } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import type { GoogleGenerativeAIProviderOptions } from '@ai-sdk/google';
import { removeBackground } from './rembg';
import * as blob from '@/lib/blob';

// Using Gemini 2.5 Flash image generation capabilities
const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_AI_API_KEY,
});

/**
 * Strip data URL prefix from base64 string if present
 * e.g., "data:image/png;base64,iVBOR..." -> "iVBOR..."
 */
function stripDataUrlPrefix(base64: string): string {
  const dataUrlMatch = base64.match(/^data:[^;]+;base64,(.+)$/);
  if (dataUrlMatch) {
    return dataUrlMatch[1];
  }
  return base64;
}

// Supported aspect ratio types
type AspectRatio = '1:1' | '16:9' | '9:16' | '3:4' | '4:3' | '2:3' | '3:2' | '4:5' | '5:4' | '21:9';

// Size to aspect ratio mapping
const sizeToAspectRatio: Record<string, AspectRatio> = {
  '256x256': '1:1',
  '512x512': '1:1',
  '1024x1024': '1:1',
  '1024x576': '16:9',
  '576x1024': '9:16',
  '768x1024': '3:4',
  '1024x768': '4:3',
};

/**
 * Image generation result
 */
export interface GeneratedImageResult {
  /** Raw base64 data (without data URL prefix) */
  base64: string;
  /** MIME type, e.g. image/png */
  mimeType: string;
}

/**
 * Generate image using AI
 * @param prompt Image description
 * @param size Image size (optional)
 * @param transparent If true, remove background after generation (optional)
 * @returns Image base64 data and MIME type
 */
export async function generateImage(
  prompt: string,
  size?: '256x256' | '512x512' | '1024x1024',
  transparent?: boolean
): Promise<GeneratedImageResult> {
  // Determine aspect ratio
  const aspectRatio: AspectRatio = size ? (sizeToAspectRatio[size] ?? '1:1') : '1:1';

  console.log(`[generateImage] Generating image with prompt: "${prompt.substring(0, 50)}..."${transparent ? ' (transparent)' : ''}`);

  // Using Gemini 2.5 Flash image generation capabilities
  // Images are returned in the files array
  const model = process.env.DEFAULT_AI_PROVIDER === "GATEWAY"
    ? "google/gemini-2.5-flash-image"
    : google('gemini-2.5-flash-image');

  const result = await generateText({
    model,
    prompt: `Generate an image: ${prompt}`,
    providerOptions: {
      google: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: {
          aspectRatio,
        },
      } satisfies GoogleGenerativeAIProviderOptions,
    },
  });

  // Extract image file from response
  if (result.files && result.files.length > 0) {
    for (const file of result.files) {
      if (file.mediaType.startsWith('image/')) {
        // Strip data URL prefix if present (e.g., "data:image/png;base64,...")
        let cleanBase64 = stripDataUrlPrefix(file.base64);
        let mimeType = file.mediaType;

        // If transparent mode, remove background (non-blocking on failure)
        if (transparent) {
          console.log(`[generateImage] Removing background...`);
          try {
            cleanBase64 = await removeBackground(cleanBase64);
            // After rembg, the image is always PNG with transparency
            mimeType = 'image/png';
            console.log(`[generateImage] Background removed successfully`);
          } catch (rembgError) {
            // Log error but continue with original image
            console.error(`[generateImage] Failed to remove background, using original image:`, rembgError);
          }
        }

        console.log(`[generateImage] Image generated, mimeType: ${mimeType}, size: ${cleanBase64.length} chars`);
        return {
          base64: cleanBase64,
          mimeType,
        };
      }
    }
  }

  // If no image found, throw error
  throw new Error('No image generated in response');
}

/**
 * Generate a cover prompt using AI based on project art style and game design
 * @param artStyle Art style description from .mimo/art-style.md
 * @param gameDesign Game design description from .mimo/game-design.md
 * @param gameTitle Game title as fallback context
 * @returns AI-generated cover prompt
 */
export async function generateCoverPrompt(
  artStyle: string | null,
  gameDesign: string | null,
  gameTitle: string
): Promise<string> {
  // If no project files exist, return default prompt
  if (!artStyle && !gameDesign) {
    return `Create a visually appealing game cover art for a game titled "${gameTitle}".
The image should be eye-catching, colorful, and suitable as a thumbnail/cover for a casual game.
Style: modern, playful, game-like aesthetic.

CRITICAL: Do NOT include ANY text, letters, words, characters, titles, logos, watermarks, or writing of any kind in the image. The image must be purely visual with absolutely no text in any language (no English, no Chinese, no other languages). This is extremely important.`;
  }

  console.log(`[generateCoverPrompt] Generating AI prompt based on project files`);

  const promptModel = process.env.DEFAULT_AI_PROVIDER === "GATEWAY"
    ? "google/gemini-2.5-flash"
    : google('gemini-2.5-flash');

  const context = [
    artStyle ? `Art Style:\n${artStyle}` : null,
    gameDesign ? `Game Design:\n${gameDesign}` : null,
  ].filter(Boolean).join('\n\n');

  const result = await generateText({
    model: promptModel,
    prompt: `Based on the following game project information, generate a concise image generation prompt for creating a game cover art.

${context}

Game Title: "${gameTitle}"

Requirements for your prompt:
1. Describe the visual style, colors, and mood based on the art style
2. Include key game elements or themes from the game design
3. Make it suitable for a 16:9 aspect ratio cover image
4. Keep the prompt under 200 words
5. CRITICAL: Your prompt MUST explicitly state "Do NOT include ANY text, letters, words, characters, titles, logos, or writing of any kind in the image. No text in any language."

Output ONLY the image generation prompt, nothing else.`,
  });

  const generatedPrompt = result.text.trim();
  console.log(`[generateCoverPrompt] AI generated prompt: ${generatedPrompt.substring(0, 100)}...`);

  return generatedPrompt;
}

/**
 * Generate cover image for a game
 * @param gameTitle Game title
 * @param projectId Project ID (optional, for reading project files)
 * @param version Project version (optional)
 * @param customPrompt Custom prompt to use instead of generating one
 * @returns Image base64 data and MIME type
 */
export async function generateCoverImage(
  gameTitle: string,
  projectId?: string,
  version?: number,
  customPrompt?: string
): Promise<GeneratedImageResult> {
  let prompt: string;

  if (customPrompt) {
    // Use custom prompt directly
    prompt = customPrompt;
    console.log(`[generateCoverImage] Using custom prompt for: "${gameTitle}"`);
  } else if (projectId && version !== undefined) {
    // Try to read project files for smart prompt generation
    console.log(`[generateCoverImage] Reading project files for: "${gameTitle}" (${projectId} v${version})`);

    const [artStyle, gameDesign] = await Promise.all([
      blob.readFile(projectId, version, '.mimo/art-style.md'),
      blob.readFile(projectId, version, '.mimo/game-design.md'),
    ]);

    prompt = await generateCoverPrompt(artStyle, gameDesign, gameTitle);
  } else {
    // Fallback to default prompt
    prompt = await generateCoverPrompt(null, null, gameTitle);
  }

  console.log(`[generateCoverImage] Generating cover for: "${gameTitle}"`);

  const coverModel = process.env.DEFAULT_AI_PROVIDER === "GATEWAY"
    ? "google/gemini-2.5-flash-image"
    : google('gemini-2.5-flash-image');

  const result = await generateText({
    model: coverModel,
    prompt,
    providerOptions: {
      google: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: {
          aspectRatio: '16:9',
        },
      } satisfies GoogleGenerativeAIProviderOptions,
    },
  });

  if (result.files && result.files.length > 0) {
    for (const file of result.files) {
      if (file.mediaType.startsWith('image/')) {
        // Strip data URL prefix if present
        const cleanBase64 = stripDataUrlPrefix(file.base64);
        console.log(`[generateCoverImage] Cover generated, mimeType: ${file.mediaType}`);
        return {
          base64: cleanBase64,
          mimeType: file.mediaType,
        };
      }
    }
  }

  throw new Error('No cover image generated');
}
