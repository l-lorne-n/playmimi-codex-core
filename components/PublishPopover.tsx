'use client';

import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import Image from 'next/image';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Loader } from '@/components/ai-elements/loader';
import { Globe, GlobeLock, Link2, Eye, Gamepad2, Copy, Check, ExternalLink, ThumbsUp, MessageSquare, ImagePlus, GitFork, RefreshCw } from 'lucide-react';
import { RegenerateCoverModal } from './RegenerateCoverModal';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

interface FeedbackData {
  likeCount: number;
  likes: { content: string; createdAt: string }[];
  suggestions: { content: string; createdAt: string }[];
}

interface PublishPopoverProps {
  project: {
    id: string;
    title: string;
    currentVersion: number;
    publishedVersion?: number | null;
    isPublished?: boolean;
    isPublicListed?: boolean;
    publishedAt?: string;
    viewCount?: number;
    playCount?: number;
    coverUrl?: string | null;
    allowRemix?: boolean;
  };
  onPublishChange: (isPublished: boolean, stats?: { viewCount: number; playCount: number; publishedAt?: string; coverUrl?: string; publishedVersion?: number; isPublicListed?: boolean }) => void;
  onAllowRemixChange?: (allowRemix: boolean) => void;
  onMakeCover?: () => void;
  isMakingCover?: boolean;
}

export function PublishPopover({
  project,
  onPublishChange,
  onAllowRemixChange,
  onMakeCover,
  isMakingCover,
}: PublishPopoverProps) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishStep, setPublishStep] = useState<string>(''); // 当前发布步骤
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<'stats' | 'feedback'>('stats');
  const [feedback, setFeedback] = useState<FeedbackData | null>(null);
  const [isLoadingFeedback, setIsLoadingFeedback] = useState(false);
  const [isUpdatingRemix, setIsUpdatingRemix] = useState(false);
  const [isUpdatingVersion, setIsUpdatingVersion] = useState(false);
  const [showRegenerateModal, setShowRegenerateModal] = useState(false);
  const [isHoveringCover, setIsHoveringCover] = useState(false);

  // 检查是否有新版本可更新
  const hasNewVersion = project.isPublished && 
    project.publishedVersion !== undefined && 
    project.publishedVersion !== null &&
    project.currentVersion > project.publishedVersion;

  const playUrl = typeof window !== 'undefined'
    ? `${window.location.origin}/play/${project.id}`
    : '';

  // 加载反馈数据（打开时加载，用于显示点赞数）
  useEffect(() => {
    if (open && project.isPublished && !feedback) {
      loadFeedback();
    }
  }, [open, project.isPublished]);

  async function loadFeedback() {
    setIsLoadingFeedback(true);
    try {
      const res = await fetch(`/api/games/${project.id}/feedback`);
      if (res.ok) {
        const data = await res.json();
        setFeedback(data);
      }
    } catch (err) {
      console.error('Failed to load feedback:', err);
    } finally {
      setIsLoadingFeedback(false);
    }
  }

  async function handlePublish(options?: { publish?: boolean; isPublicListed?: boolean }) {
    setIsPublishing(true);
    setPublishStep('');

    const shouldPublish = options?.publish ?? !project.isPublished;
    const publicListed = options?.isPublicListed;

    try {
      // 执行发布/取消发布 Workflow（SSE 流式响应）
      const res = await fetch(`/api/projects/${project.id}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          publish: shouldPublish,
          ...(publicListed !== undefined && { isPublicListed: publicListed }),
        }),
      });

      if (!res.ok) {
        throw new Error('Failed to start publish workflow');
      }

      // 读取 SSE 流
      const reader = res.body?.getReader();
      if (!reader) {
        throw new Error('No response body');
      }

      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        // 解析 SSE 事件
        const lines = buffer.split('\n');
        buffer = lines.pop() || ''; // 保留最后一个不完整的行

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const data = line.slice(6);
            if (data === '[DONE]') continue;

            try {
              const event = JSON.parse(data);

              // 更新进度状态
              if (event.step === 'cover') {
                if (event.status === 'generating') {
                  setPublishStep(t('publish.generatingCover'));
                } else if (event.status === 'done' && event.coverUrl) {
                  // 封面生成完成，更新 UI
                  onPublishChange(project.isPublished || false, {
                    viewCount: project.viewCount || 0,
                    playCount: project.playCount || 0,
                    coverUrl: event.coverUrl,
                  });
                }
              } else if (event.step === 'moderation') {
                if (event.status === 'checking') {
                  setPublishStep(t('publish.moderating'));
                }
                // moderation done status is handled silently
              } else if (event.step === 'publish') {
                if (event.status === 'updating') {
                  setPublishStep(t('publish.publishing'));
                } else if (event.status === 'done') {
                  // 发布完成，更新 UI
                  onPublishChange(event.isPublished, {
                    viewCount: event.viewCount,
                    playCount: event.playCount,
                    publishedAt: event.publishedAt,
                    coverUrl: event.coverUrl,
                    publishedVersion: event.publishedVersion,
                    isPublicListed: event.isPublicListed,
                  });
                }
              } else if (event.step === 'complete') {
                setPublishStep('');
              }
            } catch {
              // 忽略解析错误
            }
          }
        }
      }
    } catch (err) {
      console.error('Failed to publish:', err);
    } finally {
      setIsPublishing(false);
      setPublishStep('');
    }
  }

  function handleCopyLink() {
    navigator.clipboard.writeText(playUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  // Share → Publish (升级为公开)
  async function handleMakePublic() {
    setIsPublishing(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isPublicListed: true }),
      });
      if (res.ok) {
        onPublishChange(true, {
          viewCount: project.viewCount || 0,
          playCount: project.playCount || 0,
          isPublicListed: true,
        });
      }
    } catch (err) {
      console.error('Failed to make public:', err);
    } finally {
      setIsPublishing(false);
    }
  }

  // Publish → Share (降级为仅链接)
  async function handleMakePrivate() {
    setIsPublishing(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isPublicListed: false }),
      });
      if (res.ok) {
        onPublishChange(true, {
          viewCount: project.viewCount || 0,
          playCount: project.playCount || 0,
          isPublicListed: false,
        });
      }
    } catch (err) {
      console.error('Failed to make private:', err);
    } finally {
      setIsPublishing(false);
    }
  }

  async function handleAllowRemixChange(checked: boolean) {
    setIsUpdatingRemix(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allowRemix: checked }),
      });
      if (res.ok) {
        onAllowRemixChange?.(checked);
      }
    } catch (err) {
      console.error('Failed to update allowRemix:', err);
    } finally {
      setIsUpdatingRemix(false);
    }
  }

  // 更新发布版本到最新版本
  async function handleUpdateVersion() {
    setIsUpdatingVersion(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ publishedVersion: project.currentVersion }),
      });
      if (res.ok) {
        onPublishChange(true, {
          viewCount: project.viewCount || 0,
          playCount: project.playCount || 0,
          publishedVersion: project.currentVersion,
        });
      }
    } catch (err) {
      console.error('Failed to update version:', err);
    } finally {
      setIsUpdatingVersion(false);
    }
  }

  function handleCoverRegenerated(coverUrl: string) {
    onPublishChange(project.isPublished || false, {
      viewCount: project.viewCount || 0,
      playCount: project.playCount || 0,
      coverUrl,
    });
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant={project?.isPublished ? "default" : "outline"}
          size="sm"
          className={cn(
            project?.isPublished && project?.isPublicListed !== false
              ? "bg-green-600 hover:bg-green-700 text-white"
              : project?.isPublished
                ? "bg-blue-600 hover:bg-blue-700 text-white"
                : ""
          )}
        >
          {project?.isPublished && project?.isPublicListed !== false ? (
            <Globe className="h-4 w-4 sm:mr-1" />
          ) : project?.isPublished ? (
            <Link2 className="h-4 w-4 sm:mr-1" />
          ) : (
            <Globe className="h-4 w-4 sm:mr-1" />
          )}
          <span className="hidden sm:inline">
            {project?.isPublished && project?.isPublicListed !== false
              ? t('publish.published')
              : project?.isPublished
                ? t('publish.sharedViaLink')
                : t('publish.publish')}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="p-4 space-y-4">
          {/* Header */}
          <div className="flex items-center gap-2">
            {project.isPublished && project.isPublicListed !== false ? (
              <Globe className="h-5 w-5 text-green-600" />
            ) : project.isPublished ? (
              <Link2 className="h-5 w-5 text-blue-600" />
            ) : (
              <GlobeLock className="h-5 w-5 text-zinc-500" />
            )}
            <span className="font-medium">
              {project.isPublished && project.isPublicListed !== false
                ? t('publish.publishedToMimo')
                : project.isPublished
                  ? t('publish.sharedViaLink')
                  : t('publish.publishToMimo')}
            </span>
          </div>

          {/* Description */}
          <p className="text-sm text-zinc-500">
            {project.isPublished ? (
              <>
                <strong>{project.title}</strong> {t('publish.runningVersion')} v{project.publishedVersion ?? project.currentVersion}。
                {hasNewVersion && (
                  <span className="text-amber-600"> {t('publish.newVersionAvailable')}</span>
                )}
              </>
            ) : (
              <>
                <strong>{project.title}</strong> (v{project.currentVersion}) - {t('publish.publishDescription')}
              </>
            )}
          </p>

          {/* Share Status Description */}
          {project.isPublished && project.isPublicListed === false && (
            <div className="p-2 bg-blue-50 rounded-lg text-blue-700 text-sm">
              {t('publish.shareDescription')}
            </div>
          )}

          {/* Update Version Banner - 当有新版本时显示 */}
          {hasNewVersion && (
            <div className="flex items-center justify-between p-3 bg-amber-50 border border-amber-200 rounded-lg">
              <div className="text-sm">
                <p className="font-medium text-amber-800">{t('publish.newVersion')}</p>
                <p className="text-amber-600 text-xs">v{project.publishedVersion} → v{project.currentVersion}</p>
              </div>
              <Button
                size="sm"
                onClick={handleUpdateVersion}
                disabled={isUpdatingVersion}
                className="bg-amber-600 hover:bg-amber-700"
              >
                {isUpdatingVersion ? (
                  <Loader className="h-4 w-4" />
                ) : (
                  t('publish.updateVersion')
                )}
              </Button>
            </div>
          )}

          {/* Allow Remix Setting */}
          <div className="flex items-center justify-between py-2 px-3 bg-zinc-50 rounded-lg">
            <div className="flex items-center gap-2">
              <GitFork className="h-4 w-4 text-zinc-500" />
              <div>
                <p className="text-sm font-medium text-zinc-700">{t('publish.allowRemix')}</p>
                <p className="text-xs text-zinc-500">{t('publish.allowRemixDescription')}</p>
              </div>
            </div>
            <Switch
              checked={project.allowRemix ?? true}
              onCheckedChange={handleAllowRemixChange}
              disabled={isUpdatingRemix}
            />
          </div>
        </div>

        {/* Cover Image - show when exists (regardless of publish status) */}
        {project.coverUrl && (
          <div className="px-4 pb-4">
            <div
              className="aspect-video rounded-lg overflow-hidden bg-zinc-100 relative group"
              onMouseEnter={() => setIsHoveringCover(true)}
              onMouseLeave={() => setIsHoveringCover(false)}
            >
              <Image
                src={project.coverUrl}
                alt={project.title}
                width={320}
                height={180}
                className="w-full h-full object-cover"
              />
              {/* Hover overlay with regenerate button */}
              <div className={cn(
                "absolute inset-0 bg-black/50 flex items-center justify-center transition-opacity",
                isHoveringCover ? "opacity-100" : "opacity-0"
              )}>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowRegenerateModal(true)}
                  className="gap-1"
                >
                  <RefreshCw className="h-4 w-4" />
                  {t('publish.regenerateCover.button')}
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Tabs - only when published */}
        {project.isPublished && (
          <>
            <div className="flex border-b border-zinc-200">
              <button
                onClick={() => setActiveTab('stats')}
                className={cn(
                  "flex-1 px-4 py-2 text-sm font-medium transition-colors",
                  activeTab === 'stats'
                    ? "text-zinc-900 border-b-2 border-zinc-900"
                    : "text-zinc-500 hover:text-zinc-700"
                )}
              >
                {t('publish.tabs.stats')}
              </button>
              <button
                onClick={() => setActiveTab('feedback')}
                className={cn(
                  "flex-1 px-4 py-2 text-sm font-medium transition-colors",
                  activeTab === 'feedback'
                    ? "text-zinc-900 border-b-2 border-zinc-900"
                    : "text-zinc-500 hover:text-zinc-700"
                )}
              >
                {t('publish.tabs.feedback')}
              </button>
            </div>

            <div className="p-4 space-y-4">
              {activeTab === 'stats' ? (
                <>
                  {/* Stats */}
                  <div className="grid grid-cols-3 gap-2">
                    <div className="flex flex-col items-center p-2 bg-zinc-50 rounded-lg">
                      <Eye className="h-4 w-4 text-zinc-500 mb-1" />
                      <span className="text-lg font-semibold">{project.viewCount?.toLocaleString() || 0}</span>
                      <span className="text-xs text-zinc-500">{t('publish.stats.views')}</span>
                    </div>
                    <div className="flex flex-col items-center p-2 bg-zinc-50 rounded-lg">
                      <Gamepad2 className="h-4 w-4 text-zinc-500 mb-1" />
                      <span className="text-lg font-semibold">{project.playCount?.toLocaleString() || 0}</span>
                      <span className="text-xs text-zinc-500">{t('publish.stats.plays')}</span>
                    </div>
                    <div className="flex flex-col items-center p-2 bg-zinc-50 rounded-lg">
                      <ThumbsUp className="h-4 w-4 text-pink-500 mb-1" />
                      <span className="text-lg font-semibold">{feedback?.likeCount?.toLocaleString() || 0}</span>
                      <span className="text-xs text-zinc-500">{t('publish.stats.likes')}</span>
                    </div>
                  </div>

                  {/* Game URL */}
                  <div className="flex gap-2">
                    <div className="flex-1 flex items-center px-3 py-2 bg-zinc-100 rounded-md text-xs text-zinc-600 truncate">
                      {playUrl}
                    </div>
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-9 w-9 shrink-0"
                      onClick={handleCopyLink}
                    >
                      {copied ? (
                        <Check className="h-4 w-4 text-green-600" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-9 w-9 shrink-0"
                      onClick={() => window.open(playUrl, '_blank')}
                    >
                      <ExternalLink className="h-4 w-4" />
                    </Button>
                  </div>
                </>
              ) : (
                /* Feedback Tab */
                <div className="space-y-3">
                  {isLoadingFeedback ? (
                    <div className="flex justify-center py-4">
                      <Loader className="h-5 w-5" />
                    </div>
                  ) : feedback ? (
                    <ScrollArea className="h-48">
                      <div className="space-y-3 pr-2">
                        {/* Likes with reasons */}
                        {feedback.likes.length > 0 && (
                          <div>
                            <div className="flex items-center gap-2 text-xs font-medium text-zinc-500 mb-2">
                              <ThumbsUp className="h-3 w-3" />
                              {t('publish.feedback.likeReasons')}
                            </div>
                            {feedback.likes.map((like, i) => (
                              <div key={i} className="p-2 bg-pink-50 rounded-lg mb-2 text-sm text-zinc-700">
                                "{like.content}"
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Suggestions */}
                        {feedback.suggestions.length > 0 && (
                          <div>
                            <div className="flex items-center gap-2 text-xs font-medium text-zinc-500 mb-2">
                              <MessageSquare className="h-3 w-3" />
                              {t('publish.feedback.userSuggestions')}
                            </div>
                            {feedback.suggestions.map((suggestion, i) => (
                              <div key={i} className="p-2 bg-zinc-100 rounded-lg mb-2 text-sm text-zinc-700">
                                {suggestion.content}
                              </div>
                            ))}
                          </div>
                        )}

                        {feedback.likes.length === 0 && feedback.suggestions.length === 0 && (
                          <p className="text-sm text-zinc-500 text-center py-4">
                            {t('publish.feedback.noFeedback')}
                          </p>
                        )}
                      </div>
                    </ScrollArea>
                  ) : (
                    <p className="text-sm text-zinc-500 text-center py-4">
                      {t('publish.feedback.noFeedback')}
                    </p>
                  )}
                </div>
              )}
            </div>
          </>
        )}

        {/* Action Buttons */}
        <div className="p-4 pt-0 space-y-2">
          {/* Publishing in progress indicator */}
          {isPublishing && (
            <Button
              className="w-full bg-zinc-900 hover:bg-zinc-800"
              disabled
            >
              <span className="flex items-center gap-2">
                <Loader className="h-4 w-4" />
                {publishStep || t('publish.processing')}
              </span>
            </Button>
          )}

          {/* Not published: show Share and Publish buttons */}
          {!isPublishing && !project.isPublished && (
            <div className="flex gap-2">
              <Button
                className="flex-1 bg-blue-600 hover:bg-blue-700"
                onClick={() => handlePublish({ publish: true, isPublicListed: false })}
                disabled={isMakingCover}
              >
                <Link2 className="h-4 w-4 mr-1" />
                {t('publish.shareWithFriends')}
              </Button>
              <Button
                className="flex-1 bg-green-600 hover:bg-green-700"
                onClick={() => handlePublish({ publish: true, isPublicListed: true })}
                disabled={isMakingCover}
              >
                <Globe className="h-4 w-4 mr-1" />
                {t('publish.publishToCommunity')}
              </Button>
            </div>
          )}

          {/* Shared (published but not public listed): show Publish to Community and Stop Sharing */}
          {!isPublishing && project.isPublished && project.isPublicListed === false && (
            <div className="flex gap-2">
              <Button
                className="flex-1 bg-green-600 hover:bg-green-700"
                onClick={handleMakePublic}
              >
                <Globe className="h-4 w-4 mr-1" />
                {t('publish.makePublic')}
              </Button>
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => handlePublish({ publish: false })}
              >
                {t('publish.stopSharing')}
              </Button>
            </div>
          )}

          {/* Published (public listed): show Make Link-Only and Unpublish */}
          {!isPublishing && project.isPublished && project.isPublicListed !== false && (
            <div className="flex gap-2">
              <Button
                className="flex-1 bg-blue-600 hover:bg-blue-700"
                onClick={handleMakePrivate}
              >
                <Link2 className="h-4 w-4 mr-1" />
                {t('publish.makeShareOnly')}
              </Button>
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => handlePublish({ publish: false })}
              >
                {t('publish.unpublish')}
              </Button>
            </div>
          )}

          {/* Make Cover button when published but no cover */}
          {!isPublishing && project.isPublished && !project.coverUrl && (
            <Button
              variant="outline"
              className="w-full"
              onClick={onMakeCover}
              disabled={isMakingCover}
            >
              {isMakingCover ? (
                <Loader className="h-4 w-4" />
              ) : (
                <>
                  <ImagePlus className="h-4 w-4 mr-1" />
                  {t('publish.makeCover')}
                </>
              )}
            </Button>
          )}
        </div>
      </PopoverContent>

      {/* Regenerate Cover Modal */}
      <RegenerateCoverModal
        open={showRegenerateModal}
        onOpenChange={setShowRegenerateModal}
        projectId={project.id}
        projectTitle={project.title}
        currentCoverUrl={project.coverUrl || ''}
        onCoverGenerated={handleCoverRegenerated}
      />
    </Popover>
  );
}
