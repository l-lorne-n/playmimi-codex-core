"use client"

import { useUser } from "@clerk/nextjs"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { ProfileSection } from "@/components/settings/profile-section"
import { EmailSection } from "@/components/settings/email-section"
import { PhoneSection } from "@/components/settings/phone-section"
import { ConnectedAccountsSection } from "@/components/settings/connected-accounts-section"
import { ApiKeysSection } from "@/components/settings/api-keys-section"
import { DangerZoneSection } from "@/components/settings/danger-zone-section"

function SettingsSkeleton() {
  return (
    <div className="min-h-screen bg-background">
      <header className="h-14 border-b border-border flex items-center px-4 gap-3">
        <Skeleton className="h-8 w-24" />
        <Skeleton className="h-6 w-16" />
      </header>
      <div className="max-w-2xl mx-auto px-4 py-8 space-y-8">
        {[1, 2, 3].map(i => (
          <div key={i}>
            <Skeleton className="h-48 w-full rounded-lg" />
          </div>
        ))}
      </div>
    </div>
  )
}

export default function SettingsPage() {
  const { user, isLoaded } = useUser()
  const router = useRouter()
  const t = useTranslations('settings')

  if (!isLoaded) {
    return <SettingsSkeleton />
  }

  if (!user) {
    router.push('/')
    return null
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="h-14 border-b border-border flex items-center px-4 gap-3">
        <Button variant="ghost" size="sm" onClick={() => router.push('/')}>
          <ArrowLeft className="h-4 w-4" />
          {t('backToHome')}
        </Button>
        <Separator orientation="vertical" className="h-5" />
        <h1 className="text-lg font-semibold">{t('title')}</h1>
      </header>
      <div className="max-w-2xl mx-auto px-4 py-8 space-y-6">
        <ProfileSection user={user} />
        <EmailSection user={user} />
        <PhoneSection user={user} />
        <ConnectedAccountsSection user={user} />
        <ApiKeysSection />
        <DangerZoneSection user={user} />
      </div>
    </div>
  )
}
