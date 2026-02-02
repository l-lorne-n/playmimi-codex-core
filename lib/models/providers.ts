/**
 * Provider initialization and model resolution
 * Handles weighted random selection across multiple providers per model
 */
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createAnthropic } from '@ai-sdk/anthropic';
import type { LanguageModel } from 'ai';
import type { ModelConfig, ProviderEntry } from './config';

// SDK instances keyed by provider name
// Each provider has its own credentials / baseURL
const sdkInstances: Record<string, ReturnType<typeof createGoogleGenerativeAI> | ReturnType<typeof createAnthropic>> = {
  google: createGoogleGenerativeAI({
    apiKey: process.env.GOOGLE_AI_API_KEY,
  }),
  v36: createAnthropic({
    apiKey: process.env.V36_API_KEY,
    baseURL: 'https://api.v36.cm/v1',
  }),
};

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
 * Dispatches on `sdk` (which AI SDK adapter) and uses
 * `provider` to look up the correct SDK instance (credentials/baseURL)
 */
export function resolveModel(modelConfig: ModelConfig): LanguageModel {
  const selected = selectProvider(modelConfig.providers);
  if (!selected) {
    throw new Error(`No active provider for model: ${modelConfig.id}`);
  }

  console.log(`[resolveModel] ${modelConfig.id} -> ${selected.provider}(sdk:${selected.sdk}):${selected.modelId}`);

  switch (selected.sdk) {
    case 'google':
    case 'anthropic': {
      const instance = sdkInstances[selected.provider];
      if (!instance) {
        throw new Error(`No SDK instance registered for provider: ${selected.provider}`);
      }
      return instance(selected.modelId) as LanguageModel;
    }
    case 'gateway':
      return selected.modelId as unknown as LanguageModel;
    default:
      throw new Error(`Unknown sdk: ${(selected as ProviderEntry).sdk}`);
  }
}

/**
 * Get a Google model directly (for image generation, moderation, etc.)
 * Always uses the Google SDK regardless of model config providers
 */
export function getGoogleModel(modelId: string): LanguageModel {
  const google = sdkInstances.google;
  return google(modelId) as LanguageModel;
}
