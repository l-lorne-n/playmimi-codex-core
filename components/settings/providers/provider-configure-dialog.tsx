'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { ArrowLeft, Check, Loader2, Plus, Sparkles, Trash2 } from 'lucide-react'
import { useReducedMotion } from 'motion/react'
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
import { AnimatePresence, motion } from '@/components/ui/motion'
import { AddModelDialog } from './add-model-dialog'
import { LOCAL_PROVIDERS } from '@/lib/models/provider-registry'
import type { LocalModelConfig } from '@/lib/models/provider-config-types'
import type { CustomProviderType } from '@/lib/models/config'

interface ProviderConfigureDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  provider: { id: string; name: string }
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
  onKeysChange,
}: ProviderConfigureDialogProps) {
  const t = useTranslations('settings.providers')
  const [keyEntries, setKeyEntries] = useState<KeyEntry[]>([])
  const [localModels, setLocalModels] = useState<LocalModelConfig[]>([])
  const [newKeyValue, setNewKeyValue] = useState('')
  const [selectedKeyId, setSelectedKeyId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const [editingBaseUrl, setEditingBaseUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [removingId, setRemovingId] = useState<string | null>(null)
  const [settingActiveId, setSettingActiveId] = useState<string | null>(null)
  const [updatingSettings, setUpdatingSettings] = useState(false)
  const [connectDialogOpen, setConnectDialogOpen] = useState(false)
  const [addModelOpen, setAddModelOpen] = useState(false)
  const shouldReduceMotion = useReducedMotion()

  const isLocal = LOCAL_PROVIDERS.includes(provider.id as CustomProviderType)

  const selectedKey = useMemo(
    () => keyEntries.find((key) => key.id === selectedKeyId) ?? null,
    [keyEntries, selectedKeyId]
  )

  const subtleEnter = shouldReduceMotion
    ? { duration: 0 }
    : { duration: 0.16, ease: [0.22, 1, 0.36, 1] as const }

  const subtleExit = shouldReduceMotion
    ? { duration: 0 }
    : { duration: 0.1, ease: [0.4, 0, 1, 1] as const }

  const refreshProviderData = useCallback(async () => {
    const res = await fetch('/api/user/model-config')
    if (!res.ok) return

    const data = await res.json()
    const providerData = data.providers?.[provider.id]

    if (isLocal) {
      setLocalModels(providerData?.localModels ?? [])
      setKeyEntries([])
      setSelectedKeyId(null)
      return
    }

    const nextKeys: KeyEntry[] = providerData?.keys ?? []
    setKeyEntries(nextKeys)

    if (nextKeys.length === 0) {
      setSelectedKeyId(null)
      return
    }

    setSelectedKeyId((prev) => {
      if (prev && nextKeys.some((key) => key.id === prev)) {
        return prev
      }

      return nextKeys.find((key) => key.isActive)?.id ?? nextKeys[0]?.id ?? null
    })
  }, [provider.id, isLocal])

  useEffect(() => {
    if (!open) return

    refreshProviderData().catch((error) => {
      console.error('[ProviderConfigureDialog] Failed to fetch data:', error)
    })
  }, [open, refreshProviderData])

  useEffect(() => {
    if (!selectedKey) {
      setEditingName('')
      setEditingBaseUrl('')
      return
    }

    setEditingName(selectedKey.name)
    setEditingBaseUrl(selectedKey.baseUrl ?? '')
  }, [selectedKey])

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
        }),
      })

      if (res.ok) {
        setNewKeyValue('')
        setConnectDialogOpen(false)
        await refreshProviderData()
        onKeysChange()
      }
    } catch (error) {
      console.error('[ProviderConfigureDialog] Failed to save key:', error)
    } finally {
      setSaving(false)
    }
  }, [newKeyValue, provider.id, refreshProviderData, onKeysChange])

  const handleSaveKeySettings = useCallback(async () => {
    if (!selectedKey) return
    if (!editingName.trim()) return

    setUpdatingSettings(true)
    try {
      const res = await fetch('/api/user/model-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update-key-settings',
          provider: provider.id,
          keyId: selectedKey.id,
          keyName: editingName.trim(),
          baseUrl: editingBaseUrl.trim() || undefined,
        }),
      })

      if (res.ok) {
        await refreshProviderData()
        onKeysChange()
      }
    } catch (error) {
      console.error('[ProviderConfigureDialog] Failed to update key settings:', error)
    } finally {
      setUpdatingSettings(false)
    }
  }, [editingBaseUrl, editingName, selectedKey, provider.id, refreshProviderData, onKeysChange])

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
          await refreshProviderData()
          onKeysChange()
        }
      } catch (error) {
        console.error('[ProviderConfigureDialog] Failed to remove key:', error)
      } finally {
        setRemovingId(null)
      }
    },
    [provider.id, refreshProviderData, onKeysChange]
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
          await refreshProviderData()
          onKeysChange()
        }
      } catch (error) {
        console.error('[ProviderConfigureDialog] Failed to set active key:', error)
      } finally {
        setSettingActiveId(null)
      }
    },
    [provider.id, refreshProviderData, onKeysChange]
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
          setLocalModels((prev) => prev.filter((model) => model.id !== modelId))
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
    refreshProviderData().catch(() => {
      // ignore
    })
    onKeysChange()
  }, [refreshProviderData, onKeysChange])

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          onOpenChange(nextOpen)
          if (!nextOpen) {
            setConnectDialogOpen(false)
            setNewKeyValue('')
          }
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t('configureProvider', { provider: provider.name })}</DialogTitle>
            <DialogDescription>{isLocal ? t('local.description') : t('description')}</DialogDescription>
          </DialogHeader>

          {isLocal ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <Label className="text-sm font-medium">{t('local.title')}</Label>
                <Button variant="outline" size="sm" onClick={() => setAddModelOpen(true)}>
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  {t('local.addModel')}
                </Button>
              </div>

              {localModels.length === 0 ? (
                <div className="py-6 text-center text-sm text-muted-foreground">{t('local.noModels')}</div>
              ) : (
                <ScrollArea className="max-h-[300px]">
                  <div className="space-y-2">
                    {localModels.map((model) => (
                      <div key={model.id} className="flex items-center justify-between rounded-md border p-3">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium">{model.name}</div>
                          <div className="truncate text-xs text-muted-foreground">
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
                          className="ml-2 shrink-0 text-destructive hover:text-destructive"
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
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <Label className="text-sm font-medium">{t('apiKeys')}</Label>
                <Button variant="outline" size="sm" onClick={() => setConnectDialogOpen(true)}>
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  {t('connectToService')}
                </Button>
              </div>

              <AnimatePresence mode="wait" initial={false}>
                {keyEntries.length === 0 ? (
                  <motion.div
                    key="provider-empty"
                    initial={shouldReduceMotion ? false : { opacity: 0, y: 8, scale: 0.99 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.99 }}
                    transition={subtleEnter}
                    className="rounded-lg border border-dashed p-6 text-center"
                  >
                    <p className="text-sm text-muted-foreground">{t('noKeys')}</p>
                    <Button className="mt-4" onClick={() => setConnectDialogOpen(true)}>
                      {t('connectToService')}
                    </Button>
                  </motion.div>
                ) : (
                  <motion.div
                    key="provider-list"
                    initial={shouldReduceMotion ? false : { opacity: 0, y: 8, scale: 0.99 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.99 }}
                    transition={subtleEnter}
                    className="grid gap-4 sm:grid-cols-[1.1fr_0.9fr]"
                  >
                    <div className="space-y-2">
                      <Label className="text-xs text-muted-foreground">{t('savedKeys')}</Label>
                      <ScrollArea className="h-[280px] rounded-md border p-2">
                        <div className="space-y-2">
                          {keyEntries.map((key, index) => (
                            <motion.button
                              key={key.id}
                              type="button"
                              onClick={() => setSelectedKeyId(key.id)}
                              initial={shouldReduceMotion ? false : { opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              transition={
                                shouldReduceMotion
                                  ? { duration: 0 }
                                  : { duration: 0.14, delay: Math.min(index * 0.03, 0.2), ease: [0.22, 1, 0.36, 1] }
                              }
                              whileTap={shouldReduceMotion ? undefined : { scale: 0.995 }}
                              className={cn(
                                'w-full rounded-md border p-3 text-left transition-colors',
                                selectedKeyId === key.id
                                  ? 'border-foreground/25 bg-muted/60'
                                  : 'hover:bg-muted/40'
                              )}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    {key.isActive && <Check className="h-3.5 w-3.5 shrink-0 text-green-500" />}
                                    <span className="truncate text-sm font-medium">{key.name}</span>
                                  </div>
                                  <div className="mt-1 text-xs text-muted-foreground">
                                    {key.baseUrl || t('defaultEndpoint')}
                                  </div>
                                </div>
                                <span
                                  className={cn(
                                    'inline-block h-2 w-2 shrink-0 rounded-full',
                                    key.isActive ? 'bg-green-500' : 'bg-muted-foreground/30'
                                  )}
                                />
                              </div>
                            </motion.button>
                          ))}
                        </div>
                      </ScrollArea>
                    </div>

                    <div className="space-y-3 rounded-md border p-3">
                      <Label className="text-xs text-muted-foreground">{t('keySettings')}</Label>
                      <AnimatePresence mode="wait" initial={false}>
                        {selectedKey ? (
                          <motion.div
                            key={selectedKey.id}
                            initial={shouldReduceMotion ? false : { opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                            transition={subtleEnter}
                            className="space-y-3"
                          >
                            <div className="space-y-1.5">
                              <Label htmlFor="key-name-input" className="text-xs">
                                {t('apiKeyName')}
                              </Label>
                              <Input
                                id="key-name-input"
                                value={editingName}
                                onChange={(event) => setEditingName(event.target.value)}
                                placeholder={t('apiKeyNamePlaceholder')}
                                className="h-9"
                              />
                            </div>

                            <div className="space-y-1.5">
                              <Label htmlFor="base-url-input" className="text-xs">
                                {t('baseUrl')}
                              </Label>
                              <Input
                                id="base-url-input"
                                value={editingBaseUrl}
                                onChange={(event) => setEditingBaseUrl(event.target.value)}
                                placeholder={t('baseUrlPlaceholder')}
                                className="h-9"
                              />
                            </div>

                            <Button
                              size="sm"
                              onClick={handleSaveKeySettings}
                              disabled={updatingSettings || !editingName.trim()}
                              className="w-full"
                            >
                              {updatingSettings ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : t('saveSettings')}
                            </Button>

                            {!selectedKey.isActive && (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleSetActiveKey(selectedKey.id)}
                                disabled={settingActiveId === selectedKey.id}
                                className="w-full"
                              >
                                {settingActiveId === selectedKey.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  t('setActive')
                                )}
                              </Button>
                            )}

                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleRemoveKey(selectedKey.id)}
                              disabled={removingId === selectedKey.id}
                              className="w-full text-destructive hover:text-destructive"
                            >
                              {removingId === selectedKey.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                t('removeApiKey')
                              )}
                            </Button>
                          </motion.div>
                        ) : (
                          <motion.p
                            key="no-selection"
                            initial={shouldReduceMotion ? false : { opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                            transition={subtleExit}
                            className="text-xs text-muted-foreground"
                          >
                            {t('selectKeyToConfigure')}
                          </motion.p>
                        )}
                      </AnimatePresence>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {!isLocal && (
        <Dialog
          open={connectDialogOpen}
          onOpenChange={(nextOpen) => {
            setConnectDialogOpen(nextOpen)
            if (!nextOpen) setNewKeyValue('')
          }}
        >
          <DialogContent className="sm:max-w-xl">
            <DialogHeader>
              <div className="mb-2 flex items-center justify-between">
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setConnectDialogOpen(false)}
                  className="h-8 w-8"
                >
                  <ArrowLeft className="h-4 w-4" />
                </Button>
              </div>
              <DialogTitle className="flex items-center gap-2 text-2xl">
                <Sparkles className="h-5 w-5" />
                {t('connectProviderTitle', { provider: provider.name })}
              </DialogTitle>
              <DialogDescription className="pt-2 text-base">
                {t('connectProviderDescription', { provider: provider.name })}
              </DialogDescription>
            </DialogHeader>

            <motion.div
              initial={shouldReduceMotion ? false : { opacity: 0, y: 8, scale: 0.99 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.99 }}
              transition={subtleEnter}
              className="space-y-5 py-2"
            >
              <div className="space-y-2">
                <Label htmlFor="connect-api-key" className="text-base font-medium">
                  {t('apiKeyLabel', { provider: provider.name })}
                </Label>
                <Input
                  id="connect-api-key"
                  value={newKeyValue}
                  onChange={(event) => setNewKeyValue(event.target.value)}
                  placeholder={t('apiKeyPlaceholderSimple')}
                  type="password"
                  className="h-11"
                />
              </div>

              <div className="flex items-center gap-2">
                <Button onClick={handleSaveKey} disabled={saving || !newKeyValue.trim()}>
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : t('submit')}
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => setConnectDialogOpen(false)}
                  disabled={saving}
                >
                  {t('cancel')}
                </Button>
              </div>
            </motion.div>
          </DialogContent>
        </Dialog>
      )}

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
