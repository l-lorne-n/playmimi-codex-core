'use client';

import { useEffect, useState, useCallback, use } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useUser, UserButton, OrganizationSwitcher } from '@clerk/nextjs';
import { Button } from '@/components/ui/button';
import { ChatWindow } from '@/components/ChatWindow';
import { GamePreview } from '@/components/GamePreview';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Loader } from '@/components/ai-elements/loader';
import { cn } from '@/lib/utils';
import { ArrowLeft, Plus, MessageSquare, PanelRightOpen, PanelRightClose } from 'lucide-react';

interface Project {
  id: string;
  title: string;
  currentVersion: number;
  playkitGameId: string;
}

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  versionCreated?: number;
}

interface GameFiles {
  html?: string;
  css?: string;
  js?: string;
}

interface SidebarProject {
  id: string;
  title: string;
}

export default function ProjectEditorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isSignedIn, isLoaded } = useUser();

  const [project, setProject] = useState<Project | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [gameFiles, setGameFiles] = useState<GameFiles>({});
  const [isLoadingProject, setIsLoadingProject] = useState(true);
  const [isUpdatingPreview, setIsUpdatingPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [sidebarProjects, setSidebarProjects] = useState<SidebarProject[]>([]);
  const [initialPrompt, setInitialPrompt] = useState<string | null>(null);

  // 检查是否有文件
  const hasFiles = !!(gameFiles.html || gameFiles.css || gameFiles.js);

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

  // 加载项目数据
  const loadProject = useCallback(async () => {
    try {
      const res = await fetch(`/api/projects/${id}`);
      if (!res.ok) {
        if (res.status === 404) {
          setError('项目不存在');
        } else if (res.status === 401 || res.status === 403) {
          setError('无权访问此项目');
        } else {
          setError('加载项目失败');
        }
        return;
      }

      const data = await res.json();
      setProject(data.project);
      setMessages(data.messages || []);

      // 加载游戏文件
      if (data.project.currentVersion > 0) {
        await loadGameFiles(data.project.id, data.project.currentVersion);
      }
    } catch (err) {
      console.error('Failed to load project:', err);
      setError('加载项目失败');
    } finally {
      setIsLoadingProject(false);
    }
  }, [id]);

  // 加载游戏文件
  async function loadGameFiles(projectId: string, version: number) {
    setIsUpdatingPreview(true);
    try {
      const baseUrl = `${process.env.NEXT_PUBLIC_BLOB_URL || ''}/projects/${projectId}/v${version}`;

      const [htmlRes, cssRes, jsRes] = await Promise.allSettled([
        fetch(`${baseUrl}/index.html`),
        fetch(`${baseUrl}/style.css`),
        fetch(`${baseUrl}/script.js`),
      ]);

      const files: GameFiles = {};

      if (htmlRes.status === 'fulfilled' && htmlRes.value.ok) {
        files.html = await htmlRes.value.text();
      }
      if (cssRes.status === 'fulfilled' && cssRes.value.ok) {
        files.css = await cssRes.value.text();
      }
      if (jsRes.status === 'fulfilled' && jsRes.value.ok) {
        files.js = await jsRes.value.text();
      }

      setGameFiles(files);

      // 如果有文件，自动显示预览
      if (files.html || files.css || files.js) {
        setShowPreview(true);
      }
    } catch (err) {
      console.error('Failed to load game files:', err);
    } finally {
      setIsUpdatingPreview(false);
    }
  }

  // 处理工具调用（用于刷新预览）
  function handleToolCall(toolName: string) {
    if (toolName === 'writeFile' || toolName === 'deleteFile') {
      if (project) {
        loadGameFiles(project.id, project.currentVersion + 1);
        setProject((prev) =>
          prev ? { ...prev, currentVersion: prev.currentVersion + 1 } : prev
        );
      }
    }
  }

  useEffect(() => {
    if (isLoaded && isSignedIn) {
      loadProject();
      loadSidebarProjects();
    }

    // 获取 URL 中的初始 prompt
    const prompt = searchParams.get('prompt');
    if (prompt) {
      setInitialPrompt(prompt);
      // 清除 URL 中的 prompt 参数
      router.replace(`/project/${id}`, { scroll: false });
    }
  }, [isLoaded, isSignedIn, loadProject, loadSidebarProjects, searchParams, id, router]);

  // 未登录
  if (isLoaded && !isSignedIn) {
    router.push('/');
    return null;
  }

  // 加载中
  if (!isLoaded || isLoadingProject) {
    return (
      <div className="flex h-screen items-center justify-center bg-white">
        <Loader className="h-8 w-8" />
      </div>
    );
  }

  // 错误状态
  if (error) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-white">
        <div className="text-center">
          <p className="text-lg mb-6 text-zinc-600">{error}</p>
          <Button onClick={() => router.push('/')}>
            返回首页
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen bg-white">
      {/* 左侧边栏 */}
      <aside className="w-56 border-r border-zinc-200 flex flex-col bg-zinc-50">
        {/* Logo */}
        <div className="p-4 border-b border-zinc-200">
          <button
            onClick={() => router.push('/')}
            className="flex items-center gap-2 hover:opacity-80"
          >
            <span className="text-lg font-semibold">PlayMimi</span>
          </button>
        </div>

        {/* New Chat 按钮 */}
        <div className="p-3">
          <Button
            variant="outline"
            className="w-full justify-start text-sm font-normal"
            onClick={() => router.push('/')}
          >
            <Plus className="h-4 w-4 mr-2" />
            New Chat
          </Button>
        </div>

        {/* 项目列表 */}
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-3 py-2">
            <span className="text-xs font-medium text-zinc-500">Recents</span>
          </div>
          <ScrollArea className="flex-1 px-1">
            <div className="space-y-0.5">
              {sidebarProjects.map((proj) => (
                <button
                  key={proj.id}
                  onClick={() => router.push(`/project/${proj.id}`)}
                  className={cn(
                    "w-full flex items-center gap-2 px-3 py-2 text-sm rounded-md text-left truncate",
                    proj.id === id
                      ? "bg-zinc-200 text-zinc-900"
                      : "text-zinc-700 hover:bg-zinc-100"
                  )}
                >
                  <MessageSquare className="h-4 w-4 flex-shrink-0 opacity-50" />
                  <span className="truncate">{proj.title}</span>
                </button>
              ))}
            </div>
          </ScrollArea>
        </div>

        {/* 底部用户区 */}
        <div className="p-3 border-t border-zinc-200">
          <div className="flex items-center gap-2">
            <UserButton afterSignOutUrl="/" />
          </div>
        </div>
      </aside>

      {/* 主内容区 */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* 顶部导航 */}
        <header className="h-12 border-b border-zinc-200 flex items-center px-4 gap-4">
          <h1 className="text-sm font-medium text-zinc-900 truncate">
            {project?.title}
          </h1>
          {project && project.currentVersion > 0 && (
            <span className="text-xs text-zinc-500 bg-zinc-100 px-2 py-0.5 rounded">
              v{project.currentVersion}
            </span>
          )}
          <div className="flex-1" />
          {hasFiles && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowPreview(!showPreview)}
              className="text-zinc-600"
            >
              {showPreview ? (
                <>
                  <PanelRightClose className="h-4 w-4 mr-2" />
                  Hide Preview
                </>
              ) : (
                <>
                  <PanelRightOpen className="h-4 w-4 mr-2" />
                  Show Preview
                </>
              )}
            </Button>
          )}
        </header>

        {/* 内容区 */}
        <div className="flex-1 flex min-h-0">
          {/* 对话窗口 */}
          <div className={cn(
            "flex flex-col transition-all duration-300",
            showPreview && hasFiles ? "w-1/2 border-r border-zinc-200" : "w-full"
          )}>
            <ChatWindow
              projectId={id}
              initialMessages={messages}
              initialPrompt={initialPrompt}
              onToolCall={handleToolCall}
              className="flex-1"
            />
          </div>

          {/* 游戏预览 - 只在有文件时显示 */}
          {showPreview && hasFiles && (
            <div className="w-1/2 flex flex-col">
              <GamePreview
                files={gameFiles}
                isUpdating={isUpdatingPreview}
                className="flex-1"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
