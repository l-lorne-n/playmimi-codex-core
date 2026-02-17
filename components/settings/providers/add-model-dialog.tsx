'use client'

import { useState, useCallback, useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { Loader2, ExternalLink } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const OPEN_SOURCE_URL = 'https://github.com/playKit-ai/SillyGame'

function isLocalAddress(url: string): boolean {
  try {
    const parsed = new URL(url)
    const hostname = parsed.hostname.toLowerCase()
    return (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '0.0.0.0' ||
      hostname === '::1' ||
      hostname.startsWith('192.168.') ||
      hostname.startsWith('10.') ||
      hostname.startsWith('172.16.') ||
      hostname.startsWith('172.17.') ||
      hostname.startsWith('172.18.') ||
      hostname.startsWith('172.19.') ||
      hostname.startsWith('172.2') ||
      hostname.startsWith('172.30.') ||
      hostname.startsWith('172.31.')
    )
  } catch {
    return false
  }
}

interface AddModelDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onModelAdded: () => void
  providerId?: string
}

export function AddModelDialog({
  open,
  onOpenChange,
  onModelAdded,
  providerId = 'openai-compatible',
}: AddModelDialogProps) {
  const t = useTranslations('settings.providers')
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [modelId, setModelId] = useState('')
  const [contextLength, setContextLength] = useState(4096)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const showLocalWarning = useMemo(() => isLocalAddress(baseUrl), [baseUrl])
  const requiresContextLength = providerId === 'ollama'

  const resetForm = useCallback(() => {
    setName('')
    setBaseUrl('')
    setModelId('')
    setContextLength(4096)
    setError('')
  }, [])

  const handleSave = useCallback(async () => {
    if (!name.trim() || !baseUrl.trim() || !modelId.trim()) {
      return
    }

    setSaving(true)
    setError('')

    try {
      const res = await fetch('/api/user/model-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save-local-model',
          provider: providerId,
          model: {
            id: `local_${Date.now()}`,
            name: name.trim(),
            baseUrl: baseUrl.trim(),
            modelId: modelId.trim(),
            contextLength: requiresContextLength
              ? Math.max(1, contextLength)
              : 200000,
          },
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setError(data.error || 'Failed to save model')
        return
      }

      resetForm()
      onModelAdded()
      onOpenChange(false)
    } catch (err) {
      console.error('[AddModelDialog] Failed to save model:', err)
      setError('Failed to save model')
    } finally {
      setSaving(false)
    }
  }, [name, baseUrl, modelId, contextLength, providerId, requiresContextLength, onModelAdded, onOpenChange, resetForm])

  const handleOpenChange = useCallback(
    (value: boolean) => {
      if (!value) {
        resetForm()
      }
      onOpenChange(value)
    },
    [onOpenChange, resetForm]
  )

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('addModelDialog.title')}</DialogTitle>
          <DialogDescription>
            {t('local.description')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="model-name">
              {t('addModelDialog.modelName')}
            </Label>
            <Input
              id="model-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('addModelDialog.modelNamePlaceholder')}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="base-url">
              {t('addModelDialog.baseUrl')}
            </Label>
            <Input
              id="base-url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={t('addModelDialog.baseUrlPlaceholder')}
            />
            {showLocalWarning && (
              <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950">
                <p className="flex-1 text-xs text-amber-800 dark:text-amber-200">
                  {t('local.localWarning')}
                </p>
                <a
                  href={OPEN_SOURCE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Button variant="outline" size="sm" className="shrink-0 text-xs gap-1">
                    {t('local.useOpenSource')}
                    <ExternalLink className="h-3 w-3" />
                  </Button>
                </a>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="model-id">
              {t('addModelDialog.modelType')}
            </Label>
            <Input
              id="model-id"
              value={modelId}
              onChange={(e) => setModelId(e.target.value)}
              placeholder={t('addModelDialog.modelNamePlaceholder')}
            />
          </div>

          {requiresContextLength && (
            <div className="space-y-2">
              <Label htmlFor="context-length">
                {t('addModelDialog.contextLength')}
              </Label>
              <Input
                id="context-length"
                type="number"
                value={contextLength}
                onChange={(e) => setContextLength(Number(e.target.value) || 4096)}
                min={1}
              />
            </div>
          )}

          {error && (
            <div className="text-sm text-destructive bg-destructive/10 p-3 rounded-md">
              {error}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => handleOpenChange(false)}
            disabled={saving}
          >
            {t('addModelDialog.cancel')}
          </Button>
          <Button
            onClick={handleSave}
            disabled={saving || !name.trim() || !baseUrl.trim() || !modelId.trim()}
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {t('addModelDialog.add')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
