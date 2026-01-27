'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  ModelSelector,
  ModelSelectorTrigger,
  ModelSelectorContent,
  ModelSelectorList,
  ModelSelectorGroup,
  ModelSelectorItem,
  ModelSelectorLogo,
  ModelSelectorName,
} from '@/components/ai-elements/model-selector';
import { MODELS, type ModelId, type ModelConfig } from '@/lib/models/config';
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
}

export function ModelSelectorButton({
  selectedModel,
  onModelChange,
  disabled = false,
  className,
}: ModelSelectorButtonProps) {
  const [open, setOpen] = useState(false);
  const currentModel = MODELS[selectedModel];

  return (
    <ModelSelector open={open} onOpenChange={setOpen}>
      <ModelSelectorTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          disabled={disabled}
          className={cn(
            'h-8 px-2 gap-1.5 text-zinc-600 hover:text-zinc-900',
            className
          )}
        >
          <ModelSelectorLogo provider="google" className="size-4" />
          <span className="text-xs font-medium">{currentModel.displayName}</span>
          <ModelLabel labelType={currentModel.labelType} />
          <ChevronDown className="h-3 w-3 opacity-50" />
        </Button>
      </ModelSelectorTrigger>
      <ModelSelectorContent title="Select Model" className="w-[320px]">
        <ModelSelectorList>
          <ModelSelectorGroup heading="Available Models">
            {Object.values(MODELS).map((model) => (
              <ModelSelectorItem
                key={model.id}
                value={model.id}
                onSelect={() => {
                  onModelChange(model.id as ModelId);
                  setOpen(false);
                }}
                className="flex items-center gap-2 py-2"
              >
                <ModelSelectorLogo provider="google" className="size-4" />
                <ModelSelectorName>{model.displayName}</ModelSelectorName>
                <ModelLabel labelType={model.labelType} />
                {selectedModel === model.id && (
                  <Check className="h-4 w-4 text-green-600 ml-auto" />
                )}
              </ModelSelectorItem>
            ))}
          </ModelSelectorGroup>
        </ModelSelectorList>
      </ModelSelectorContent>
    </ModelSelector>
  );
}
