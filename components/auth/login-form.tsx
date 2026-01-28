"use client"

import { useState, useEffect } from "react"
import { useSignIn, useSignUp } from "@clerk/nextjs"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input, InputWithIcon } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { CardAuth, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp"
import { Loader2, ArrowLeft, Mail, Phone } from "lucide-react"
import Image from "next/image"
import { GoogleIcon } from "./google-icon"

export interface LoginFormProps {
  mode: 'modal' | 'page'
  onSuccess?: () => void
  redirectUrl?: string
  showLogo?: boolean
}

type AuthStep = "phone" | "email" | "verify-signin" | "verify-signup" | "verify-email-signin" | "verify-email-signup"

export function LoginForm({ mode, onSuccess, redirectUrl, showLogo = true }: LoginFormProps) {
  const { signIn, setActive } = useSignIn()
  const { signUp, setActive: setActiveSignUp } = useSignUp()
  const router = useRouter()
  const t = useTranslations('auth')

  const [step, setStep] = useState<AuthStep>("phone")
  const [phoneNumber, setPhoneNumber] = useState("")
  const [email, setEmail] = useState("")
  const [code, setCode] = useState("")
  const [loading, setLoading] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [error, setError] = useState("")
  const [resendCooldown, setResendCooldown] = useState(0)

  const fullPhoneNumber = `+86${phoneNumber}`

  useEffect(() => {
    let interval: NodeJS.Timeout
    if (resendCooldown > 0) {
      interval = setInterval(() => {
        setResendCooldown((prev) => prev - 1)
      }, 1000)
    }
    return () => {
      if (interval) clearInterval(interval)
    }
  }, [resendCooldown])

  const handleAuthSuccess = async () => {
    if (mode === 'modal') {
      onSuccess?.()
    } else {
      router.push(redirectUrl || '/')
    }
  }

  const handleGoogleLogin = async () => {
    if (!signIn) return

    setGoogleLoading(true)
    setError("")

    try {
      const currentUrl = new URL(window.location.href)
      const redirectUrlComplete = mode === 'modal'
        ? currentUrl.origin
        : (redirectUrl || currentUrl.origin)

      await signIn.authenticateWithRedirect({
        strategy: "oauth_google",
        redirectUrl: "/sso-callback",
        redirectUrlComplete,
      })
    } catch (err: any) {
      console.error("Google login error:", err)
      setError(err.errors?.[0]?.message || t('googleError'))
      setGoogleLoading(false)
    }
  }

  const handlePhoneSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!signIn || !signUp) return

    if (phoneNumber.length !== 11) {
      setError(t('errorPhone11Digits'))
      return
    }

    if (!phoneNumber.startsWith("1")) {
      setError(t('errorPhoneStartWith1'))
      return
    }

    setLoading(true)
    setError("")

    try {
      const signUpAttempt = await signUp.create({ phoneNumber: fullPhoneNumber })

      if (signUpAttempt.status === "missing_requirements") {
        await signUp.preparePhoneNumberVerification()
        setStep("verify-signup")
      } else if (signUpAttempt.status === "complete") {
        await setActiveSignUp({ session: signUpAttempt.createdSessionId })
        handleAuthSuccess()
      }
    } catch (signUpError: any) {
      const errorMessage = signUpError.errors?.[0]?.message || ""
      const errorCode = signUpError.errors?.[0]?.code || ""

      if (
        errorMessage.includes("phone number is taken") ||
        errorMessage.includes("That phone number is taken") ||
        errorCode === "form_identifier_exists"
      ) {
        try {
          const signInAttempt = await signIn.create({ identifier: fullPhoneNumber })

          if (signInAttempt.status === "needs_first_factor") {
            const factors = signInAttempt.supportedFirstFactors || []
            const phoneFactor = factors.find((f) => f.strategy === "phone_code")

            if (phoneFactor && "phoneNumberId" in phoneFactor) {
              await signIn.prepareFirstFactor({
                strategy: "phone_code",
                phoneNumberId: phoneFactor.phoneNumberId,
              })
              setStep("verify-signin")
              return
            }
          }
        } catch (signInError: any) {
          console.error("Sign-in attempt failed:", signInError)
        }

        setError(t('errorLoginFailed'))
      } else {
        setError(errorMessage || t('errorAuthFailed'))
      }
    } finally {
      setLoading(false)
    }
  }

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!signIn || !signUp) return

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    if (!emailRegex.test(email)) {
      setError(t('errorEmailInvalid'))
      return
    }

    setLoading(true)
    setError("")

    try {
      const signUpAttempt = await signUp.create({ emailAddress: email })

      if (signUpAttempt.status === "missing_requirements") {
        await signUp.prepareEmailAddressVerification({ strategy: "email_code" })
        setStep("verify-email-signup")
      } else if (signUpAttempt.status === "complete") {
        await setActiveSignUp({ session: signUpAttempt.createdSessionId })
        handleAuthSuccess()
      }
    } catch (signUpError: any) {
      const errorMessage = signUpError.errors?.[0]?.message || ""
      const errorCode = signUpError.errors?.[0]?.code || ""

      if (
        errorMessage.includes("email address is taken") ||
        errorMessage.includes("That email address is taken") ||
        errorCode === "form_identifier_exists"
      ) {
        try {
          const signInAttempt = await signIn.create({ identifier: email })

          if (signInAttempt.status === "needs_first_factor") {
            const factors = signInAttempt.supportedFirstFactors || []
            const emailFactor = factors.find((f) => f.strategy === "email_code")

            if (emailFactor && "emailAddressId" in emailFactor) {
              await signIn.prepareFirstFactor({
                strategy: "email_code",
                emailAddressId: emailFactor.emailAddressId,
              })
              setStep("verify-email-signin")
              return
            }
          }
        } catch (signInError) {
          console.error("Sign-in attempt failed:", signInError)
        }

        setError(t('errorLoginFailed'))
      } else {
        setError(errorMessage || t('errorAuthFailed'))
      }
    } finally {
      setLoading(false)
    }
  }

  const handleVerificationSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!signIn || !signUp) return

    if (code.length !== 6) {
      setError(t('errorCode6Digits'))
      return
    }

    setLoading(true)
    setError("")

    try {
      if (step === "verify-signin") {
        const result = await signIn.attemptFirstFactor({ strategy: "phone_code", code })

        if (result.status === "complete") {
          await setActive({ session: result.createdSessionId })
          handleAuthSuccess()
        } else {
          setError(t('errorLoginIncomplete'))
        }
      } else if (step === "verify-signup") {
        const result = await signUp.attemptPhoneNumberVerification({ code })

        if (result.status === "complete") {
          await setActiveSignUp({ session: result.createdSessionId })
          handleAuthSuccess()
        } else if (result.status === "missing_requirements") {
          setError(t('errorAdditionalInfo'))
        }
      } else if (step === "verify-email-signin") {
        const result = await signIn.attemptFirstFactor({ strategy: "email_code", code })

        if (result.status === "complete") {
          await setActive({ session: result.createdSessionId })
          handleAuthSuccess()
        } else {
          setError(t('errorLoginIncomplete'))
        }
      } else if (step === "verify-email-signup") {
        const result = await signUp.attemptEmailAddressVerification({ code })

        if (result.status === "complete") {
          await setActiveSignUp({ session: result.createdSessionId })
          handleAuthSuccess()
        } else if (result.status === "missing_requirements") {
          setError(t('errorAdditionalInfo'))
        }
      }
    } catch (err: any) {
      console.error("Verification error:", err)
      const errorCode = err.errors?.[0]?.code
      if (errorCode === "form_code_incorrect") {
        setError(t('errorCodeIncorrect'))
      } else {
        setError(err.errors?.[0]?.message || t('errorVerificationFailed'))
      }
    } finally {
      setLoading(false)
    }
  }

  const resendCode = async () => {
    setLoading(true)
    setError("")

    try {
      if (step === "verify-signin") {
        if (signIn?.supportedFirstFactors) {
          const phoneFactor = signIn.supportedFirstFactors.find((f) => f.strategy === "phone_code")
          if (phoneFactor && "phoneNumberId" in phoneFactor) {
            await signIn.prepareFirstFactor({
              strategy: "phone_code",
              phoneNumberId: phoneFactor.phoneNumberId,
            })
          }
        }
      } else if (step === "verify-email-signin") {
        if (signIn?.supportedFirstFactors) {
          const emailFactor = signIn.supportedFirstFactors.find((f) => f.strategy === "email_code")
          if (emailFactor && "emailAddressId" in emailFactor) {
            await signIn.prepareFirstFactor({
              strategy: "email_code",
              emailAddressId: emailFactor.emailAddressId,
            })
          }
        }
      } else if (step === "verify-signup") {
        await signUp?.preparePhoneNumberVerification()
      } else if (step === "verify-email-signup") {
        await signUp?.prepareEmailAddressVerification({ strategy: "email_code" })
      }

      setResendCooldown(60)
    } catch (err: any) {
      console.warn("Resend code failed:", err)
      setError(err.errors?.[0]?.message || t('errorResendFailed'))
    } finally {
      setLoading(false)
    }
  }

  const handleBack = () => {
    setError("")
    setCode("")
    if (step.startsWith("verify-")) {
      const prevStep = step.includes("email") ? "email" : "phone"
      setStep(prevStep)
    } else if (step === "email") {
      setStep("phone")
    }
  }

  // Phone step
  if (step === "phone") {
    return (
      <CardAuth>
        <CardHeader className="space-y-4">
          {showLogo && (
            <div className="flex justify-center">
              <Image
                src="/image/mimo_logo_main_full.png"
                alt="Mimo"
                width={120}
                height={40}
                className="h-8 w-auto"
              />
            </div>
          )}
          <CardTitle className="text-2xl font-bold text-center">{t('phoneTitle')}</CardTitle>
          <CardDescription className="text-center">
            {t('loginDescription')}
          </CardDescription>
        </CardHeader>

        <CardContent>
          <form onSubmit={handlePhoneSubmit} className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="phone">{t('phoneLabel')}</Label>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={() => { setStep("email"); setError(""); setCode("") }}
                  disabled={loading}
                  className="text-sm p-0 h-auto transition-colors duration-200"
                >
                  <Mail className="h-4 w-4 mr-1" />
                  {t('withEmail')}
                </Button>
              </div>
              <div className="flex">
                <div className="flex items-center px-3 border border-r-0 border-input bg-zinc-100 dark:bg-zinc-800 text-sm font-medium rounded-l-md">
                  +86
                </div>
                <Input
                  id="phone"
                  type="tel"
                  placeholder={t('phonePlaceholder')}
                  value={phoneNumber}
                  onChange={(e) => {
                    const value = e.target.value.replace(/\D/g, "").slice(0, 11)
                    setPhoneNumber(value)
                  }}
                  required
                  disabled={loading}
                  className="rounded-l-none border-l-0"
                />
              </div>
            </div>

            {error && (
              <div className="text-sm text-red-600 bg-red-50 dark:bg-red-950/50 p-3 rounded-md border border-red-200 dark:border-red-800">
                {error}
              </div>
            )}

            <Button
              type="submit"
              className="w-full transition-all duration-200 hover:shadow-md active:scale-[0.98]"
              disabled={loading || phoneNumber.length !== 11}
            >
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('continue')}
            </Button>
          </form>

          <div className="relative my-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-border/50" />
            </div>
            <div className="relative flex justify-center">
              <span className="bg-card px-3 text-xs text-muted-foreground uppercase tracking-wider">
                {t('or')}
              </span>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            className="w-full transition-all duration-200 hover:shadow-md hover:bg-accent/50 active:scale-[0.98]"
            onClick={handleGoogleLogin}
            disabled={googleLoading || loading}
          >
            {googleLoading ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <GoogleIcon className="mr-2 h-4 w-4" />
            )}
            {t('withGoogle')}
          </Button>
        </CardContent>
      </CardAuth>
    )
  }

  // Email step
  if (step === "email") {
    return (
      <CardAuth>
        <CardHeader className="space-y-4">
          {showLogo && (
            <div className="flex justify-center">
              <Image
                src="/image/mimo_logo_main_full.png"
                alt="Mimo"
                width={120}
                height={40}
                className="h-8 w-auto"
              />
            </div>
          )}
          <CardTitle className="text-2xl font-bold text-center">{t('emailTitle')}</CardTitle>
          <CardDescription className="text-center">
            {t('loginDescription')}
          </CardDescription>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleEmailSubmit} className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="email">{t('emailLabel')}</Label>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={() => { setStep("phone"); setError(""); setCode("") }}
                  disabled={loading}
                  className="text-sm p-0 h-auto transition-colors duration-200"
                >
                  <Phone className="h-4 w-4 mr-1" />
                  {t('withPhone')}
                </Button>
              </div>
              <InputWithIcon
                id="email"
                type="email"
                icon={<Mail className="h-4 w-4" />}
                placeholder={t('emailPlaceholder')}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={loading}
              />
            </div>

            {error && (
              <div className="text-sm text-red-600 bg-red-50 dark:bg-red-950/50 p-3 rounded-md border border-red-200 dark:border-red-800">
                {error}
              </div>
            )}

            <Button
              type="submit"
              className="w-full transition-all duration-200 hover:shadow-md active:scale-[0.98]"
              disabled={loading || !email}
            >
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('continue')}
            </Button>
          </form>

          <div className="relative my-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-border/50" />
            </div>
            <div className="relative flex justify-center">
              <span className="bg-card px-3 text-xs text-muted-foreground uppercase tracking-wider">
                {t('or')}
              </span>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            className="w-full transition-all duration-200 hover:shadow-md hover:bg-accent/50 active:scale-[0.98]"
            onClick={handleGoogleLogin}
            disabled={googleLoading || loading}
          >
            {googleLoading ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <GoogleIcon className="mr-2 h-4 w-4" />
            )}
            {t('withGoogle')}
          </Button>
        </CardContent>
      </CardAuth>
    )
  }

  // Verification step
  if (step.startsWith("verify-")) {
    const isEmailVerification = step.includes("email")
    const targetInfo = isEmailVerification
      ? email.replace(/(.{2}).*(@.*)/, '$1****$2')
      : fullPhoneNumber.replace(/(\+86)(\d{3})\d{4}(\d{4})/, '$1$2****$3')

    return (
      <CardAuth>
        <CardHeader className="space-y-2">
          <CardTitle className="text-2xl font-bold text-center">{t('verifyTitle')}</CardTitle>
          <CardDescription className="text-center">
            {t('verifyCodeSentTo')} <span className="font-medium text-foreground">{targetInfo}</span>
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleBack}
            disabled={loading}
            className="p-0 h-auto text-muted-foreground hover:text-foreground transition-colors duration-200"
          >
            <ArrowLeft className="h-4 w-4 mr-1" />
            {t('verifyBack')}
          </Button>

          <form onSubmit={handleVerificationSubmit} className="space-y-6">
            <div className="space-y-3">
              <Label className="text-center block">{t('verifyCodeLabel')}</Label>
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
            </div>

            {error && (
              <div className="text-sm text-red-600 bg-red-50 dark:bg-red-950/50 p-3 rounded-md border border-red-200 dark:border-red-800">
                {error}
              </div>
            )}

            <Button
              type="submit"
              className="w-full transition-all duration-200 hover:shadow-md active:scale-[0.98]"
              disabled={loading || code.length !== 6}
            >
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {step.includes("signin") ? t('verifySigninButton') : t('verifySignupButton')}
            </Button>

            <div className="text-center">
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={resendCode}
                disabled={loading || resendCooldown > 0}
                className="text-sm transition-colors duration-200"
              >
                {resendCooldown > 0
                  ? `${t('verifyResend')} (${resendCooldown}s)`
                  : t('verifyResend')}
              </Button>
            </div>
          </form>
        </CardContent>
      </CardAuth>
    )
  }

  return null
}
