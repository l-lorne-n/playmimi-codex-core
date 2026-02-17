'use client'

import { useEffect, useState, useMemo, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Skeleton } from '@/components/ui/skeleton'
import type { CustomModelProfileMap } from '@/lib/models/provider-config-types'

interface ModelEntry {
  id: string
  displayName: string
  fullName: string
  contextLength: number
  maxCompletionTokens?: number
  pricing: { prompt: string; completion: string }
}

interface ProviderModelsListProps {
  provider: string
  enabledModels: string[]
  customModelProfiles: CustomModelProfileMap
  onModelsChange: (models: string[], profiles: CustomModelProfileMap) => void
}

const PAGE_SIZE = 20

function formatContextLength(length: number): string {
  if (length >= 1_000_000) {
    return `${Math.round(length / 1_000_000)}M`
  }
  if (length >= 1000) {
    return `${Math.round(length / 1000)}K`
  }
  return String(length)
}

export function ProviderModelsList({
  provider,
  enabledModels,
  customModelProfiles,
  onModelsChange,
}: ProviderModelsListProps) {
  const t = useTranslations('settings.providers')
  const [models, setModels] = useState<ModelEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [togglingId, setTogglingId] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function fetchModels() {
      setLoading(true)
      try {
        const res = await fetch(
          `/api/user/model-config/models?provider=${encodeURIComponent(provider)}`
        )
        if (!res.ok) throw new Error('Failed to fetch models')
        const data = await res.json()
        if (!cancelled) {
          setModels(data.models ?? [])
        }
      } catch (error) {
        console.error('[ProviderModelsList] Failed to fetch models:', error)
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    fetchModels()
    return () => {
      cancelled = true
    }
  }, [provider])

  // Merge in any enabled models that are no longer in the OpenRouter list (e.g. delisted)
  const mergedModels = useMemo(() => {
    const prefix = `custom:${provider}/`
    const fetchedIds = new Set(models.map((m) => m.id))

    const missingEnabled: ModelEntry[] = enabledModels
      .filter((id) => id.startsWith(prefix))
      .map((id) => id.slice(prefix.length))
      .filter((modelId) => !fetchedIds.has(modelId))
      .map((modelId) => ({
        id: modelId,
        displayName: modelId,
        fullName: modelId,
        contextLength: 0,
        pricing: { prompt: '0', completion: '0' },
      }))

    return [...missingEnabled, ...models]
  }, [models, enabledModels, provider])

  const filtered = useMemo(() => {
    if (!search.trim()) return mergedModels
    const q = search.toLowerCase()
    return mergedModels.filter(
      (m) =>
        m.displayName.toLowerCase().includes(q) ||
        m.fullName.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q)
    )
  }, [mergedModels, search])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const paged = useMemo(() => {
    const start = page * PAGE_SIZE
    return filtered.slice(start, start + PAGE_SIZE)
  }, [filtered, page])

  // Reset page when search changes
  useEffect(() => {
    setPage(0)
  }, [search])

  const buildCustomModelId = useCallback(
    (modelId: string) => {
      // For openrouter, the model ID already has the full path
      if (provider === 'openrouter') {
        return `custom:openrouter/${modelId}`
      }
      return `custom:${provider}/${modelId}`
    },
    [provider]
  )

  const isModelEnabled = useCallback(
    (modelId: string) => {
      const customId = buildCustomModelId(modelId)
      return enabledModels.includes(customId)
    },
    [enabledModels, buildCustomModelId]
  )

  const handleToggle = useCallback(
    async (modelId: string, enabled: boolean) => {
      const customId = buildCustomModelId(modelId)
      setTogglingId(modelId)

      let newEnabledModels: string[]
      const nextProfiles: CustomModelProfileMap = { ...customModelProfiles }
      const modelMeta = models.find((m) => m.id === modelId)
      if (enabled) {
        newEnabledModels = [...enabledModels, customId]
        nextProfiles[customId] = {
          contextLength: Math.max(1, Math.floor(modelMeta?.contextLength || 200_000)),
          maxOutputTokens: modelMeta?.maxCompletionTokens ? Math.floor(modelMeta.maxCompletionTokens) : undefined,
          source: 'openrouter',
          updatedAt: new Date().toISOString(),
        }
      } else {
        newEnabledModels = enabledModels.filter((id) => id !== customId)
        delete nextProfiles[customId]
      }

      // Optimistic update
      onModelsChange(newEnabledModels, nextProfiles)

      try {
        const res = await fetch('/api/user/model-config/enabled-models', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            enabledModels: newEnabledModels,
            customModelProfiles: nextProfiles,
          }),
        })
        if (!res.ok) {
          // Revert on failure
          onModelsChange(enabledModels, customModelProfiles)
          console.error('[ProviderModelsList] Failed to update enabled models')
        }
      } catch (error) {
        onModelsChange(enabledModels, customModelProfiles)
        console.error('[ProviderModelsList] Failed to update enabled models:', error)
      } finally {
        setTogglingId(null)
      }
    },
    [enabledModels, customModelProfiles, onModelsChange, buildCustomModelId, models]
  )

  if (loading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-9 w-full" />
        {[1, 2, 3].map((i) => (
          <div key={i} className="flex items-center justify-between py-2">
            <div className="space-y-1">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3 w-20" />
            </div>
            <Skeleton className="h-5 w-8 rounded-full" />
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('searchModels')}
            className="h-8 pl-8 text-xs"
          />
        </div>
        <span className="text-xs text-muted-foreground ml-3 shrink-0">
          {t('modelCount', { count: filtered.length })}
        </span>
      </div>

      {paged.length === 0 ? (
        <div className="py-6 text-center text-sm text-muted-foreground">
          {t('noModelsFound')}
        </div>
      ) : (
        <div className="space-y-1">
          {paged.map((model) => (
            <div
              key={model.id}
              className="flex items-center justify-between rounded-md px-2 py-2 hover:bg-muted/50 transition-colors"
            >
              <div className="flex-1 min-w-0 mr-3">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium truncate">
                    {model.displayName}
                  </span>
                  <Badge
                    variant="secondary"
                    className="text-[10px] px-1.5 py-0 shrink-0"
                  >
                    LLM
                  </Badge>
                  {model.contextLength > 0 && (
                    <Badge
                      variant="secondary"
                      className="text-[10px] px-1.5 py-0 shrink-0"
                    >
                      {formatContextLength(model.contextLength)}
                    </Badge>
                  )}
                </div>
              </div>
              <Switch
                size="sm"
                checked={isModelEnabled(model.id)}
                onCheckedChange={(checked) => handleToggle(model.id, checked)}
                disabled={togglingId === model.id}
              />
            </div>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-2">
          <Button
            variant="outline"
            size="xs"
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
          >
            Previous
          </Button>
          <span className="text-xs text-muted-foreground">
            {page + 1} / {totalPages}
          </span>
          <Button
            variant="outline"
            size="xs"
            disabled={page >= totalPages - 1}
            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  )
}
