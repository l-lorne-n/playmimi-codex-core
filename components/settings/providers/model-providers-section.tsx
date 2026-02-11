'use client'

import { useEffect, useState, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { ProviderCard } from './provider-card'
import { PlayKitCard } from './playkit-card'
import type { ProviderApiKey } from '@/lib/models/provider-config-types'

export interface ProviderMeta {
  id: string
  name: string
  capabilities: string[]
}

export interface ProviderStatus {
  connected: boolean
  keyCount: number
  activeKeyName: string | null
  keys?: Array<{ id: string; name: string; isActive: boolean; baseUrl?: string }>
  localModels?: Array<{ id: string; name: string; baseUrl: string; modelId: string; contextLength: number }>
}

interface ProviderConfigResponse {
  providers: Record<string, ProviderStatus>
  enabledModels: string[]
}

const PROVIDER_METAS: ProviderMeta[] = [
  { id: 'anthropic', name: 'Anthropic', capabilities: [] },
  { id: 'google', name: 'Google', capabilities: [] },
  { id: 'openai', name: 'OpenAI', capabilities: [] },
  { id: 'openrouter', name: 'OpenRouter', capabilities: [] },
  { id: 'minimax', name: 'MiniMax', capabilities: [] },
  { id: 'ollama', name: 'Ollama / LMStudio', capabilities: [] },
  { id: 'openai-compatible', name: 'OpenAI Compatible', capabilities: [] },
]

export function ModelProvidersSection() {
  const t = useTranslations('settings.providers')
  const [loading, setLoading] = useState(true)
  const [providerStatuses, setProviderStatuses] = useState<Record<string, ProviderStatus>>({})
  const [enabledModels, setEnabledModels] = useState<string[]>([])

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/user/model-config')
      if (!res.ok) throw new Error('Failed to fetch')
      const data: ProviderConfigResponse = await res.json()
      setProviderStatuses(data.providers)
      setEnabledModels(data.enabledModels)
    } catch (error) {
      console.error('[ModelProvidersSection] Failed to fetch provider status:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchStatus()
  }, [fetchStatus])

  const handleStatusChange = useCallback(() => {
    fetchStatus()
  }, [fetchStatus])

  const handleModelsChange = useCallback((models: string[]) => {
    setEnabledModels(models)
  }, [])

  if (loading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
          <CardDescription>{t('description')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-4 p-4 rounded-lg border">
              <Skeleton className="h-10 w-10 rounded-lg" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-3 w-20" />
              </div>
              <Skeleton className="h-8 w-16" />
            </div>
          ))}
        </CardContent>
      </Card>
    )
  }

  const configured = PROVIDER_METAS.filter(
    (p) => providerStatuses[p.id]?.connected
  )
  const pending = PROVIDER_METAS.filter(
    (p) => !providerStatuses[p.id]?.connected
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* PlayKit - always shown at the top */}
        <PlayKitCard />

        {configured.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-sm font-medium text-muted-foreground">
              {t('configured')}
            </h3>
            <div className="space-y-3">
              {configured.map((provider) => (
                <ProviderCard
                  key={provider.id}
                  provider={provider}
                  status={providerStatuses[provider.id]}
                  enabledModels={enabledModels}
                  onStatusChange={handleStatusChange}
                  onModelsChange={handleModelsChange}
                />
              ))}
            </div>
          </div>
        )}

        {pending.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-sm font-medium text-muted-foreground">
              {t('pendingConfiguration')}
            </h3>
            <div className="space-y-3">
              {pending.map((provider) => (
                <ProviderCard
                  key={provider.id}
                  provider={provider}
                  status={providerStatuses[provider.id]}
                  enabledModels={enabledModels}
                  onStatusChange={handleStatusChange}
                  onModelsChange={handleModelsChange}
                />
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
