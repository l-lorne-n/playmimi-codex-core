/**
 * Provider initialization and model resolution
 * Handles weighted random selection across multiple providers per model
 */
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createAnthropic } from '@ai-sdk/anthropic';
import type { LanguageModel } from 'ai';
import type { ModelConfig, ProviderEntry } from './config';

// Initialize Google AI SDK
const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_AI_API_KEY,
});

// Initialize V36 Anthropic SDK (Anthropic-compatible API at api.v36.cm)
const v36 = createAnthropic({
  apiKey: process.env.V36_API_KEY,
  baseURL: 'https://api.v36.cm/v1',
});

/**
 * Select a provider based on weighted random distribution
 * Only considers providers with weight > 0
 */
function selectProvider(providers: readonly ProviderEntry[]): ProviderEntry | null {
  const active = providers.filter(p => p.weight > 0);
  if (active.length === 0) return null;

  const totalWeight = active.reduce((sum, p) => sum + p.weight, 0);
  let rand = Math.random() * totalWeight;

  for (const entry of active) {
    rand -= entry.weight;
    if (rand <= 0) return entry;
  }

  // Fallback (should not reach here)
  return active[active.length - 1];
}

/**
 * Resolve a model config to an AI SDK LanguageModel
 * Uses weighted random selection among active providers
 */
export function resolveModel(modelConfig: ModelConfig): LanguageModel {
  const selected = selectProvider(modelConfig.providers);
  if (!selected) {
    throw new Error(`No active provider for model: ${modelConfig.id}`);
  }

  console.log(`[resolveModel] ${modelConfig.id} -> ${selected.provider}:${selected.modelId}`);

  switch (selected.provider) {
    case 'google':
      return google(selected.modelId) as LanguageModel;
    case 'v36':
      return v36(selected.modelId) as LanguageModel;
    case 'gateway':
      // Gateway returns model ID string directly (AI SDK gateway format)
      return selected.modelId as unknown as LanguageModel;
    default:
      throw new Error(`Unknown provider: ${(selected as ProviderEntry).provider}`);
  }
}

/**
 * Get a Google model directly (for image generation, moderation, etc.)
 * Always uses the Google SDK regardless of model config providers
 */
export function getGoogleModel(modelId: string): LanguageModel {
  return google(modelId) as LanguageModel;
}
