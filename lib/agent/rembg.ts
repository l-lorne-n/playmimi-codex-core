import { removeBackground as rembgRemoveBackground } from '@/lib/rembg';

/**
 * Remove background from an image using the configured rembg provider.
 * Delegates to lib/rembg which supports multiple providers (local, replicate).
 * @param imageBase64 - Base64-encoded input image (without data URL prefix)
 * @returns Base64-encoded image with background removed
 */
export async function removeBackground(imageBase64: string): Promise<string> {
  console.log(`[rembg] Removing background from image...`);
  const result = await rembgRemoveBackground(imageBase64);
  console.log(`[rembg] Background removed successfully`);
  return result.imageBase64;
}
