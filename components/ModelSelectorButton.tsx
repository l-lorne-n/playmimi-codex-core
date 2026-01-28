'use client';

import { useState, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { MODELS, type ModelId, type ModelConfig, getAvailableModels, isModelFree } from '@/lib/models/config';
import { Check, ChevronDown, AlertCircle } from 'lucide-react';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

// 模型标签组件
function ModelLabel({ labelType }: { labelType: ModelConfig['labelType'] }) {
  if (labelType === 'paid') {
    return (
      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 font-medium">
        付费
      </span>
    );
  }
  if (labelType === 'limited-free') {
    return (
      <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 font-medium">
        限时免费
      </span>
    );
  }
  return null;
}

interface ModelSelectorButtonProps {
  selectedModel: ModelId;
  onModelChange: (modelId: ModelId) => void;
  disabled?: boolean;
  className?: string;
  isGatewayMode?: boolean; // 是否在 GATEWAY 模式下
}

export function ModelSelectorButton({
  selectedModel,
  onModelChange,
  disabled = false,
  className,
  isGatewayMode = true, // 默认为 true (GATEWAY 模式)
}: ModelSelectorButtonProps) {
  const [open, setOpen] = useState(false);
  const t = useTranslations();
  const currentModel = MODELS[selectedModel];
  const isFreeModel = isModelFree(selectedModel);

  // 根据 gateway 模式过滤可用模型
  const availableModels = useMemo(() => {
    return getAvailableModels(isGatewayMode);
  }, [isGatewayMode]);

  // 找到第一个付费模型作为升级目标
  const paidModel = availableModels.find(m => m.isPaid);

  return (
    <div className="flex items-center gap-2">
      {isFreeModel && paidModel && (
        <>
          {/* 宽屏显示完整文字 */}
          <button
            onClick={() => onModelChange(paidModel.id as ModelId)}
            disabled={disabled}
            className="hidden sm:block text-[11px] text-zinc-500 hover:text-zinc-700 transition-colors"
          >
            {t('chat.noImageGeneration')}，
            <span className="text-blue-600 hover:underline">{t('chat.upgradeToPaid')}</span>
          </button>
          {/* 窄屏显示图标 + tooltip */}
          <TooltipProvider delayDuration={0}>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  onClick={() => onModelChange(paidModel.id as ModelId)}
                  disabled={disabled}
                  className="sm:hidden p-1 text-amber-500 hover:text-amber-600 transition-colors"
                >
                  <AlertCircle className="h-4 w-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-[200px] text-center">
                <p className="text-xs">
                  {t('chat.noImageGeneration')}，{t('chat.upgradeToPaid')}
                </p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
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
            <span className="text-xs font-medium">{currentModel.displayName}</span>
            <ModelLabel labelType={currentModel.labelType} />
            <ChevronDown className="h-3 w-3 opacity-50" />
          </Button>
        </PopoverTrigger>
      <PopoverContent align="start" className="w-[280px] p-1">
        <div className="space-y-0.5">
          {availableModels.map((model) => (
            <button
              key={model.id}
              onClick={() => {
                onModelChange(model.id as ModelId);
                setOpen(false);
              }}
              className={cn(
                'w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm transition-colors',
                selectedModel === model.id
                  ? 'bg-zinc-100'
                  : 'hover:bg-zinc-50'
              )}
            >
              <span className="flex-1 text-left">{model.displayName}</span>
              <ModelLabel labelType={model.labelType} />
              {selectedModel === model.id && (
                <Check className="h-4 w-4 text-green-600" />
              )}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
    </div>
  );
}
