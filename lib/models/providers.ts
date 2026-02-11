/**
 * Provider initialization and model resolution
 * Handles weighted random selection across multiple providers per model
 */
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';
import type { ModelConfig, ProviderEntry, CustomModelConfig, CustomProviderType } from './config';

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

// --- Utility model for internal sub-agent tasks ---

const UTILITY_MODEL_ID = 'gemini-2.0-flash';

/**
 * Get the utility model used for internal sub-agent tasks
 * (game design, architecture, art direction, character design, prompt engineering).
 * Centralized here so the model ID is easy to change.
 */
export function getUtilityModel(): LanguageModel {
  return getGoogleModel(UTILITY_MODEL_ID);
}

// --- Custom model resolution (user-provided API keys) ---

export interface UserApiKeys {
  anthropic?: string;
  google?: string;
  openai?: string;
  openrouter?: string;
  minimax?: string;
  'openai-compatible'?: string;
  ollama?: string;
}

/**
 * Factory registry for custom model providers.
 * Each entry creates a LanguageModel from a user-provided API key and model ID.
 * The `local` factory uses @ai-sdk/openai-compatible for LM Studio / local servers.
 */
const customModelFactories: Record<
  Exclude<CustomProviderType, 'openai-compatible' | 'ollama'>,
  (apiKey: string, modelId: string) => LanguageModel
> = {
  anthropic: (apiKey, modelId) => createAnthropic({
    apiKey,
    headers: {
      'anthropic-beta': 'interleaved-thinking-2025-05-14,fine-grained-tool-streaming-2025-05-14',
    },
  })(modelId) as LanguageModel,
  google: (apiKey, modelId) => createGoogleGenerativeAI({ apiKey })(modelId) as LanguageModel,
  openai: (apiKey, modelId) => createOpenAI({ apiKey }).responses(modelId) as LanguageModel,
  openrouter: (apiKey, modelId) => createOpenRouter({
    apiKey,
    headers: {
      'HTTP-Referer': 'https://mimo.playkit.ai/',
      'X-Title': 'Mimo',
    },
  }).chat(modelId) as LanguageModel,
  minimax: (apiKey, modelId) => createAnthropic({
    apiKey,
    baseURL: 'https://api.minimaxi.com/anthropic/v1',
  })(modelId) as LanguageModel,
};

/** Local provider types that use @ai-sdk/openai-compatible under the hood */
const LOCAL_PROVIDER_TYPES: CustomProviderType[] = ['openai-compatible', 'ollama'];

export function isLocalProviderType(type: string): boolean {
  return LOCAL_PROVIDER_TYPES.includes(type as CustomProviderType);
}

/**
 * Create a local model using @ai-sdk/openai-compatible.
 * Used for LM Studio, Ollama, or any OpenAI-compatible local server.
 */
function createLocalModel(baseUrl: string, modelId: string, providerName: string, apiKey?: string): LanguageModel {
  const provider = createOpenAICompatible({
    name: providerName,
    baseURL: baseUrl,
    apiKey: apiKey || 'not-needed',
  });
  return provider.chatModel(modelId) as LanguageModel;
}

/**
 * Resolve a custom model config to an AI SDK LanguageModel.
 * Creates SDK instance on-the-fly with the user's own API key.
 */
export function resolveCustomModel(
  modelConfig: CustomModelConfig,
  userApiKeys: UserApiKeys
): LanguageModel {
  const { providerType, providerModelId } = modelConfig;

  // Local-type providers (openai-compatible / ollama): use baseUrl from model config
  if (isLocalProviderType(providerType)) {
    const defaultUrl = providerType === 'ollama' ? 'http://localhost:11434/v1' : 'http://localhost:1234/v1';
    const baseUrl = modelConfig.baseUrl || defaultUrl;
    console.log(`[resolveCustomModel] ${modelConfig.id} -> ${providerType}:${providerModelId} @ ${baseUrl}`);
    return createLocalModel(baseUrl, providerModelId, providerType, userApiKeys[providerType]);
  }

  // At this point providerType is an API-key provider
  const apiKeyProvider = providerType as Exclude<CustomProviderType, 'openai-compatible' | 'ollama'>;
  const apiKey = userApiKeys[apiKeyProvider];
  if (!apiKey) {
    throw new Error(`No API key configured for provider: ${providerType}`);
  }

  console.log(`[resolveCustomModel] ${modelConfig.id} -> ${providerType}:${providerModelId}`);

  const factory = customModelFactories[apiKeyProvider];
  if (!factory) {
    throw new Error(`Unknown custom provider type: ${providerType}`);
  }

  return factory(apiKey, providerModelId);
}
