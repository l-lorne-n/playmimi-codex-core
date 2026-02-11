/**
 * Centralized Provider Registry
 *
 * Single source of truth for all provider metadata.
 * Every file that needs provider lists should import from here
 * instead of hardcoding its own.
 */
import type { CustomProviderType } from './config';

export interface ProviderDefinition {
  id: CustomProviderType;
  name: string;
  type: 'api-key' | 'local';
  /** OpenRouter model-ID prefix used for model listing (e.g. 'anthropic/'). */
  openRouterPrefix?: string;
  capabilities: string[];
}

export const PROVIDER_REGISTRY: ProviderDefinition[] = [
  { id: 'anthropic', name: 'Anthropic', type: 'api-key', openRouterPrefix: 'anthropic/', capabilities: [] },
  { id: 'google', name: 'Google', type: 'api-key', openRouterPrefix: 'google/', capabilities: [] },
  { id: 'openai', name: 'OpenAI', type: 'api-key', openRouterPrefix: 'openai/', capabilities: [] },
  { id: 'openrouter', name: 'OpenRouter', type: 'api-key', capabilities: [] },
  { id: 'minimax', name: 'MiniMax', type: 'api-key', openRouterPrefix: 'minimax/', capabilities: [] },
  { id: 'ollama', name: 'Ollama / LMStudio', type: 'local', capabilities: [] },
  { id: 'openai-compatible', name: 'OpenAI Compatible', type: 'local', capabilities: [] },
];

// ---- Derived constants (used by API routes, workflows, etc.) ----

/** All valid provider IDs */
export const ALL_PROVIDER_IDS: CustomProviderType[] = PROVIDER_REGISTRY.map(p => p.id);

/** Providers that authenticate with an API key */
export const API_KEY_PROVIDERS: CustomProviderType[] = PROVIDER_REGISTRY.filter(p => p.type === 'api-key').map(p => p.id);

/** Providers that run locally (no API key, uses baseUrl) */
export const LOCAL_PROVIDERS: CustomProviderType[] = PROVIDER_REGISTRY.filter(p => p.type === 'local').map(p => p.id);

/** OpenRouter prefix map for model-listing endpoint */
export const OPENROUTER_PREFIX_MAP: Record<string, string> = Object.fromEntries(
  PROVIDER_REGISTRY.filter(p => p.openRouterPrefix).map(p => [p.id, p.openRouterPrefix!])
);
