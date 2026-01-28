"use client"

import { useEffect } from "react"
import { useClerk } from "@clerk/nextjs"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { LoginBackground } from "@/components/auth/login-background"

export default function SSOCallbackPage() {
  const { handleRedirectCallback } = useClerk()
  const router = useRouter()
  const searchParams = useSearchParams()
  const t = useTranslations('auth')

  useEffect(() => {
    const handleCallback = async () => {
      try {
        await handleRedirectCallback({
          afterSignInUrl: searchParams.get("redirect_url") || "/",
          afterSignUpUrl: searchParams.get("redirect_url") || "/",
        })
      } catch (error) {
        console.error("SSO callback error:", error)
        router.push("/sign-in")
      }
    }

    handleCallback()
  }, [handleRedirectCallback, router, searchParams])

  return (
    <LoginBackground>
      <div className="flex flex-col items-center justify-center gap-4 p-8 bg-card rounded-xl shadow-lg">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="text-muted-foreground">{t('ssoCompletingLogin')}</p>
      </div>
    </LoginBackground>
  )
}
