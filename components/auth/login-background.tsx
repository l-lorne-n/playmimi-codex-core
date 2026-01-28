"use client"

import { cn } from "@/lib/utils"

interface LoginBackgroundProps {
  children: React.ReactNode
  className?: string
}

export function LoginBackground({ children, className }: LoginBackgroundProps) {
  return (
    <div
      className={cn(
        "min-h-screen w-full flex items-center justify-center",
        "bg-gradient-to-br from-zinc-50 via-zinc-100 to-zinc-200",
        "dark:from-zinc-900 dark:via-zinc-800 dark:to-zinc-900",
        className
      )}
    >
      {/* Decorative gradient orbs */}
      <div className="fixed inset-0 overflow-hidden pointer-events-none">
        <div className="absolute -top-40 -right-40 w-80 h-80 bg-primary/10 rounded-full blur-3xl" />
        <div className="absolute -bottom-40 -left-40 w-80 h-80 bg-primary/10 rounded-full blur-3xl" />
      </div>

      {/* Content */}
      <div className="relative z-10">
        {children}
      </div>
    </div>
  )
}
