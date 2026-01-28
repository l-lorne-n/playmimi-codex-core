"use client"

import { useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog"
import { VisuallyHidden } from "@radix-ui/react-visually-hidden"
import { LoginForm } from "./login-form"

interface LoginModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function LoginModal({ open, onOpenChange }: LoginModalProps) {
  const handleSuccess = () => {
    onOpenChange(false)
    // Refresh the page to update auth state
    window.location.reload()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[425px] p-0 gap-0 border-0 bg-transparent shadow-none">
        <VisuallyHidden>
          <DialogTitle>Sign In</DialogTitle>
        </VisuallyHidden>
        <LoginForm
          mode="modal"
          onSuccess={handleSuccess}
          showLogo={true}
        />
      </DialogContent>
    </Dialog>
  )
}

interface LoginModalTriggerProps {
  children: React.ReactNode
}

export function LoginModalTrigger({ children }: LoginModalTriggerProps) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <div onClick={() => setOpen(true)}>
        {children}
      </div>
      <LoginModal open={open} onOpenChange={setOpen} />
    </>
  )
}
