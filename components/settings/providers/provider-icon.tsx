'use client'

import { Sparkles, Globe, Bot, Cpu, Server, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

const ICON_MAP: Record<string, LucideIcon> = {
  anthropic: Sparkles,
  google: Globe,
  openai: Bot,
  openrouter: Cpu,
  'openai-compatible': Cpu,
  ollama: Server,
}

interface ProviderIconProps {
  provider: string
  className?: string
}

export function ProviderIcon({ provider, className }: ProviderIconProps) {
  const Icon = ICON_MAP[provider] ?? Server
  return <Icon className={cn('h-4 w-4', className)} />
}
