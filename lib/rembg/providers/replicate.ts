import { createReplicate } from '@ai-sdk/replicate';
import { generateImage } from 'ai';
import type { RembgProvider, RembgResponse } from '../types';

const REMBG_MODEL = 'cjwbw/rembg:fb8af171cfa1616ddcf1242c093f9c46bcada5ad4cf6f2fbe8b81b330ec5c003';

export class ReplicateProvider implements RembgProvider {
  name = 'replicate';
  private apiToken: string;

  constructor() {
    const apiToken = process.env.REMBG_REPLICATE_TOKEN;
    if (!apiToken) {
      throw new Error('REMBG_REPLICATE_TOKEN environment variable is not set');
    }
    this.apiToken = apiToken;
  }

  async removeBackground(imageBase64: string): Promise<RembgResponse> {
    const replicate = createReplicate({
      apiToken: this.apiToken,
    });

    const { images } = await generateImage({
      model: replicate.image(REMBG_MODEL),
      prompt: {
        images: [imageBase64],
      },
    });

    if (!images || images.length === 0) {
      throw new Error('No image returned from rembg model');
    }

    const resultImage = images[0];

    return {
      id: crypto.randomUUID(),
      imageBase64: resultImage.base64,
      width: undefined,
      height: undefined,
    };
  }
}
