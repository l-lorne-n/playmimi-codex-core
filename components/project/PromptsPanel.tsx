'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Loader } from '@/components/ai-elements/loader';
import { ScrollText, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface PromptsPanelProps {
  projectId: string;
  version: number;
  onOrganizePrompts?: () => void;
}

export function PromptsPanel({ projectId, version, onOrganizePrompts }: PromptsPanelProps) {
  const t = useTranslations();
  const [files, setFiles] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (version <= 0) {
      setIsLoading(false);
      return;
    }

    async function fetchFiles() {
      setIsLoading(true);
      try {
        const res = await fetch(`/api/projects/${projectId}/files?version=${version}`);
        if (!res.ok) {
          setFiles([]);
          return;
        }
        const data = await res.json();
        const fileMap = data.files as Record<string, string>;
        const promptFiles = Object.keys(fileMap).filter(
          (path) =>
            (path.startsWith('prompts/') || path.startsWith('prompt/')) &&
            path.endsWith('.js')
        );
        setFiles(promptFiles);
      } catch {
        setFiles([]);
      } finally {
        setIsLoading(false);
      }
    }

    fetchFiles();
  }, [projectId, version]);

  if (isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader className="h-6 w-6" />
      </div>
    );
  }

  if (files.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 px-4 text-center">
        <span className="text-sm text-muted-foreground">{t('common.noPrompts')}</span>
        {onOrganizePrompts && (
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={onOrganizePrompts}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {t('common.organizePrompts')}
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      <div className="h-10 border-b border-border flex items-center px-3 bg-muted">
        <span className="text-xs text-muted-foreground font-medium">{t('common.prompts')}</span>
      </div>
      <ScrollArea className="flex-1">
        <div className="p-2 space-y-0.5">
          {files.map((filePath) => {
            const fileName = filePath.split('/').pop() || filePath;
            return (
              <div
                key={filePath}
                className="flex items-center gap-2 px-2 py-1.5 rounded-md text-sm text-foreground/80 hover:bg-accent/50"
              >
                <ScrollText className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
                <span className="truncate">{fileName}</span>
              </div>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}
