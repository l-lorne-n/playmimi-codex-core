'use client';

import { useEffect, useState, useRef, use } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { GamePreview } from '@/components/GamePreview';
import { Loader } from '@/components/ai-elements/loader';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { ArrowLeft, Maximize2, X, ThumbsUp, MessageSquare, Check, GitFork } from 'lucide-react';
import { getStoredToken, normalizePlaykitUrl } from '@/lib/playkit/auth';

interface GameFiles {
  html?: string;
  css?: string;
  js?: string;
}

interface Game {
  id: string;
  title: string;
  playkitGameId: string;
  currentVersion: number;
  allowRemix?: boolean;
}

export default function PlayPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();
  const [game, setGame] = useState<Game | null>(null);
  const [gameFiles, setGameFiles] = useState<GameFiles>({});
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
  const hasRecordedView = useRef(false);
  const hasRecordedPlay = useRef(false);

  useEffect(() => {
    loadGame();
  }, [id]);

  // 记录游玩次数（当游戏文件加载完成时）
  useEffect(() => {
    if (gameFiles.html && !hasRecordedPlay.current) {
      hasRecordedPlay.current = true;
      fetch(`/api/games/${id}/stats`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'play' }),
      }).catch(console.error);
    }
  }, [gameFiles, id]);

  async function loadGame() {
    setIsLoading(true);
    try {
      // 获取游戏信息（公开 API）
      const res = await fetch(`/api/play/${id}`);
      if (!res.ok) {
        if (res.status === 404) {
          setError('游戏不存在或未发布');
        } else {
          setError('加载游戏失败');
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

      // 加载游戏文件
      if (data.game.currentVersion > 0) {
        await loadGameFiles(data.game.id, data.game.currentVersion, data.files);
      }
    } catch (err) {
      console.error('Failed to load game:', err);
      setError('加载游戏失败');
    } finally {
      setIsLoading(false);
    }
  }

  async function loadGameFiles(
    gameId: string,
    version: number,
    fileMap: Record<string, string>
  ) {
    // 构建资源路径到 URL 的映射
    const assetUrlMap: Record<string, string> = {};
    for (const [path, url] of Object.entries(fileMap)) {
      if (!['index.html', 'style.css', 'script.js'].includes(path)) {
        assetUrlMap[path] = url;
      }
    }

    // 替换代码中的资源路径为实际 URL，并规范化 PlayKit URL
    function replaceAssetPaths(content: string): string {
      let result = content;
      for (const [path, url] of Object.entries(assetUrlMap)) {
        const escapedPath = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        result = result.replace(new RegExp(`(src=["'])${escapedPath}(["'])`, 'g'), `$1${url}$2`);
        result = result.replace(new RegExp(`url\\(["']?${escapedPath}["']?\\)`, 'g'), `url("${url}")`);
        result = result.replace(new RegExp(`(["'])${escapedPath}\\1`, 'g'), `$1${url}$1`);
      }
      // 根据环境规范化 PlayKit API URL
      return normalizePlaykitUrl(result);
    }

    const files: GameFiles = {};
    const fetchPromises: Promise<void>[] = [];

    if (fileMap['index.html']) {
      fetchPromises.push(
        fetch(fileMap['index.html'])
          .then(r => r.ok ? r.text() : null)
          .then(content => { if (content) files.html = replaceAssetPaths(content); })
      );
    }
    if (fileMap['style.css']) {
      fetchPromises.push(
        fetch(fileMap['style.css'])
          .then(r => r.ok ? r.text() : null)
          .then(content => { if (content) files.css = replaceAssetPaths(content); })
      );
    }
    if (fileMap['script.js']) {
      fetchPromises.push(
        fetch(fileMap['script.js'])
          .then(r => r.ok ? r.text() : null)
          .then(content => { if (content) files.js = replaceAssetPaths(content); })
      );
    }

    await Promise.all(fetchPromises);

    // 注入 shared_token 到 JS 代码中（Sandpack iframe 有独立的 localStorage）
    const sharedToken = getStoredToken();
    if (files.js && sharedToken) {
      const tokenInjection = `// PlayKit Auth Token Injection
if (typeof localStorage !== 'undefined') {
  localStorage.setItem('shared_token', ${JSON.stringify(sharedToken)});
}
`;
      files.js = tokenInjection + files.js;
    }

    setGameFiles(files);
  }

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
        <Loader className="h-8 w-8 text-white" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-zinc-900 text-white px-4">
        <p className="text-lg mb-4 text-center">{error}</p>
        <Button onClick={() => router.push('/')} variant="outline" className="h-11 px-6">
          返回首页
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen bg-zinc-900">
      {/* 顶部导航 */}
      <header className="h-12 border-b border-zinc-800 flex items-center justify-between px-2 md:px-4">
        <div className="flex items-center gap-2 md:gap-4 min-w-0">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => router.push('/')}
            className="h-11 w-11 md:h-auto md:w-auto md:px-3 text-zinc-400 hover:text-white hover:bg-zinc-800 flex-shrink-0"
          >
            <ArrowLeft className="h-5 w-5 md:h-4 md:w-4" />
            <span className="hidden md:inline ml-2">Back</span>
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
              title="Remix"
            >
              {isRemixing ? (
                <Loader className="h-5 w-5 md:h-4 md:w-4" />
              ) : (
                <GitFork className="h-5 w-5 md:h-4 md:w-4" />
              )}
              <span className="hidden md:inline ml-2">Remix</span>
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
                title={hasLiked ? '已点赞' : '点个赞'}
              >
                <ThumbsUp className="h-5 w-5 md:h-4 md:w-4" />
                <span className="hidden md:inline ml-2">{hasLiked ? '已点赞' : '点个赞'}</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72">
              {hasLiked ? (
                <div className="space-y-3">
                  <p className="text-sm font-medium">谢谢你的喜欢！</p>
                  <p className="text-xs text-zinc-500">想说点什么吗？（可选）</p>
                  <Textarea
                    placeholder="分享你喜欢这个游戏的原因..."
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
                      取消点赞
                    </Button>
                    <Button
                      size="sm"
                      className="flex-1 h-10"
                      onClick={handleSubmitLikeReason}
                    >
                      {likeReason.trim() ? '提交' : '关闭'}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="text-sm text-zinc-500 text-center py-4">
                  点击点赞按钮开始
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
                title="提意见"
              >
                <MessageSquare className="h-5 w-5 md:h-4 md:w-4" />
                <span className="hidden md:inline ml-2">提意见</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72">
              {feedbackSubmitted ? (
                <div className="flex flex-col items-center py-4">
                  <Check className="h-8 w-8 text-green-500 mb-2" />
                  <p className="text-sm font-medium">感谢你的反馈！</p>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm font-medium">有什么建议吗？</p>
                  <Textarea
                    placeholder="告诉作者你的想法或建议，要友善交流哦..."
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
                    提交意见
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
            title="Fullscreen"
          >
            <Maximize2 className="h-5 w-5 md:h-4 md:w-4" />
            <span className="hidden md:inline ml-2">Fullscreen</span>
          </Button>
        </div>
      </header>

      {/* 游戏区域 */}
      <div className="flex-1 min-h-0">
        <GamePreview
          files={gameFiles}
          className="h-full"
          showConsole={false}
        />
      </div>

      {/* 全屏模式 */}
      {isFullscreen && (
        <div className="fixed inset-0 z-50 bg-black">
          <div className="absolute top-0 left-0 right-0 h-12 bg-zinc-900 border-b border-zinc-800 flex items-center justify-between px-3 md:px-4 z-10">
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
              files={gameFiles}
              className="h-full"
              showConsole={false}
            />
          </div>
        </div>
      )}
    </div>
  );
}
