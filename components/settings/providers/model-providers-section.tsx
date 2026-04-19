'use client'

import { useEffect, useState, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { useReducedMotion } from 'motion/react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { motion } from '@/components/ui/motion'
import { ProviderCard } from './provider-card'
import { PlayKitCard } from './playkit-card'
import { CodexExecutionProviderCard } from './codex-execution-provider-card'
import { PROVIDER_REGISTRY } from '@/lib/models/provider-registry'
import type { ProviderDefinition } from '@/lib/models/provider-registry'
import type { CustomModelProfileMap } from '@/lib/models/provider-config-types'

export type ProviderMeta = ProviderDefinition

export interface ProviderStatus {
  connected: boolean
  keyCount: number
  activeKeyName: string | null
  keys?: Array<{ id: string; name: string; isActive: boolean; baseUrl?: string }>
  localModels?: Array<{ id: string; name: string; baseUrl: string; modelId: string; contextLength: number }>
}

export interface CodexExecutionEntitlementStatus {
  providerId: 'codex'
  connected: boolean
  status: 'active' | 'revoked' | 'missing'
  accountLabel: string | null
  externalAccountId: string | null
  connectionSource: string | null
  entitledAt: string | null
  lastCheckedAt: string | null
  revokedAt: string | null
  hostSession?: {
    sessionId: string
    expiresAt: number
    accountId?: string
    revoked?: boolean
    bindToken?: string
    planType?: string | null
  } | null
}

interface ProviderConfigResponse {
  providers: Record<string, ProviderStatus>
  enabledModels: string[]
  customModelProfiles?: CustomModelProfileMap
  codexExecutionEntitlement?: CodexExecutionEntitlementStatus
  codexExecutionSession?: CodexExecutionEntitlementStatus['hostSession']
}

const PROVIDER_METAS = PROVIDER_REGISTRY

export function ModelProvidersSection() {
  const t = useTranslations('settings.providers')
  const shouldReduceMotion = useReducedMotion()
  const [loading, setLoading] = useState(true)
  const [providerStatuses, setProviderStatuses] = useState<Record<string, ProviderStatus>>({})
  const [enabledModels, setEnabledModels] = useState<string[]>([])
  const [customModelProfiles, setCustomModelProfiles] = useState<CustomModelProfileMap>({})
  const [codexExecutionEntitlement, setCodexExecutionEntitlement] = useState<CodexExecutionEntitlementStatus | null>(null)

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/user/model-config')
      if (!res.ok) throw new Error('Failed to fetch')
      const data: ProviderConfigResponse = await res.json()
      setProviderStatuses(data.providers)
      setEnabledModels(data.enabledModels)
      setCustomModelProfiles(data.customModelProfiles ?? {})
      setCodexExecutionEntitlement(
        data.codexExecutionEntitlement
          ? {
              ...data.codexExecutionEntitlement,
              hostSession: data.codexExecutionSession ?? null,
            }
          : null,
      )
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

  const handleModelsChange = useCallback((models: string[], profiles: CustomModelProfileMap) => {
    setEnabledModels(models)
    setCustomModelProfiles(profiles)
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

  const cardTransition = (index: number) =>
    shouldReduceMotion
      ? { duration: 0 }
      : { duration: 0.16, delay: Math.min(index * 0.04, 0.24), ease: [0.22, 1, 0.36, 1] as const }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <motion.div
          initial={shouldReduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={cardTransition(0)}
        >
          <PlayKitCard />
        </motion.div>

        <motion.div
          initial={shouldReduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={cardTransition(1)}
        >
          <CodexExecutionProviderCard
            status={codexExecutionEntitlement}
            onStatusChange={handleStatusChange}
          />
        </motion.div>

        {configured.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-sm font-medium text-muted-foreground">
              {t('configured')}
            </h3>
            <div className="space-y-3">
              {configured.map((provider, index) => (
                <motion.div
                  key={provider.id}
                  initial={shouldReduceMotion ? false : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={cardTransition(index + 1)}
                >
                  <ProviderCard
                    provider={provider}
                    status={providerStatuses[provider.id]}
                    enabledModels={enabledModels}
                    customModelProfiles={customModelProfiles}
                    onStatusChange={handleStatusChange}
                    onModelsChange={handleModelsChange}
                  />
                </motion.div>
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
              {pending.map((provider, index) => (
                <motion.div
                  key={provider.id}
                  initial={shouldReduceMotion ? false : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={cardTransition(index + configured.length + 1)}
                >
                  <ProviderCard
                    provider={provider}
                    status={providerStatuses[provider.id]}
                    enabledModels={enabledModels}
                    customModelProfiles={customModelProfiles}
                    onStatusChange={handleStatusChange}
                    onModelsChange={handleModelsChange}
                  />
                </motion.div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
