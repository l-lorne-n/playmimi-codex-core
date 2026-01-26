'use client';

import { useEffect, useState, useCallback, use } from 'react';
import { useRouter } from 'next/navigation';
import { useUser, UserButton } from '@clerk/nextjs';
import { Button } from '@/components/ui/button';
import { ChatWindow } from '@/components/ChatWindow';
import { GamePreview } from '@/components/GamePreview';
import { EditorSkeleton } from '@/components/ui/skeleton';
import {
  motion,
  AnimatePresence,
  fadeInUp,
  buttonPress,
  defaultTransition,
} from '@/components/ui/motion';
import { ArrowLeft } from 'lucide-react';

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

export default function ProjectEditorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();
  const { isSignedIn, isLoaded } = useUser();

  const [project, setProject] = useState<Project | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [gameFiles, setGameFiles] = useState<GameFiles>({});
  const [isLoadingProject, setIsLoadingProject] = useState(true);
  const [isUpdatingPreview, setIsUpdatingPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      await loadGameFiles(data.project.id, data.project.currentVersion);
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
      // 尝试加载各个文件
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
    } catch (err) {
      console.error('Failed to load game files:', err);
    } finally {
      setIsUpdatingPreview(false);
    }
  }

  // 处理工具调用（用于刷新预览）
  function handleToolCall(toolName: string) {
    if (toolName === 'writeFile' || toolName === 'deleteFile') {
      // 重新加载游戏文件
      if (project) {
        loadGameFiles(project.id, project.currentVersion + 1);
        // 更新版本号
        setProject((prev) =>
          prev ? { ...prev, currentVersion: prev.currentVersion + 1 } : prev
        );
      }
    }
  }

  useEffect(() => {
    if (isLoaded && isSignedIn) {
      loadProject();
    }
  }, [isLoaded, isSignedIn, loadProject]);

  // 未登录
  if (isLoaded && !isSignedIn) {
    router.push('/');
    return null;
  }

  // 加载中
  if (!isLoaded || isLoadingProject) {
    return <EditorSkeleton />;
  }

  // 错误状态
  if (error) {
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className="flex min-h-screen flex-col items-center justify-center bg-zinc-950 text-white"
      >
        <motion.div
          initial={{ scale: 0.9, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={defaultTransition}
          className="text-center"
        >
          <motion.div
            initial={{ y: -10 }}
            animate={{ y: 0 }}
            className="text-6xl mb-4"
          >
            😕
          </motion.div>
          <p className="text-lg mb-6 text-zinc-400">{error}</p>
          <motion.div {...buttonPress}>
            <Button onClick={() => router.push('/')} size="lg">
              返回首页
            </Button>
          </motion.div>
        </motion.div>
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="flex flex-col h-screen bg-zinc-950"
    >
      {/* 顶部导航 */}
      <motion.header
        initial={{ y: -20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ delay: 0.1, ...defaultTransition }}
        className="flex items-center justify-between px-4 py-2 border-b border-zinc-800 bg-zinc-900"
      >
        <div className="flex items-center gap-4">
          <motion.div {...buttonPress}>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => router.push('/')}
              className="text-zinc-400 hover:text-white transition-colors"
            >
              <ArrowLeft className="h-5 w-5" />
            </Button>
          </motion.div>
          <motion.h1
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.2, ...defaultTransition }}
            className="text-lg font-medium text-white truncate max-w-[300px]"
          >
            {project?.title}
          </motion.h1>
          <motion.span
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.3 }}
            className="text-sm text-zinc-500 bg-zinc-800 px-2 py-0.5 rounded"
          >
            v{project?.currentVersion}
          </motion.span>
        </div>
        <UserButton afterSignOutUrl="/" />
      </motion.header>

      {/* 主内容区 */}
      <div className="flex-1 flex min-h-0">
        {/* 左侧：对话窗口 */}
        <motion.div
          initial={{ opacity: 0, x: -20 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: 0.2, ...defaultTransition }}
          className="w-1/2 border-r border-zinc-800 flex flex-col"
        >
          <ChatWindow
            projectId={id}
            initialMessages={messages}
            onToolCall={handleToolCall}
            className="flex-1"
          />
        </motion.div>

        {/* 右侧：游戏预览 */}
        <motion.div
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: 0.3, ...defaultTransition }}
          className="w-1/2 flex flex-col"
        >
          <GamePreview
            files={gameFiles}
            isUpdating={isUpdatingPreview}
            className="flex-1"
          />
        </motion.div>
      </div>
    </motion.div>
  );
}
