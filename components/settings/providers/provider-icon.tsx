'use client'

import { Anthropic, Google, OpenAI, OpenRouter, Ollama } from '@lobehub/icons'
import { Cpu } from 'lucide-react'
import { cn } from '@/lib/utils'

type IconComponent = React.FC<{ size?: number | string; className?: string; style?: React.CSSProperties }>

const ICON_MAP: Record<string, IconComponent> = {
  anthropic: Anthropic,
  google: Google,
  openai: OpenAI,
  openrouter: OpenRouter,
  'openai-compatible': OpenAI,
  ollama: Ollama,
}

interface ProviderIconProps {
  provider: string
  className?: string
  size?: number
}

export function ProviderIcon({ provider, className, size }: ProviderIconProps) {
  const Icon = ICON_MAP[provider]
  if (Icon) {
    return <Icon size={size ?? 16} className={cn(className)} />
  }
  return <Cpu className={cn('h-4 w-4', className)} />
}
