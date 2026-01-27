'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useUser, useAuth, SignInButton, UserButton, OrganizationSwitcher, useClerk } from '@clerk/nextjs';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Loader } from '@/components/ai-elements/loader';
import { CreditsDisplay } from '@/components/CreditsDisplay';
import { cn } from '@/lib/utils';
import { Plus, MessageSquare, ChevronDown, MoreHorizontal, Trash2, Gamepad2 } from 'lucide-react';
import Image from 'next/image';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { fetchAndStorePlayerToken, getStoredBalance, type BalanceInfo } from '@/lib/playkit/auth';

const PENDING_PROMPT_KEY = 'mimo_pending_prompt';

interface Project {
  id: string;
  title: string;
  currentVersion: number;
  createdAt: string;
  updatedAt: string;
}

interface PublishedGame {
  id: string;
  title: string;
  playkitGameId: string;
  currentVersion: number;
  coverUrl: string | null;
  publishedAt: string;
}

const CYCLING_IDEAS = [
  '明太宗批奏折模拟器',
  '异星的未知连线',
  '开一家魔药店',
  '森林迷宫探险',
  '时间旅行咖啡馆',
  '量子猫咪养成',
];

export default function HomePage() {
  const router = useRouter();
  const { isSignedIn, isLoaded } = useUser();
  const { getToken } = useAuth();
  const { openSignIn } = useClerk();
  const [description, setDescription] = useState('');
  const [projects, setProjects] = useState<Project[]>([]);
  const [publishedGames, setPublishedGames] = useState<PublishedGame[]>([]);
  const [isCreating, setIsCreating] = useState(false);
  const [isLoadingProjects, setIsLoadingProjects] = useState(false);
  const [isLoadingGames, setIsLoadingGames] = useState(false);
  const [showAllProjects, setShowAllProjects] = useState(false);
  const hasCheckedPendingRef = useRef(false);
  const [currentIdeaIndex, setCurrentIdeaIndex] = useState(0);
  const [prevIdeaIndex, setPrevIdeaIndex] = useState<number | null>(null);
  const [isAnimating, setIsAnimating] = useState(false);
  const [balance, setBalance] = useState<BalanceInfo | null>(null);
  const hasFetchedBalanceRef = useRef(false);

  // 循环切换游戏创意
  useEffect(() => {
    const interval = setInterval(() => {
      setIsAnimating(true);
      setPrevIdeaIndex(currentIdeaIndex);
      setCurrentIdeaIndex((prev) => (prev + 1) % CYCLING_IDEAS.length);
      // 动画结束后清除 prevIdeaIndex
      setTimeout(() => {
        setIsAnimating(false);
        setPrevIdeaIndex(null);
      }, 500);
    }, 2500);
    return () => clearInterval(interval);
  }, [currentIdeaIndex]);

  // 加载用户项目
  useEffect(() => {
    if (isSignedIn) {
      loadProjects();
    }
  }, [isSignedIn]);

  // 获取 PlayKit token 和 balance
  useEffect(() => {
    async function initPlayKit() {
      if (!isSignedIn || !isLoaded || hasFetchedBalanceRef.current) return;
      hasFetchedBalanceRef.current = true;

      // 先检查是否有缓存的 balance
      const storedBalance = getStoredBalance();
      if (storedBalance) {
        setBalance(storedBalance);
      }

      // 获取新的 token 和 balance
      try {
        const token = await getToken();
        if (token) {
          const newBalance = await fetchAndStorePlayerToken(token);
          if (newBalance) {
            setBalance(newBalance);
          }
        }
      } catch (err) {
        console.error('[PlayKit] Failed to fetch token:', err);
      }
    }
    initPlayKit();
  }, [isSignedIn, isLoaded, getToken]);

  // 加载已发布的游戏（公开，无需登录）
  useEffect(() => {
    loadPublishedGames();
  }, []);

  // 登录后检查是否有待发送的 prompt
  useEffect(() => {
    if (isSignedIn && isLoaded && !hasCheckedPendingRef.current) {
      hasCheckedPendingRef.current = true;
      const pendingPrompt = localStorage.getItem(PENDING_PROMPT_KEY);
      if (pendingPrompt) {
        localStorage.removeItem(PENDING_PROMPT_KEY);
        setDescription(pendingPrompt);
        // 延迟一点执行，确保状态已更新
        setTimeout(() => {
          submitProject(pendingPrompt);
        }, 100);
      }
    }
  }, [isSignedIn, isLoaded]);

  async function loadProjects() {
    setIsLoadingProjects(true);
    try {
      const res = await fetch('/api/projects');
      const data = await res.json();
      setProjects(data.projects || []);
    } catch (error) {
      console.error('Failed to load projects:', error);
    } finally {
      setIsLoadingProjects(false);
    }
  }

  async function loadPublishedGames() {
    setIsLoadingGames(true);
    try {
      const res = await fetch('/api/games?limit=8');
      const data = await res.json();
      setPublishedGames(data.games || []);
    } catch (error) {
      console.error('Failed to load published games:', error);
    } finally {
      setIsLoadingGames(false);
    }
  }

  async function submitProject(prompt: string) {
    if (!prompt.trim() || isCreating) return;

    setIsCreating(true);

    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: prompt.slice(0, 50),
          description: prompt,
        }),
      });

      const data = await res.json();
      if (data.project) {
        router.push(`/project/${data.project.id}?prompt=${encodeURIComponent(prompt)}`);
      }
    } catch (error) {
      console.error('Failed to create project:', error);
    } finally {
      setIsCreating(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!description.trim() || isCreating) return;

    // 未登录时，保存内容并提示登录
    if (!isSignedIn) {
      localStorage.setItem(PENDING_PROMPT_KEY, description);
      openSignIn();
      return;
    }

    await submitProject(description);
  }

  const displayedProjects = showAllProjects ? projects : projects.slice(0, 8);

  async function handleDeleteProject(projectId: string) {
    // Optimistic update
    setProjects((prev) => prev.filter((p) => p.id !== projectId));

    try {
      await fetch(`/api/projects/${projectId}`, { method: 'DELETE' });
    } catch (error) {
      console.error('Failed to delete project:', error);
      loadProjects();
    }
  }

  // 点击创意文本，追加到输入框
  function handleIdeaClick(idea: string) {
    setDescription((prev) => prev ? `${prev} ${idea}` : idea);
  }

  if (!isLoaded) {
    return (
      <div className="flex h-screen items-center justify-center bg-white">
        <Loader className="h-8 w-8" />
      </div>
    );
  }

  return (
    <div className="flex h-screen bg-white">
      {/* 左侧边栏 */}
      <aside className="w-56 border-r border-zinc-200 flex flex-col bg-zinc-50">
        {/* Logo */}
        <div className="h-12 border-b border-zinc-200 flex items-center px-3">
          <button
            onClick={() => router.push('/')}
            className="block hover:opacity-80 transition-opacity"
          >
            <Image
              src="/image/mimo_logo_main_full.png"
              alt="Mimo"
              width={120}
              height={40}
              className="h-6 w-auto"
            />
          </button>
        </div>

        {/* New Chat 按钮 */}
        <div className="p-3">
          <Button
            variant="outline"
            className="w-full justify-between text-sm font-normal"
            onClick={() => {
              setDescription('');
              router.push('/');
            }}
          >
            <span className="flex items-center gap-2">
              <Plus className="h-4 w-4" />
              New Chat
            </span>
            <ChevronDown className="h-4 w-4 opacity-50" />
          </Button>
        </div>

        {/* 项目列表 */}
        {isSignedIn && (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="px-3 py-2">
              <span className="text-xs font-medium text-zinc-500">Recents</span>
            </div>
            <ScrollArea className="flex-1 px-1">
              <div className="space-y-0.5">
                {isLoadingProjects ? (
                  <div className="px-3 py-2">
                    <Loader className="h-4 w-4" />
                  </div>
                ) : (
                  <>
                    {displayedProjects.map((project) => (
                      <div
                        key={project.id}
                        className="group flex items-center gap-1 px-2 py-1 rounded-md hover:bg-zinc-100"
                      >
                        <button
                          onClick={() => router.push(`/project/${project.id}`)}
                          className="flex-1 flex items-center gap-2 py-1 text-sm text-zinc-700 text-left truncate"
                        >
                          <MessageSquare className="h-4 w-4 flex-shrink-0 opacity-50" />
                          <span className="truncate">{project.title}</span>
                        </button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button className="p-1 rounded opacity-0 group-hover:opacity-100 hover:bg-zinc-200 transition-opacity">
                              <MoreHorizontal className="h-4 w-4 text-zinc-500" />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-40">
                            <DropdownMenuItem
                              onClick={() => handleDeleteProject(project.id)}
                              className="text-red-600 focus:text-red-600"
                            >
                              <Trash2 className="h-4 w-4 mr-2" />
                              Delete
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    ))}
                    {projects.length > 8 && !showAllProjects && (
                      <button
                        onClick={() => setShowAllProjects(true)}
                        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-zinc-500 hover:bg-zinc-100 rounded-md"
                      >
                        <span>Show More</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </ScrollArea>
          </div>
        )}

        {/* 底部用户区 - 仅未登录时显示 */}
        {!isSignedIn && (
          <div className="p-3 border-t border-zinc-200">
            <SignInButton mode="modal">
              <Button variant="outline" size="sm" className="w-full">
                Sign In
              </Button>
            </SignInButton>
          </div>
        )}
      </aside>

      {/* 主内容区 */}
      <main className="flex-1 flex flex-col">
        {/* 顶部导航 */}
        <header className="h-12 border-b border-zinc-200 flex items-center px-4">
          <div className="flex-1" />
          <div className="flex items-center gap-3">
            {isSignedIn && (
              <>
                <CreditsDisplay balance={balance} />
                <OrganizationSwitcher
                  appearance={{
                    elements: {
                      rootBox: '',
                      organizationSwitcherTrigger: 'px-3 py-1.5 rounded-md border border-zinc-200 hover:bg-zinc-100',
                    },
                  }}
                  hidePersonal={false}
                  afterCreateOrganizationUrl="/"
                  afterSelectOrganizationUrl="/"
                />
                <UserButton afterSignOutUrl="/" />
              </>
            )}
          </div>
        </header>

        {/* 内容区 - 可滚动 */}
        <div className="flex-1 overflow-y-auto">
          {/* 居中的输入框 */}
          <div className="flex flex-col items-center justify-center px-4 py-16 min-h-[60vh]">
            <div className="w-full max-w-2xl">
              <div className="text-center mb-8">
                <h1 className="text-3xl font-semibold text-zinc-900 mb-2 font-title">
                  你想创造什么？
                </h1>
                <div className="h-8 overflow-hidden relative">
                  {/* 退出的文本 */}
                  {prevIdeaIndex !== null && (
                    <button
                      key={`prev-${prevIdeaIndex}`}
                      onClick={() => handleIdeaClick(CYCLING_IDEAS[prevIdeaIndex])}
                      className="absolute inset-0 text-lg text-zinc-500 hover:text-zinc-700 transition-colors cursor-pointer animate-out fade-out slide-out-to-top-2 duration-500"
                    >
                      {CYCLING_IDEAS[prevIdeaIndex]}
                    </button>
                  )}
                  {/* 进入的文本 */}
                  <button
                    key={`curr-${currentIdeaIndex}`}
                    onClick={() => handleIdeaClick(CYCLING_IDEAS[currentIdeaIndex])}
                    className="text-lg text-zinc-500 hover:text-zinc-700 transition-colors cursor-pointer animate-in fade-in slide-in-from-bottom-2 duration-500"
                  >
                    {CYCLING_IDEAS[currentIdeaIndex]}
                  </button>
                </div>
              </div>

              <form onSubmit={handleSubmit}>
                <div className="relative border border-zinc-200 rounded-xl shadow-sm focus-within:border-zinc-400 focus-within:ring-1 focus-within:ring-zinc-400">
                  <Textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="描述你的游戏创意..."
                    className="min-h-[120px] resize-none border-0 focus-visible:ring-0 text-base rounded-xl pr-20"
                    disabled={isCreating}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSubmit(e);
                      }
                    }}
                  />
                  <div className="absolute bottom-3 right-3">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={!description.trim() || isCreating}
                      className="rounded-lg"
                    >
                      {isCreating ? (
                        <Loader className="h-4 w-4" />
                      ) : (
                        '创建'
                      )}
                    </Button>
                  </div>
                </div>
              </form>
            </div>
          </div>

          {/* New Games Section */}
          {publishedGames.length > 0 && (
            <div className="border-t border-zinc-200 px-4 py-8">
              <div className="max-w-5xl mx-auto">
                <div className="flex items-center gap-2 mb-6">
                  <Gamepad2 className="h-5 w-5 text-zinc-600" />
                  <h2 className="text-lg font-semibold text-zinc-900 font-title">New Games</h2>
                </div>

                {isLoadingGames ? (
                  <div className="flex justify-center py-8">
                    <Loader className="h-6 w-6" />
                  </div>
                ) : (
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                    {publishedGames.map((game) => (
                      <button
                        key={game.id}
                        onClick={() => router.push(`/play/${game.id}`)}
                        className="group text-left p-4 rounded-xl border border-zinc-200 hover:border-zinc-300 hover:shadow-md transition-all bg-white"
                      >
                        <div className="aspect-video bg-gradient-to-br from-zinc-100 to-zinc-200 rounded-lg mb-3 flex items-center justify-center overflow-hidden">
                          {game.coverUrl ? (
                            <Image
                              src={game.coverUrl}
                              alt={game.title}
                              width={320}
                              height={180}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Gamepad2 className="h-8 w-8 text-zinc-400 group-hover:text-zinc-500 transition-colors" />
                          )}
                        </div>
                        <h3 className="font-medium text-zinc-900 truncate font-title">
                          {game.title}
                        </h3>
                        <p className="text-xs text-zinc-500 mt-1">
                          {new Date(game.publishedAt).toLocaleDateString()}
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
