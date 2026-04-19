import { generateText } from 'ai';
import * as blob from '@/lib/storage';
import { getGoogleModel } from '@/lib/models/providers';
import { generateHostedImagePreview, resolveAspectRatio } from './host-image';

export type AgentImageSize = '256x256' | '512x512' | '1024x1024';

const IMAGE_PREVIEW_PATH_PATTERN = /^assets\/[a-zA-Z0-9/_-]+\.(png|jpg|jpeg|webp)$/;

export interface AgentImagePreviewRecord {
  id: string;
  prompt: string;
  requestedAssetPath: string | null;
  suggestedAssetPath: string;
  image: {
    base64: string;
    mimeType: string;
    byteSize: number;
  };
  metadata: {
    provider: 'google';
    model: 'gemini-2.5-flash-image';
    aspectRatio: ReturnType<typeof resolveAspectRatio>;
    transparent: boolean;
    generatedAt: string;
    source: 'legacy-agent' | 'codex-host-tool';
    toolName: 'generateImage';
    toolCallId: string | null;
    requestedSize: AgentImageSize | null;
  };
}

interface GenerateAgentImagePreviewParams {
  prompt: string;
  path?: string | null;
  size?: AgentImageSize;
  transparent?: boolean;
  source: AgentImagePreviewRecord['metadata']['source'];
  toolCallId?: string | null;
}

function slugifyPreviewPathSegment(value: string): string {
  const normalized = value
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();

  return normalized || 'generated-image';
}

function getExtensionForMimeType(mimeType: string): 'png' | 'jpg' | 'webp' {
  switch (mimeType) {
    case 'image/webp':
      return 'webp';
    case 'image/jpeg':
      return 'jpg';
    default:
      return 'png';
  }
}

function buildFallbackAssetPath(prompt: string, mimeType: string): string {
  return `assets/generated/${slugifyPreviewPathSegment(prompt)}.${getExtensionForMimeType(mimeType)}`;
}

function normalizeRequestedAssetPath(path: string | null | undefined, prompt: string, mimeType: string): string {
  if (!path?.trim()) {
    return buildFallbackAssetPath(prompt, mimeType);
  }

  const normalized = path
    .trim()
    .replace(/\\+/g, '/')
    .replace(/^\/+/, '');

  if (!IMAGE_PREVIEW_PATH_PATTERN.test(normalized) || normalized.includes('..')) {
    return buildFallbackAssetPath(prompt, mimeType);
  }

  const extension = getExtensionForMimeType(mimeType);
  return normalized.replace(/\.(png|jpg|jpeg|webp)$/i, `.${extension}`);
}

function buildPreviewId(prompt: string, path: string | null | undefined): string {
  return `${slugifyPreviewPathSegment(path ?? prompt)}-${Buffer.from(`${path ?? ''}:${prompt}`).toString('base64url').slice(0, 12)}`;
}

export async function generateAgentImagePreview({
  prompt,
  path,
  size,
  transparent,
  source,
  toolCallId,
}: GenerateAgentImagePreviewParams): Promise<AgentImagePreviewRecord> {
  const preview = await generateHostedImagePreview({
    prompt: `Generate an image: ${prompt}`,
    aspectRatio: resolveAspectRatio(size),
    transparent,
  });

  return {
    id: buildPreviewId(prompt, path),
    prompt,
    requestedAssetPath: path?.trim() || null,
    suggestedAssetPath: normalizeRequestedAssetPath(path, prompt, preview.image.mimeType),
    image: preview.image,
    metadata: {
      ...preview.metadata,
      source,
      toolName: 'generateImage',
      toolCallId: toolCallId ?? null,
      requestedSize: size ?? null,
    },
  };
}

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
  size?: AgentImageSize,
  transparent?: boolean
): Promise<GeneratedImageResult> {
  console.log(`[generateImage] Generating image with prompt: "${prompt.substring(0, 50)}..."${transparent ? ' (transparent)' : ''}`);

  const preview = await generateAgentImagePreview({
    prompt,
    size,
    transparent,
    source: 'legacy-agent',
  });

  console.log(`[generateImage] Image generated, mimeType: ${preview.image.mimeType}, size: ${preview.image.base64.length} chars`);

  return {
    base64: preview.image.base64,
    mimeType: preview.image.mimeType,
  };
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

  const promptModel = getGoogleModel('gemini-2.5-flash');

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

  const preview = await generateHostedImagePreview({
    prompt,
    aspectRatio: '16:9',
  });

  console.log(`[generateCoverImage] Cover generated, mimeType: ${preview.image.mimeType}`);

  return {
    base64: preview.image.base64,
    mimeType: preview.image.mimeType,
  };
}
