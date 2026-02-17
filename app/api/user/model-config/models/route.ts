import { NextRequest, NextResponse } from 'next/server';
import { getUserRole } from '@/lib/auth';
import { OPENROUTER_PREFIX_MAP } from '@/lib/models/provider-registry';

interface OpenRouterModel {
  id: string;
  name: string;
  context_length: number;
  pricing: { prompt: string; completion: string };
  top_provider?: {
    context_length?: number;
    max_completion_tokens?: number;
  };
}

let cachedModels: { data: OpenRouterModel[]; fetchedAt: number } | null = null;
const CACHE_TTL = 60 * 60 * 1000; // 1 hour

const PREFIX_MAP = OPENROUTER_PREFIX_MAP;

/**
 * GET /api/user/model-config/models?provider=anthropic|google|openai|openrouter
 * Proxy fetches from OpenRouter API with server-side caching.
 * Filters by provider prefix and strips prefix for display.
 */
export async function GET(request: NextRequest) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const provider = request.nextUrl.searchParams.get('provider');

  // Fetch from OpenRouter (with cache)
  if (!cachedModels || Date.now() - cachedModels.fetchedAt > CACHE_TTL) {
    try {
      const res = await fetch('https://openrouter.ai/api/v1/models');
      if (!res.ok) {
        return NextResponse.json({ error: 'Failed to fetch models from OpenRouter' }, { status: 502 });
      }
      const data = await res.json();
      cachedModels = { data: data.data, fetchedAt: Date.now() };
    } catch (error) {
      console.error('[model-config/models] Failed to fetch OpenRouter models:', error);
      return NextResponse.json({ error: 'Failed to fetch models' }, { status: 502 });
    }
  }

  let models = cachedModels.data;

  // Filter by provider prefix (for specific providers)
  const prefix = provider && provider !== 'openrouter' ? PREFIX_MAP[provider] : null;
  if (prefix) {
    models = models.filter(m => m.id.startsWith(prefix));
  }

  const result = models.map(m => ({
    id: prefix && m.id.startsWith(prefix) ? m.id.slice(prefix.length) : m.id,
    displayName: prefix && m.id.startsWith(prefix) ? m.id.slice(prefix.length) : m.id,
    fullName: m.name,
    contextLength: m.context_length,
    maxCompletionTokens: m.top_provider?.max_completion_tokens,
    pricing: m.pricing,
  }));

  return NextResponse.json({ models: result });
}
