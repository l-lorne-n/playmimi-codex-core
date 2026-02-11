"use client"

import { useTranslations } from "next-intl"
import { Pencil, User, Mail, Phone, Link2, AlertTriangle, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

interface SettingsSidebarProps {
  activeSection: string
  onSectionChange: (section: string) => void
}

interface NavItem {
  id: string
  labelKey: string
  icon: LucideIcon
}

const workspaceItems: NavItem[] = [
  { id: "providers", labelKey: "modelProviders", icon: Pencil },
]

const generalItems: NavItem[] = [
  { id: "profile", labelKey: "profile", icon: User },
  { id: "email", labelKey: "email", icon: Mail },
  { id: "phone", labelKey: "phone", icon: Phone },
  { id: "connected-accounts", labelKey: "connectedAccounts", icon: Link2 },
  { id: "danger-zone", labelKey: "dangerZone", icon: AlertTriangle },
]

export function SettingsSidebar({ activeSection, onSectionChange }: SettingsSidebarProps) {
  const t = useTranslations("settings.sidebar")

  const renderItem = (item: NavItem) => {
    const Icon = item.icon
    const isActive = activeSection === item.id

    return (
      <Button
        key={item.id}
        variant="ghost"
        className={cn(
          "w-full justify-start gap-2 font-normal",
          isActive && "bg-muted font-medium"
        )}
        onClick={() => onSectionChange(item.id)}
      >
        <Icon className="h-4 w-4" />
        {t(item.labelKey)}
      </Button>
    )
  }

  return (
    <nav className="flex flex-col gap-1">
      <div className="px-3 py-2">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
          AI
        </p>
      </div>
      {workspaceItems.map(renderItem)}

      <div className="px-3 py-2 mt-4">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
          {t("accountGroup")}
        </p>
      </div>
      {generalItems.map(renderItem)}
    </nav>
  )
}
