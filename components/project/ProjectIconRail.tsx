'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { FolderOpen, MessageSquare, ScrollText, Image as ImageIcon, GitBranch, Code2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import NextImage from 'next/image';

export type TabId = 'chat' | 'prompts' | 'assets' | 'versions' | 'code';

interface ProjectIconRailProps {
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
  onProjectsClick: () => void;
  className?: string;
}

const tabs: { id: TabId; icon: typeof FolderOpen; labelKey: string }[] = [
  { id: 'chat', icon: MessageSquare, labelKey: 'common.chat' },
  { id: 'prompts', icon: ScrollText, labelKey: 'common.prompts' },
  { id: 'assets', icon: ImageIcon, labelKey: 'common.assets' },
  { id: 'versions', icon: GitBranch, labelKey: 'common.versions' },
  { id: 'code', icon: Code2, labelKey: 'common.code' },
];

export function ProjectIconRail({ activeTab, onTabChange, onProjectsClick, className }: ProjectIconRailProps) {
  const t = useTranslations();

  return (
    <TooltipProvider delayDuration={300}>
      <div className={cn("w-14 bg-muted border-r border-border flex flex-col items-center", className)}>
        {/* Logo at top */}
        <a href="/" className="flex items-center justify-center h-12 w-full border-b border-border hover:opacity-80 transition-opacity">
          <NextImage
            src="/image/mimo_logo.png"
            alt="Mimo"
            width={28}
            height={28}
            className="h-7 w-7"
          />
        </a>

        <div className="flex flex-col items-center py-2 gap-1 w-full">
          {/* Projects button — opens drawer */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="w-11 h-11 flex flex-col items-center justify-center gap-0.5 rounded-md text-muted-foreground hover:text-foreground"
                onClick={onProjectsClick}
              >
                <FolderOpen className="h-[18px] w-[18px]" />
                <span className="text-[9px] leading-none font-medium">{t('common.projects')}</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={4}>
              {t('common.projects')}
            </TooltipContent>
          </Tooltip>

          {/* Content tabs */}
          {tabs.map(({ id, icon: Icon, labelKey }) => (
            <Tooltip key={id}>
              <TooltipTrigger asChild>
                <Button
                  data-testid={`project-tab-${id}`}
                  variant="ghost"
                  size="icon"
                  className={cn(
                    "w-11 h-11 flex flex-col items-center justify-center gap-0.5 rounded-md relative",
                    activeTab === id
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                  onClick={() => onTabChange(id)}
                >
                  {activeTab === id && (
                    <div className="absolute left-0 top-1.5 bottom-1.5 w-0.5 bg-foreground rounded-r" />
                  )}
                  <Icon className="h-[18px] w-[18px]" />
                  <span className="text-[9px] leading-none font-medium">{t(labelKey)}</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={4}>
                {t(labelKey)}
              </TooltipContent>
            </Tooltip>
          ))}
        </div>
      </div>
    </TooltipProvider>
  );
}
