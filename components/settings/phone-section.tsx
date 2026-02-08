"use client"

import { useState, useEffect } from "react"
import { useTranslations } from "next-intl"
import type { UserResource, PhoneNumberResource } from "@clerk/types"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp"
import { Loader2, Plus, Trash2, Star } from "lucide-react"

interface PhoneSectionProps {
  user: UserResource
}

export function PhoneSection({ user }: PhoneSectionProps) {
  const t = useTranslations('settings.phones')
  const [phoneNumber, setPhoneNumber] = useState("")
  const [adding, setAdding] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [pendingPhone, setPendingPhone] = useState<PhoneNumberResource | null>(null)
  const [code, setCode] = useState("")
  const [removing, setRemoving] = useState<string | null>(null)
  const [settingPrimary, setSettingPrimary] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [resendCooldown, setResendCooldown] = useState(0)

  const fullPhoneNumber = `+86${phoneNumber}`

  useEffect(() => {
    let interval: NodeJS.Timeout
    if (resendCooldown > 0) {
      interval = setInterval(() => setResendCooldown(prev => prev - 1), 1000)
    }
    return () => { if (interval) clearInterval(interval) }
  }, [resendCooldown])

  const handleAdd = async () => {
    if (!phoneNumber.trim()) return
    setAdding(true)
    setError("")
    try {
      const phone = await user.createPhoneNumber({ phoneNumber: fullPhoneNumber })
      await phone.prepareVerification()
      setPendingPhone(phone)
      setResendCooldown(60)
    } catch (err: any) {
      setError(err.errors?.[0]?.message || t('errorAddFailed'))
    } finally {
      setAdding(false)
    }
  }

  const handleVerify = async () => {
    if (!pendingPhone || code.length !== 6) return
    setVerifying(true)
    setError("")
    try {
      await pendingPhone.attemptVerification({ code })
      await user.reload()
      setPendingPhone(null)
      setCode("")
      setPhoneNumber("")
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
    if (!pendingPhone) return
    try {
      await pendingPhone.prepareVerification()
      setResendCooldown(60)
    } catch (err: any) {
      setError(err.errors?.[0]?.message || t('errorAddFailed'))
    }
  }

  const handleRemove = async (phone: PhoneNumberResource) => {
    setRemoving(phone.id)
    setError("")
    try {
      await phone.destroy()
      await user.reload()
    } catch (err: any) {
      setError(err.errors?.[0]?.message || t('errorRemoveFailed'))
    } finally {
      setRemoving(null)
    }
  }

  const handleMakePrimary = async (phone: PhoneNumberResource) => {
    setSettingPrimary(phone.id)
    setError("")
    try {
      await user.update({ primaryPhoneNumberId: phone.id })
      await user.reload()
    } catch (err: any) {
      setError(err.errors?.[0]?.message || t('errorAddFailed'))
    } finally {
      setSettingPrimary(null)
    }
  }

  const cancelVerification = () => {
    setPendingPhone(null)
    setCode("")
    setError("")
  }

  const formatPhoneDisplay = (phone: string) => {
    if (phone.startsWith('+86')) {
      return phone.replace(/(\+86)(\d{3})(\d{4})(\d{4})/, '$1 $2 $3 $4')
    }
    return phone
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Existing phones */}
        <div className="space-y-2">
          {user.phoneNumbers.map(phone => {
            const isPrimary = user.primaryPhoneNumberId === phone.id
            const isVerified = phone.verification?.status === "verified"
            return (
              <div key={phone.id} className="flex items-center justify-between p-3 rounded-md border">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-sm truncate">{formatPhoneDisplay(phone.phoneNumber)}</span>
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
                      onClick={() => handleMakePrimary(phone)}
                      disabled={settingPrimary === phone.id}
                      className="text-xs"
                    >
                      {settingPrimary === phone.id ? (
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
                      onClick={() => handleRemove(phone)}
                      disabled={removing === phone.id}
                      className="text-xs text-destructive hover:text-destructive"
                    >
                      {removing === phone.id ? (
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

        {/* Add phone / Verify */}
        {pendingPhone ? (
          <div className="space-y-4 p-4 rounded-md border bg-muted/30">
            <div className="text-sm text-muted-foreground">
              {t('verifyDescription', { phone: fullPhoneNumber })}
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
            <div className="flex items-center px-3 border border-r-0 border-input bg-muted text-sm font-medium rounded-l-md h-9">
              +86
            </div>
            <Input
              value={phoneNumber}
              onChange={e => {
                const value = e.target.value.replace(/\D/g, "").slice(0, 11)
                setPhoneNumber(value)
              }}
              placeholder={t('phonePlaceholder')}
              type="tel"
              className="flex-1 rounded-l-none border-l-0"
              onKeyDown={e => e.key === 'Enter' && handleAdd()}
            />
            <Button
              size="sm"
              onClick={handleAdd}
              disabled={adding || !phoneNumber.trim()}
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
