'use client';

import { useState, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  ModelSelectorLogo,
} from '@/components/ai-elements/model-selector';
import { MODELS, type ModelId, type ModelConfig, getAvailableModels } from '@/lib/models/config';
import { Check, ChevronDown } from 'lucide-react';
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
  const currentModel = MODELS[selectedModel];

  // 根据 gateway 模式过滤可用模型
  const availableModels = useMemo(() => {
    return getAvailableModels(isGatewayMode);
  }, [isGatewayMode]);

  return (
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
          <ModelSelectorLogo provider={currentModel.provider as 'google' | 'anthropic'} className="size-4" />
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
              <ModelSelectorLogo provider={model.provider as 'google' | 'anthropic'} className="size-4" />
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
  );
}
