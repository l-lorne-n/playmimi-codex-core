"use client"

import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Loader2, Eye, EyeOff } from "lucide-react"
import type { CustomProviderType } from "@/lib/models/config"

const PROVIDERS: CustomProviderType[] = ['anthropic', 'google', 'openai', 'openrouter']

export function ApiKeysSection() {
  const t = useTranslations('settings.apiKeys')
  const [providerStatus, setProviderStatus] = useState<Record<CustomProviderType, boolean>>({
    anthropic: false, google: false, openai: false, openrouter: false,
  })
  const [apiKeyInputs, setApiKeyInputs] = useState<Record<string, string>>({})
  const [showApiKey, setShowApiKey] = useState<Record<string, boolean>>({})
  const [connecting, setConnecting] = useState<string | null>(null)
  const [disconnecting, setDisconnecting] = useState<string | null>(null)
  const [error, setError] = useState("")

  const providerLabels: Record<CustomProviderType, string> = {
    anthropic: t('providerAnthropic'),
    google: t('providerGoogle'),
    openai: t('providerOpenai'),
    openrouter: t('providerOpenrouter'),
  }

  useEffect(() => {
    fetch('/api/user/model-config')
      .then(r => r.json())
      .then(data => setProviderStatus(data.providers))
      .catch(() => {})
  }, [])

  const handleConnect = async (provider: CustomProviderType) => {
    const apiKey = apiKeyInputs[provider]?.trim()
    if (!apiKey) return
    setConnecting(provider)
    setError("")
    try {
      const res = await fetch('/api/user/model-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, apiKey }),
      })
      if (res.ok) {
        setProviderStatus(prev => ({ ...prev, [provider]: true }))
        setApiKeyInputs(prev => ({ ...prev, [provider]: '' }))
      }
    } catch {
      setError(t('providerAnthropic'))
    } finally {
      setConnecting(null)
    }
  }

  const handleDisconnect = async (provider: CustomProviderType) => {
    setDisconnecting(provider)
    setError("")
    try {
      const res = await fetch('/api/user/model-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, apiKey: null }),
      })
      if (res.ok) {
        setProviderStatus(prev => ({ ...prev, [provider]: false }))
      }
    } catch {
      // ignore
    } finally {
      setDisconnecting(null)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {PROVIDERS.map(provider => {
          const isConnected = providerStatus[provider]
          return (
            <div key={provider} className="flex items-center gap-3 p-3 rounded-md border">
              <div className="w-24 shrink-0">
                <div className="text-sm font-medium">{providerLabels[provider]}</div>
              </div>
              {isConnected ? (
                <div className="flex-1 flex items-center justify-between">
                  <Badge variant="outline" className="text-xs text-green-600 border-green-200">
                    {t('connected')}
                  </Badge>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleDisconnect(provider)}
                    disabled={disconnecting === provider}
                    className="text-xs"
                  >
                    {disconnecting === provider ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : null}
                    {t('disconnect')}
                  </Button>
                </div>
              ) : (
                <div className="flex-1 flex items-center gap-2">
                  <div className="relative flex-1">
                    <Input
                      type={showApiKey[provider] ? 'text' : 'password'}
                      value={apiKeyInputs[provider] || ''}
                      onChange={e => setApiKeyInputs(prev => ({ ...prev, [provider]: e.target.value }))}
                      placeholder={t('apiKeyPlaceholder')}
                      className="pr-8 text-xs"
                      onKeyDown={e => e.key === 'Enter' && handleConnect(provider)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiKey(prev => ({ ...prev, [provider]: !prev[provider] }))}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      {showApiKey[provider] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => handleConnect(provider)}
                    disabled={connecting === provider || !(apiKeyInputs[provider]?.trim())}
                    className="text-xs"
                  >
                    {connecting === provider ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : null}
                    {t('connect')}
                  </Button>
                </div>
              )}
            </div>
          )
        })}

        {error && (
          <div className="text-sm text-destructive bg-destructive/10 p-3 rounded-md">
            {error}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
