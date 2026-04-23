'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useUser, useAuth, OrganizationSwitcher } from '@clerk/nextjs';
import { UserMenu } from '@/components/user-menu';
import { LoginModal } from '@/components/auth/login-modal';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Loader } from '@/components/ai-elements/loader';
import { MimoLoader } from '@/components/ai-elements/mimo-loader';
import { CreditsDisplay } from '@/components/CreditsDisplay';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { ThemeToggle } from '@/components/ThemeToggle';
import { cn } from '@/lib/utils';
import { Plus, MessageSquare, ChevronDown, MoreHorizontal, Trash2, Gamepad2, Menu, GitFork, HelpCircle, Pencil } from 'lucide-react';
import Image from 'next/image';
import { ModelSelectorButton } from '@/components/ModelSelectorButton';
import { ExecutionModeSelectorButton, type ExecutionMode } from '@/components/ExecutionModeSelectorButton';
import { type ModelId, type AnyModelId, isModelFree, isOfficialModelId } from '@/lib/models/config';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { fetchAndStorePlayerToken, getStoredBalance } from '@/lib/playkit/auth';

const PENDING_PROMPT_KEY = 'mimo_pending_prompt';
const MODEL_SELECTED_KEY = 'mimo_model_selected';
const ENGINE_SELECTED_KEY = 'mimo_engine_selected';
const EXECUTION_MODE_KEY = 'mimo_execution_mode';
const MIMO_VISITED_KEY = 'mimo_has_visited';

const ENGINE_VALUES = ['legacy', 'codex'] as const;
type EngineId = typeof ENGINE_VALUES[number];

const EXECUTION_MODE_VALUES = ['build', 'plan'] as const;

function parseStoredExecutionMode(value: string | null): ExecutionMode {
  return EXECUTION_MODE_VALUES.includes(value as ExecutionMode) ? (value as ExecutionMode) : 'build';
}

function parseStoredModel(value: string | null): AnyModelId | null {
  if (
    value === 'gemini-3-flash' ||
    value === 'gemini-3-flash-paid' ||
    value === 'gemini-3-pro' ||
    value === 'claude-opus-4.5'
  ) {
    return value;
  }

  return null;
}

function parseStoredEngine(value: string | null): EngineId {
  return ENGINE_VALUES.includes(value as EngineId) ? (value as EngineId) : 'legacy';
}

// Mimo 角色配置
const MIMO_IDS = ['art', 'design', 'logic', 'audit', 'pm'] as const;
type MimoId = typeof MIMO_IDS[number];

const MIMO_SRCS: Record<MimoId, string> = {
  art: '/mimos/mimo_art.png',
  design: '/mimos/mimo_design.png',
  logic: '/mimos/mimo_logic.png',
  audit: '/mimos/mimo_audit.png',
  pm: '/mimos/mimo_pm.png',
};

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
  allowRemix?: boolean;
}

// 生成经典游戏创意
function generateClassicIdea(adjectives: string[], gameElements: string[]): string {
  const adj = adjectives[Math.floor(Math.random() * adjectives.length)];
  const el1 = gameElements[Math.floor(Math.random() * gameElements.length)];
  let el2 = gameElements[Math.floor(Math.random() * gameElements.length)];
  // 确保两个要素不同
  while (el2 === el1) {
    el2 = gameElements[Math.floor(Math.random() * gameElements.length)];
  }
  return `${adj}${el1} + ${el2}`;
}

// 生成 RP/文游创意
function generateRPIdea(rpThemes: string[], rpSuffixes: string[]): string {
  const theme = rpThemes[Math.floor(Math.random() * rpThemes.length)];
  const suffix = rpSuffixes[Math.floor(Math.random() * rpSuffixes.length)];
  return `${theme}${suffix}`;
}

export default function HomePage() {
  const router = useRouter();
  const t = useTranslations();
  const { isSignedIn, isLoaded } = useUser();
  const { getToken } = useAuth();
  const [description, setDescription] = useState('');
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [publishedGames, setPublishedGames] = useState<PublishedGame[]>([]);
  const [isCreating, setIsCreating] = useState(false);
  const [isLoadingProjects, setIsLoadingProjects] = useState(false);
  const [isLoadingGames, setIsLoadingGames] = useState(false);
  const [isLoadingMoreGames, setIsLoadingMoreGames] = useState(false);
  const [hasMoreGames, setHasMoreGames] = useState(true);
  const gamesOffsetRef = useRef(0);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const [showAllProjects, setShowAllProjects] = useState(false);
  const [renamingProject, setRenamingProject] = useState<{ id: string; title: string } | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const hasCheckedPendingRef = useRef(false);

  // 从翻译文件获取数组
  const PRESET_IDEAS = t.raw('home.presets') as string[];
  const ADJECTIVES = t.raw('home.adjectives') as string[];
  const CLASSIC_ELEMENTS = t.raw('home.gameElements') as string[];
  const RP_THEMES = t.raw('home.rpThemes') as string[];
  const RP_SUFFIXES = t.raw('home.rpSuffixes') as string[];

  const [currentIdea, setCurrentIdea] = useState(PRESET_IDEAS[0]);
  const [prevIdea, setPrevIdea] = useState<string | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [selectedModel, setSelectedModel] = useState<AnyModelId>('gemini-3-flash-paid'); // 默认 Mimo Tiny+
  const [selectedEngine, setSelectedEngine] = useState<EngineId>('legacy');
  const [executionMode, setExecutionMode] = useState<ExecutionMode>('build');
  const hasInitializedModelRef = useRef(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [remixingGameId, setRemixingGameId] = useState<string | null>(null);
  const hasFetchedBalanceRef = useRef(false);
  const ideaIndexRef = useRef(0); // 追踪预设创意的索引
  const isGeneratingModeRef = useRef(false); // 是否进入AI生成模式
  const generateModeRef = useRef<'classic' | 'rp'>('classic'); // 当前生成模式
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [rateLimitError, setRateLimitError] = useState<string | null>(null);

  // Mimo 互动状态
  const [currentMimo, setCurrentMimo] = useState<MimoId>('design'); // 默认 design
  const [mimoClickCounts, setMimoClickCounts] = useState<Record<string, number>>({});
  const [mimoSquished, setMimoSquished] = useState<Record<string, boolean>>({});
  const [mimoSpeech, setMimoSpeech] = useState<{ id: string; text: string } | null>(null);
  const hasInitializedMimoRef = useRef(false);

  // 初始化模型选择：首次访问默认 Mimo Tiny+，后续使用用户选择
  useEffect(() => {
    if (hasInitializedModelRef.current) return;
    hasInitializedModelRef.current = true;

    const savedModel = parseStoredModel(localStorage.getItem(MODEL_SELECTED_KEY));
    if (savedModel) {
      setSelectedModel(savedModel);
    }
    // 首次访问不存在 savedModel，保持默认的 'gemini-3-flash-paid' (Mimo Tiny+)
  }, []);

  useEffect(() => {
    setSelectedEngine(parseStoredEngine(localStorage.getItem(ENGINE_SELECTED_KEY)));
  }, []);

  useEffect(() => {
    setExecutionMode(parseStoredExecutionMode(localStorage.getItem(EXECUTION_MODE_KEY)));
  }, []);

  // 初始化 Mimo：首次访问显示 design，后续加权随机
  useEffect(() => {
    if (hasInitializedMimoRef.current) return;
    hasInitializedMimoRef.current = true;

    const hasVisited = localStorage.getItem(MIMO_VISITED_KEY);
    if (hasVisited) {
      // 非首次访问，加权随机选择
      // art, design, logic 各 30%，audit, pm 各 5%
      const rand = Math.random() * 100;
      let selected: MimoId;
      if (rand < 30) {
        selected = 'art';
      } else if (rand < 60) {
        selected = 'design';
      } else if (rand < 90) {
        selected = 'logic';
      } else if (rand < 95) {
        selected = 'audit';
      } else {
        selected = 'pm';
      }
      setCurrentMimo(selected);
    } else {
      // 首次访问，显示 design 并标记已访问
      setCurrentMimo('design');
      localStorage.setItem(MIMO_VISITED_KEY, 'true');
    }
  }, []);

  // 循环切换游戏创意
  useEffect(() => {
    const interval = setInterval(() => {
      setPrevIdea(currentIdea);

      let nextIdea: string;
      if (!isGeneratingModeRef.current) {
        // 预设创意阶段
        ideaIndexRef.current += 1;
        if (ideaIndexRef.current >= PRESET_IDEAS.length) {
          // 切换到 AI 生成模式
          isGeneratingModeRef.current = true;
          nextIdea = generateClassicIdea(ADJECTIVES, CLASSIC_ELEMENTS);
          generateModeRef.current = 'rp'; // 下一次用 RP 模式
        } else {
          nextIdea = PRESET_IDEAS[ideaIndexRef.current];
        }
      } else {
        // AI 生成模式：交替生成经典游戏和 RP/文游
        if (generateModeRef.current === 'classic') {
          nextIdea = generateClassicIdea(ADJECTIVES, CLASSIC_ELEMENTS);
          generateModeRef.current = 'rp';
        } else {
          nextIdea = generateRPIdea(RP_THEMES, RP_SUFFIXES);
          generateModeRef.current = 'classic';
        }
      }

      setCurrentIdea(nextIdea);

      // 动画结束后清除 prevIdea（延长一点以确保动画完成）
      setTimeout(() => {
        setPrevIdea(null);
      }, 600);
    }, 2500);
    return () => clearInterval(interval);
  }, [currentIdea, PRESET_IDEAS, ADJECTIVES, CLASSIC_ELEMENTS, RP_THEMES, RP_SUFFIXES]);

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
    loadPublishedGames(false);
  }, []);

  // 登录后检查是否有待发送的 prompt
  useEffect(() => {
    if (isSignedIn && isLoaded && !hasCheckedPendingRef.current) {
      hasCheckedPendingRef.current = true;
      const pendingPrompt = localStorage.getItem(PENDING_PROMPT_KEY);
      if (pendingPrompt) {
        const pendingModel = parseStoredModel(localStorage.getItem(MODEL_SELECTED_KEY)) ?? selectedModel;
        const pendingEngine = parseStoredEngine(localStorage.getItem(ENGINE_SELECTED_KEY));
        localStorage.removeItem(PENDING_PROMPT_KEY);
        setDescription(pendingPrompt);
        // 延迟一点执行，确保状态已更新
        setTimeout(() => {
          submitProject(pendingPrompt, pendingModel, pendingEngine);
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

  async function loadPublishedGames(append: boolean) {
    const PAGE_SIZE = 20;
    if (append) {
      setIsLoadingMoreGames(true);
    } else {
      setIsLoadingGames(true);
      gamesOffsetRef.current = 0;
    }
    try {
      const res = await fetch(`/api/games?limit=${PAGE_SIZE}&offset=${gamesOffsetRef.current}`);
      const data = await res.json();
      const games = data.games || [];
      if (append) {
        setPublishedGames((prev) => [...prev, ...games]);
      } else {
        setPublishedGames(games);
      }
      gamesOffsetRef.current += games.length;
      setHasMoreGames(data.hasMore ?? games.length === PAGE_SIZE);
    } catch (error) {
      console.error('Failed to load published games:', error);
    } finally {
      setIsLoadingGames(false);
      setIsLoadingMoreGames(false);
    }
  }

  // IntersectionObserver for infinite scroll
  const loadMoreCallback = useCallback(
    (entries: IntersectionObserverEntry[]) => {
      if (entries[0]?.isIntersecting && hasMoreGames && !isLoadingGames && !isLoadingMoreGames) {
        loadPublishedGames(true);
      }
    },
    [hasMoreGames, isLoadingGames, isLoadingMoreGames]
  );

  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(loadMoreCallback, { threshold: 0 });
    observer.observe(el);
    return () => observer.disconnect();
  }, [loadMoreCallback]);

  // Fetch cooldown state for rate limiting check
  async function fetchCooldownState(): Promise<number> {
    try {
      const res = await fetch('/api/rate-limit');
      if (res.ok) {
        const data = await res.json();
        return data.remainingSeconds || 0;
      }
    } catch (err) {
      console.error('[fetchCooldownState] Failed:', err);
    }
    return 0;
  }

  async function submitProject(
    prompt: string,
    model: AnyModelId = selectedModel,
    engine: EngineId = selectedEngine,
    mode: ExecutionMode = executionMode
  ) {
    if (!prompt.trim() || isCreating) return;

    if (engine === 'legacy') {
      // Check if using paid model with zero balance
      if (balance !== null && balance <= 0 && !isModelFree(model)) {
        setRateLimitError(t('chat.insufficientBalance'));
        return;
      }

      // Check cooldown for free models (regardless of balance)
      if (isModelFree(model)) {
        const remaining = await fetchCooldownState();
        if (remaining > 0) {
          setCooldownSeconds(remaining);
          setRateLimitError(t('chat.cooldownMessage', { seconds: remaining }));
          return;
        }
      }
    }

    setRateLimitError(null);
    setIsCreating(true);

    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: prompt.slice(0, 50),
          description: prompt,
          selectedModel: model,
          selectedEngine: engine,
        }),
      });

      const data = await res.json();
      if (data.project) {
        const params = new URLSearchParams({ prompt });
        if (engine === 'codex') {
          params.set('engine', 'codex');
        }
        if (mode === 'plan') {
          params.set('mode', 'plan');
        }
        router.push(`/project/${data.project.id}?${params.toString()}`);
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
      setLoginModalOpen(true);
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

  async function handleRenameProject() {
    if (!renamingProject || !renameValue.trim()) return;

    const newTitle = renameValue.trim();
    // Optimistic update
    setProjects((prev) =>
      prev.map((p) => (p.id === renamingProject.id ? { ...p, title: newTitle } : p))
    );
    setRenamingProject(null);

    try {
      await fetch(`/api/projects/${renamingProject.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: newTitle }),
      });
    } catch (error) {
      console.error('Failed to rename project:', error);
      loadProjects();
    }
  }

  // 点击创意文本，追加到输入框
  function handleIdeaClick(idea: string) {
    setDescription((prev) => prev ? `${prev} ${idea}` : idea);
  }

  // 处理 Mimo 点击
  function handleMimoClick(mimoId: MimoId) {
    // 设置挤压动画
    setMimoSquished((prev) => ({ ...prev, [mimoId]: true }));
    setTimeout(() => {
      setMimoSquished((prev) => ({ ...prev, [mimoId]: false }));
    }, 200);

    // 更新点击次数
    const newCount = (mimoClickCounts[mimoId] || 0) + 1;
    setMimoClickCounts((prev) => ({ ...prev, [mimoId]: newCount }));

    // 每 4 次点击说话一次
    if (newCount % 4 === 0) {
      const speeches = t.raw(`home.mimo.${mimoId}`) as string[];
      if (speeches && speeches.length > 0) {
        const randomSpeech = speeches[Math.floor(Math.random() * speeches.length)];
        setMimoSpeech({ id: mimoId, text: randomSpeech });
        // 3秒后消失
        setTimeout(() => {
          setMimoSpeech((prev) => (prev?.id === mimoId ? null : prev));
        }, 3000);
      }
    }
  }

  // 处理 Remix
  async function handleRemix(gameId: string, e: React.MouseEvent) {
    e.stopPropagation(); // 阻止触发游戏卡片的点击事件

    // 未登录时，提示登录
    if (!isSignedIn) {
      setLoginModalOpen(true);
      return;
    }

    setRemixingGameId(gameId);
    try {
      const res = await fetch(`/api/projects/${gameId}/remix`, {
        method: 'POST',
      });

      if (res.ok) {
        const data = await res.json();
        router.push(`/project/${data.project.id}`);
      } else {
        const error = await res.json();
        console.error('Failed to remix:', error.error);
      }
    } catch (err) {
      console.error('Failed to remix:', err);
    } finally {
      setRemixingGameId(null);
    }
  }

  if (!isLoaded) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <MimoLoader />
      </div>
    );
  }

  // Sidebar content - shared between desktop sidebar and mobile sheet
  const sidebarContent = (
    <>
      {/* Logo */}
      <div className="h-12 border-b border-border flex items-center px-3">
        <button
          type="button"
          onClick={() => {
            router.push('/');
            setMobileMenuOpen(false);
          }}
          className="block cursor-pointer transition-opacity hover:opacity-80"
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
            setMobileMenuOpen(false);
          }}
        >
          <span className="flex items-center gap-2">
            <Plus className="h-4 w-4" />
            {t('common.newChat')}
          </span>
          <ChevronDown className="h-4 w-4 opacity-50" />
        </Button>
      </div>

      {/* 项目列表 */}
      {isSignedIn && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-3 py-2">
            <span className="text-xs font-medium text-muted-foreground">{t('common.recents')}</span>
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
                      className="group relative px-2 py-1 rounded-md cursor-pointer hover:bg-foreground/[0.05] transition-colors"
                    >
                      <button
                        onClick={() => {
                          router.push(`/project/${project.id}`);
                          setMobileMenuOpen(false);
                        }}
                        className="w-full flex items-center gap-2 py-2 md:py-1 pr-6 text-sm text-foreground text-left min-w-0 overflow-hidden"
                      >
                        <MessageSquare className="h-4 w-4 flex-shrink-0 opacity-50" />
                        <span className="truncate">{project.title}</span>
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button className="absolute right-1 top-1/2 -translate-y-1/2 p-2 md:p-1 rounded opacity-100 md:opacity-0 group-hover:opacity-100 hover:bg-accent transition-opacity">
                            <MoreHorizontal className="h-4 w-4 text-muted-foreground" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-40">
                          <DropdownMenuItem
                            onClick={() => {
                              setRenamingProject({ id: project.id, title: project.title });
                              setRenameValue(project.title);
                            }}
                          >
                            <Pencil className="h-4 w-4 mr-2" />
                            {t('common.rename')}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => handleDeleteProject(project.id)}
                            className="text-red-600 focus:text-red-600"
                          >
                            <Trash2 className="h-4 w-4 mr-2" />
                            {t('common.delete')}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  ))}
                  {projects.length > 8 && !showAllProjects && (
                    <button
                      onClick={() => setShowAllProjects(true)}
                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground hover:bg-accent rounded-md"
                    >
                      <span>{t('common.showMore')}</span>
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
        <div className="p-3 border-t border-border">
          <Button
            variant="outline"
            size="sm"
            className="w-full"
            onClick={() => setLoginModalOpen(true)}
          >
            {t('common.signIn')}
          </Button>
        </div>
      )}
    </>
  );

  return (
    <div className="bg-app-shell flex h-screen bg-background">
      {/* 移动端侧边栏 Sheet */}
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetContent side="left" className="w-64 p-0 flex flex-col" showCloseButton={false}>
          {sidebarContent}
        </SheetContent>
      </Sheet>

      {/* 桌面端侧边栏 */}
      <aside className="hidden md:flex w-56 border-r border-border flex-col bg-muted">
        {sidebarContent}
      </aside>

      {/* 主内容区 */}
      <main className="flex-1 flex flex-col">
        {/* 顶部导航 */}
        <header className="h-12 border-b border-border/70 bg-background/85 backdrop-blur-md flex items-center px-3 md:px-4 gap-3">
          {/* 汉堡菜单按钮 - 仅移动端显示 */}
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden h-11 w-11 flex-shrink-0"
            onClick={() => setMobileMenuOpen(true)}
          >
            <Menu className="h-5 w-5" />
          </Button>
          <div className="flex-1" />
          <div className="flex items-center gap-2 md:gap-3">
            <ThemeToggle />
            <LanguageSwitcher />
            <CreditsDisplay balance={balance} isSignedIn={!!isSignedIn} />
            {isSignedIn && (
              <>
                <div className="hidden md:block">
                  <OrganizationSwitcher
                    appearance={{
                      elements: {
                        rootBox: '',
                        organizationSwitcherTrigger: 'px-3 py-1.5 rounded-md border border-border hover:bg-accent',
                      },
                    }}
                    hidePersonal={false}
                    afterCreateOrganizationUrl="/"
                    afterSelectOrganizationUrl="/"
                  />
                </div>
                <UserMenu />
              </>
            )}
          </div>
        </header>

        {/* 内容区 - 可滚动 */}
        <div className="flex-1 overflow-y-auto">
          {/* 居中的输入框 */}
          <div className="flex flex-col items-center justify-center px-3 md:px-4 pt-14 pb-8 md:py-16 min-h-[40vh] md:min-h-[60vh]">
            <div className="w-full max-w-2xl">
              <div className="text-center mb-6 md:mb-8">
                <div className="flex justify-center items-end mb-4">
                  <div className="relative">
                    {/* 气泡对话框 */}
                    {mimoSpeech?.id === currentMimo && (
                      <div className="absolute -top-12 left-1/2 -translate-x-1/2 z-50 bg-popover border border-border rounded-lg px-3 py-1.5 shadow-md whitespace-nowrap text-sm text-foreground animate-in fade-in zoom-in-95 duration-200">
                        {mimoSpeech.text}
                        <div className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-2 h-2 bg-popover border-r border-b border-border rotate-45" />
                      </div>
                    )}
                    <button
                      onClick={() => handleMimoClick(currentMimo)}
                      className="focus:outline-none transition-transform duration-200 origin-bottom"
                      style={{
                        transform: mimoSquished[currentMimo] ? 'scaleY(0.7) scaleX(1.15)' : 'scaleY(1) scaleX(1)',
                      }}
                    >
                      <Image
                        src={MIMO_SRCS[currentMimo]}
                        alt={`Mimo ${currentMimo}`}
                        width={80}
                        height={80}
                        className="h-16 md:h-20 w-auto select-none"
                        draggable={false}
                      />
                    </button>
                  </div>
                </div>
                <h1 className="text-2xl md:text-3xl font-semibold text-foreground mb-2 font-title">
                {t('home.title')}
                </h1>
                <div className="h-7 md:h-8 overflow-hidden relative">
                  {/* 退出的文本 */}
                  {prevIdea && (
                    <button
                      key={`exit-${prevIdea}`}
                      onClick={() => handleIdeaClick(prevIdea)}
                      className="absolute inset-0 text-base md:text-lg text-muted-foreground cursor-pointer animate-out fade-out slide-out-to-top-2 duration-500 fill-mode-forwards pointer-events-none"
                    >
                      {prevIdea}
                    </button>
                  )}
                  {/* 进入的文本 */}
                  <button
                    key={`enter-${currentIdea}`}
                    onClick={() => handleIdeaClick(currentIdea)}
                    className="text-base md:text-lg text-muted-foreground hover:text-foreground transition-colors cursor-pointer animate-in fade-in slide-in-from-bottom-2 duration-500"
                  >
                    {currentIdea}
                  </button>
                </div>
              </div>

              <form onSubmit={handleSubmit}>
                {/* Rate limit error message */}
                {rateLimitError && (
                  <div className="mb-3 text-sm text-amber-600 bg-amber-50 border border-amber-200 dark:bg-amber-950/50 dark:border-amber-800 dark:text-amber-400 rounded-lg px-3 py-2">
                    {rateLimitError}
                  </div>
                )}
                <div className="relative rounded-xl border border-border/75 bg-background/88 backdrop-blur-md focus-within:border-ring focus-within:ring-1 focus-within:ring-ring/45">
                  <Textarea
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value);
                      // Clear error when user starts typing
                      if (rateLimitError) setRateLimitError(null);
                    }}
                    placeholder={t('home.inputPlaceholder')}
                    className="min-h-[100px] bg-transparent md:min-h-[120px] resize-none border-0 shadow-none focus-visible:ring-0 text-base rounded-xl pr-4 pb-14"
                    disabled={isCreating}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSubmit(e);
                      }
                    }}
                  />
                  <div className="absolute bottom-3 right-3 flex items-center gap-2">
                     <ExecutionModeSelectorButton
                       value={executionMode}
                       onChange={(mode) => {
                         setExecutionMode(mode);
                         localStorage.setItem(EXECUTION_MODE_KEY, mode);
                       }}
                       disabled={isCreating}
                     />
                     <ModelSelectorButton
                       selectedModel={selectedModel}
                       selectedEngine={selectedEngine}
                       showEngineOptions={isSignedIn}
                       onModelChange={(model) => {
                         setSelectedModel(model);
                         localStorage.setItem(MODEL_SELECTED_KEY, model);
                       }}
                       onEngineChange={(engine) => {
                         const nextEngine = parseStoredEngine(engine);
                         setSelectedEngine(nextEngine);
                         localStorage.setItem(ENGINE_SELECTED_KEY, nextEngine);
                         if (rateLimitError) {
                           setRateLimitError(null);
                         }
                       }}
                        disabled={isCreating}
                      />
                    <Button
                      type="submit"
                      size="sm"
                      disabled={!description.trim() || isCreating}
                      className="rounded-lg h-9 px-4"
                    >
                      {isCreating ? (
                        <Loader className="h-4 w-4" />
                      ) : (
                        t('common.create')
                      )}
                    </Button>
                  </div>
                </div>
              </form>
            </div>
          </div>

          {/* New Games Section */}
          {(publishedGames.length > 0 || isLoadingGames) && (
            <div className="border-t border-border px-3 md:px-4 py-6 md:py-8">
              <div className="max-w-5xl mx-auto">
                <div className="flex items-center gap-2 mb-4 md:mb-6">
                  <Gamepad2 className="h-5 w-5 text-muted-foreground" />
                  <h2 className="text-base md:text-lg font-semibold text-foreground font-title">{t('common.newGames')}</h2>
                  <Dialog>
                    <DialogTrigger asChild>
                      <button className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors ml-2">
                        <HelpCircle className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">{t('home.templateHint')}</span>
                      </button>
                    </DialogTrigger>
                    <DialogContent className="sm:max-w-md">
                      <DialogHeader>
                        <DialogTitle>{t('home.templateDialog.title')}</DialogTitle>
                        <DialogDescription className="pt-2">
                          {t('home.templateDialog.description')}
                        </DialogDescription>
                      </DialogHeader>
                      <div className="flex items-center gap-2 p-3 bg-muted rounded-lg mt-2">
                        <GitFork className="h-5 w-5 text-muted-foreground flex-shrink-0" />
                        <p className="text-sm text-muted-foreground">
                          {t('home.templateDialog.hint')}
                        </p>
                      </div>
                    </DialogContent>
                  </Dialog>
                </div>

                {isLoadingGames && publishedGames.length === 0 ? (
                  <div className="flex justify-center py-8">
                    <MimoLoader />
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 md:gap-4">
                    {publishedGames.map((game) => (
                      <div
                        key={game.id}
                        className="group relative text-left p-3 md:p-4 rounded-xl border border-border hover:border-border/80 hover:shadow-md transition-all bg-background cursor-pointer"
                        onClick={() => router.push(`/play/${game.id}`)}
                      >
                        <div className="aspect-video bg-gradient-to-br from-muted to-muted/80 rounded-lg mb-2 md:mb-3 flex items-center justify-center overflow-hidden relative">
                          {game.coverUrl ? (
                            <Image
                              src={game.coverUrl}
                              alt={game.title}
                              width={320}
                              height={180}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Gamepad2 className="h-8 w-8 text-muted-foreground group-hover:text-foreground transition-colors" />
                          )}
                          {/* Remix 按钮 - hover 时显示 */}
                          {(game.allowRemix !== false) && (
                            <Button
                              variant="secondary"
                              size="sm"
                              className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity h-8 px-2 bg-background/90 hover:bg-background shadow-sm"
                              onClick={(e) => handleRemix(game.id, e)}
                              disabled={remixingGameId === game.id}
                            >
                              {remixingGameId === game.id ? (
                                <Loader className="h-4 w-4" />
                              ) : (
                                <>
                                  <GitFork className="h-4 w-4 mr-1" />
                                  Remix
                                </>
                              )}
                            </Button>
                          )}
                        </div>
                        <h3 className="font-medium text-foreground truncate font-title text-sm md:text-base">
                          {game.title}
                        </h3>
                        <p className="text-xs text-muted-foreground mt-1">
                          {new Date(game.publishedAt).toLocaleDateString()}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {/* Infinite scroll sentinel */}
                <div ref={loadMoreRef} className="h-1" />
                {isLoadingMoreGames && (
                  <div className="flex justify-center py-6">
                    <Loader className="h-5 w-5" />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      {/* 重命名 Dialog */}
      <Dialog open={!!renamingProject} onOpenChange={(open) => !open && setRenamingProject(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('common.rename')}</DialogTitle>
            <DialogDescription>{t('common.renameDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <input
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              placeholder={t('common.projectName')}
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleRenameProject();
                }
              }}
            />
            <div className="flex gap-2 justify-end">
              <Button variant="outline" size="sm" onClick={() => setRenamingProject(null)}>
                {t('common.cancel')}
              </Button>
              <Button size="sm" onClick={handleRenameProject} disabled={!renameValue.trim()}>
                {t('common.confirm')}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 登录 Modal */}
      <LoginModal open={loginModalOpen} onOpenChange={setLoginModalOpen} />
    </div>
  );
}
