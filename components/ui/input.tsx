import * as React from "react"

import { cn } from "@/lib/utils"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground dark:bg-input/30 border-input h-9 w-full min-w-0 rounded-md border border-border/75 bg-[var(--surface-soft)] px-3 py-1 text-base shadow-[0_10px_24px_-20px_rgba(0,0,0,0.42)] transition-[color,border-color,box-shadow,background-color] duration-[var(--motion-enter-duration)] outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        "focus-visible:border-ring focus-visible:ring-ring/45 focus-visible:ring-[3px]",
        "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
        className
      )}
      {...props}
    />
  )
}

interface InputWithIconProps extends React.ComponentProps<"input"> {
  icon?: React.ReactNode
  actionIcon?: React.ReactNode
}

function InputWithIcon({ className, icon, actionIcon, ...props }: InputWithIconProps) {
  return (
    <div className="relative">
      {icon && (
        <div className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none">
          {icon}
        </div>
      )}
      <Input
        className={cn(
          icon && "pl-10",
          actionIcon && "pr-12",
          className
        )}
        {...props}
      />
      {actionIcon && (
        <div className="absolute right-2 top-1/2 -translate-y-1/2">
          {actionIcon}
        </div>
      )}
    </div>
  )
}

export { Input, InputWithIcon }
