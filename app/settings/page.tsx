"use client"

import { useUser } from "@clerk/nextjs"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { Suspense, useCallback } from "react"
import { ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { SettingsSidebar } from "@/components/settings/settings-sidebar"
import { ProfileSection } from "@/components/settings/profile-section"
import { EmailSection } from "@/components/settings/email-section"
import { PhoneSection } from "@/components/settings/phone-section"
import { ConnectedAccountsSection } from "@/components/settings/connected-accounts-section"
import { DangerZoneSection } from "@/components/settings/danger-zone-section"
import { ModelProvidersSection } from "@/components/settings/providers/model-providers-section"

function SettingsSkeleton() {
  return (
    <div className="bg-app-shell min-h-screen bg-background">
      <header className="h-14 border-b border-border/70 bg-background/85 backdrop-blur-md flex items-center px-4 gap-3">
        <Skeleton className="h-8 w-24" />
        <Skeleton className="h-6 w-16" />
      </header>
      <div className="flex">
        <aside className="hidden md:block w-52 p-4">
          <div className="space-y-2">
            {[1, 2, 3, 4, 5, 6].map(i => (
              <Skeleton key={i} className="h-9 w-full rounded-md" />
            ))}
          </div>
        </aside>
        <div className="flex-1 max-w-2xl px-4 py-8 space-y-8">
          {[1, 2, 3].map(i => (
            <div key={i}>
              <Skeleton className="h-48 w-full rounded-lg" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function SettingsContent() {
  const { user, isLoaded } = useUser()
  const router = useRouter()
  const searchParams = useSearchParams()
  const t = useTranslations("settings")

  const activeSection = searchParams.get("section") || "providers"

  const handleSectionChange = useCallback(
    (section: string) => {
      const params = new URLSearchParams(searchParams.toString())
      params.set("section", section)
      router.push(`/settings?${params.toString()}`)
    },
    [router, searchParams]
  )

  if (!isLoaded) {
    return <SettingsSkeleton />
  }

  if (!user) {
    router.push("/")
    return null
  }

  const renderSection = () => {
    switch (activeSection) {
      case "providers":
        return <ModelProvidersSection />
      case "profile":
        return <ProfileSection user={user} />
      case "email":
        return <EmailSection user={user} />
      case "phone":
        return <PhoneSection user={user} />
      case "connected-accounts":
        return <ConnectedAccountsSection user={user} />
      case "danger-zone":
        return <DangerZoneSection user={user} />
      default:
        return null
    }
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="h-14 border-b border-border flex items-center px-4 gap-3">
        <Button variant="ghost" size="sm" onClick={() => router.push("/")}>
          <ArrowLeft className="h-4 w-4" />
          {t("backToHome")}
        </Button>
        <Separator orientation="vertical" className="h-5" />
        <h1 className="text-lg font-semibold">{t("title")}</h1>
      </header>
      <div className="flex">
        <aside className="hidden md:block w-52 shrink-0 border-r border-border p-4">
          <div className="sticky top-4 max-h-[calc(100vh-2rem)] overflow-y-auto">
            <SettingsSidebar
              activeSection={activeSection}
              onSectionChange={handleSectionChange}
            />
          </div>
        </aside>
        <div className="flex-1 max-w-2xl px-4 py-8 md:px-8">
          {renderSection()}
        </div>
      </div>
    </div>
  )
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<SettingsSkeleton />}>
      <SettingsContent />
    </Suspense>
  )
}
