"use client"

import { useState, useEffect } from "react"
import { useTranslations } from "next-intl"
import type { UserResource, EmailAddressResource } from "@clerk/types"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp"
import { Loader2, Plus, Trash2, Star } from "lucide-react"

interface EmailSectionProps {
  user: UserResource
}

export function EmailSection({ user }: EmailSectionProps) {
  const t = useTranslations('settings.emails')
  const [newEmail, setNewEmail] = useState("")
  const [adding, setAdding] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [pendingEmail, setPendingEmail] = useState<EmailAddressResource | null>(null)
  const [code, setCode] = useState("")
  const [removing, setRemoving] = useState<string | null>(null)
  const [settingPrimary, setSettingPrimary] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [resendCooldown, setResendCooldown] = useState(0)

  useEffect(() => {
    let interval: NodeJS.Timeout
    if (resendCooldown > 0) {
      interval = setInterval(() => setResendCooldown(prev => prev - 1), 1000)
    }
    return () => { if (interval) clearInterval(interval) }
  }, [resendCooldown])

  const handleAdd = async () => {
    if (!newEmail.trim()) return
    setAdding(true)
    setError("")
    try {
      const emailAddress = await user.createEmailAddress({ email: newEmail })
      await emailAddress.prepareVerification({ strategy: "email_code" })
      setPendingEmail(emailAddress)
      setResendCooldown(60)
    } catch (err: any) {
      setError(err.errors?.[0]?.message || t('errorAddFailed'))
    } finally {
      setAdding(false)
    }
  }

  const handleVerify = async () => {
    if (!pendingEmail || code.length !== 6) return
    setVerifying(true)
    setError("")
    try {
      await pendingEmail.attemptVerification({ code })
      await user.reload()
      setPendingEmail(null)
      setCode("")
      setNewEmail("")
    } catch (err: any) {
      const errorCode = err.errors?.[0]?.code
      if (errorCode === "form_code_incorrect") {
        setError(t('errorCodeIncorrect'))
      } else {
        setError(err.errors?.[0]?.message || t('errorVerifyFailed'))
      }
    } finally {
      setVerifying(false)
    }
  }

  const handleResend = async () => {
    if (!pendingEmail) return
    try {
      await pendingEmail.prepareVerification({ strategy: "email_code" })
      setResendCooldown(60)
    } catch (err: any) {
      setError(err.errors?.[0]?.message || t('errorAddFailed'))
    }
  }

  const handleRemove = async (emailAddress: EmailAddressResource) => {
    setRemoving(emailAddress.id)
    setError("")
    try {
      await emailAddress.destroy()
      await user.reload()
    } catch (err: any) {
      setError(err.errors?.[0]?.message || t('errorRemoveFailed'))
    } finally {
      setRemoving(null)
    }
  }

  const handleMakePrimary = async (emailAddress: EmailAddressResource) => {
    setSettingPrimary(emailAddress.id)
    setError("")
    try {
      await user.update({ primaryEmailAddressId: emailAddress.id })
      await user.reload()
    } catch (err: any) {
      setError(err.errors?.[0]?.message || t('errorAddFailed'))
    } finally {
      setSettingPrimary(null)
    }
  }

  const cancelVerification = () => {
    setPendingEmail(null)
    setCode("")
    setError("")
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Existing emails */}
        <div className="space-y-2">
          {user.emailAddresses.map(email => {
            const isPrimary = user.primaryEmailAddressId === email.id
            const isVerified = email.verification?.status === "verified"
            return (
              <div key={email.id} className="flex items-center justify-between p-3 rounded-md border">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-sm truncate">{email.emailAddress}</span>
                  {isPrimary && (
                    <Badge variant="secondary" className="text-xs shrink-0">{t('primary')}</Badge>
                  )}
                  {isVerified ? (
                    <Badge variant="outline" className="text-xs text-green-600 border-green-200 shrink-0">{t('verified')}</Badge>
                  ) : (
                    <Badge variant="outline" className="text-xs text-amber-600 border-amber-200 shrink-0">{t('unverified')}</Badge>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {!isPrimary && isVerified && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleMakePrimary(email)}
                      disabled={settingPrimary === email.id}
                      className="text-xs"
                    >
                      {settingPrimary === email.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Star className="h-3 w-3" />
                      )}
                      {t('makePrimary')}
                    </Button>
                  )}
                  {!isPrimary && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRemove(email)}
                      disabled={removing === email.id}
                      className="text-xs text-destructive hover:text-destructive"
                    >
                      {removing === email.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Trash2 className="h-3 w-3" />
                      )}
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {/* Add email / Verify */}
        {pendingEmail ? (
          <div className="space-y-4 p-4 rounded-md border bg-muted/30">
            <div className="text-sm text-muted-foreground">
              {t('verifyDescription', { email: newEmail })}
            </div>
            <div className="flex justify-center">
              <InputOTP maxLength={6} value={code} onChange={setCode}>
                <InputOTPGroup>
                  <InputOTPSlot index={0} />
                  <InputOTPSlot index={1} />
                  <InputOTPSlot index={2} />
                  <InputOTPSlot index={3} />
                  <InputOTPSlot index={4} />
                  <InputOTPSlot index={5} />
                </InputOTPGroup>
              </InputOTP>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                onClick={handleVerify}
                disabled={verifying || code.length !== 6}
              >
                {verifying && <Loader2 className="h-3 w-3 animate-spin" />}
                {t('verifyButton')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleResend}
                disabled={resendCooldown > 0}
              >
                {resendCooldown > 0 ? `${t('resendCode')} (${resendCooldown}s)` : t('resendCode')}
              </Button>
              <Button variant="ghost" size="sm" onClick={cancelVerification}>
                {t('remove')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Input
              value={newEmail}
              onChange={e => setNewEmail(e.target.value)}
              placeholder={t('emailPlaceholder')}
              type="email"
              className="flex-1"
              onKeyDown={e => e.key === 'Enter' && handleAdd()}
            />
            <Button
              size="sm"
              onClick={handleAdd}
              disabled={adding || !newEmail.trim()}
            >
              {adding ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Plus className="h-3 w-3" />
              )}
              {t('add')}
            </Button>
          </div>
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
