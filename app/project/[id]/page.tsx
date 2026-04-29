'use client';

import { useEffect, useState, useCallback, use, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useUser, useAuth, OrganizationSwitcher } from '@clerk/nextjs';
import { UserMenu } from '@/components/user-menu';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { ChatWindow } from '@/components/ChatWindow';
import type { CodexAcceptedTurnHandle } from '@/components/ChatWindow';
import { GamePreview } from '@/components/GamePreview';
import { Loader } from '@/components/ai-elements/loader';
import { MimoLoader } from '@/components/ai-elements/mimo-loader';
import { CreditsDisplay } from '@/components/CreditsDisplay';
import { ThemeToggle } from '@/components/ThemeToggle';
import { cn } from '@/lib/utils';
import { PanelRightClose, Maximize2, X, PanelRight, PanelLeft, Menu, GitFork, GripVertical, ScrollText, Image as ImageIcon, MessageSquare, GitBranch, Eye, Code2 } from 'lucide-react';
import {
  Sheet,
  SheetContent,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { getStoredToken, getStoredBalance, fetchAndStorePlayerToken, normalizePlaykitUrl } from '@/lib/playkit/auth';
import { buildLocalStorageSyncScript, buildLocalStorageRestoreScript } from '@/lib/game-save/injection';
import { buildIDBRestoreScript, buildIDBSyncScript } from '@/lib/game-save/idb-injection';
import { useGameSaveSync } from '@/lib/game-save/use-game-save-sync';
import { isCodexTurnApplyPayload } from '@/lib/chat-engine-contract';
import { resolveDurableProjectVersion } from '@/lib/storage/versioning';
import { PublishPopover } from '@/components/PublishPopover';
import { ModelSelectorButton } from '@/components/ModelSelectorButton';
import { ExecutionModeSelectorButton, type ExecutionMode } from '@/components/ExecutionModeSelectorButton';
import { DEFAULT_MODEL, type ModelId, type AnyModelId, isModelFree, isOfficialModelId } from '@/lib/models/config';
import { AnimatePresence, motion } from 'motion/react';
import { ProjectIconRail, type TabId } from '@/components/project/ProjectIconRail';
import { ProjectsPanel } from '@/components/project/ProjectsPanel';
import { PromptsPanel } from '@/components/project/PromptsPanel';
import { AssetsPanel } from '@/components/project/AssetsPanel';
import { VersionsPanel } from '@/components/project/VersionsPanel';
import { CodeEditorPanel } from '@/components/project/CodeEditorPanel';

interface Project {
  id: string;
  title: string;
  isTitleGenerated?: boolean;
  currentVersion: number;
  publishedVersion?: number | null;
  playkitGameId: string;
  selectedModel?: string;
  isPublished?: boolean;
  isPublicListed?: boolean;
  publishedAt?: string;
  viewCount?: number;
  playCount?: number;
  coverUrl?: string | null;
  allowRemix?: boolean;
  conventionVer?: number;
}

interface ToolCall {
  id: string;
  toolName: string;
  input: Record<string, unknown>;
  output?: unknown;
}

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  versionCreated?: number;
  versionBefore?: number;
  toolCalls?: ToolCall[];
}

interface TscDiagnostic {
  file: string;
  line: number;
  column: number;
  message: string;
  severity: 'error' | 'warning';
  code: number;
}

interface GameFiles {
  html?: string;
  css?: string;
  js?: string;
    // React files (preview runtime still accepts .js entry points)
  'App.js'?: string;
  // TypeScript React files
  'App.tsx'?: string;
    // Package.json for preview runtime dependencies
  'package.json'?: string;
  [key: string]: string | undefined;
}

interface SidebarProject {
  id: string;
  title: string;
}

interface CodexApplyState {
  level: 'info' | 'success' | 'error';
  message: string;
}

interface ProjectCodexPreviewSession {
  sessionId: string;
  sessionStatus: 'provisioning' | 'ready' | 'busy' | 'checkpointing' | 'failed' | 'terminated';
  baseVersion: number;
  workspaceVersion: number;
  hasBuildTurn?: boolean;
  latestTurn: {
    id: string;
    state: CodexAcceptedTurnHandle['state'];
  } | null;
}

interface ProjectRoutePayload {
  project: Project;
  messages?: Message[];
  codexPreviewSession?: ProjectCodexPreviewSession | null;
}

interface CodexRuntimeDisplay {
  displayName?: string;
  agentRunner?: string;
  sandboxProvider?: string;
}

interface LoadProjectOptions {
  refreshFiles?: boolean;
  preserveCodexPreview?: boolean;
  syncPrewarmVersion?: boolean;
}

export default function ProjectEditorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();
  const searchParams = useSearchParams();
  const chatEngine = searchParams.get('engine') === 'codex' ? 'codex' : 'legacy';
  const t = useTranslations();
  const { isSignedIn, isLoaded } = useUser();
  const { getToken } = useAuth();

  const EXECUTION_MODE_KEY = 'mimo_execution_mode';
  const EXECUTION_MODE_VALUES = ['build', 'plan'] as const;
  const parseStoredExecutionMode = (value: string | null): ExecutionMode => (
    EXECUTION_MODE_VALUES.includes(value as ExecutionMode) ? (value as ExecutionMode) : 'build'
  );

  const [project, setProject] = useState<Project | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [gameFiles, setGameFiles] = useState<GameFiles>({});
  const [isLoadingProject, setIsLoadingProject] = useState(true);
  const [isUpdatingPreview, setIsUpdatingPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [sidebarProjects, setSidebarProjects] = useState<SidebarProject[]>([]);
  const [initialPrompt, setInitialPrompt] = useState<string | null>(null);
  const [isMakingCover, setIsMakingCover] = useState(false);
  const [isForking, setIsForking] = useState(false);
  const [forkPopoverOpen, setForkPopoverOpen] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [selectedModel, setSelectedModel] = useState<AnyModelId>(DEFAULT_MODEL);
  const [executionMode, setExecutionMode] = useState<ExecutionMode>('build');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'chat' | 'prompts' | 'assets' | 'versions' | 'preview'>('chat');
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean | null>(null);
  const [previewingVersion, setPreviewingVersion] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('chat');
  const [projectsDrawerOpen, setProjectsDrawerOpen] = useState(false);
  const [mobileCodeOpen, setMobileCodeOpen] = useState(false);
  const [codeTabMounted, setCodeTabMounted] = useState(false);
  const [renamingProject, setRenamingProject] = useState<{ id: string; title: string } | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const hasFetchedBalanceRef = useRef(false);
  const [tokenReady, setTokenReady] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  // 预览控制台错误
  // TypeScript type check diagnostics
  const [tscDiagnostics, setTscDiagnostics] = useState<TscDiagnostic[]>([]);
  const [isTscChecking, setIsTscChecking] = useState(false);
  // 外部注入消息（如整理提示词）
  const [externalMessage, setExternalMessage] = useState<string | null>(null);
  // 预览面板宽度（百分比，0-100）
  const [previewWidth, setPreviewWidth] = useState(50);
  // 是否隐藏聊天窗口（当预览拖到很大时）
  const [chatCollapsed, setChatCollapsed] = useState(false);
  // 是否正在拖动调整大小
  const [isResizing, setIsResizing] = useState(false);
  const resizeContainerRef = useRef<HTMLDivElement>(null);
  const [activeCodexTurn, setActiveCodexTurn] = useState<CodexAcceptedTurnHandle | null>(null);
  const [previewSessionId, setPreviewSessionId] = useState<string | null>(null);
  const [codexBaseVersion, setCodexBaseVersion] = useState<number | null>(null);
  const [codexLivePreviewRevision, setCodexLivePreviewRevision] = useState<string | null>(null);
  const [codexPrewarmVersion, setCodexPrewarmVersion] = useState<number | null>(null);
  const [codexHasBuild, setCodexHasBuild] = useState(false);
  const [isApplyingCodexTurn, setIsApplyingCodexTurn] = useState(false);
  const [codexApplyState, setCodexApplyState] = useState<CodexApplyState | null>(null);
  const [codexRuntimeDisplay, setCodexRuntimeDisplay] = useState<CodexRuntimeDisplay | null>(null);
  const loadProjectSeqRef = useRef(0);
  const isApplyingCodexTurnRef = useRef(false);
  const hasInitializedExecutionModeRef = useRef(false);
  const codexPrewarmKeyRef = useRef<string | null>(null);

  function requestProjectPreviewCleanup(projectId: string) {
    const url = `/api/projects/${projectId}/codex/previews/cleanup`;
    try {
      if (navigator.sendBeacon) {
        const sent = navigator.sendBeacon(url, new Blob([], { type: 'application/json' }));
        if (sent) {
          return;
        }
      }
    } catch {
      // Fall through to keepalive fetch.
    }

    void fetch(url, {
      method: 'POST',
      keepalive: true,
    }).catch(() => {
      // Best effort only: route changes must not wait on preview cleanup.
    });
  }

  useEffect(() => {
    if (chatEngine !== 'codex') {
      return;
    }

    return () => {
      requestProjectPreviewCleanup(id);
    };
  }, [chatEngine, id]);

  useEffect(() => {
    isApplyingCodexTurnRef.current = isApplyingCodexTurn;
  }, [isApplyingCodexTurn]);

  useEffect(() => {
    if (hasInitializedExecutionModeRef.current) {
      return;
    }
    hasInitializedExecutionModeRef.current = true;

    const modeParam = searchParams.get('mode');
    const resolved = modeParam === 'plan' || modeParam === 'build'
      ? modeParam
      : parseStoredExecutionMode(localStorage.getItem(EXECUTION_MODE_KEY));

    setExecutionMode(resolved);
    localStorage.setItem(EXECUTION_MODE_KEY, resolved);
  }, [searchParams]);

  // 检查是否有文件
  useEffect(() => {
    if (!isSignedIn) {
      return;
    }

    let cancelled = false;
    void fetch('/api/user/model-config', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Failed to load Codex runtime (${response.status})`);
        }
        return response.json() as Promise<{ codexRuntime?: CodexRuntimeDisplay }>;
      })
      .then((data) => {
        if (!cancelled) {
          setCodexRuntimeDisplay(data.codexRuntime ?? null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCodexRuntimeDisplay(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isSignedIn]);

  const hasFiles = !!(gameFiles.html || gameFiles.css || gameFiles.js || gameFiles['App.js'] || gameFiles['App.tsx']);
  // Codex plan-only sessions should not mount the preview pane at all; a build turn
  // must have happened (this session or a prior apply) before we ever show preview.
  const codexPreviewEligible = chatEngine !== 'codex' || codexHasBuild;
  const shouldRenderMobilePreview = isDesktopViewport === false && mobileTab === 'preview' && !isFullscreen && codexPreviewEligible;
  const shouldRenderDesktopPreview = isDesktopViewport === true && showPreview && hasFiles && !isStreaming && !isFullscreen && codexPreviewEligible;
  const effectiveModelForChat = chatEngine === 'codex' ? DEFAULT_MODEL : selectedModel;
  const codexEngineLabel = codexRuntimeDisplay?.displayName?.trim() || 'Codex';
  const sharedPreviewProps = {
    isUpdating: isUpdatingPreview,
    sessionId: previewSessionId,
    previewVersion: previewingVersion,
    previewRevision: previewingVersion === null ? codexLivePreviewRevision : null,
    projectTitle: project?.title,
    showReturnToLive: previewingVersion !== null,
    onReturnToLive: handleExitPreview,
    tscDiagnostics,
  };

  const handleChatEngineChange = useCallback((nextEngine: 'legacy' | 'codex') => {
    const params = new URLSearchParams(searchParams.toString());
    if (nextEngine === 'codex') {
      params.set('engine', 'codex');
    } else {
      params.delete('engine');
    }

    const query = params.toString();
    router.replace(query ? `/project/${id}?${query}` : `/project/${id}`, { scroll: false });
    setActiveCodexTurn(null);
    setCodexApplyState(null);
  }, [id, router, searchParams]);

  const handleCodexTurnAccepted = useCallback((turn: CodexAcceptedTurnHandle) => {
    if (executionMode === 'build') {
      setPreviewingVersion(null);
      setPreviewSessionId(turn.sessionId);
      setCodexBaseVersion(turn.baseVersion ?? codexBaseVersion);
      setCodexLivePreviewRevision(`${turn.sessionId}:${turn.turnId}`);
      setCodexHasBuild(true);
      setActiveCodexTurn(turn);
      setCodexApplyState({
        level: 'info',
        message: `${codexEngineLabel} turn accepted. Apply commits durable project changes only when a promotable checkpoint exists.`,
      });
    } else {
      setActiveCodexTurn(null);
      setCodexApplyState({
        level: 'info',
        message: `Plan mode: ${codexEngineLabel} is running in a chat-only, read-only sandbox. Apply is disabled.`,
      });
    }
  }, [codexBaseVersion, codexEngineLabel, executionMode]);

  // 游戏存档同步：监听 iframe postMessage，存储到宿主 localStorage
  const { getSavedData, getIDBSavedData } = useGameSaveSync({ id, enabled: hasFiles });

  // 加载侧边栏项目
  const loadSidebarProjects = useCallback(async () => {
    try {
      const res = await fetch('/api/projects');
      const data = await res.json();
      setSidebarProjects(data.projects?.slice(0, 10) || []);
    } catch (err) {
      console.error('Failed to load sidebar projects:', err);
    }
  }, []);

  // 删除项目
  async function handleDeleteProject(projectId: string) {
    // Optimistic update
    setSidebarProjects((prev) => prev.filter((p) => p.id !== projectId));

    try {
      await fetch(`/api/projects/${projectId}`, { method: 'DELETE' });
      // If we deleted the current project, redirect to home
      if (projectId === id) {
        router.push('/');
      }
    } catch (err) {
      console.error('Failed to delete project:', err);
      loadSidebarProjects();
    }
  }

  // 重命名项目
  async function handleRenameProject() {
    if (!renamingProject || !renameValue.trim()) return;

    const newTitle = renameValue.trim();
    // Optimistic update
    setSidebarProjects((prev) =>
      prev.map((p) => (p.id === renamingProject.id ? { ...p, title: newTitle } : p))
    );
    // Also update current project title if it's the one being renamed
    if (renamingProject.id === id && project) {
      setProject({ ...project, title: newTitle });
    }
    setRenamingProject(null);

    try {
      await fetch(`/api/projects/${renamingProject.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: newTitle }),
      });
    } catch (err) {
      console.error('Failed to rename project:', err);
      loadSidebarProjects();
    }
  }

  // 加载项目数据
  const loadProject = useCallback(async (options: LoadProjectOptions = {}) => {
    const {
      refreshFiles = true,
      preserveCodexPreview = false,
      syncPrewarmVersion = true,
    } = options;
    const requestSeq = (loadProjectSeqRef.current += 1);
    try {
      const res = await fetch(`/api/projects/${id}`);
      if (requestSeq !== loadProjectSeqRef.current) {
        return;
      }
      if (!res.ok) {
        if (requestSeq !== loadProjectSeqRef.current) {
          return;
        }
        if (res.status === 404) {
          setError(t('project.notFound'));
        } else if (res.status === 401 || res.status === 403) {
          setError(t('project.noAccess'));
        } else {
          setError(t('project.loadFailed'));
        }
        return;
      }

      const data = await res.json() as ProjectRoutePayload;
      if (requestSeq !== loadProjectSeqRef.current) {
        return;
      }
      setProject(data.project);
      setMessages(data.messages || []);
      if (syncPrewarmVersion) {
        setCodexPrewarmVersion(data.project.currentVersion);
      }

      const restoredCodexSession = data.codexPreviewSession ?? null;
      const isApplying = isApplyingCodexTurnRef.current;

      if (!preserveCodexPreview) {
        if (restoredCodexSession?.sessionId) {
          setPreviewSessionId(restoredCodexSession.sessionId);
          setCodexBaseVersion(restoredCodexSession.baseVersion);
          if (restoredCodexSession.latestTurn?.id) {
            setCodexLivePreviewRevision(`${restoredCodexSession.sessionId}:${restoredCodexSession.latestTurn.id}`);
          }
          if (restoredCodexSession.hasBuildTurn) {
            setCodexHasBuild(true);
          }
        } else if (!isApplying) {
          setPreviewSessionId(null);
          setCodexBaseVersion(null);
          setCodexLivePreviewRevision(null);
          setCodexHasBuild(false);
        }

        if (restoredCodexSession?.latestTurn) {
          setActiveCodexTurn({
            sessionId: restoredCodexSession.sessionId,
            turnId: restoredCodexSession.latestTurn.id,
            state: restoredCodexSession.latestTurn.state,
          });
        } else if (!isApplying) {
          setActiveCodexTurn(null);
        }
      }

      // Sync selected model from project
      if (data.project.selectedModel) {
        setSelectedModel(data.project.selectedModel as AnyModelId);
      }

      // 同步标题生成状态
      if (data.project.isTitleGenerated) {
        hasTitleGeneratedRef.current = true;
      }

      // 加载游戏文件
      if (refreshFiles && data.project.currentVersion > 0) {
        await loadGameFiles(data.project.id, resolveDurableProjectVersion({
          currentVersion: data.project.currentVersion,
        }));
      }
    } catch (err) {
      if (requestSeq !== loadProjectSeqRef.current) {
        return;
      }
      console.error('Failed to load project:', err);
      setError(t('project.loadFailed'));
    } finally {
      if (requestSeq === loadProjectSeqRef.current) {
        setIsLoadingProject(false);
      }
    }
  }, [id]);

  const projectIdForCodexPrewarm = project?.id ?? null;
  const projectCurrentVersionForCodexPrewarm = project?.currentVersion ?? null;

  useEffect(() => {
    if (chatEngine !== 'codex' || !projectIdForCodexPrewarm || projectCurrentVersionForCodexPrewarm == null) {
      return;
    }

    const prewarmVersion = codexPrewarmVersion ?? projectCurrentVersionForCodexPrewarm;
    const prewarmKey = `${projectIdForCodexPrewarm}:${prewarmVersion}:${executionMode}`;
    if (codexPrewarmKeyRef.current === prewarmKey) {
      return;
    }
    codexPrewarmKeyRef.current = prewarmKey;

    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/chat/codex/sessions/prewarm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId: projectIdForCodexPrewarm,
            codexSessionId: previewSessionId,
            executionMode,
          }),
          signal: controller.signal,
        });

        if (!response.ok) {
          console.warn('[ProjectPage] Codex prewarm failed', { status: response.status });
          return;
        }

        const data = await response.json() as {
          session?: {
            id?: string;
            status?: ProjectCodexPreviewSession['sessionStatus'];
          };
        };

        if (data.session?.id) {
          setPreviewSessionId(data.session.id);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        console.warn('[ProjectPage] Codex prewarm request failed', err);
      }
    })();

    return () => controller.abort();
  }, [chatEngine, codexPrewarmVersion, executionMode, previewSessionId, projectCurrentVersionForCodexPrewarm, projectIdForCodexPrewarm]);

  const handleApplyCodexTurn = useCallback(async () => {
    if (!activeCodexTurn || isApplyingCodexTurn) return;

    setIsApplyingCodexTurn(true);
    setCodexApplyState(null);

    try {
      const res = await fetch(
        `/api/chat/codex/sessions/${activeCodexTurn.sessionId}/turns/${activeCodexTurn.turnId}/apply`,
        { method: 'POST' },
      );
      const data = await res.json().catch(() => null) as {
        apply?: {
          outcome?: string;
          reason?: string;
          targetProjectVersion?: number | null;
          durableProjectVersionAfter?: number | null;
        };
        // Server returns { error: { code, message, ... } } on 409 and may return
        // a plain string on other non-OK responses. Accept both shapes.
        error?: string | { code?: string; message?: string; [key: string]: unknown };
      } | null;

      if (!res.ok) {
        const errField = data?.error;
        const message = typeof errField === 'string'
          ? errField
          : errField?.message ?? `Failed to apply Codex checkpoint (${res.status})`;
        throw new Error(message);
      }

      if (!isCodexTurnApplyPayload(data)) {
        throw new Error('Unexpected Codex apply response');
      }

      const reason = data?.apply?.reason ?? 'Codex checkpoint recorded.';
      const outcome = data?.apply?.outcome ?? 'no-op';
      const appliedVersion = typeof data.apply?.durableProjectVersionAfter === 'number'
        ? data.apply.durableProjectVersionAfter
        : (typeof data.apply?.targetProjectVersion === 'number' ? data.apply.targetProjectVersion : null);
      setCodexApplyState({
        level: outcome === 'applied' ? 'success' : 'info',
        message: reason,
      });

      if (outcome === 'applied') {
        if (appliedVersion !== null) {
          setProject((current) => current ? { ...current, currentVersion: appliedVersion } : current);
          setCodexBaseVersion(appliedVersion);
          setMessages((current) => current.map((message) => (
            message.id === `codex-turn-${activeCodexTurn.turnId}`
              ? { ...message, versionCreated: appliedVersion }
              : message
          )));
        }
        setActiveCodexTurn(null);
      }

      await loadProject({
        refreshFiles: false,
        preserveCodexPreview: true,
        syncPrewarmVersion: false,
      });
      loadSidebarProjects();
    } catch (err) {
      setCodexApplyState({
        level: 'error',
        message: err instanceof Error ? err.message : 'Failed to apply Codex checkpoint',
      });
    } finally {
      setIsApplyingCodexTurn(false);
    }
  }, [activeCodexTurn, isApplyingCodexTurn, loadProject, loadSidebarProjects]);

  // 加载游戏文件
  async function loadGameFiles(projectId: string, version: number) {
    setIsUpdatingPreview(true);
    try {
      // 通过 API 获取文件 URL
      const res = await fetch(`/api/projects/${projectId}/files?version=${version}`);
      if (!res.ok) {
        console.error('Failed to fetch file list:', res.status);
        return;
      }

      const data = await res.json();
      const fileMap = data.files as Record<string, string>;

      // 构建资源路径到 URL 的映射（用于替换代码中的相对路径）
      const assetUrlMap: Record<string, string> = {};
      // 代码文件列表（排除这些文件，其他都是资源）
      const codeFiles = ['index.html', 'style.css', 'styles.css', 'script.js', 'App.js', 'App.tsx', 'package.json'];
      for (const [path, url] of Object.entries(fileMap)) {
        // 排除主要代码文件和 JS/TS 组件文件，其他都是资源
        if (!codeFiles.includes(path) && !path.endsWith('.js') && !path.endsWith('.ts') && !path.endsWith('.tsx')) {
          assetUrlMap[path] = url;
        }
      }

      // 替换代码中的资源路径为实际 URL，并规范化 PlayKit URL
      function replaceAssetPaths(content: string): string {
        let result = content;
        for (const [path, url] of Object.entries(assetUrlMap)) {
          // 替换各种引用格式：src="path", url("path"), url('path'), "path", 'path'
          const escapedPath = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          // 匹配 src="path" 或 src='path'
          result = result.replace(new RegExp(`(src=["'])${escapedPath}(["'])`, 'g'), `$1${url}$2`);
          // 匹配 url("path") 或 url('path') 或 url(path)
          result = result.replace(new RegExp(`url\\(["']?${escapedPath}["']?\\)`, 'g'), `url("${url}")`);
          // 匹配 JS 中的字符串 "path" 或 'path'（用于动态加载）
          result = result.replace(new RegExp(`(["'])${escapedPath}\\1`, 'g'), `$1${url}$1`);
        }
        // 根据环境规范化 PlayKit API URL
        return normalizePlaykitUrl(result);
      }

      const files: GameFiles = {};

      // 并行获取文件内容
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

      // Load React files
      if (fileMap['App.js']) {
        fetchPromises.push(
          fetch(fileMap['App.js'])
            .then(r => r.ok ? r.text() : null)
            .then(content => { if (content) files['App.js'] = replaceAssetPaths(content); })
        );
      }
      // Load TypeScript React files
      if (fileMap['App.tsx']) {
        fetchPromises.push(
          fetch(fileMap['App.tsx'])
            .then(r => r.ok ? r.text() : null)
            .then(content => { if (content) files['App.tsx'] = replaceAssetPaths(content); })
        );
      }
      // Load package.json (for preview runtime dependencies)
      if (fileMap['package.json']) {
        fetchPromises.push(
          fetch(fileMap['package.json'])
            .then(r => r.ok ? r.text() : null)
            .then(content => { if (content) files['package.json'] = content; })
        );
      }
      // Load styles.css for React projects (different from style.css)
      if (fileMap['styles.css']) {
        fetchPromises.push(
          fetch(fileMap['styles.css'])
            .then(r => r.ok ? r.text() : null)
            .then(content => { if (content) files.css = replaceAssetPaths(content); })
        );
      }
      // Load other JS files (components, hooks, utils, etc.)
      for (const [path, url] of Object.entries(fileMap)) {
        if (path.endsWith('.js') && !['script.js', 'App.js'].includes(path)) {
          fetchPromises.push(
            fetch(url)
              .then(r => r.ok ? r.text() : null)
              .then(content => { if (content) files[path] = replaceAssetPaths(content); })
          );
        }
      }
      // Load .ts/.tsx files (TypeScript components, hooks, etc.)
      for (const [path, url] of Object.entries(fileMap)) {
        if ((path.endsWith('.ts') || path.endsWith('.tsx')) && path !== 'App.tsx') {
          fetchPromises.push(
            fetch(url)
              .then(r => r.ok ? r.text() : null)
              .then(content => { if (content) files[path] = replaceAssetPaths(content); })
          );
        }
      }

      await Promise.all(fetchPromises);

      // Debug: 打印加载的文件
      console.log('[loadGameFiles] fileMap from API:', Object.keys(fileMap));
      console.log('[loadGameFiles] files loaded:', Object.keys(files));

      // 注入 shared_token 到预览代码中（iframe 有独立的 localStorage）
      const sharedToken = getStoredToken();
      console.log('[loadGameFiles] sharedToken:', sharedToken ? 'exists' : 'null', 'files.js:', !!files.js, 'files.App.js:', !!files['App.js']);

      const tokenInjection = `// PlayKit Auth Token Injection
if (typeof localStorage !== 'undefined') {
  localStorage.setItem('shared_token', ${JSON.stringify(sharedToken)});
}
`;

      // 注入到普通 JS 游戏
      if (files.js && sharedToken) {
        files.js = tokenInjection + files.js;
        console.log('[loadGameFiles] Token injected to script.js');
      }

      // 注入到 React 游戏
      if (files['App.js'] && sharedToken) {
        files['App.js'] = tokenInjection + files['App.js'];
        console.log('[loadGameFiles] Token injected to App.js');
      }

      // 注入到 TypeScript React 游戏
      if (files['App.tsx'] && sharedToken) {
        files['App.tsx'] = tokenInjection + files['App.tsx'];
        console.log('[loadGameFiles] Token injected to App.tsx');
      }

      if (!files.js && !files['App.js'] && !files['App.tsx']) {
        console.warn('[loadGameFiles] No JS/TS file found for token injection');
      } else if (!sharedToken) {
        console.warn('[loadGameFiles] No token available for injection!');
      }

      // 注入游戏存档恢复 + 同步轮询脚本（localStorage）
      const savedData = getSavedData();
      const restoreScript = buildLocalStorageRestoreScript(savedData);
      const syncScript = buildLocalStorageSyncScript();

      if (files.js) {
        files.js = restoreScript + syncScript + files.js;
      }
      if (files['App.js']) {
        files['App.js'] = restoreScript + syncScript + files['App.js'];
      }
      if (files['App.tsx']) {
        files['App.tsx'] = restoreScript + syncScript + files['App.tsx'];
      }

      // 注入 IndexedDB 恢复 + 同步轮询脚本
      const idbSavedData = await getIDBSavedData();
      const idbRestoreScript = buildIDBRestoreScript(idbSavedData);
      const idbSyncScript = buildIDBSyncScript();

      if (files.js) {
        files.js = idbRestoreScript + idbSyncScript + files.js;
      }
      if (files['App.js']) {
        files['App.js'] = idbRestoreScript + idbSyncScript + files['App.js'];
      }
      if (files['App.tsx']) {
        files['App.tsx'] = idbRestoreScript + idbSyncScript + files['App.tsx'];
      }

      setGameFiles(files);

      // 如果有文件，自动显示预览
      if (files.html || files.css || files.js || files['App.js'] || files['App.tsx']) {
        setShowPreview(true);
      }
    } catch (err) {
      console.error('Failed to load game files:', err);
    } finally {
      setIsUpdatingPreview(false);
    }
  }

  // 处理工具调用
  // 流式期间跳过文件加载：预览在 streaming 时是隐藏的（桌面端 unmount，移动端切到 chat tab），
  // 且 input-available 触发时工具可能尚未执行（版本号未更新），存在竞态条件。
  // 文件会在流结束后通过 onFinish → loadProject 统一加载。
  async function handleToolCall(_toolName: string) {
    // no-op: 文件加载已由 onFinish → loadProject 处理
  }

  // 首次打开 Code tab 后保持挂载（避免切走再回来丢失编辑状态）
  useEffect(() => {
    if (activeTab === 'code' && !codeTabMounted) setCodeTabMounted(true);
  }, [activeTab, codeTabMounted]);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(min-width: 768px)');
    const updateViewport = () => {
      setIsDesktopViewport(mediaQuery.matches);
    };

    updateViewport();

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', updateViewport);
      return () => mediaQuery.removeEventListener('change', updateViewport);
    }

    mediaQuery.addListener(updateViewport);
    return () => mediaQuery.removeListener(updateViewport);
  }, []);

  // 整理提示词：切换到 chat tab 并发送指令
  function handleOrganizePrompts() {
    setActiveTab('chat');
    setMobileTab('chat');
    setExternalMessage(
      '请将项目中所有的 AI 提示词整理到对应的 convention 文件中（prompts/ 目录），确保项目正常运行不会 break。'
    );
  }

  // 处理版本恢复
  async function handleRestore(version: number) {
    if (!project) return;

    try {
      const res = await fetch(`/api/projects/${project.id}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version,
          ...(chatEngine === 'codex' && previewSessionId ? { codexSessionId: previewSessionId } : {}),
        }),
      });

      if (res.ok) {
        const data = await res.json() as {
          mode?: string;
          newVersion?: number;
          restoredFrom?: number;
          currentVersion?: number;
          baseVersion?: number;
          sessionId?: string;
          workspaceVersion?: number;
        };
        console.log('[handleRestore] Restore response:', data);

        if (data.mode === 'pending-base') {
          setActiveCodexTurn(null);
          setCodexBaseVersion(data.baseVersion ?? version);
          setCodexApplyState({
            level: 'info',
            message: `Next Codex build will start from v${data.baseVersion ?? version}. Apply will create the next durable version only after Codex makes changes.`,
          });

          if (previewingVersion !== version) {
            setPreviewingVersion(version);
            await loadGameFiles(id, resolveDurableProjectVersion({
              currentVersion: project.currentVersion,
              requestedVersion: version,
            }));
          }

          await loadProject({
            refreshFiles: false,
            preserveCodexPreview: false,
            syncPrewarmVersion: false,
          });
          return;
        }

        setPreviewingVersion(null);
        // 重新加载项目和文件
        await loadProject();
      } else {
        const error = await res.json();
        console.error('[handleRestore] Failed:', error);
      }
    } catch (err) {
      console.error('[handleRestore] Error:', err);
    }
  }

  // 预览历史版本
  async function handlePreviewVersion(version: number) {
    // Safe-preview rule: the editor preview only loads durable committed project
    // versions (currentVersion or an explicitly selected restore snapshot), never
    // the Codex Box workspace head.
    setPreviewingVersion(version);
    await loadGameFiles(id, resolveDurableProjectVersion({
      currentVersion: project?.currentVersion ?? version,
      requestedVersion: version,
    }));
  }

  // 退出版本预览
  async function handleExitPreview() {
    setPreviewingVersion(null);
    if (project) {
      if (
        chatEngine === 'codex'
        && previewSessionId
        && codexBaseVersion !== null
        && codexBaseVersion !== project.currentVersion
      ) {
        try {
          const res = await fetch(`/api/projects/${project.id}/restore`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              version: project.currentVersion,
              codexSessionId: previewSessionId,
            }),
          });

          if (res.ok) {
            setCodexBaseVersion(project.currentVersion);
            setCodexApplyState(null);
          } else {
            const error = await res.json().catch(() => null);
            console.error('[handleExitPreview] Failed to reset Codex base:', error);
          }
        } catch (err) {
          console.error('[handleExitPreview] Error resetting Codex base:', err);
        }
      }

      loadGameFiles(id, resolveDurableProjectVersion({
        currentVersion: project.currentVersion,
      }));
    }
  }

  // 代码编辑器保存文件后刷新预览
  function handleFileSaved() {
    if (project) {
      loadGameFiles(id, resolveDurableProjectVersion({
        currentVersion: project.currentVersion,
      }));
    }
  }

  // 处理发布状态变化
  function handlePublishChange(
    isPublished: boolean,
    stats?: { viewCount: number; playCount: number; publishedAt?: string; coverUrl?: string; publishedVersion?: number; isPublicListed?: boolean }
  ) {
    if (project) {
      setProject({
        ...project,
        isPublished,
        isPublicListed: stats?.isPublicListed ?? project.isPublicListed,
        publishedAt: stats?.publishedAt || (isPublished ? new Date().toISOString() : undefined),
        viewCount: stats?.viewCount ?? project.viewCount,
        playCount: stats?.playCount ?? project.playCount,
        coverUrl: stats?.coverUrl ?? project.coverUrl,
        publishedVersion: stats?.publishedVersion ?? project.publishedVersion,
      });
    }
  }

  // 标题生成 ref，避免重复生成
  const hasTitleGeneratedRef = useRef(false);

  // 生成标题
  async function generateTitle(userMessage: string) {
    if (hasTitleGeneratedRef.current) return;
    hasTitleGeneratedRef.current = true;

    try {
      console.log('[ProjectPage] Generating title for:', userMessage.slice(0, 50));
      const res = await fetch(`/api/projects/${id}/title`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userMessage }),
      });
      const data = await res.json();
      console.log('[ProjectPage] Title API response:', data);

      if (data.title) {
        // 使用函数式更新，避免闭包问题
        setProject(prev => {
          console.log('[ProjectPage] Updating title:', prev?.title, '->', data.title);
          return prev ? { ...prev, title: data.title, isTitleGenerated: true } : prev;
        });
        // 更新侧边栏
        setSidebarProjects(prev =>
          prev.map(p => p.id === id ? { ...p, title: data.title } : p)
        );
      }
    } catch (err) {
      console.error('[ProjectPage] Failed to generate title:', err);
      hasTitleGeneratedRef.current = false; // 允许重试
    }
  }

  // 处理标题生成（保留旧接口以防万一）
  function handleTitleGenerated(title: string) {
    console.log('[ProjectPage] handleTitleGenerated called with:', title);
    setProject(prev => prev ? { ...prev, title, isTitleGenerated: true } : prev);
    setSidebarProjects(prev =>
      prev.map(p => p.id === id ? { ...p, title } : p)
    );
  }

  // 生成封面
  async function handleMakeCover() {
    if (!project) return;
    setIsMakingCover(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/cover`, {
        method: 'POST',
      });
      if (res.ok) {
        const data = await res.json();
        setProject({ ...project, coverUrl: data.coverUrl });
      }
    } catch (err) {
      console.error('Failed to make cover:', err);
    } finally {
      setIsMakingCover(false);
    }
  }

  // 处理 allowRemix 变化
  function handleAllowRemixChange(allowRemix: boolean) {
    if (project) {
      setProject({ ...project, allowRemix });
    }
  }

  // Fork 项目（复制给自己）
  async function handleFork() {
    if (!project) return;
    setIsForking(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/fork`, {
        method: 'POST',
      });
      if (res.ok) {
        const data = await res.json();
        // 跳转到新项目
        router.push(`/project/${data.project.id}`);
      }
    } catch (err) {
      console.error('Failed to fork project:', err);
    } finally {
      setIsForking(false);
    }
  }

  // 更新选择的模型
  async function handleModelChange(newModel: AnyModelId) {
    if (!project) return;

    // Optimistic update
    setSelectedModel(newModel);
    setProject({ ...project, selectedModel: newModel });

    try {
      const res = await fetch(`/api/projects/${project.id}/model`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ selectedModel: newModel }),
      });
      if (!res.ok) {
        // Revert on error
        setSelectedModel(project.selectedModel as AnyModelId || DEFAULT_MODEL);
        setProject(project);
        console.error('Failed to update model');
      }
    } catch (err) {
      // Revert on error
      setSelectedModel(project.selectedModel as AnyModelId || DEFAULT_MODEL);
      setProject(project);
      console.error('Failed to update model:', err);
    }
  }

  useEffect(() => {
    // 等待 token 准备好后再加载项目，避免竞态条件导致注入旧 token
    if (isLoaded && isSignedIn && tokenReady) {
      loadProject();
      loadSidebarProjects();
    }

    // 获取 URL 中的初始 prompt
    const prompt = searchParams.get('prompt');
    if (prompt) {
      setInitialPrompt(prompt);
      // 清除 URL 中的 prompt 参数，但保留 engine 等其它状态参数。
      const params = new URLSearchParams(searchParams.toString());
      params.delete('prompt');
      const query = params.toString();
      router.replace(query ? `/project/${id}?${query}` : `/project/${id}`, { scroll: false });
    }
  }, [isLoaded, isSignedIn, tokenReady, loadProject, loadSidebarProjects, searchParams, id, router]);

  // 获取 PlayKit token 和 balance（必须在加载项目之前完成）
  useEffect(() => {
    async function initPlayKit() {
      console.log('[initPlayKit] Starting, isSignedIn:', isSignedIn, 'isLoaded:', isLoaded);
      if (!isSignedIn || !isLoaded) return;

      // 如果当前是 codex 模式，跳过 playkit token 获取，直接认为 ready
      if (chatEngine === 'codex') {
        console.log('[initPlayKit] Skipping for codex engine');
        setTokenReady(true);
        return;
      }

      // 检查是否已经有存储的 token
      const existingToken = getStoredToken();
      if (existingToken) {
        console.log('[initPlayKit] Found existing token in localStorage');
        const storedBalance = getStoredBalance();
        if (storedBalance) {
          setBalance(storedBalance);
        }
        setTokenReady(true);
        return;
      }

      // 没有存储的 token，需要获取
      // 使用 ref 防止并发获取（StrictMode 可能触发两次）
      if (hasFetchedBalanceRef.current) {
        console.log('[initPlayKit] Fetch already in progress');
        // 轮询等待 token 存储完成
        const checkToken = setInterval(() => {
          const token = getStoredToken();
          if (token) {
            console.log('[initPlayKit] Token now available');
            clearInterval(checkToken);
            setTokenReady(true);
          }
        }, 100);
        // 最多等待 10 秒
        setTimeout(() => {
          clearInterval(checkToken);
          console.log('[initPlayKit] Timeout waiting for token');
          setTokenReady(true); // 即使没有 token 也允许继续
        }, 10000);
        return;
      }
      hasFetchedBalanceRef.current = true;

      // 获取新的 token 和 balance
      try {
        console.log('[initPlayKit] Fetching new token...');
        const clerkToken = await getToken();
        if (clerkToken) {
          const newBalance = await fetchAndStorePlayerToken(clerkToken);
          console.log('[initPlayKit] Token stored, balance:', newBalance);
          if (newBalance) {
            setBalance(newBalance);
          }
        }
      } catch (err) {
        console.error('[PlayKit] Failed to fetch token:', err);
      } finally {
        console.log('[initPlayKit] Setting tokenReady to true');
        setTokenReady(true);
      }
    }
    initPlayKit();
  }, [isSignedIn, isLoaded, getToken, chatEngine]);

  // Fetch cooldown state for free models (applies regardless of balance)
  const fetchCooldownState = useCallback(async () => {
    try {
      const res = await fetch('/api/rate-limit');
      if (res.ok) {
        const data = await res.json();
        setCooldownSeconds(data.remainingSeconds || 0);
      }
    } catch (err) {
      console.error('[fetchCooldownState] Failed:', err);
    }
  }, []);

  // Fetch cooldown when using free model
  useEffect(() => {
    if (chatEngine === 'legacy' && isOfficialModelId(selectedModel) && isModelFree(selectedModel)) {
      fetchCooldownState();
    } else {
      setCooldownSeconds(0);
    }
  }, [chatEngine, selectedModel, fetchCooldownState]);

  // 处理预览面板拖动调整大小
  const handleResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
  }, []);

  useEffect(() => {
    if (!isResizing) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!resizeContainerRef.current) return;
      const container = resizeContainerRef.current;
      const rect = container.getBoundingClientRect();
      // 计算预览面板宽度百分比（从右侧算起）
      const newWidth = ((rect.right - e.clientX) / rect.width) * 100;
      // 限制范围：最小 20%，最大 85%
      const clampedWidth = Math.max(20, Math.min(85, newWidth));
      setPreviewWidth(clampedWidth);
      // 当预览宽度超过 75% 时，折叠聊天窗口
      setChatCollapsed(clampedWidth >= 75);
    };

    const handleMouseUp = () => {
      setIsResizing(false);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing]);

  // 展开聊天窗口
  const expandChat = useCallback(() => {
    setChatCollapsed(false);
    setPreviewWidth(50);
  }, []);

  // 未登录
  if (isLoaded && !isSignedIn) {
    router.push('/');
    return null;
  }

  // 加载中
  if (!isLoaded || isLoadingProject) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <MimoLoader />
      </div>
    );
  }

  // 错误状态
  if (error) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-background">
        <div className="text-center">
          <p className="text-lg mb-6 text-muted-foreground">{error}</p>
          <Button onClick={() => router.push('/')}>
            {t('common.backToHome')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-app-shell flex h-screen bg-background">
      {/* 移动端侧边栏 Sheet */}
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetContent side="left" className="w-64 p-0 flex flex-col" showCloseButton={false}>
          <SheetTitle className="sr-only">Projects</SheetTitle>
          <ProjectsPanel
            projects={sidebarProjects}
            currentProjectId={id}
            onDelete={handleDeleteProject}
            onRename={(proj) => {
              setRenamingProject(proj);
              setRenameValue(proj.title);
            }}
            onNewChat={() => router.push('/')}
            onCloseMenu={() => setMobileMenuOpen(false)}
          />
        </SheetContent>
      </Sheet>

      {/* 桌面端项目列表抽屉 */}
      <Sheet open={projectsDrawerOpen} onOpenChange={setProjectsDrawerOpen}>
        <SheetContent side="left" className="w-72 p-0 flex flex-col" showCloseButton={false}>
          <SheetTitle className="sr-only">Projects</SheetTitle>
          <ProjectsPanel
            projects={sidebarProjects}
            currentProjectId={id}
            onDelete={handleDeleteProject}
            onRename={(proj) => {
              setRenamingProject(proj);
              setRenameValue(proj.title);
            }}
            onNewChat={() => router.push('/')}
            onCloseMenu={() => setProjectsDrawerOpen(false)}
          />
        </SheetContent>
      </Sheet>

      {/* 桌面端 Icon Rail */}
      <ProjectIconRail
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onProjectsClick={() => setProjectsDrawerOpen(true)}
        className="hidden md:flex"
      />

      {/* 主内容区 */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* 顶部导航 */}
        <header className="h-12 border-b border-border/70 bg-background/85 backdrop-blur-md flex items-center px-3 md:px-4 gap-2 md:gap-4">
          {/* 汉堡菜单按钮 - 仅移动端显示 */}
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden h-11 w-11 flex-shrink-0"
            onClick={() => setMobileMenuOpen(true)}
          >
            <Menu className="h-5 w-5" />
          </Button>
          <AnimatePresence mode="wait">
            <motion.h1
              key={project?.title}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="text-[13px] md:text-sm font-medium text-foreground truncate font-title flex-1 md:flex-none"
            >
              {project?.title}
            </motion.h1>
          </AnimatePresence>
          {project && project.currentVersion > 0 && (
            <span className="hidden sm:inline text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded">
              v{project.currentVersion}
            </span>
          )}
          <div className="hidden md:flex items-center gap-1 rounded-lg border border-border bg-muted/40 p-1">
            <Button
              variant={chatEngine === 'legacy' ? 'default' : 'ghost'}
              size="sm"
              className="h-7 px-2 text-xs"
              disabled={isStreaming}
              onClick={() => handleChatEngineChange('legacy')}
            >
              Legacy
            </Button>
            <Button
              variant={chatEngine === 'codex' ? 'default' : 'ghost'}
              size="sm"
              className="h-7 px-2 text-xs"
              disabled={isStreaming}
              onClick={() => handleChatEngineChange('codex')}
            >
              {codexEngineLabel}
            </Button>
          </div>
          <div className="hidden md:block flex-1" />
          {/* Publish Popover & Fork */}
          {hasFiles && project && (
            <>
              <PublishPopover
                project={project}
                onPublishChange={handlePublishChange}
                onAllowRemixChange={handleAllowRemixChange}
                onMakeCover={handleMakeCover}
                isMakingCover={isMakingCover}
              />
              <Popover open={forkPopoverOpen} onOpenChange={setForkPopoverOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isForking}
                    title={t('common.fork')}
                  >
                    {isForking ? (
                      <Loader className="h-4 w-4" />
                    ) : (
                      <GitFork className="h-4 w-4" />
                    )}
                    <span className="hidden sm:inline ml-1">{t('common.fork')}</span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-64" align="end">
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <h4 className="font-medium text-sm">{t('common.fork')}</h4>
                      <p className="text-sm text-muted-foreground">{t('project.forkConfirm')}</p>
                    </div>
                    <div className="flex gap-2 justify-end">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setForkPopoverOpen(false)}
                      >
                        {t('common.cancel')}
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => {
                          setForkPopoverOpen(false);
                          handleFork();
                        }}
                      >
                        {t('common.confirm')}
                      </Button>
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
            </>
          )}
          <div className="flex items-center gap-2 md:gap-3 ml-2">
            <ThemeToggle />
            {chatEngine === 'legacy' && (
              <CreditsDisplay balance={balance} onBalanceUpdate={setBalance} />
            )}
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
          </div>
        </header>

        {/* 移动端标签栏 - 仅在有文件时显示 */}
        {hasFiles && (
          <div className="md:hidden border-b border-border">
            <Tabs value={mobileTab} onValueChange={(v) => setMobileTab(v as 'chat' | 'prompts' | 'assets' | 'versions' | 'preview')}>
              <TabsList className="w-full rounded-none h-10 bg-muted">
                <TabsTrigger value="chat" className="flex-1 h-9 rounded-md">
                  <MessageSquare className="h-4 w-4 mr-1" />
                  {t('common.chat')}
                </TabsTrigger>
                <TabsTrigger value="prompts" className="flex-1 h-9 rounded-md">
                  <ScrollText className="h-4 w-4 mr-1" />
                  {t('common.prompts')}
                </TabsTrigger>
                <TabsTrigger value="assets" className="flex-1 h-9 rounded-md">
                  <ImageIcon className="h-4 w-4 mr-1" />
                  {t('common.assets')}
                </TabsTrigger>
                <TabsTrigger value="versions" className="flex-1 h-9 rounded-md">
                  <GitBranch className="h-4 w-4 mr-1" />
                  {t('common.versions')}
                </TabsTrigger>
                <TabsTrigger value="preview" className="flex-1 h-9 rounded-md">
                  <PanelRight className="h-4 w-4 mr-1" />
                  {t('common.preview')}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        )}

        {/* 内容区 */}
        <div ref={resizeContainerRef} className={cn("flex-1 flex min-h-0", isResizing && "select-none")}>
          {chatEngine === 'codex' && (
            <div className="hidden md:flex absolute top-14 right-4 z-30 max-w-md flex-col gap-2">
              <div className="rounded-lg border border-border bg-background/95 px-3 py-2 shadow-sm">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-medium text-foreground">{codexEngineLabel} phase 1</div>
                    <div className="text-[11px] text-muted-foreground">
                      {codexBaseVersion !== null && project && codexBaseVersion !== project.currentVersion
                        ? `Next build is based on restored v${codexBaseVersion}; current durable head is v${project.currentVersion}.`
                        : `${codexEngineLabel} turns stay in sandbox/session state until an explicit apply commits a durable project version.`}
                    </div>
                  </div>
                  {activeCodexTurn && executionMode === 'build' && (
                    <Button size="sm" className="h-7 px-2 text-xs" onClick={handleApplyCodexTurn} disabled={isApplyingCodexTurn || previewingVersion !== null}>
                      {isApplyingCodexTurn ? 'Applying…' : 'Apply'}
                    </Button>
                  )}
                </div>
                {codexApplyState && (
                  <div
                    className={cn(
                      'mt-2 rounded px-2 py-1 text-[11px]',
                      codexApplyState.level === 'error' && 'bg-red-50 text-red-600 border border-red-200',
                      codexApplyState.level === 'success' && 'bg-emerald-50 text-emerald-700 border border-emerald-200',
                      codexApplyState.level === 'info' && 'bg-blue-50 text-blue-700 border border-blue-200',
                    )}
                  >
                    {codexApplyState.message}
                  </div>
                )}
              </div>
            </div>
          )}
          {/* 桌面端悬浮的 Show Chat 按钮 - 当聊天被折叠且在 chat tab 时显示 */}
          {activeTab === 'chat' && chatCollapsed && showPreview && hasFiles && !isStreaming && (
            <motion.div
              initial={{ x: -50, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -50, opacity: 0 }}
              className="hidden md:block fixed left-14 top-1/2 -translate-y-1/2 z-40"
            >
              <Button
                variant="outline"
                size="sm"
                onClick={expandChat}
                className="rounded-r-lg rounded-l-none border-l-0 bg-card shadow-lg h-auto py-3 px-2 flex flex-col gap-1 hover:bg-accent"
              >
                <PanelLeft className="h-4 w-4" />
                <span className="text-[10px] writing-mode-vertical">{t('common.chat')}</span>
              </Button>
            </motion.div>
          )}

          {/* ChatWindow - 桌面端仅在 chat tab 显示 */}
          <div
            className={cn(
              "flex flex-col min-h-0",
              !isResizing && "transition-all duration-300",
              // 移动端：根据 tab 显示/隐藏，占满宽度
              mobileTab === 'chat' ? 'flex flex-1' : 'hidden',
              // 桌面端：仅在 chat tab 时显示
              activeTab === 'chat' ? "md:flex" : "md:hidden",
              activeTab === 'chat' && chatCollapsed && showPreview && hasFiles && !isStreaming ? "md:hidden" : "",
              activeTab === 'chat' && !chatCollapsed && showPreview && hasFiles && !isStreaming ? "" : activeTab === 'chat' ? "md:flex-1" : ""
            )}
            style={{
              // 桌面端使用动态宽度
              width: activeTab === 'chat' && !chatCollapsed && showPreview && hasFiles && !isStreaming ? `${100 - previewWidth}%` : undefined,
            }}
          >
              <ChatWindow
                projectId={id}
                projectTitle={project?.title}
                isTitleGenerated={project?.isTitleGenerated}
                selectedModel={effectiveModelForChat}
                chatEngine={chatEngine}
                executionMode={executionMode}
                codexSessionId={chatEngine === 'codex' ? previewSessionId : null}
                initialMessages={messages}
                initialPrompt={initialPrompt}
                onToolCall={handleToolCall}
                onMessageEdit={() => loadProject()}
              onFirstUserMessage={(message) => {
                console.log('[ProjectPage] First user message sent, generating title in parallel');
                if (!hasTitleGeneratedRef.current) {
                  generateTitle(message);
                }
              }}
              onFinish={() => {
                console.log('[ProjectPage] Chat finished');
                // Refresh cooldown state only for the legacy execution path.
                if (chatEngine === 'legacy' && isOfficialModelId(selectedModel) && isModelFree(selectedModel)) {
                  fetchCooldownState();
                }
                setTimeout(async () => {
                  await loadProject();
                  loadSidebarProjects();
                  // Run tsc-check for convention v2+ projects
                  if (project && (project.conventionVer ?? 1) >= 2 && project.currentVersion > 0) {
                    setIsTscChecking(true);
                    try {
                      const tscRes = await fetch(`/api/tsc-check?projectId=${project.id}&version=${project.currentVersion}`);
                      if (tscRes.ok) {
                        const tscResult = await tscRes.json();
                        setTscDiagnostics(tscResult.diagnostics || []);
                      }
                    } catch (err) {
                      console.error('[ProjectPage] tsc-check failed:', err);
                    } finally {
                      setIsTscChecking(false);
                    }
                  }
                }, 800);
              }}
              onStreamingChange={setIsStreaming}
              onCodexTurnAccepted={handleCodexTurnAccepted}
              className="flex-1"
              balance={chatEngine === 'legacy' ? balance : null}
              cooldownSeconds={chatEngine === 'legacy' ? cooldownSeconds : 0}
              onCooldownEnd={() => setCooldownSeconds(0)}
              currentVersion={project?.currentVersion}
              onRestore={handleRestore}
                consoleErrors={[]}
              externalMessage={externalMessage}
              onExternalMessageSent={() => setExternalMessage(null)}
              inputSlot={
                (
                  <div className="flex items-center gap-2">
                    <ExecutionModeSelectorButton
                      value={executionMode}
                      onChange={(mode) => {
                        setExecutionMode(mode);
                        localStorage.setItem(EXECUTION_MODE_KEY, mode);

                        const params = new URLSearchParams(searchParams.toString());
                        if (mode === 'plan') {
                          params.set('mode', 'plan');
                        } else {
                          params.delete('mode');
                        }
                        const query = params.toString();
                        router.replace(query ? `/project/${id}?${query}` : `/project/${id}`, { scroll: false });
                      }}
                      disabled={isStreaming}
                    />
                    {chatEngine === 'codex'
                      ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled
                          className="h-8 px-2 gap-1.5 text-zinc-600 disabled:opacity-100 disabled:cursor-default"
                          title={codexEngineLabel}
                        >
                          <span className="text-xs font-medium">{codexEngineLabel}</span>
                        </Button>
                      )
                      : (
                        <ModelSelectorButton
                          selectedModel={selectedModel}
                          onModelChange={handleModelChange}
                          disabled={isStreaming}
                        />
                      )
                    }
                  </div>
                )
              }
            />
          </div>

          {/* 桌面端 Prompts 面板 */}
          {activeTab === 'prompts' && (
            <div
              className={cn(
                "hidden md:flex flex-col min-h-0",
                !isResizing && "transition-all duration-300"
              )}
              style={{
                width: showPreview && hasFiles && !isStreaming ? `${100 - previewWidth}%` : undefined,
                flex: showPreview && hasFiles && !isStreaming ? undefined : 1,
              }}
            >
              <PromptsPanel projectId={id} version={project?.currentVersion ?? 0} onOrganizePrompts={handleOrganizePrompts} />
            </div>
          )}

          {/* 桌面端 Assets 面板 */}
          {activeTab === 'assets' && (
            <div
              className={cn(
                "hidden md:flex flex-col min-h-0",
                !isResizing && "transition-all duration-300"
              )}
              style={{
                width: showPreview && hasFiles && !isStreaming ? `${100 - previewWidth}%` : undefined,
                flex: showPreview && hasFiles && !isStreaming ? undefined : 1,
              }}
            >
              <AssetsPanel projectId={id} version={project?.currentVersion ?? 0} />
            </div>
          )}

          {/* 桌面端 Versions 面板 */}
          {activeTab === 'versions' && (
            <div
              className={cn(
                "hidden md:flex flex-col min-h-0",
                !isResizing && "transition-all duration-300"
              )}
              style={{
                width: showPreview && hasFiles && !isStreaming ? `${100 - previewWidth}%` : undefined,
                flex: showPreview && hasFiles && !isStreaming ? undefined : 1,
              }}
            >
              <VersionsPanel
                projectId={id}
                currentVersion={project?.currentVersion ?? 0}
                messages={messages}
                previewingVersion={previewingVersion}
                onPreviewVersion={handlePreviewVersion}
                onRestore={handleRestore}
                onExitPreview={handleExitPreview}
              />
            </div>
          )}

          {/* 桌面端 Code 面板 — 首次打开后保持挂载，切 tab 时用 CSS 隐藏，避免丢失编辑状态 */}
          {codeTabMounted && (
            <div
              className={cn(
                "hidden flex-col min-h-0",
                !isResizing && "transition-all duration-300",
                activeTab === 'code' ? "md:flex" : "md:hidden"
              )}
              style={{
                width: activeTab === 'code' && showPreview && hasFiles && !isStreaming ? `${100 - previewWidth}%` : undefined,
                flex: activeTab === 'code' && !(showPreview && hasFiles && !isStreaming) ? 1 : undefined,
              }}
            >
              <CodeEditorPanel projectId={id} version={project?.currentVersion ?? 0} onFileSaved={handleFileSaved} />
            </div>
          )}

          {/* 移动端 Prompts 面板 */}
          <div className={cn(
            "md:hidden flex-1 flex flex-col min-h-0",
            mobileTab === 'prompts' ? 'flex' : 'hidden'
          )}>
            <PromptsPanel projectId={id} version={project?.currentVersion ?? 0} onOrganizePrompts={handleOrganizePrompts} />
          </div>

          {/* 移动端 Assets 面板 */}
          <div className={cn(
            "md:hidden flex-1 flex flex-col min-h-0",
            mobileTab === 'assets' ? 'flex' : 'hidden'
          )}>
            <AssetsPanel projectId={id} version={project?.currentVersion ?? 0} />
          </div>

          {/* 移动端 Versions 面板 */}
          <div className={cn(
            "md:hidden flex-1 flex flex-col min-h-0",
            mobileTab === 'versions' ? 'flex' : 'hidden'
          )}>
            <VersionsPanel
              projectId={id}
              currentVersion={project?.currentVersion ?? 0}
              messages={messages}
              previewingVersion={previewingVersion}
              onPreviewVersion={handlePreviewVersion}
              onRestore={handleRestore}
              onExitPreview={handleExitPreview}
            />
          </div>

          {/* 移动端预览 - 根据 tab 显示 */}
          {shouldRenderMobilePreview && (
            <div className="flex-1 flex flex-col min-h-0">
              {hasFiles ? (
                <>
                  {previewingVersion !== null ? (
                    <div className="h-10 border-b border-border flex items-center justify-between px-3 bg-amber-50 dark:bg-amber-950">
                      <div className="flex items-center gap-2 text-xs font-medium text-amber-800 dark:text-amber-200">
                        <Eye className="h-3.5 w-3.5" />
                        <span>{t('common.previewingVersion', { version: previewingVersion })}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-6 text-[11px] px-2 border-amber-300 dark:border-amber-700"
                          onClick={() => handleRestore(previewingVersion)}
                        >
                          {t('common.restoreVersion')}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 text-[11px] px-2"
                          onClick={handleExitPreview}
                        >
                          {t('common.backToCurrent')}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="h-10 border-b border-border flex items-center justify-end px-3 bg-muted">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setIsFullscreen(true)}
                        className="h-9 w-9 p-0 text-muted-foreground hover:text-foreground"
                        title="Fullscreen"
                      >
                        <Maximize2 className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                  <GamePreview {...sharedPreviewProps} className="flex-1 min-h-0" />
                </>
              ) : (
                <div className="flex-1 flex items-center justify-center text-muted-foreground">
                  {t('project.noPreview')}
                </div>
              )}
            </div>
          )}

          {/* 桌面端游戏预览 - 只在有文件、showPreview 且不在流式对话时显示 */}
          {shouldRenderDesktopPreview && (
            <div
              className={cn(
                "flex flex-col min-h-0 relative",
                !isResizing && "transition-all duration-300"
              )}
              style={{ width: `${previewWidth}%` }}
            >
              {/* 拖动调整大小的手柄 */}
              <div
                className="absolute left-0 top-0 bottom-0 w-1 cursor-col-resize hover:bg-blue-500/50 active:bg-blue-500 z-10 group"
                onMouseDown={handleResizeStart}
              >
                <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 transition-opacity">
                  <GripVertical className="h-6 w-6 text-zinc-400" />
                </div>
              </div>
              {/* 预览头部 */}
              {previewingVersion !== null ? (
                <div className="h-10 border-b border-border border-l flex items-center justify-between px-3 bg-amber-50 dark:bg-amber-950">
                  <div className="flex items-center gap-2 text-xs font-medium text-amber-800 dark:text-amber-200">
                    <Eye className="h-3.5 w-3.5" />
                    <span>{t('common.previewingVersion', { version: previewingVersion })}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-6 text-[11px] px-2 border-amber-300 dark:border-amber-700"
                      onClick={() => handleRestore(previewingVersion)}
                    >
                      {t('common.restoreVersion')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 text-[11px] px-2"
                      onClick={handleExitPreview}
                    >
                      {t('common.backToCurrent')}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="h-10 border-b border-border border-l flex items-center justify-between px-3 bg-muted">
                  <span className="text-xs text-muted-foreground font-medium">{t('common.preview')}</span>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowPreview(false)}
                      className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                      title="Hide Preview"
                    >
                      <PanelRightClose className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setIsFullscreen(true)}
                      className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                      title="Fullscreen"
                    >
                      <Maximize2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
              <div className="flex-1 min-h-0 border-l border-border">
                <GamePreview {...sharedPreviewProps} className="h-full" />
              </div>
            </div>
          )}

          {/* 桌面端悬浮的 Show Preview 按钮 - 从右侧浮出 */}
          {!showPreview && hasFiles && !isStreaming && codexPreviewEligible && (
            <motion.div
              initial={{ x: 50, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 50, opacity: 0 }}
              className="hidden md:block fixed right-0 top-1/2 -translate-y-1/2 z-40"
            >
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowPreview(true)}
                className="rounded-l-lg rounded-r-none border-r-0 bg-card shadow-lg h-auto py-3 px-2 flex flex-col gap-1 hover:bg-accent"
              >
                <PanelRight className="h-4 w-4" />
                <span className="text-[10px] writing-mode-vertical">{t('common.preview')}</span>
              </Button>
            </motion.div>
          )}
        </div>
      </div>

      {/* 移动端浮动代码按钮 — 仿 v0 的 </> 切换按钮 */}
      {hasFiles && !mobileCodeOpen && !isFullscreen && (
        <div
          className="md:hidden fixed bottom-4 right-4 z-40"
          style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
        >
          <Button
            size="icon"
            className="h-12 w-12 rounded-full shadow-lg bg-foreground text-background hover:bg-foreground/90"
            onClick={() => setMobileCodeOpen(true)}
          >
            <Code2 className="h-5 w-5" />
          </Button>
        </div>
      )}

      {/* 移动端代码编辑器 Sheet — 全屏覆盖 */}
      <Sheet open={mobileCodeOpen} onOpenChange={setMobileCodeOpen}>
        <SheetContent side="bottom" className="md:hidden h-[92vh] p-0 flex flex-col rounded-t-xl" showCloseButton={false}>
          {/* Sheet header */}
          <div className="h-11 border-b border-border flex items-center px-3 shrink-0 bg-muted">
            <Code2 className="h-4 w-4 mr-2 text-muted-foreground" />
            <span className="text-sm font-medium flex-1">{t('common.code')}</span>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={() => setMobileCodeOpen(false)}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="flex-1 min-h-0">
            <CodeEditorPanel projectId={id} version={project?.currentVersion ?? 0} onFileSaved={handleFileSaved} />
          </div>
        </SheetContent>
      </Sheet>

      {/* 全屏模式 */}
      {isFullscreen && hasFiles && (
        <div className="fixed inset-0 z-50 bg-black">
          {/* 全屏头部 */}
          <div className="absolute top-0 left-0 right-0 h-12 bg-card border-b border-border flex items-center justify-between px-3 md:px-4 z-10">
            <span className="text-sm text-foreground font-medium font-title truncate">{project?.title}</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsFullscreen(false)}
              className="h-11 w-11 md:h-8 md:w-8 p-0 text-muted-foreground hover:text-foreground hover:bg-accent flex-shrink-0"
            >
              <X className="h-5 w-5" />
            </Button>
          </div>
          {/* 全屏预览 */}
          <div className="pt-12 h-full">
            <GamePreview {...sharedPreviewProps} className="h-full" />
          </div>
        </div>
      )}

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
    </div>
  );
}
