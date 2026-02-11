'use client'

import { useTranslations } from 'next-intl'
import { Gamepad2 } from 'lucide-react'

export function PlayKitCard() {
  const t = useTranslations('settings.providers')

  return (
    <div className="rounded-lg border p-4">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
          <Gamepad2 className="h-5 w-5 text-primary" />
        </div>
        <div>
          <span className="text-sm font-bold">PlayKit</span>
          <div className="flex items-center gap-1.5 mt-1">
            <span className="inline-block h-2 w-2 rounded-full bg-red-500" />
            <span className="text-xs text-muted-foreground">
              {t('playkitDescription')}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
