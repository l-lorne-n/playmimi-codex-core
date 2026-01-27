'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Loader } from '@/components/ai-elements/loader';
import { Globe, GlobeLock, Eye, Gamepad2, Copy, Check, ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';

interface PublishDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project: {
    id: string;
    title: string;
    currentVersion: number;
    isPublished?: boolean;
    publishedAt?: string;
    viewCount?: number;
    playCount?: number;
  };
  onPublishChange: (isPublished: boolean, stats?: { viewCount: number; playCount: number; publishedAt?: string }) => void;
}

export function PublishDialog({
  open,
  onOpenChange,
  project,
  onPublishChange,
}: PublishDialogProps) {
  const t = useTranslations();
  const [isPublishing, setIsPublishing] = useState(false);
  const [copied, setCopied] = useState(false);

  const playUrl = typeof window !== 'undefined'
    ? `${window.location.origin}/play/${project.id}`
    : '';

  async function handlePublish() {
    setIsPublishing(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ publish: !project.isPublished }),
      });

      if (res.ok) {
        const data = await res.json();
        onPublishChange(data.isPublished, {
          viewCount: data.viewCount,
          playCount: data.playCount,
          publishedAt: data.publishedAt,
        });
      }
    } catch (err) {
      console.error('Failed to publish:', err);
    } finally {
      setIsPublishing(false);
    }
  }

  function handleCopyLink() {
    navigator.clipboard.writeText(playUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {project.isPublished ? (
              <Globe className="h-5 w-5 text-green-600" />
            ) : (
              <GlobeLock className="h-5 w-5 text-zinc-500" />
            )}
            {t('publish.publishGame')}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-6 py-4">
          {/* 状态信息 */}
          <div className="rounded-lg border border-zinc-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm text-zinc-600">{t('publish.status')}</span>
              <span className={cn(
                "text-sm font-medium px-2 py-0.5 rounded-full",
                project.isPublished
                  ? "bg-green-100 text-green-700"
                  : "bg-zinc-100 text-zinc-600"
              )}>
                {project.isPublished ? t('publish.published') : t('publish.draft')}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-zinc-600">{t('publish.version')}</span>
              <span className="text-sm font-medium">v{project.currentVersion}</span>
            </div>
            {project.publishedAt && (
              <div className="flex items-center justify-between">
                <span className="text-sm text-zinc-600">{t('publish.publishedAt')}</span>
                <span className="text-sm text-zinc-500">
                  {new Date(project.publishedAt).toLocaleDateString()}
                </span>
              </div>
            )}
          </div>

          {/* 统计数据 - 仅发布后显示 */}
          {project.isPublished && (
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-zinc-200 p-4 text-center">
                <div className="flex items-center justify-center gap-2 text-zinc-500 mb-1">
                  <Eye className="h-4 w-4" />
                  <span className="text-xs">{t('publish.stats.views')}</span>
                </div>
                <span className="text-2xl font-semibold text-zinc-900">
                  {project.viewCount?.toLocaleString() || 0}
                </span>
              </div>
              <div className="rounded-lg border border-zinc-200 p-4 text-center">
                <div className="flex items-center justify-center gap-2 text-zinc-500 mb-1">
                  <Gamepad2 className="h-4 w-4" />
                  <span className="text-xs">{t('publish.stats.plays')}</span>
                </div>
                <span className="text-2xl font-semibold text-zinc-900">
                  {project.playCount?.toLocaleString() || 0}
                </span>
              </div>
            </div>
          )}

          {/* 游戏链接 - 仅发布后显示 */}
          {project.isPublished && (
            <div className="space-y-2">
              <label className="text-sm font-medium text-zinc-700">{t('publish.gameUrl')}</label>
              <div className="flex gap-2">
                <div className="flex-1 flex items-center px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-lg text-sm text-zinc-600 truncate">
                  {playUrl}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleCopyLink}
                  className="shrink-0"
                >
                  {copied ? (
                    <Check className="h-4 w-4 text-green-600" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => window.open(playUrl, '_blank')}
                  className="shrink-0"
                >
                  <ExternalLink className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}

          {/* 说明文字 */}
          <p className="text-sm text-zinc-500">
            {project.isPublished
              ? t('publish.publishedDescription')
              : t('publish.unpublishedDescription')}
          </p>
        </div>

        {/* 操作按钮 */}
        <div className="flex gap-3">
          <Button
            variant="outline"
            className="flex-1"
            onClick={() => onOpenChange(false)}
          >
            {t('common.close')}
          </Button>
          <Button
            className={cn(
              "flex-1",
              project.isPublished
                ? "bg-red-600 hover:bg-red-700"
                : "bg-green-600 hover:bg-green-700"
            )}
            onClick={handlePublish}
            disabled={isPublishing}
          >
            {isPublishing ? (
              <Loader className="h-4 w-4" />
            ) : project.isPublished ? (
              t('publish.unpublish')
            ) : (
              t('publish.publishNow')
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
