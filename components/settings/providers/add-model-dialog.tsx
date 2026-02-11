'use client'

import { useState, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { Loader2 } from 'lucide-react'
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
  const defaultBaseUrl = providerId === 'ollama' ? 'http://localhost:11434/v1' : ''
  const [baseUrl, setBaseUrl] = useState(defaultBaseUrl)
  const [modelId, setModelId] = useState('')
  const [contextLength, setContextLength] = useState(4096)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const resetForm = useCallback(() => {
    setName('')
    setBaseUrl(providerId === 'ollama' ? 'http://localhost:11434/v1' : '')
    setModelId('')
    setContextLength(4096)
    setError('')
  }, [providerId])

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
            contextLength: Math.max(1, contextLength),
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
  }, [name, baseUrl, modelId, contextLength, onModelAdded, onOpenChange, resetForm])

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
