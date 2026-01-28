"use client"

import { useSearchParams } from "next/navigation"
import { LoginForm } from "@/components/auth/login-form"
import { LoginBackground } from "@/components/auth/login-background"

export default function SignInPage() {
  const searchParams = useSearchParams()
  const redirectUrl = searchParams.get("redirect_url") || "/"

  return (
    <LoginBackground>
      <LoginForm
        mode="page"
        redirectUrl={redirectUrl}
        showLogo={true}
      />
    </LoginBackground>
  )
}
