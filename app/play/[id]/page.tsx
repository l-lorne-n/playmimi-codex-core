'use client';

import { useEffect, useState, useRef, use } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { GamePreview } from '@/components/GamePreview';
import { Loader } from '@/components/ai-elements/loader';
import { ArrowLeft, Maximize2, X } from 'lucide-react';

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

    // 替换代码中的资源路径为实际 URL
    function replaceAssetPaths(content: string): string {
      let result = content;
      for (const [path, url] of Object.entries(assetUrlMap)) {
        const escapedPath = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        result = result.replace(new RegExp(`(src=["'])${escapedPath}(["'])`, 'g'), `$1${url}$2`);
        result = result.replace(new RegExp(`url\\(["']?${escapedPath}["']?\\)`, 'g'), `url("${url}")`);
        result = result.replace(new RegExp(`(["'])${escapedPath}\\1`, 'g'), `$1${url}$1`);
      }
      return result;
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
    setGameFiles(files);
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
      <div className="flex h-screen flex-col items-center justify-center bg-zinc-900 text-white">
        <p className="text-lg mb-4">{error}</p>
        <Button onClick={() => router.push('/')} variant="outline">
          返回首页
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen bg-zinc-900">
      {/* 顶部导航 */}
      <header className="h-12 border-b border-zinc-800 flex items-center justify-between px-4">
        <div className="flex items-center gap-4">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => router.push('/')}
            className="text-zinc-400 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back
          </Button>
          <h1 className="text-sm font-medium text-white truncate">
            {game?.title}
          </h1>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setIsFullscreen(true)}
          className="text-zinc-400 hover:text-white"
        >
          <Maximize2 className="h-4 w-4 mr-2" />
          Fullscreen
        </Button>
      </header>

      {/* 游戏区域 */}
      <div className="flex-1 min-h-0">
        <GamePreview
          files={gameFiles}
          className="h-full"
        />
      </div>

      {/* 全屏模式 */}
      {isFullscreen && (
        <div className="fixed inset-0 z-50 bg-black">
          <div className="absolute top-0 left-0 right-0 h-12 bg-zinc-900 border-b border-zinc-800 flex items-center justify-between px-4 z-10">
            <span className="text-sm text-white font-medium">{game?.title}</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsFullscreen(false)}
              className="h-8 w-8 p-0 text-zinc-400 hover:text-white hover:bg-zinc-800"
            >
              <X className="h-5 w-5" />
            </Button>
          </div>
          <div className="pt-12 h-full">
            <GamePreview
              files={gameFiles}
              className="h-full"
            />
          </div>
        </div>
      )}
    </div>
  );
}
