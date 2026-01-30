'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Loader } from '@/components/ai-elements/loader';
import { ScrollText } from 'lucide-react';

interface PromptsPanelProps {
  projectId: string;
  version: number;
}

export function PromptsPanel({ projectId, version }: PromptsPanelProps) {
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
      <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground px-4 text-center">
        {t('common.noPrompts')}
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
