'use client'

import { useCallback, useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ProviderIcon } from './provider-icon'
import type { CodexExecutionEntitlementStatus } from './model-providers-section'

interface CodexExecutionProviderCardProps {
  status: CodexExecutionEntitlementStatus | null
  onStatusChange: () => void
}

interface RouteErrorPayload {
  error?: string
  message?: string
}

interface ConnectRoutePayload extends RouteErrorPayload {
  authRequestId?: string
  authorizeUrl?: string
}

interface BrowserAttemptPayload extends RouteErrorPayload {
  status?: 'pending' | 'completed' | 'failed' | 'expired'
}

export function CodexExecutionProviderCard({ status, onStatusChange }: CodexExecutionProviderCardProps) {
  const t = useTranslations('settings.providers')
  const [loadingAction, setLoadingAction] = useState<'connect' | 'disconnect' | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const isConnected = status?.connected ?? false
  const isBootstrapBacked = status?.connectionSource === 'dev-connect' || status?.connectionSource === 'dev-bootstrap'

  const helperText = useMemo(() => {
    if (isConnected) {
      const label = status?.accountLabel ?? t('codex.connectedDefaultLabel')
      return isBootstrapBacked
        ? t('codex.connectedBootstrap', { account: label })
        : t('codex.connectedStandard', { account: label })
    }

    if (status?.status === 'revoked') {
      return t('codex.revoked')
    }

    return t('codex.disconnected')
  }, [isBootstrapBacked, isConnected, status?.accountLabel, status?.status, t])

  const runAction = useCallback(async (action: 'connect' | 'disconnect') => {
    setLoadingAction(action)
    setFeedback(null)
    setError(null)

    try {
      if (action === 'disconnect') {
        const response = await fetch('/api/user/codex-execution/disconnect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        })

        if (!response.ok) {
          const payload = await response.json().catch(() => ({} as RouteErrorPayload))
          throw new Error(payload.message ?? payload.error ?? 'Request failed')
        }

        setFeedback(t('codex.disconnectSuccess'))
        onStatusChange()
        return
      }

      const response = await fetch('/api/user/codex-execution/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })

      const payload = await response.json().catch(() => ({} as ConnectRoutePayload))
      if (!response.ok || !payload.authRequestId || !payload.authorizeUrl) {
        throw new Error(payload.message ?? payload.error ?? 'Request failed')
      }

      const popup = window.open(payload.authorizeUrl, 'codex-oauth', 'width=640,height=760,noopener,noreferrer')
      if (!popup) {
        window.location.assign(payload.authorizeUrl)
        return
      }

      await new Promise<void>((resolve, reject) => {
        let finished = false

        const cleanup = () => {
          finished = true
          window.removeEventListener('message', onMessage)
          window.clearInterval(pollTimer)
        }

        const onMessage = (event: MessageEvent) => {
          if (event.origin !== window.location.origin) {
            return
          }
          const data = event.data as { type?: string } | null
          if (data?.type === 'host-auth-complete') {
            cleanup()
            resolve()
          }
        }

        const pollTimer = window.setInterval(async () => {
          if (finished) {
            return
          }

          if (popup.closed) {
            cleanup()
            reject(new Error(t('codex.genericError')))
            return
          }

          try {
            const attemptResponse = await fetch(`/api/codex/host/browser/attempt/${encodeURIComponent(payload.authRequestId!)}`, {
              cache: 'no-store',
            })
            const attemptPayload = await attemptResponse.json().catch(() => ({} as BrowserAttemptPayload))
            if (!attemptResponse.ok) {
              cleanup()
              reject(new Error(attemptPayload.message ?? attemptPayload.error ?? t('codex.genericError')))
              return
            }

            if (attemptPayload.status === 'completed') {
              cleanup()
              try {
                popup.close()
              } catch {}
              resolve()
              return
            }

            if (attemptPayload.status === 'failed' || attemptPayload.status === 'expired') {
              cleanup()
              reject(new Error(attemptPayload.message ?? attemptPayload.error ?? t('codex.genericError')))
            }
          } catch {
            cleanup()
            reject(new Error(t('codex.genericError')))
          }
        }, 1000)

        window.addEventListener('message', onMessage)
      })

      setFeedback(t('codex.connectSuccess'))
      onStatusChange()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : t('codex.genericError'))
    } finally {
      setLoadingAction(null)
    }
  }, [onStatusChange, t])

  return (
    <div className="rounded-lg border p-4 transition-colors duration-200 hover:bg-muted/20">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted">
            <ProviderIcon provider="codex" size={20} />
          </div>
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold">Codex</span>
              <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                {t('codex.executionBadge')}
              </Badge>
            </div>

            <div className="flex items-center gap-1.5">
              <span className={`inline-block h-2 w-2 rounded-full ${isConnected ? 'bg-green-500' : 'bg-red-500'}`} />
              <span className="text-xs text-muted-foreground">{helperText}</span>
            </div>

            <p className="max-w-xl text-xs text-muted-foreground">
              {isBootstrapBacked ? t('codex.bootstrapNotice') : t('codex.description')}
            </p>

            {feedback && (
              <div className="flex items-center gap-1.5 text-xs text-emerald-600">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>{feedback}</span>
              </div>
            )}

            {error && (
              <div className="flex items-center gap-1.5 text-xs text-destructive">
                <AlertCircle className="h-3.5 w-3.5" />
                <span>{error}</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isConnected ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => runAction('disconnect')}
              disabled={loadingAction !== null}
            >
              {loadingAction === 'disconnect' ? <Loader2 className="h-4 w-4 animate-spin" /> : t('disconnect')}
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => runAction('connect')}
              disabled={loadingAction !== null}
            >
              {loadingAction === 'connect' ? <Loader2 className="h-4 w-4 animate-spin" /> : t('codex.connectAction')}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
