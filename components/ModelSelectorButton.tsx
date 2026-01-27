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
import { MODELS, type ModelId } from '@/lib/models/config';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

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
          {currentModel.isPaid && (
            <span className="text-[10px] px-1 py-0.5 rounded bg-amber-100 text-amber-700 font-medium">
              Paid
            </span>
          )}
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
                {model.isPaid && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 font-medium">
                    Paid
                  </span>
                )}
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
