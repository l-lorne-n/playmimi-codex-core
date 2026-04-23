'use client';

import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { Check, ChevronDown } from 'lucide-react';

export type ExecutionMode = 'build' | 'plan';

export interface ExecutionModeSelectorButtonProps {
  value: ExecutionMode;
  onChange: (mode: ExecutionMode) => void;
  disabled?: boolean;
  className?: string;
}

const OPTIONS: Array<{ id: ExecutionMode; label: string; description: string }> = [
  {
    id: 'build',
    label: 'Build',
    description: 'May run tools and modify your project (dangerous write).',
  },
  {
    id: 'plan',
    label: 'Plan',
    description: 'Chat-only. No tool/file writes. Safe planning mode.',
  },
];

export function ExecutionModeSelectorButton({
  value,
  onChange,
  disabled = false,
  className,
}: ExecutionModeSelectorButtonProps) {
  const [open, setOpen] = useState(false);

  const current = useMemo(() => OPTIONS.find((o) => o.id === value) ?? OPTIONS[0], [value]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          disabled={disabled}
          className={cn('h-8 px-2 gap-1.5 text-zinc-600 hover:text-zinc-900', className)}
          title={current.description}
        >
          <span className="text-xs font-medium">{current.label}</span>
          <ChevronDown className="h-3 w-3 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[260px] p-1">
        <div className="space-y-0.5">
          {OPTIONS.map((option) => (
            <button
              key={option.id}
              onClick={() => {
                onChange(option.id);
                setOpen(false);
              }}
              className={cn(
                'w-full flex items-start gap-2 px-3 py-2 rounded-md text-sm transition-colors',
                option.id === value ? 'bg-zinc-100' : 'hover:bg-zinc-50',
              )}
            >
              <div className="flex-1 text-left">
                <div className="text-sm">{option.label}</div>
                <div className="text-[11px] text-muted-foreground leading-snug">{option.description}</div>
              </div>
              {option.id === value && <Check className="h-4 w-4 text-green-600 mt-0.5" />}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
