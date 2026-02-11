'use client'

import { useState, useEffect, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { Check, Loader2, Trash2, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'
import { AddModelDialog } from './add-model-dialog'
import { LOCAL_PROVIDERS } from '@/lib/models/provider-registry'
import type { LocalModelConfig } from '@/lib/models/provider-config-types'

interface ProviderConfigureDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  provider: { id: string; name: string }
  keys: Array<{ id: string; name: string; isActive: boolean; baseUrl?: string }>
  onKeysChange: () => void
}

interface KeyEntry {
  id: string
  name: string
  isActive: boolean
  baseUrl?: string
}

export function ProviderConfigureDialog({
  open,
  onOpenChange,
  provider,
  keys: _keys,
  onKeysChange,
}: ProviderConfigureDialogProps) {
  const t = useTranslations('settings.providers')
  const [keyEntries, setKeyEntries] = useState<KeyEntry[]>([])
  const [localModels, setLocalModels] = useState<LocalModelConfig[]>([])
  const [newKeyValue, setNewKeyValue] = useState('')
  const [newKeyName, setNewKeyName] = useState('')
  const [newBaseUrl, setNewBaseUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [removingId, setRemovingId] = useState<string | null>(null)
  const [settingActiveId, setSettingActiveId] = useState<string | null>(null)
  const [addModelOpen, setAddModelOpen] = useState(false)

  const isLocal = LOCAL_PROVIDERS.includes(provider.id as any)

  // Fetch fresh data when dialog opens
  useEffect(() => {
    if (!open) return

    async function fetchData() {
      try {
        const res = await fetch('/api/user/model-config')
        if (!res.ok) return
        const data = await res.json()

        const providerData = data.providers?.[provider.id]
        if (isLocal) {
          setLocalModels(providerData?.localModels ?? [])
          setKeyEntries([])
        } else {
          // Use real key metadata from server
          setKeyEntries(providerData?.keys ?? [])
        }
      } catch (error) {
        console.error('[ProviderConfigureDialog] Failed to fetch data:', error)
      }
    }

    fetchData()
  }, [open, provider.id, isLocal])

  const handleSaveKey = useCallback(async () => {
    if (!newKeyValue.trim()) return
    setSaving(true)

    try {
      const res = await fetch('/api/user/model-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save-key',
          provider: provider.id,
          apiKey: newKeyValue.trim(),
          keyName: newKeyName.trim() || undefined,
          baseUrl: newBaseUrl.trim() || undefined,
        }),
      })

      if (res.ok) {
        setNewKeyValue('')
        setNewKeyName('')
        setNewBaseUrl('')
        onKeysChange()

        // Re-fetch to get updated key list from server
        const statusRes = await fetch('/api/user/model-config')
        if (statusRes.ok) {
          const data = await statusRes.json()
          setKeyEntries(data.providers?.[provider.id]?.keys ?? [])
        }
      }
    } catch (error) {
      console.error('[ProviderConfigureDialog] Failed to save key:', error)
    } finally {
      setSaving(false)
    }
  }, [newKeyValue, newKeyName, newBaseUrl, provider.id, onKeysChange])

  const handleRemoveKey = useCallback(
    async (keyId: string) => {
      setRemovingId(keyId)
      try {
        const res = await fetch('/api/user/model-config', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'remove-key',
            provider: provider.id,
            keyId,
          }),
        })

        if (res.ok) {
          // Re-fetch to get updated key list
          const statusRes = await fetch('/api/user/model-config')
          if (statusRes.ok) {
            const data = await statusRes.json()
            setKeyEntries(data.providers?.[provider.id]?.keys ?? [])
          }
          onKeysChange()
        }
      } catch (error) {
        console.error('[ProviderConfigureDialog] Failed to remove key:', error)
      } finally {
        setRemovingId(null)
      }
    },
    [provider.id, onKeysChange]
  )

  const handleSetActiveKey = useCallback(
    async (keyId: string) => {
      setSettingActiveId(keyId)
      try {
        const res = await fetch('/api/user/model-config', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'set-active-key',
            provider: provider.id,
            keyId,
          }),
        })

        if (res.ok) {
          setKeyEntries((prev) =>
            prev.map((k) => ({ ...k, isActive: k.id === keyId }))
          )
          onKeysChange()
        }
      } catch (error) {
        console.error('[ProviderConfigureDialog] Failed to set active key:', error)
      } finally {
        setSettingActiveId(null)
      }
    },
    [provider.id, onKeysChange]
  )

  const handleRemoveLocalModel = useCallback(
    async (modelId: string) => {
      setRemovingId(modelId)
      try {
        const res = await fetch('/api/user/model-config', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'remove-local-model',
            provider: provider.id,
            modelId,
          }),
        })

        if (res.ok) {
          setLocalModels((prev) => prev.filter((m) => m.id !== modelId))
          onKeysChange()
        }
      } catch (error) {
        console.error('[ProviderConfigureDialog] Failed to remove local model:', error)
      } finally {
        setRemovingId(null)
      }
    },
    [provider.id, onKeysChange]
  )

  const handleModelAdded = useCallback(() => {
    async function refetch() {
      try {
        const res = await fetch('/api/user/model-config')
        if (!res.ok) return
        const data = await res.json()
        const providerData = data.providers?.[provider.id]
        setLocalModels(providerData?.localModels ?? [])
      } catch {
        // ignore
      }
    }
    refetch()
    onKeysChange()
  }, [onKeysChange, provider.id])

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t('configureProvider', { provider: provider.name })}
            </DialogTitle>
            <DialogDescription>
              {isLocal
                ? t('local.description')
                : t('description')}
            </DialogDescription>
          </DialogHeader>

          {isLocal ? (
            /* Local provider UI: manage local models */
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <Label className="text-sm font-medium">
                  {t('local.title')}
                </Label>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setAddModelOpen(true)}
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  {t('local.addModel')}
                </Button>
              </div>

              {localModels.length === 0 ? (
                <div className="py-6 text-center text-sm text-muted-foreground">
                  {t('local.noModels')}
                </div>
              ) : (
                <ScrollArea className="max-h-[300px]">
                  <div className="space-y-2">
                    {localModels.map((model) => (
                      <div
                        key={model.id}
                        className="flex items-center justify-between rounded-md border p-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium truncate">
                            {model.name}
                          </div>
                          <div className="text-xs text-muted-foreground truncate">
                            {model.baseUrl} &middot; {model.modelId}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {t('local.contextLength')}: {model.contextLength}
                          </div>
                        </div>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => handleRemoveLocalModel(model.id)}
                          disabled={removingId === model.id}
                          className="text-destructive hover:text-destructive shrink-0 ml-2"
                        >
                          {removingId === model.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Trash2 className="h-3 w-3" />
                          )}
                        </Button>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              )}
            </div>
          ) : (
            /* Standard provider UI: manage API keys with baseUrl */
            <div className="space-y-4">
              <Label className="text-sm font-medium">{t('apiKeys')}</Label>

              {keyEntries.length === 0 ? (
                <div className="py-4 text-center text-sm text-muted-foreground">
                  {t('noKeys')}
                </div>
              ) : (
                <ScrollArea className="max-h-[200px]">
                  <div className="space-y-2">
                    {keyEntries.map((key) => (
                      <div
                        key={key.id}
                        className="flex items-center justify-between rounded-md border p-3"
                      >
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            {key.isActive && (
                              <Check className="h-3.5 w-3.5 text-green-500 shrink-0" />
                            )}
                            <span className="text-sm font-medium truncate">
                              {key.name}
                            </span>
                            <span
                              className={cn(
                                'inline-block h-2 w-2 rounded-full shrink-0',
                                key.isActive ? 'bg-green-500' : 'bg-muted-foreground/30'
                              )}
                            />
                          </div>
                          {key.baseUrl && (
                            <div className="text-[10px] text-muted-foreground truncate mt-0.5">
                              {key.baseUrl}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0 ml-2">
                          {!key.isActive && (
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => handleSetActiveKey(key.id)}
                              disabled={settingActiveId === key.id}
                            >
                              {settingActiveId === key.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                t('setActive')
                              )}
                            </Button>
                          )}
                          {key.isActive && (
                            <span className="text-xs text-green-600">
                              {t('active')}
                            </span>
                          )}
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => handleRemoveKey(key.id)}
                            disabled={removingId === key.id}
                            className="text-destructive hover:text-destructive"
                          >
                            {removingId === key.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Trash2 className="h-3 w-3" />
                            )}
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              )}

              <div className="space-y-3 border-t pt-4">
                <Label className="text-sm font-medium">
                  {t('addApiKey')}
                </Label>
                <div className="space-y-2">
                  <Input
                    value={newKeyName}
                    onChange={(e) => setNewKeyName(e.target.value)}
                    placeholder={t('apiKeyNamePlaceholder')}
                    className="h-8 text-xs"
                  />
                  <Input
                    value={newBaseUrl}
                    onChange={(e) => setNewBaseUrl(e.target.value)}
                    placeholder={t('baseUrlPlaceholder')}
                    className="h-8 text-xs"
                  />
                  <div className="flex gap-2">
                    <Input
                      value={newKeyValue}
                      onChange={(e) => setNewKeyValue(e.target.value)}
                      placeholder={t('apiKeyPlaceholder')}
                      type="password"
                      className="h-8 text-xs"
                    />
                    <Button
                      size="sm"
                      onClick={handleSaveKey}
                      disabled={saving || !newKeyValue.trim()}
                    >
                      {saving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Plus className="h-3.5 w-3.5" />
                      )}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {isLocal && (
        <AddModelDialog
          open={addModelOpen}
          onOpenChange={setAddModelOpen}
          onModelAdded={handleModelAdded}
          providerId={provider.id}
        />
      )}
    </>
  )
}
