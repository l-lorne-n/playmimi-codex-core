"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import type { UserResource, ExternalAccountResource } from "@clerk/types"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Loader2, Unlink } from "lucide-react"
import { GoogleIcon } from "@/components/auth/google-icon"

interface ConnectedAccountsSectionProps {
  user: UserResource
}

export function ConnectedAccountsSection({ user }: ConnectedAccountsSectionProps) {
  const t = useTranslations('settings.connectedAccounts')
  const [connecting, setConnecting] = useState(false)
  const [disconnecting, setDisconnecting] = useState<string | null>(null)
  const [error, setError] = useState("")

  const googleAccounts = user.externalAccounts.filter(
    account => account.provider === "google"
  )

  const handleConnectGoogle = async () => {
    setConnecting(true)
    setError("")
    try {
      const externalAccount = await user.createExternalAccount({
        strategy: "oauth_google",
        redirectUrl: `${window.location.origin}/settings`,
      })
      const verificationUrl = externalAccount.verification?.externalVerificationRedirectURL
      if (verificationUrl) {
        window.location.href = verificationUrl.toString()
      }
    } catch (err: any) {
      setError(err.errors?.[0]?.message || t('errorConnectFailed'))
      setConnecting(false)
    }
  }

  const handleDisconnect = async (account: ExternalAccountResource) => {
    setDisconnecting(account.id)
    setError("")
    try {
      await account.destroy()
      await user.reload()
    } catch (err: any) {
      setError(err.errors?.[0]?.message || t('errorDisconnectFailed'))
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
      <CardContent className="space-y-4">
        {/* Connected accounts */}
        {googleAccounts.length > 0 ? (
          <div className="space-y-2">
            {googleAccounts.map(account => (
              <div key={account.id} className="flex items-center justify-between p-3 rounded-md border">
                <div className="flex items-center gap-3 min-w-0">
                  <GoogleIcon className="h-5 w-5 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">Google</div>
                    <div className="text-xs text-muted-foreground truncate">
                      {account.emailAddress}
                    </div>
                  </div>
                  <Badge variant="outline" className="text-xs text-green-600 border-green-200 shrink-0">
                    {t('title')}
                  </Badge>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleDisconnect(account)}
                  disabled={disconnecting === account.id}
                  className="text-xs text-destructive hover:text-destructive shrink-0"
                >
                  {disconnecting === account.id ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Unlink className="h-3 w-3" />
                  )}
                  {t('disconnect')}
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-sm text-muted-foreground">{t('noAccounts')}</div>
        )}

        {/* Connect Google button */}
        {googleAccounts.length === 0 && (
          <Button
            variant="outline"
            onClick={handleConnectGoogle}
            disabled={connecting}
          >
            {connecting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <GoogleIcon className="h-4 w-4" />
            )}
            {t('connectGoogle')}
          </Button>
        )}

        {error && (
          <div className="text-sm text-destructive bg-destructive/10 p-3 rounded-md">
            {error}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
