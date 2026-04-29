'use client';

import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  MODELS,
  type ModelId,
  type ModelConfig,
  type AnyModelId,
  type CustomModelId,
  type CustomProviderType,
  getAvailableModels,
  isModelFree,
  isOfficialModelId,
  isCustomModelId,
  parseCustomModelId,
} from '@/lib/models/config';
import { Check, ChevronDown, ChevronRight, AlertCircle, Settings } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useRouter } from 'next/navigation';

// Model label component — only show free label, paid models have no label
function ModelLabel({ labelType }: { labelType: ModelConfig['labelType'] }) {
  if (labelType === 'limited-free') {
    return (
      <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 font-medium">
        限时免费
      </span>
    );
  }
  return null;
}

interface CustomModelEntry {
  id: CustomModelId;
  provider: CustomProviderType;
  modelId: string;
}

type ModelEngine = 'legacy' | 'codex';

interface ModelConfigResponse {
  enabledModels?: string[];
  codexExecutionEntitlement?: {
    connected?: boolean;
  };
  codexRuntime?: {
    sandboxProvider?: string;
    agentRunner?: string;
    displayName?: string;
    entitlementRequired?: boolean;
  };
}

interface ModelSelectorButtonProps {
  selectedModel: AnyModelId;
  onModelChange: (modelId: AnyModelId) => void;
  selectedEngine?: ModelEngine;
  onEngineChange?: (engine: ModelEngine) => void;
  showEngineOptions?: boolean;
  disabled?: boolean;
  className?: string;
}

export function ModelSelectorButton({
  selectedModel,
  onModelChange,
  selectedEngine,
  onEngineChange,
  showEngineOptions = false,
  disabled = false,
  className,
}: ModelSelectorButtonProps) {
  const [open, setOpen] = useState(false);
  const [customModels, setCustomModels] = useState<CustomModelEntry[]>([]);
  const [codexConnected, setCodexConnected] = useState(false);
  const [codexRuntimeLabel, setCodexRuntimeLabel] = useState('Codex');
  const [codexRuntimeAvailable, setCodexRuntimeAvailable] = useState(false);
  const [hovering, setHovering] = useState(false);
  const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const router = useRouter();
  const t = useTranslations();
  const mt = useTranslations('models');
  const activeEngine: ModelEngine = selectedEngine ?? 'legacy';

  const isFreeModel = activeEngine === 'legacy' && isOfficialModelId(selectedModel) && isModelFree(selectedModel);

  // Get display name for current model
  const currentDisplayName = useMemo(() => {
    if (activeEngine === 'codex') {
      return codexRuntimeLabel;
    }
    if (isOfficialModelId(selectedModel)) {
      return MODELS[selectedModel].displayName;
    }
    if (isCustomModelId(selectedModel)) {
      try {
        const { modelId } = parseCustomModelId(selectedModel);
        return modelId;
      } catch {
        return selectedModel;
      }
    }
    return 'Unknown';
  }, [activeEngine, codexRuntimeLabel, selectedModel]);

  // Get current model label type (only for official models)
  const currentLabelType = useMemo(() => {
    if (activeEngine !== 'legacy') {
      return undefined;
    }
    if (isOfficialModelId(selectedModel)) {
      return MODELS[selectedModel].labelType;
    }
    return undefined;
  }, [activeEngine, selectedModel]);

  // Fetch user's enabled custom models
  const fetchCustomModels = useCallback(() => {
    fetch('/api/user/model-config', { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) {
          throw new Error(`Failed to load model config (${r.status})`);
        }
        return r.json();
      })
      .then((data: ModelConfigResponse) => {
        const models = (data.enabledModels ?? []).map((id: string) => {
          try {
            const parsed = parseCustomModelId(id as CustomModelId);
            return { id: id as CustomModelId, ...parsed };
          } catch {
            return null;
          }
        }).filter((entry): entry is CustomModelEntry => entry !== null);
        setCustomModels(models);
        setCodexConnected(Boolean(data.codexExecutionEntitlement?.connected));
        const runtimeLabel = data.codexRuntime?.displayName?.trim();
        setCodexRuntimeLabel(runtimeLabel || 'Codex');
        setCodexRuntimeAvailable(data.codexRuntime?.agentRunner === 'opencode-cli');
      })
      .catch(() => {
        setCodexConnected(false);
        setCodexRuntimeAvailable(false);
      });
  }, []);

  // Refetch when popover opens
  useEffect(() => {
    if (open) {
      fetchCustomModels();
    }
  }, [open, fetchCustomModels]);

  useEffect(() => {
    if (showEngineOptions) {
      fetchCustomModels();
    }
  }, [fetchCustomModels, showEngineOptions]);

  const availableModels = useMemo(() => getAvailableModels(), []);
  const hasCustomModels = customModels.length > 0;
  const showCodexOption = showEngineOptions && (codexConnected || codexRuntimeAvailable);

  // Find first paid model for upgrade prompt
  const paidModel = availableModels.find(m => m.isPaid);

  const submenuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLDivElement>(null);
  const [submenuSide, setSubmenuSide] = useState<'right' | 'left'>('right');

  const handleMouseEnter = () => {
    if (hoverTimeoutRef.current) clearTimeout(hoverTimeoutRef.current);
    setHovering(true);
  };

  const handleMouseLeave = () => {
    hoverTimeoutRef.current = setTimeout(() => setHovering(false), 150);
  };

  // Determine whether submenu should open left or right
  const updateSubmenuSide = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const submenuWidth = 268; // 260 + margin
    const spaceRight = window.innerWidth - rect.right;
    setSubmenuSide(spaceRight >= submenuWidth ? 'right' : 'left');
  }, []);

  return (
    <div className="flex items-center gap-2">
      {isFreeModel && paidModel && (
        <>
          {/* Wide screen: full text */}
          <button
            onClick={() => onModelChange(paidModel.id as ModelId)}
            disabled={disabled}
            className="hidden @xl:block text-[11px] whitespace-nowrap text-zinc-500 hover:text-zinc-700 transition-colors"
          >
            {t('chat.noImageGeneration')}，
            <span className="text-blue-600 hover:underline">{t('chat.upgradeToPaid')}</span>
          </button>
          {/* Narrow screen: icon + popover */}
          <Popover>
            <PopoverTrigger asChild>
              <button
                disabled={disabled}
                className="@xl:hidden p-1 text-amber-500 hover:text-amber-600 transition-colors"
              >
                <AlertCircle className="h-4 w-4" />
              </button>
            </PopoverTrigger>
            <PopoverContent side="top" className="w-auto max-w-[220px] p-3">
              <p className="text-xs text-zinc-600">
                {t('chat.noImageGeneration')}，
                <button
                  onClick={() => onModelChange(paidModel.id as ModelId)}
                  className="text-blue-600 hover:underline"
                >
                  {t('chat.upgradeToPaid')}
                </button>
              </p>
            </PopoverContent>
          </Popover>
        </>
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            className={cn(
              'h-8 px-2 gap-1.5 text-zinc-600 hover:text-zinc-900',
              className
            )}
          >
            <span className="text-xs font-medium">{currentDisplayName}</span>
            {currentLabelType && <ModelLabel labelType={currentLabelType} />}
            <ChevronDown className="h-3 w-3 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[280px] p-1">
          {showCodexOption && (
            <>
              <div className="space-y-0.5">
                <button
                  onClick={() => {
                    onEngineChange?.('codex');
                    setOpen(false);
                  }}
                  className={cn(
                    'w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm transition-colors',
                    activeEngine === 'codex'
                      ? 'bg-zinc-100'
                      : 'hover:bg-zinc-50'
                  )}
                >
                  <span className="flex-1 text-left">{codexRuntimeLabel}</span>
                  {activeEngine === 'codex' && (
                    <Check className="h-4 w-4 text-green-600" />
                  )}
                </button>
              </div>

              <div className="my-1 border-t border-border" />
            </>
          )}

          {/* Level 1: Official models */}
          <div className="space-y-0.5">
            {availableModels.map((model) => (
              <button
                key={model.id}
                onClick={() => {
                  onEngineChange?.('legacy');
                  onModelChange(model.id as ModelId);
                  setOpen(false);
                }}
                className={cn(
                  'w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm transition-colors',
                  activeEngine === 'legacy' && selectedModel === model.id
                    ? 'bg-zinc-100'
                    : 'hover:bg-zinc-50'
                )}
              >
                <span className="flex-1 text-left">{model.displayName}</span>
                <ModelLabel labelType={model.labelType} />
                {activeEngine === 'legacy' && selectedModel === model.id && (
                  <Check className="h-4 w-4 text-green-600" />
                )}
              </button>
            ))}
          </div>

          {/* Separator */}
          <div className="my-1 border-t border-border" />

          {/* Level 2 trigger: "My Models >" */}
          <div
            ref={triggerRef}
            className="relative"
            onMouseEnter={() => { updateSubmenuSide(); handleMouseEnter(); }}
            onMouseLeave={handleMouseLeave}
          >
            <button className="w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm hover:bg-zinc-50 transition-colors">
              <span className="flex-1 text-left text-muted-foreground">
                {mt('myModels')}
              </span>
              <ChevronRight className="h-3 w-3 opacity-50" />
            </button>

            {/* Hover submenu — opens left or right depending on available space */}
            {hovering && (
              <div
                ref={submenuRef}
                className={cn(
                  'absolute top-0 w-[260px] bg-popover border rounded-md shadow-md p-1 z-50',
                  submenuSide === 'right' ? 'left-full ml-1' : 'right-full mr-1'
                )}
                onMouseEnter={handleMouseEnter}
                onMouseLeave={handleMouseLeave}
              >
                {hasCustomModels ? (
                  <div className="space-y-0.5">
                    {customModels.map((cm) => (
                      <button
                        key={cm.id}
                        onClick={() => {
                          onEngineChange?.('legacy');
                          onModelChange(cm.id);
                          setOpen(false);
                          setHovering(false);
                        }}
                        className={cn(
                          'w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm transition-colors',
                          activeEngine === 'legacy' && selectedModel === cm.id
                            ? 'bg-zinc-100'
                            : 'hover:bg-zinc-50'
                        )}
                      >
                        <span className="flex-1 text-left truncate text-xs">{cm.modelId}</span>
                        <span className="text-[10px] text-muted-foreground shrink-0">{cm.provider}</span>
                        {activeEngine === 'legacy' && selectedModel === cm.id && (
                          <Check className="h-4 w-4 text-green-600 shrink-0" />
                        )}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="px-3 py-2 text-xs text-muted-foreground">
                    {mt('noCustomModels')}
                  </p>
                )}

                {/* Settings link */}
                <div className="border-t border-border mt-1 pt-1">
                  <button
                    onClick={() => {
                      setOpen(false);
                      setHovering(false);
                      router.push('/settings?section=providers');
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm hover:bg-zinc-50 text-muted-foreground transition-colors"
                  >
                    <Settings className="h-3.5 w-3.5" />
                    <span>{mt('configureModels')}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </PopoverContent>
      </Popover>

    </div>
  );
}
