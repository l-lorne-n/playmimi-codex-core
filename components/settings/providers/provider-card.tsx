'use client'

import { useState, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { ChevronRight, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { ProviderIcon } from './provider-icon'
import { ProviderModelsList } from './provider-models-list'
import { ProviderConfigureDialog } from './provider-configure-dialog'
import type { ProviderMeta, ProviderStatus } from './model-providers-section'
import type { ProviderApiKey } from '@/lib/models/provider-config-types'

interface ProviderCardProps {
  provider: ProviderMeta
  status: ProviderStatus | undefined
  enabledModels: string[]
  onStatusChange: () => void
  onModelsChange: (models: string[]) => void
}

export function ProviderCard({
  provider,
  status,
  enabledModels,
  onStatusChange,
  onModelsChange,
}: ProviderCardProps) {
  const t = useTranslations('settings.providers')
  const [modelsOpen, setModelsOpen] = useState(false)
  const [configOpen, setConfigOpen] = useState(false)
  const [keys, setKeys] = useState<ProviderApiKey[]>([])

  const isConnected = status?.connected ?? false
  const isLocal = provider.id === 'openai-compatible' || provider.id === 'ollama'

  const handleConfigOpen = useCallback(() => {
    setConfigOpen(true)
  }, [])

  const handleKeysChange = useCallback(() => {
    onStatusChange()
  }, [onStatusChange])

  return (
    <>
      <div className="rounded-lg border p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted">
              <ProviderIcon provider={provider.id} className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold">{provider.name}</span>
                {provider.capabilities.map((cap) => (
                  <Badge
                    key={cap}
                    variant="secondary"
                    className="text-[10px] px-1.5 py-0"
                  >
                    {cap}
                  </Badge>
                ))}
              </div>
              {isConnected ? (
                <div className="flex items-center gap-1.5 mt-1">
                  <span className="inline-block h-2 w-2 rounded-full bg-green-500" />
                  <span className="text-xs text-muted-foreground">
                    {isLocal
                      ? t('modelCount', { count: status?.localModels?.length ?? 0 })
                      : (status?.activeKeyName ?? t('connected'))}
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 mt-1">
                  <span className="inline-block h-2 w-2 rounded-full bg-red-500" />
                  <span className="text-xs text-muted-foreground">
                    {t('notConfigured')}
                  </span>
                </div>
              )}
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={handleConfigOpen}
          >
            {isConnected ? t('configure') : t('setup')}
          </Button>
        </div>

        {isConnected && !isLocal && (
          <Collapsible open={modelsOpen} onOpenChange={setModelsOpen}>
            <CollapsibleTrigger asChild>
              <button
                className={cn(
                  'flex items-center gap-1 mt-3 text-xs text-muted-foreground hover:text-foreground transition-colors'
                )}
              >
                {modelsOpen ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
                {modelsOpen ? t('hideModels') : t('showModels')}
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="mt-3 border-t pt-3">
                <ProviderModelsList
                  provider={provider.id}
                  enabledModels={enabledModels}
                  onModelsChange={onModelsChange}
                />
              </div>
            </CollapsibleContent>
          </Collapsible>
        )}
      </div>

      <ProviderConfigureDialog
        open={configOpen}
        onOpenChange={setConfigOpen}
        provider={provider}
        keys={keys}
        onKeysChange={handleKeysChange}
      />
    </>
  )
}
