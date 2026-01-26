'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useUser, SignInButton, UserButton } from '@clerk/nextjs';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Loader } from '@/components/ai-elements/loader';
import { cn } from '@/lib/utils';
import { Plus, MessageSquare, ChevronDown } from 'lucide-react';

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
  const [showAllProjects, setShowAllProjects] = useState(false);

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

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!description.trim() || isCreating) return;

    setIsCreating(true);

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
        router.push(`/project/${data.project.id}?prompt=${encodeURIComponent(description)}`);
      }
    } catch (error) {
      console.error('Failed to create project:', error);
    } finally {
      setIsCreating(false);
    }
  }

  const displayedProjects = showAllProjects ? projects : projects.slice(0, 8);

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
        <div className="p-4 border-b border-zinc-200">
          <div className="flex items-center gap-2">
            <span className="text-lg font-semibold">PlayMimi</span>
          </div>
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
                      <button
                        key={project.id}
                        onClick={() => router.push(`/project/${project.id}`)}
                        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-zinc-700 hover:bg-zinc-100 rounded-md text-left truncate"
                      >
                        <MessageSquare className="h-4 w-4 flex-shrink-0 opacity-50" />
                        <span className="truncate">{project.title}</span>
                      </button>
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

        {/* 底部用户区 */}
        <div className="p-3 border-t border-zinc-200">
          {isSignedIn ? (
            <div className="flex items-center gap-2">
              <UserButton afterSignOutUrl="/" />
            </div>
          ) : (
            <SignInButton mode="modal">
              <Button variant="outline" size="sm" className="w-full">
                Sign In
              </Button>
            </SignInButton>
          )}
        </div>
      </aside>

      {/* 主内容区 */}
      <main className="flex-1 flex flex-col">
        {/* 顶部导航 - 简洁版 */}
        <header className="h-12 border-b border-zinc-200 flex items-center px-4">
          <div className="flex-1" />
          <div className="flex items-center gap-2">
            {isSignedIn && <UserButton afterSignOutUrl="/" />}
          </div>
        </header>

        {/* 内容区 - 居中的输入框 */}
        <div className="flex-1 flex flex-col items-center justify-center px-4">
          <div className="w-full max-w-2xl">
            <h1 className="text-3xl font-semibold text-zinc-900 text-center mb-8">
              What do you want to create?
            </h1>

            <form onSubmit={handleSubmit}>
              <div className="relative border border-zinc-200 rounded-xl shadow-sm focus-within:border-zinc-400 focus-within:ring-1 focus-within:ring-zinc-400">
                <Textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe your game idea..."
                  className="min-h-[120px] resize-none border-0 focus-visible:ring-0 text-base rounded-xl pr-20"
                  disabled={!isSignedIn || isCreating}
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
                    disabled={!description.trim() || isCreating || !isSignedIn}
                    className="rounded-lg"
                  >
                    {isCreating ? (
                      <Loader className="h-4 w-4" />
                    ) : (
                      'Submit'
                    )}
                  </Button>
                </div>
              </div>
            </form>

            {!isSignedIn && (
              <p className="text-center text-sm text-zinc-500 mt-4">
                Please sign in to start creating
              </p>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
