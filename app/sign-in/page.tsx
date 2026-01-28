"use client"

import { useSearchParams } from "next/navigation"
import { LoginForm } from "@/components/auth/login-form"
import { LoginBackground } from "@/components/auth/login-background"
import { CardAuth } from "@/components/ui/card"

export default function SignInPage() {
  const searchParams = useSearchParams()
  const redirectUrl = searchParams.get("redirect_url") || "/"

  return (
    <LoginBackground>
      <CardAuth className="p-6">
        <LoginForm
          mode="page"
          redirectUrl={redirectUrl}
          showLogo={true}
        />
      </CardAuth>
    </LoginBackground>
  )
}
