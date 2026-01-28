import { createReplicate } from "@ai-sdk/replicate";
import { generateImage } from "ai";

const REMBG_MODEL = "cjwbw/rembg:fb8af171cfa1616ddcf1242c093f9c46bcada5ad4cf6f2fbe8b81b330ec5c003";

/**
 * Remove background from an image using Replicate's rembg model
 * @param imageBase64 - Base64-encoded input image (without data URL prefix)
 * @returns Base64-encoded image with background removed
 */
export async function removeBackground(imageBase64: string): Promise<string> {
  const apiToken = process.env.REPLICATE_API_TOKEN;
  if (!apiToken) {
    throw new Error("REPLICATE_API_TOKEN environment variable is not set");
  }

  const replicate = createReplicate({
    apiToken,
  });

  console.log(`[rembg] Removing background from image...`);

  const { images } = await generateImage({
    model: replicate.image(REMBG_MODEL),
    prompt: {
      images: [imageBase64],
    },
  });

  if (!images || images.length === 0) {
    throw new Error("No image returned from rembg model");
  }

  const resultImage = images[0];
  console.log(`[rembg] Background removed successfully`);

  return resultImage.base64;
}
