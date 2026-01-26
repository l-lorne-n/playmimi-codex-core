import { cn } from '@/lib/utils';

interface SkeletonProps {
  className?: string;
}

export function Skeleton({ className }: SkeletonProps) {
  return (
    <div
      className={cn(
        'animate-pulse rounded-md bg-zinc-200 dark:bg-zinc-800',
        className
      )}
    />
  );
}

// 项目卡片骨架屏
export function ProjectCardSkeleton() {
  return (
    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-4 space-y-3">
      <Skeleton className="h-5 w-3/4" />
      <Skeleton className="h-4 w-1/2" />
    </div>
  );
}

// 消息骨架屏
export function MessageSkeleton({ isUser = false }: { isUser?: boolean }) {
  return (
    <div className={cn('flex gap-3', isUser ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'max-w-[80%] rounded-lg px-4 py-3 space-y-2',
          isUser
            ? 'bg-blue-600/20'
            : 'bg-zinc-100 dark:bg-zinc-800'
        )}
      >
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-4 w-32" />
      </div>
    </div>
  );
}

// 页面加载骨架屏
export function PageSkeleton() {
  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-zinc-950 animate-pulse">
      {/* 导航栏骨架 */}
      <div className="border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
        <div className="max-w-6xl mx-auto px-4 py-4 flex items-center justify-between">
          <Skeleton className="h-6 w-24" />
          <Skeleton className="h-8 w-8 rounded-full" />
        </div>
      </div>

      {/* 内容区骨架 */}
      <div className="max-w-6xl mx-auto px-4 py-12">
        <div className="max-w-2xl mx-auto text-center space-y-4 mb-16">
          <Skeleton className="h-10 w-64 mx-auto" />
          <Skeleton className="h-6 w-48 mx-auto" />
          <Skeleton className="h-32 w-full rounded-lg" />
          <Skeleton className="h-12 w-full rounded-full" />
        </div>
      </div>
    </div>
  );
}

// 编辑器页骨架屏
export function EditorSkeleton() {
  return (
    <div className="flex flex-col h-screen bg-zinc-950">
      {/* 顶部导航骨架 */}
      <div className="flex items-center justify-between px-4 py-2 border-b border-zinc-800 bg-zinc-900">
        <div className="flex items-center gap-4">
          <Skeleton className="h-8 w-8 rounded" />
          <Skeleton className="h-5 w-40" />
        </div>
        <Skeleton className="h-8 w-8 rounded-full" />
      </div>

      {/* 主内容区骨架 */}
      <div className="flex-1 flex">
        {/* 左侧对话区 */}
        <div className="w-1/2 border-r border-zinc-800 p-4 space-y-4">
          <MessageSkeleton />
          <MessageSkeleton isUser />
          <MessageSkeleton />
        </div>

        {/* 右侧预览区 */}
        <div className="w-1/2 p-4">
          <Skeleton className="h-full w-full rounded-lg" />
        </div>
      </div>
    </div>
  );
}
