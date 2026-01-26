'use client';

import { useState, useEffect, useOptimistic, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useUser, SignInButton, UserButton } from '@clerk/nextjs';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Loader } from '@/components/ai-elements/loader';
import { ProjectCardSkeleton, PageSkeleton } from '@/components/ui/skeleton';
import {
  motion,
  AnimatePresence,
  AnimatedList,
  AnimatedListItem,
  fadeInUp,
  cardHover,
  buttonPress,
  defaultTransition,
} from '@/components/ui/motion';

interface Project {
  id: string;
  title: string;
  currentVersion: number;
  createdAt: string;
  updatedAt: string;
}

export default function HomePage() {
  const router = useRouter();
  const { isSignedIn, isLoaded } = useUser();
  const [description, setDescription] = useState('');
  const [projects, setProjects] = useState<Project[]>([]);
  const [isCreating, setIsCreating] = useState(false);
  const [isLoadingProjects, setIsLoadingProjects] = useState(false);
  const [isPending, startTransition] = useTransition();

  // 乐观更新：项目列表
  const [optimisticProjects, addOptimisticProject] = useOptimistic(
    projects,
    (state, newProject: Project) => [newProject, ...state]
  );

  // 加载用户项目
  useEffect(() => {
    if (isSignedIn) {
      loadProjects();
    }
  }, [isSignedIn]);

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

  async function handleCreateGame() {
    if (!description.trim()) return;

    const tempId = `temp-${Date.now()}`;
    const tempProject: Project = {
      id: tempId,
      title: description.slice(0, 50),
      currentVersion: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    setIsCreating(true);

    // 乐观更新：立即添加到列表
    startTransition(() => {
      addOptimisticProject(tempProject);
    });

    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: description.slice(0, 50),
          description,
        }),
      });

      const data = await res.json();
      if (data.project) {
        // 成功：跳转到编辑器
        router.push(`/project/${data.project.id}`);
      }
    } catch (error) {
      console.error('Failed to create project:', error);
      // 失败：刷新列表（移除乐观添加的项目）
      loadProjects();
    } finally {
      setIsCreating(false);
    }
  }

  // 删除项目（带乐观更新）
  async function handleDeleteProject(projectId: string, e: React.MouseEvent) {
    e.stopPropagation();
    
    // 乐观更新：立即从列表移除
    setProjects((prev) => prev.filter((p) => p.id !== projectId));

    try {
      await fetch(`/api/projects/${projectId}`, { method: 'DELETE' });
    } catch (error) {
      console.error('Failed to delete project:', error);
      // 失败：恢复列表
      loadProjects();
    }
  }

  if (!isLoaded) {
    return <PageSkeleton />;
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="min-h-screen bg-zinc-50 dark:bg-zinc-950"
    >
      {/* 导航栏 */}
      <motion.nav
        initial={{ y: -20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ delay: 0.1, ...defaultTransition }}
        className="border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900"
      >
        <div className="max-w-6xl mx-auto px-4 py-4 flex items-center justify-between">
          <motion.h1
            className="text-xl font-bold text-zinc-900 dark:text-white"
            whileHover={{ scale: 1.02 }}
          >
            PlayMimi
          </motion.h1>
          <div className="flex items-center gap-4">
            {isSignedIn ? (
              <UserButton afterSignOutUrl="/" />
            ) : (
              <SignInButton mode="modal">
                <motion.div {...buttonPress}>
                  <Button variant="outline">登录</Button>
                </motion.div>
              </SignInButton>
            )}
          </div>
        </div>
      </motion.nav>

      {/* 主内容 */}
      <main className="max-w-6xl mx-auto px-4 py-12">
        {/* 创建游戏区域 */}
        <motion.section
          initial="initial"
          animate="animate"
          variants={fadeInUp}
          transition={{ delay: 0.2, ...defaultTransition }}
          className="max-w-2xl mx-auto text-center mb-16"
        >
          <motion.h2
            className="text-4xl font-bold text-zinc-900 dark:text-white mb-4"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3, ...defaultTransition }}
          >
            创建你的 AI 原生游戏
          </motion.h2>
          <motion.p
            className="text-lg text-zinc-600 dark:text-zinc-400 mb-8"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.4, ...defaultTransition }}
          >
            描述你想要的游戏，AI 会帮你生成可运行的代码
          </motion.p>

          <motion.div
            className="space-y-4"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.5, ...defaultTransition }}
          >
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="例如：一个文字冒险游戏，玩家扮演一位魔法师，需要通过与 NPC 对话来解开古老的谜题..."
              className="min-h-32 text-base transition-all duration-200 focus:ring-2 focus:ring-blue-500/50"
              disabled={!isSignedIn}
            />

            {isSignedIn ? (
              <motion.div {...buttonPress}>
                <Button
                  onClick={handleCreateGame}
                  disabled={!description.trim() || isCreating || isPending}
                  className="w-full transition-all duration-200"
                  size="lg"
                >
                  {isCreating ? (
                    <>
                      <Loader className="mr-2 h-4 w-4" />
                      创建中...
                    </>
                  ) : (
                    '开始创建'
                  )}
                </Button>
              </motion.div>
            ) : (
              <SignInButton mode="modal">
                <motion.div {...buttonPress}>
                  <Button className="w-full" size="lg">
                    登录后开始创建
                  </Button>
                </motion.div>
              </SignInButton>
            )}
          </motion.div>
        </motion.section>

        {/* 项目列表 */}
        {isSignedIn && (
          <motion.section
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.6, ...defaultTransition }}
          >
            <h3 className="text-2xl font-semibold text-zinc-900 dark:text-white mb-6">
              我的游戏
            </h3>

            {isLoadingProjects ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {[1, 2, 3].map((i) => (
                  <ProjectCardSkeleton key={i} />
                ))}
              </div>
            ) : optimisticProjects.length > 0 ? (
              <AnimatedList className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                <AnimatePresence mode="popLayout">
                  {optimisticProjects.map((project) => (
                    <AnimatedListItem key={project.id}>
                      <motion.div
                        layout
                        {...cardHover}
                        onClick={() => router.push(`/project/${project.id}`)}
                      >
                        <Card
                          className={`cursor-pointer transition-colors ${
                            project.id.startsWith('temp-')
                              ? 'opacity-70 animate-pulse'
                              : ''
                          }`}
                        >
                          <CardHeader>
                            <CardTitle className="line-clamp-1">
                              {project.title}
                            </CardTitle>
                            <CardDescription>
                              版本 {project.currentVersion} ·{' '}
                              {new Date(project.updatedAt).toLocaleDateString(
                                'zh-CN'
                              )}
                            </CardDescription>
                          </CardHeader>
                        </Card>
                      </motion.div>
                    </AnimatedListItem>
                  ))}
                </AnimatePresence>
              </AnimatedList>
            ) : (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="text-center py-12 text-zinc-500 dark:text-zinc-400"
              >
                还没有项目，创建你的第一个游戏吧！
              </motion.div>
            )}
          </motion.section>
        )}
      </main>
    </motion.div>
  );
}
