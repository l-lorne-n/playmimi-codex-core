import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { db, users } from '@/lib/db';
import { eq } from 'drizzle-orm';
import { getUserRole } from '@/lib/auth';
import { encrypt } from '@/lib/crypto';
import { getCodexExecutionEntitlement } from '@/lib/codex-execution-entitlements/service';
import { ensureTrackedUser } from '@/lib/db/user-tracking';
import { getHostTokenService } from '@/lib/host-tokens/server';
import {
  getAgentRunnerName,
  getCodexAppServerModel,
  getOpenCodeModel,
  getSandboxProviderName,
} from '@/lib/sandbox';
import type { CustomProviderType } from '@/lib/models/config';
import type {
  ProviderConfigMap,
  LocalModelConfig,
  CustomModelProfileMap,
} from '@/lib/models/provider-config-types';
import { ALL_PROVIDER_IDS, API_KEY_PROVIDERS, LOCAL_PROVIDERS } from '@/lib/models/provider-registry';

const VALID_PROVIDERS = ALL_PROVIDER_IDS;

function generateKeyId(): string {
  return `key_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function getCodexRuntimeDisplayName(input: {
  agentRunner: ReturnType<typeof getAgentRunnerName>;
  sandboxProvider: ReturnType<typeof getSandboxProviderName>;
}): string {
  if (input.agentRunner === 'opencode-cli') {
    return input.sandboxProvider === 'vercel-sandbox' ? 'Vercel OpenCode' : 'OpenCode';
  }

  return 'Codex';
}

/**
 * GET /api/user/model-config
 * Returns provider connection status, enabled models, and local models (never returns actual keys)
 */
export async function GET(request: NextRequest) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  await ensureTrackedUser(userId);

  const user = await db.query.users.findFirst({
    where: eq(users.clerkId, userId),
    columns: {
      providerConfigs: true,
      enabledCustomModels: true,
      customModelProfiles: true,
    },
  });

  const configs: ProviderConfigMap = user?.providerConfigs ?? {};
  const customModelProfiles: CustomModelProfileMap = user?.customModelProfiles ?? {};

  // Build provider status from providerConfigs
  const providers: Record<string, {
    connected: boolean;
    keyCount: number;
    activeKeyName: string | null;
    keys?: Array<{ id: string; name: string; isActive: boolean; baseUrl?: string }>;
    localModels?: LocalModelConfig[];
  }> = {};

  // API key providers
  for (const p of API_KEY_PROVIDERS) {
    const config = configs[p];
    const keys = config?.apiKeys ?? [];
    const activeKey = keys.find(k => k.isActive);
    providers[p] = {
      connected: keys.length > 0,
      keyCount: keys.length,
      activeKeyName: activeKey?.name ?? null,
      keys: keys.map(k => ({ id: k.id, name: k.name, isActive: k.isActive, baseUrl: k.baseUrl })),
    };
  }

  // Local-type providers: "connected" means has local models configured
  for (const p of LOCAL_PROVIDERS) {
    const localModels = configs[p]?.localModels ?? [];
    providers[p] = {
      connected: localModels.length > 0,
      keyCount: 0,
      activeKeyName: null,
      localModels,
    };
  }

  const codexExecutionEntitlement = await getCodexExecutionEntitlement(userId);
  const sandboxProvider = getSandboxProviderName();
  const agentRunner = getAgentRunnerName();
  const codexRuntime = {
    sandboxProvider,
    agentRunner,
    runtimeModel: agentRunner === 'opencode-cli' ? getOpenCodeModel() : getCodexAppServerModel(),
    displayName: getCodexRuntimeDisplayName({ agentRunner, sandboxProvider }),
    entitlementRequired: agentRunner !== 'opencode-cli',
  };
  const includeHostSession = request.nextUrl.searchParams.get('includeHostSession') === '1';
  let codexExecutionSession = null;

  if (includeHostSession) {
    const hostTokenService = getHostTokenService();
    await hostTokenService.init();
    codexExecutionSession = await hostTokenService.getLatestSessionForUser(userId);
  }

  return NextResponse.json({
    providers,
    enabledModels: user?.enabledCustomModels ?? [],
    customModelProfiles,
    codexExecutionEntitlement,
    codexRuntime,
    codexExecutionSession,
  });
}

/**
 * PUT /api/user/model-config
 * Handle various provider configuration actions
 */
export async function PUT(request: NextRequest) {
  const userInfo = await getUserRole();
  if (!userInfo) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const { action } = body as { action?: string };

  const user = await db.query.users.findFirst({
    where: eq(users.clerkId, userInfo.userId),
    columns: { providerConfigs: true, customModelProfiles: true },
  });

  const configs: ProviderConfigMap = user?.providerConfigs ? { ...user.providerConfigs } : {};
  const customModelProfiles: CustomModelProfileMap = user?.customModelProfiles
    ? { ...user.customModelProfiles }
    : {};

  // Legacy format support: { provider, apiKey } without action
  if (!action) {
    const { provider, apiKey } = body as { provider: string; apiKey: string | null };
    if (!VALID_PROVIDERS.includes(provider as CustomProviderType) || LOCAL_PROVIDERS.includes(provider as CustomProviderType)) {
      return NextResponse.json({ error: 'Invalid provider' }, { status: 400 });
    }
    if (!configs[provider]) configs[provider] = { apiKeys: [] };

    if (apiKey) {
      // Add or replace the single key (legacy behavior)
      const { encrypted, iv } = encrypt(apiKey);
      configs[provider].apiKeys = [{
        id: generateKeyId(),
        name: 'API_KEY1',
        encrypted,
        iv,
        isActive: true,
      }];
    } else {
      // Disconnect: clear all keys
      configs[provider].apiKeys = [];
    }

    await db.update(users).set({ providerConfigs: configs }).where(eq(users.clerkId, userInfo.userId));
    return NextResponse.json({ success: true });
  }

  switch (action) {
    case 'save-key': {
      const { provider, apiKey, keyName, baseUrl } = body as { provider: string; apiKey: string; keyName?: string; baseUrl?: string };
      if (!VALID_PROVIDERS.includes(provider as CustomProviderType) || LOCAL_PROVIDERS.includes(provider as CustomProviderType)) {
        return NextResponse.json({ error: 'Invalid provider' }, { status: 400 });
      }
      if (!apiKey?.trim()) {
        return NextResponse.json({ error: 'API key is required' }, { status: 400 });
      }

      if (!configs[provider]) configs[provider] = { apiKeys: [] };
      const keys = configs[provider].apiKeys;
      const { encrypted, iv } = encrypt(apiKey.trim());
      const isFirst = keys.length === 0;
      const name = keyName?.trim() || `API_KEY${keys.length + 1}`;

      keys.push({
        id: generateKeyId(),
        name,
        encrypted,
        iv,
        isActive: isFirst, // first key is automatically active
        baseUrl: baseUrl?.trim() || undefined,
      });

      await db.update(users).set({ providerConfigs: configs }).where(eq(users.clerkId, userInfo.userId));
      return NextResponse.json({ success: true });
    }

    case 'remove-key': {
      const { provider, keyId } = body as { provider: string; keyId: string };
      if (!configs[provider]) return NextResponse.json({ success: true });

      const keys = configs[provider].apiKeys;
      const removedIdx = keys.findIndex(k => k.id === keyId);
      if (removedIdx === -1) return NextResponse.json({ success: true });

      const wasActive = keys[removedIdx].isActive;
      keys.splice(removedIdx, 1);

      // If the removed key was active and there are remaining keys, activate the first one
      if (wasActive && keys.length > 0) {
        keys[0].isActive = true;
      }

      await db.update(users).set({ providerConfigs: configs }).where(eq(users.clerkId, userInfo.userId));
      return NextResponse.json({ success: true });
    }

    case 'set-active-key': {
      const { provider, keyId } = body as { provider: string; keyId: string };
      if (!configs[provider]) return NextResponse.json({ error: 'Provider not found' }, { status: 404 });

      for (const key of configs[provider].apiKeys) {
        key.isActive = key.id === keyId;
      }

      await db.update(users).set({ providerConfigs: configs }).where(eq(users.clerkId, userInfo.userId));
      return NextResponse.json({ success: true });
    }

    case 'update-key-settings': {
      const { provider, keyId, keyName, baseUrl } = body as {
        provider: string;
        keyId: string;
        keyName?: string;
        baseUrl?: string;
      };

      if (!VALID_PROVIDERS.includes(provider as CustomProviderType) || LOCAL_PROVIDERS.includes(provider as CustomProviderType)) {
        return NextResponse.json({ error: 'Invalid provider' }, { status: 400 });
      }
      if (!configs[provider]) {
        return NextResponse.json({ error: 'Provider not found' }, { status: 404 });
      }

      const targetKey = configs[provider].apiKeys.find((key) => key.id === keyId);
      if (!targetKey) {
        return NextResponse.json({ error: 'Key not found' }, { status: 404 });
      }

      const trimmedName = keyName?.trim();
      if (trimmedName) {
        targetKey.name = trimmedName;
      }
      targetKey.baseUrl = baseUrl?.trim() || undefined;

      await db.update(users).set({ providerConfigs: configs }).where(eq(users.clerkId, userInfo.userId));
      return NextResponse.json({ success: true });
    }

    case 'save-local-model': {
      const { provider, model } = body as { provider?: string; model: LocalModelConfig };
      if (!model?.name || !model?.baseUrl || !model?.modelId) {
        return NextResponse.json({ error: 'Model name, baseUrl, and modelId are required' }, { status: 400 });
      }

      // Determine which local provider to store under
      const targetProvider = (provider && LOCAL_PROVIDERS.includes(provider as CustomProviderType))
        ? provider
        : 'openai-compatible';

      if (targetProvider === 'ollama' && (!Number.isFinite(model.contextLength) || model.contextLength <= 0)) {
        return NextResponse.json({ error: 'Context length must be a positive number for Ollama models' }, { status: 400 });
      }

      if (!configs[targetProvider]) configs[targetProvider] = { apiKeys: [], localModels: [] };
      if (!configs[targetProvider].localModels) configs[targetProvider].localModels = [];

      // Check for duplicate ID or generate new one
      const existingIdx = configs[targetProvider].localModels!.findIndex(m => m.id === model.id);
      if (existingIdx !== -1) {
        configs[targetProvider].localModels![existingIdx] = {
          ...model,
          contextLength: targetProvider === 'ollama'
            ? Math.max(1, Math.floor(model.contextLength))
            : Math.max(1, Math.floor(model.contextLength || 200_000)),
        };
      } else {
        configs[targetProvider].localModels!.push({
          ...model,
          id: model.id || `local_${Date.now()}`,
          contextLength: targetProvider === 'ollama'
            ? Math.max(1, Math.floor(model.contextLength))
            : Math.max(1, Math.floor(model.contextLength || 200_000)),
        });
      }

      const normalizedModelId = model.modelId.trim();
      const customId = `custom:${targetProvider}/${normalizedModelId}`;
      customModelProfiles[customId] = {
        contextLength: targetProvider === 'ollama'
          ? Math.max(1, Math.floor(model.contextLength))
          : Math.max(1, Math.floor(model.contextLength || 200_000)),
        source: targetProvider === 'ollama' ? 'ollama' : 'manual',
        updatedAt: new Date().toISOString(),
      };

      await db.update(users).set({
        providerConfigs: configs,
        customModelProfiles,
      }).where(eq(users.clerkId, userInfo.userId));
      return NextResponse.json({ success: true });
    }

    case 'remove-local-model': {
      const { provider, modelId } = body as { provider?: string; modelId: string };
      // Try to remove from the specified provider, or search both
      const providersToSearch = (provider && LOCAL_PROVIDERS.includes(provider as CustomProviderType))
        ? [provider]
        : LOCAL_PROVIDERS as string[];

      for (const p of providersToSearch) {
        if (configs[p]?.localModels) {
          const removed = configs[p].localModels!.find(m => m.id === modelId);
          configs[p].localModels = configs[p].localModels!.filter(m => m.id !== modelId);
          if (removed) {
            const profileId = `custom:${p}/${removed.modelId.trim()}`;
            delete customModelProfiles[profileId];
          }
        }
      }

      await db.update(users).set({
        providerConfigs: configs,
        customModelProfiles,
      }).where(eq(users.clerkId, userInfo.userId));
      return NextResponse.json({ success: true });
    }

    default:
      return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  }
}
