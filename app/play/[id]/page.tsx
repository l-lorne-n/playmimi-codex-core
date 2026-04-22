'use client';

import { useCallback, useEffect, useState, useRef, use } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { GamePreview } from '@/components/GamePreview';
import { Loader } from '@/components/ai-elements/loader';
import { MimoLoader } from '@/components/ai-elements/mimo-loader';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { ArrowLeft, Maximize2, X, ThumbsUp, MessageSquare, Check, GitFork } from 'lucide-react';
import { useGameSaveSync } from '@/lib/game-save/use-game-save-sync';
import { useUser } from '@clerk/nextjs';
import { LoginForm } from '@/components/auth/login-form';

interface Game {
  id: string;
  title: string;
  playkitGameId: string;
  currentVersion: number;
  allowRemix?: boolean;
  aiGameplayEnabled?: boolean;
}

export default function PlayPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();
  const t = useTranslations();
  const { isSignedIn, isLoaded } = useUser();
  const [game, setGame] = useState<Game | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hasLiked, setHasLiked] = useState(false);
  const [likePopoverOpen, setLikePopoverOpen] = useState(false);
  const [likeReason, setLikeReason] = useState('');
  const [feedbackPopoverOpen, setFeedbackPopoverOpen] = useState(false);
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackSubmitted, setFeedbackSubmitted] = useState(false);
  const [isRemixing, setIsRemixing] = useState(false);
  const [showLoginOverlay, setShowLoginOverlay] = useState(false);
  const hasRecordedView = useRef(false);
  const hasRecordedPlay = useRef(false);

  // 游戏存档同步：监听 iframe postMessage，存储到宿主 localStorage
  useGameSaveSync({ id });

  // 未登录且游戏启用了 AI 功能时，显示登录遮罩（阻止 SDK 触发 device-auth）
  useEffect(() => {
    if (isLoaded && !isSignedIn && game?.aiGameplayEnabled) {
      setShowLoginOverlay(true);
    }
  }, [isLoaded, isSignedIn, game]);

  // 记录游玩次数（当游戏文件加载完成时）
  useEffect(() => {
    if (previewUrl && !hasRecordedPlay.current) {
      hasRecordedPlay.current = true;
      fetch(`/api/games/${id}/stats`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'play' }),
      }).catch(console.error);
    }
  }, [previewUrl, id]);

  const loadGame = useCallback(async () => {
    setIsLoading(true);
    try {
      // 获取游戏信息（公开 API）
      const res = await fetch(`/api/play/${id}`);
      if (!res.ok) {
        if (res.status === 404) {
          setError(t('play.notFoundOrUnpublished'));
        } else {
          setError(t('play.loadFailed'));
        }
        return;
      }

      const data = await res.json();
      setGame(data.game);

      // 记录浏览量（仅一次）
      if (!hasRecordedView.current) {
        hasRecordedView.current = true;
        fetch(`/api/games/${id}/stats`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'view' }),
        }).catch(console.error);
      }

      setPreviewUrl(data.files?.['index.html'] ?? null);
    } catch (err) {
      console.error('Failed to load game:', err);
      setError(t('play.loadFailed'));
    } finally {
      setIsLoading(false);
    }
  }, [id, t]);

  useEffect(() => {
    void loadGame();
  }, [loadGame]);

  // 处理点赞
  async function handleLike() {
    if (hasLiked) return;

    setHasLiked(true);
    setLikePopoverOpen(true);

    // 立即上报点赞
    try {
      await fetch(`/api/games/${id}/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'like' }),
      });
    } catch (err) {
      console.error('Failed to submit like:', err);
    }
  }

  // 提交点赞理由
  async function handleSubmitLikeReason() {
    if (!likeReason.trim()) {
      setLikePopoverOpen(false);
      return;
    }

    try {
      await fetch(`/api/games/${id}/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'like', content: likeReason }),
      });
    } catch (err) {
      console.error('Failed to submit like reason:', err);
    }

    setLikePopoverOpen(false);
    setLikeReason('');
  }

  // 提交意见
  async function handleSubmitFeedback() {
    if (!feedbackText.trim()) return;

    try {
      await fetch(`/api/games/${id}/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'suggestion', content: feedbackText }),
      });
      setFeedbackSubmitted(true);
      setTimeout(() => {
        setFeedbackPopoverOpen(false);
        setFeedbackSubmitted(false);
        setFeedbackText('');
      }, 1500);
    } catch (err) {
      console.error('Failed to submit feedback:', err);
    }
  }

  // 处理 Remix
  async function handleRemix() {
    setIsRemixing(true);
    try {
      const res = await fetch(`/api/projects/${id}/remix`, {
        method: 'POST',
      });

      if (res.ok) {
        const data = await res.json();
        router.push(`/project/${data.project.id}`);
      } else if (res.status === 401) {
        // 未登录，跳转到首页（会触发登录）
        router.push('/');
      } else {
        const error = await res.json();
        console.error('Failed to remix:', error.error);
      }
    } catch (err) {
      console.error('Failed to remix:', err);
    } finally {
      setIsRemixing(false);
    }
  }

  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-zinc-900">
        <MimoLoader />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-zinc-900 text-white px-4">
        <p className="text-lg mb-4 text-center">{error}</p>
        <Button onClick={() => router.push('/')} variant="outline" className="h-11 px-6">
          {t('common.backToHome')}
        </Button>
      </div>
    );
  }

  return (
    <div className="bg-app-shell flex h-screen flex-col bg-zinc-900">
      {/* 顶部导航 */}
      <header className="h-12 border-b border-zinc-800/80 bg-zinc-900/85 backdrop-blur-md flex items-center justify-between px-2 md:px-4">
        <div className="flex items-center gap-2 md:gap-4 min-w-0">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => router.push('/')}
            className="h-11 w-11 md:h-auto md:w-auto md:px-3 text-zinc-400 hover:text-white hover:bg-zinc-800 flex-shrink-0"
          >
            <ArrowLeft className="h-5 w-5 md:h-4 md:w-4" />
            <span className="hidden md:inline ml-2">{t('common.back')}</span>
          </Button>
          <h1 className="text-sm font-medium text-white truncate font-title">
            {game?.title}
          </h1>
        </div>
        <div className="flex items-center gap-1 md:gap-2">
          {/* Remix 按钮 */}
          {game?.allowRemix !== false && (
            <Button
              variant="ghost"
              size="icon"
              onClick={handleRemix}
              disabled={isRemixing}
              className="h-11 w-11 md:h-auto md:w-auto md:px-3 text-zinc-400 hover:text-white hover:bg-zinc-800"
              title={t('common.remix')}
            >
              {isRemixing ? (
                <Loader className="h-5 w-5 md:h-4 md:w-4" />
              ) : (
                <GitFork className="h-5 w-5 md:h-4 md:w-4" />
              )}
              <span className="hidden md:inline ml-2">{t('common.remix')}</span>
            </Button>
          )}

          {/* 点赞按钮 */}
          <Popover open={likePopoverOpen} onOpenChange={setLikePopoverOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                onClick={hasLiked ? undefined : handleLike}
                className={`h-11 w-11 md:h-auto md:w-auto md:px-3 ${hasLiked ? "text-pink-400 hover:text-pink-300 hover:bg-zinc-800" : "text-zinc-400 hover:text-white hover:bg-zinc-800"}`}
                title={hasLiked ? t('play.liked') : t('play.like')}
              >
                <ThumbsUp className="h-5 w-5 md:h-4 md:w-4" />
                <span className="hidden md:inline ml-2">{hasLiked ? t('play.liked') : t('play.like')}</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72">
              {hasLiked ? (
                <div className="space-y-3">
                  <p className="text-sm font-medium">{t('play.thankYou')}</p>
                  <p className="text-xs text-zinc-500">{t('play.shareReason')}</p>
                  <Textarea
                    placeholder={t('play.shareReasonPlaceholder')}
                    value={likeReason}
                    onChange={(e) => setLikeReason(e.target.value)}
                    className="min-h-[80px] text-base"
                  />
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1 h-10"
                      onClick={() => {
                        setHasLiked(false);
                        setLikePopoverOpen(false);
                        setLikeReason('');
                      }}
                    >
                      {t('play.cancelLike')}
                    </Button>
                    <Button
                      size="sm"
                      className="flex-1 h-10"
                      onClick={handleSubmitLikeReason}
                    >
                      {likeReason.trim() ? t('common.submit') : t('common.close')}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="text-sm text-zinc-500 text-center py-4">
                  {t('play.clickToStart')}
                </div>
              )}
            </PopoverContent>
          </Popover>

          {/* 提意见按钮 */}
          <Popover open={feedbackPopoverOpen} onOpenChange={setFeedbackPopoverOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-11 w-11 md:h-auto md:w-auto md:px-3 text-zinc-400 hover:text-white hover:bg-zinc-800"
                title={t('play.feedback')}
              >
                <MessageSquare className="h-5 w-5 md:h-4 md:w-4" />
                <span className="hidden md:inline ml-2">{t('play.feedback')}</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72">
              {feedbackSubmitted ? (
                <div className="flex flex-col items-center py-4">
                  <Check className="h-8 w-8 text-green-500 mb-2" />
                  <p className="text-sm font-medium">{t('play.thankYouFeedback')}</p>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm font-medium">{t('play.feedbackTitle')}</p>
                  <Textarea
                    placeholder={t('play.feedbackPlaceholder')}
                    value={feedbackText}
                    onChange={(e) => setFeedbackText(e.target.value)}
                    className="min-h-[100px] text-base"
                  />
                  <Button
                    size="sm"
                    className="w-full h-10"
                    onClick={handleSubmitFeedback}
                    disabled={!feedbackText.trim()}
                  >
                    {t('play.submitFeedback')}
                  </Button>
                </div>
              )}
            </PopoverContent>
          </Popover>

          {/* 全屏按钮 */}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setIsFullscreen(true)}
            className="h-11 w-11 md:h-auto md:w-auto md:px-3 text-zinc-400 hover:text-white hover:bg-zinc-800"
            title={t('common.fullscreen')}
          >
            <Maximize2 className="h-5 w-5 md:h-4 md:w-4" />
            <span className="hidden md:inline ml-2">{t('common.fullscreen')}</span>
          </Button>
        </div>
      </header>

      {/* 游戏区域 */}
      <div className="flex-1 min-h-0">
        <GamePreview
          previewUrl={previewUrl}
          projectTitle={game?.title}
          className="h-full"
        />
      </div>

      {/* 未登录用户的登录遮罩 */}
      {showLoginOverlay && (
        <div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm flex items-center justify-center">
          <div className="bg-card rounded-xl shadow-2xl p-6 max-w-[400px] w-full mx-4">
            <LoginForm
              mode="modal"
              onSuccess={() => window.location.reload()}
              showLogo={true}
            />
          </div>
        </div>
      )}

      {/* 全屏模式 */}
      {isFullscreen && (
        <div className="fixed inset-0 z-50 bg-black">
          <div className="absolute top-0 left-0 right-0 h-12 bg-zinc-900/90 backdrop-blur-md border-b border-zinc-800/80 flex items-center justify-between px-3 md:px-4 z-10">
            <span className="text-sm text-white font-medium font-title truncate">{game?.title}</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsFullscreen(false)}
              className="h-11 w-11 md:h-8 md:w-8 p-0 text-zinc-400 hover:text-white hover:bg-zinc-800 flex-shrink-0"
            >
              <X className="h-5 w-5" />
            </Button>
          </div>
          <div className="pt-12 h-full">
            <GamePreview
              previewUrl={previewUrl}
              projectTitle={game?.title}
              className="h-full"
            />
          </div>
        </div>
      )}
    </div>
  );
}
