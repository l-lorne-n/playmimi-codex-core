'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { Plus, MessageSquare, MoreHorizontal, Trash2, Pencil } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import Image from 'next/image';

interface SidebarProject {
  id: string;
  title: string;
}

interface ProjectsPanelProps {
  projects: SidebarProject[];
  currentProjectId: string;
  onNavigate?: (projectId: string) => void;
  onDelete: (projectId: string) => void;
  onRename: (project: { id: string; title: string }) => void;
  onNewChat: () => void;
  onCloseMenu?: () => void;
}

export function ProjectsPanel({
  projects,
  currentProjectId,
  onNavigate,
  onDelete,
  onRename,
  onNewChat,
  onCloseMenu,
}: ProjectsPanelProps) {
  const t = useTranslations();
  const router = useRouter();

  function handleNavigate(projectId: string) {
    if (onNavigate) {
      onNavigate(projectId);
    } else {
      router.push(`/project/${projectId}`);
    }
    onCloseMenu?.();
  }

  return (
    <div className="flex flex-col h-full">
      {/* Logo */}
      <div className="h-12 border-b border-border flex items-center px-3">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            router.push('/');
            onCloseMenu?.();
          }}
          className="block hover:opacity-80 transition-opacity cursor-pointer"
        >
          <Image
            src="/image/mimo_logo_main_full.png"
            alt="Mimo"
            width={120}
            height={40}
            className="h-6 w-auto"
          />
        </a>
      </div>

      {/* New Chat button */}
      <div className="p-3">
        <Button
          variant="outline"
          className="w-full justify-start text-sm font-normal"
          onClick={() => {
            onNewChat();
            onCloseMenu?.();
          }}
        >
          <Plus className="h-4 w-4 mr-2" />
          {t('common.newChat')}
        </Button>
      </div>

      {/* Project list */}
      <div className="flex-1 flex flex-col min-h-0">
        <div className="px-3 py-2">
          <span className="text-xs font-medium text-muted-foreground">{t('common.recents')}</span>
        </div>
        <ScrollArea className="flex-1 px-1">
          <div className="space-y-0.5">
            {projects.map((proj) => (
              <div
                key={proj.id}
                className={cn(
                  "group relative px-2 py-1 rounded-md overflow-hidden",
                  proj.id === currentProjectId
                    ? "bg-accent"
                    : "hover:bg-accent/50"
                )}
              >
                <button
                  onClick={() => handleNavigate(proj.id)}
                  className={cn(
                    "w-full flex items-center gap-2 py-2 md:py-1 pr-6 text-sm text-left min-w-0",
                    proj.id === currentProjectId
                      ? "text-foreground"
                      : "text-foreground/80"
                  )}
                >
                  <MessageSquare className="h-4 w-4 flex-shrink-0 opacity-50" />
                  <span className="truncate">{proj.title}</span>
                </button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button className="absolute right-1 top-1/2 -translate-y-1/2 p-2 md:p-1 rounded opacity-100 md:opacity-0 group-hover:opacity-100 hover:bg-accent transition-opacity">
                      <MoreHorizontal className="h-4 w-4 text-muted-foreground" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-40">
                    <DropdownMenuItem
                      onClick={() => onRename({ id: proj.id, title: proj.title })}
                    >
                      <Pencil className="h-4 w-4 mr-2" />
                      {t('common.rename')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => onDelete(proj.id)}
                      className="text-red-600 focus:text-red-600"
                    >
                      <Trash2 className="h-4 w-4 mr-2" />
                      {t('common.delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ))}
          </div>
        </ScrollArea>
      </div>
    </div>
  );
}
