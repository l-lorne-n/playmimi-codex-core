"use client"

import { useState, useRef } from "react"
import { useTranslations } from "next-intl"
import type { UserResource } from "@clerk/types"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Loader2, Upload, Trash2 } from "lucide-react"

interface ProfileSectionProps {
  user: UserResource
}

export function ProfileSection({ user }: ProfileSectionProps) {
  const t = useTranslations('settings.profile')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [firstName, setFirstName] = useState(user.firstName || "")
  const [lastName, setLastName] = useState(user.lastName || "")
  const [saving, setSaving] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState("")

  const initials = [user.firstName, user.lastName]
    .filter(Boolean)
    .map(n => n![0])
    .join('')
    .toUpperCase() || '?'

  const handleSave = async () => {
    setSaving(true)
    setError("")
    setSuccess("")
    try {
      await user.update({ firstName, lastName })
      setSuccess(t('saved'))
      setTimeout(() => setSuccess(""), 3000)
    } catch (err: any) {
      setError(err.errors?.[0]?.message || t('errorUpdateFailed'))
    } finally {
      setSaving(false)
    }
  }

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadingAvatar(true)
    setError("")
    try {
      await user.setProfileImage({ file })
      await user.reload()
    } catch (err: any) {
      setError(err.errors?.[0]?.message || t('errorUpdateFailed'))
    } finally {
      setUploadingAvatar(false)
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  const handleAvatarRemove = async () => {
    setUploadingAvatar(true)
    setError("")
    try {
      await user.setProfileImage({ file: null })
      await user.reload()
    } catch (err: any) {
      setError(err.errors?.[0]?.message || t('errorUpdateFailed'))
    } finally {
      setUploadingAvatar(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Avatar */}
        <div className="flex items-center gap-4">
          <Avatar size="lg">
            <AvatarImage src={user.imageUrl} alt={user.fullName || ''} />
            <AvatarFallback>{initials}</AvatarFallback>
          </Avatar>
          <div className="flex gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleAvatarUpload}
            />
            <Button
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadingAvatar}
            >
              {uploadingAvatar ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Upload className="h-4 w-4" />
              )}
              {t('uploadAvatar')}
            </Button>
            {user.hasImage && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleAvatarRemove}
                disabled={uploadingAvatar}
              >
                <Trash2 className="h-4 w-4" />
                {t('removeAvatar')}
              </Button>
            )}
          </div>
        </div>

        {/* Name fields */}
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label>{t('firstName')}</Label>
            <Input
              value={firstName}
              onChange={e => setFirstName(e.target.value)}
              placeholder={t('firstNamePlaceholder')}
            />
          </div>
          <div className="space-y-2">
            <Label>{t('lastName')}</Label>
            <Input
              value={lastName}
              onChange={e => setLastName(e.target.value)}
              placeholder={t('lastNamePlaceholder')}
            />
          </div>
        </div>

        {error && (
          <div className="text-sm text-destructive bg-destructive/10 p-3 rounded-md">
            {error}
          </div>
        )}

        {success && (
          <div className="text-sm text-green-600 bg-green-50 dark:bg-green-950/20 p-3 rounded-md">
            {success}
          </div>
        )}

        <Button onClick={handleSave} disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {saving ? t('saving') : t('save')}
        </Button>
      </CardContent>
    </Card>
  )
}
