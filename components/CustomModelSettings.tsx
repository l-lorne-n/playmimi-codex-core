'use client';

import { useEffect, useState, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Input } from '@/components/ui/input';
import { Check, Loader2, Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CustomProviderType, CustomModelId } from '@/lib/models/config';

interface ModelEntry {
  id: string;
  displayName: string;
  fullName: string;
  contextLength: number;
}

interface CustomModelSettingsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onModelsChanged?: () => void;
}

const PROVIDERS: CustomProviderType[] = ['anthropic', 'google', 'openai', 'openrouter'];

export function CustomModelSettings({ open, onOpenChange, onModelsChanged }: CustomModelSettingsProps) {
  const t = useTranslations('models');
  const [activeProvider, setActiveProvider] = useState<CustomProviderType>('anthropic');
  const [providerStatus, setProviderStatus] = useState<Record<CustomProviderType, boolean>>({
    anthropic: false, google: false, openai: false, openrouter: false,
  });
  const [enabledModels, setEnabledModels] = useState<string[]>([]);
  const [availableModels, setAvailableModels] = useState<ModelEntry[]>([]);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isConnecting, setIsConnecting] = useState(false);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Load config on open
  useEffect(() => {
    if (open) {
      fetch('/api/user/model-config')
        .then(r => r.json())
        .then(data => {
          setProviderStatus(data.providers);
          setEnabledModels(data.enabledModels ?? []);
        })
        .catch(() => {});
    }
  }, [open]);

  // Load model list when provider tab changes (and provider is connected)
  const loadModels = useCallback(async (provider: CustomProviderType) => {
    setIsLoadingModels(true);
    setAvailableModels([]);
    try {
      const res = await fetch(`/api/user/model-config/models?provider=${provider}`);
      const data = await res.json();
      setAvailableModels(data.models ?? []);
    } catch {
      setAvailableModels([]);
    } finally {
      setIsLoadingModels(false);
    }
  }, []);

  useEffect(() => {
    if (open && providerStatus[activeProvider]) {
      loadModels(activeProvider);
    } else {
      setAvailableModels([]);
    }
    setSearchQuery('');
    setApiKeyInput('');
    setShowApiKey(false);
  }, [open, activeProvider, providerStatus, loadModels]);

  async function handleConnect() {
    if (!apiKeyInput.trim()) return;
    setIsConnecting(true);
    try {
      const res = await fetch('/api/user/model-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: activeProvider, apiKey: apiKeyInput.trim() }),
      });
      if (res.ok) {
        setProviderStatus(prev => ({ ...prev, [activeProvider]: true }));
        setApiKeyInput('');
        loadModels(activeProvider);
      }
    } finally {
      setIsConnecting(false);
    }
  }

  async function handleDisconnect() {
    try {
      const res = await fetch('/api/user/model-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: activeProvider, apiKey: null }),
      });
      if (res.ok) {
        setProviderStatus(prev => ({ ...prev, [activeProvider]: false }));
        // Remove enabled models for this provider
        setEnabledModels(prev =>
          prev.filter(id => !id.startsWith(`custom:${activeProvider}/`))
        );
        setAvailableModels([]);
      }
    } catch {
      // ignore
    }
  }

  function toggleModel(modelId: string) {
    // For openrouter, the modelId is already the full ID (e.g. "meta-llama/llama-3")
    // For others, modelId is the stripped name (e.g. "claude-sonnet-4")
    const customId: CustomModelId = activeProvider === 'openrouter'
      ? `custom:openrouter/${modelId}`
      : `custom:${activeProvider}/${modelId}`;

    setEnabledModels(prev =>
      prev.includes(customId)
        ? prev.filter(m => m !== customId)
        : [...prev, customId]
    );
  }

  function isModelEnabled(modelId: string): boolean {
    const customId = activeProvider === 'openrouter'
      ? `custom:openrouter/${modelId}`
      : `custom:${activeProvider}/${modelId}`;
    return enabledModels.includes(customId);
  }

  async function handleSave() {
    setIsSaving(true);
    try {
      await fetch('/api/user/model-config/enabled-models', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabledModels }),
      });
      onModelsChanged?.();
      onOpenChange(false);
    } finally {
      setIsSaving(false);
    }
  }

  const filteredModels = availableModels.filter(m =>
    !searchQuery ||
    m.displayName.toLowerCase().includes(searchQuery.toLowerCase()) ||
    m.fullName.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const isConnected = providerStatus[activeProvider];

  const providerLabels: Record<CustomProviderType, string> = {
    anthropic: t('providerAnthropic'),
    google: t('providerGoogle'),
    openai: t('providerOpenai'),
    openrouter: t('providerOpenrouter'),
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[80vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>{t('settingsTitle')}</DialogTitle>
          <DialogDescription>{t('settingsDescription')}</DialogDescription>
        </DialogHeader>

        <Tabs
          value={activeProvider}
          onValueChange={v => setActiveProvider(v as CustomProviderType)}
          className="flex-1 min-h-0 flex flex-col"
        >
          <TabsList className="w-full grid grid-cols-4">
            {PROVIDERS.map(p => (
              <TabsTrigger key={p} value={p} className="relative text-xs">
                {providerLabels[p]}
                {providerStatus[p] && (
                  <span className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-green-500 rounded-full" />
                )}
              </TabsTrigger>
            ))}
          </TabsList>

          {PROVIDERS.map(p => (
            <TabsContent key={p} value={p} className="flex-1 min-h-0 flex flex-col gap-3 mt-3">
              {/* API Key section */}
              <div className="flex items-center gap-2">
                {isConnected ? (
                  <>
                    <div className="flex-1 flex items-center gap-2">
                      <span className="text-xs text-green-600 font-medium">{t('connected')}</span>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleDisconnect}
                      className="text-xs"
                    >
                      {t('disconnect')}
                    </Button>
                  </>
                ) : (
                  <>
                    <div className="relative flex-1">
                      <Input
                        type={showApiKey ? 'text' : 'password'}
                        value={apiKeyInput}
                        onChange={e => setApiKeyInput(e.target.value)}
                        placeholder={t('apiKeyPlaceholder')}
                        className="pr-8 text-xs"
                        onKeyDown={e => e.key === 'Enter' && handleConnect()}
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey(!showApiKey)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600"
                      >
                        {showApiKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                    <Button
                      size="sm"
                      onClick={handleConnect}
                      disabled={isConnecting || !apiKeyInput.trim()}
                      className="text-xs"
                    >
                      {isConnecting ? <Loader2 className="h-3 w-3 animate-spin" /> : t('connect')}
                    </Button>
                  </>
                )}
              </div>

              {/* Model list */}
              {isConnected ? (
                <div className="flex-1 min-h-0 flex flex-col gap-2">
                  <Input
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder={t('searchModels')}
                    className="text-xs"
                  />
                  <div className="flex-1 min-h-0 overflow-y-auto border rounded-md">
                    {isLoadingModels ? (
                      <div className="flex items-center justify-center py-8">
                        <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />
                        <span className="ml-2 text-xs text-zinc-400">{t('loadingModels')}</span>
                      </div>
                    ) : filteredModels.length === 0 ? (
                      <div className="flex items-center justify-center py-8">
                        <span className="text-xs text-zinc-400">{t('noModelsFound')}</span>
                      </div>
                    ) : (
                      <div className="divide-y">
                        {filteredModels.map(model => {
                          const enabled = isModelEnabled(model.displayName);
                          return (
                            <button
                              key={model.id}
                              onClick={() => toggleModel(model.displayName)}
                              className={cn(
                                'w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-zinc-50 transition-colors',
                                enabled && 'bg-blue-50/50'
                              )}
                            >
                              <div className={cn(
                                'w-4 h-4 rounded border flex items-center justify-center shrink-0',
                                enabled ? 'bg-blue-600 border-blue-600' : 'border-zinc-300'
                              )}>
                                {enabled && <Check className="h-3 w-3 text-white" />}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="text-xs font-medium truncate">{model.displayName}</div>
                                <div className="text-[10px] text-zinc-400 truncate">{model.fullName}</div>
                              </div>
                              {model.contextLength > 0 && (
                                <span className="text-[10px] text-zinc-400 shrink-0">
                                  {Math.round(model.contextLength / 1000)}k
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex items-center justify-center">
                  <p className="text-xs text-zinc-400">{t('connectFirst')}</p>
                </div>
              )}
            </TabsContent>
          ))}
        </Tabs>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('cancel')}</Button>
          <Button onClick={handleSave} disabled={isSaving}>
            {isSaving ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : null}
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
