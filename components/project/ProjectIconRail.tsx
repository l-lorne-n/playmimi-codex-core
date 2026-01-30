'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { FolderOpen, MessageSquare, ScrollText, Image as ImageIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import NextImage from 'next/image';

export type TabId = 'projects' | 'chat' | 'prompts' | 'assets';

interface ProjectIconRailProps {
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
  className?: string;
}

const tabs: { id: TabId; icon: typeof FolderOpen; labelKey: string }[] = [
  { id: 'projects', icon: FolderOpen, labelKey: 'common.projects' },
  { id: 'chat', icon: MessageSquare, labelKey: 'common.chat' },
  { id: 'prompts', icon: ScrollText, labelKey: 'common.prompts' },
  { id: 'assets', icon: ImageIcon, labelKey: 'common.assets' },
];

export function ProjectIconRail({ activeTab, onTabChange, className }: ProjectIconRailProps) {
  const t = useTranslations();

  return (
    <TooltipProvider delayDuration={300}>
      <div className={cn("w-12 bg-muted border-r border-border flex flex-col items-center py-2 gap-1", className)}>
        {tabs.map(({ id, icon: Icon, labelKey }) => (
          <Tooltip key={id}>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  "w-10 h-10 flex flex-col items-center justify-center gap-0.5 rounded-md relative",
                  activeTab === id
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
                onClick={() => onTabChange(id)}
              >
                {activeTab === id && (
                  <div className="absolute left-0 top-1.5 bottom-1.5 w-0.5 bg-foreground rounded-r" />
                )}
                <Icon className="h-4 w-4" />
                <span className="text-[9px] leading-none font-medium">{t(labelKey)}</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={4}>
              {t(labelKey)}
            </TooltipContent>
          </Tooltip>
        ))}

        <div className="flex-1" />

        {/* Logo at bottom */}
        <a href="/" className="block hover:opacity-80 transition-opacity p-1">
          <NextImage
            src="/image/mimo_logo.png"
            alt="Mimo"
            width={24}
            height={24}
            className="h-6 w-6"
          />
        </a>
      </div>
    </TooltipProvider>
  );
}
