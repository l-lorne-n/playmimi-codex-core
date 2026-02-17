'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Loader } from '@/components/ai-elements/loader';
import { MimoLoader } from '@/components/ai-elements/mimo-loader';
import { FileIcon, Image as ImageIcon } from 'lucide-react';

interface AssetFile {
  path: string;
  url: string;
}

interface AssetsPanelProps {
  projectId: string;
  version: number;
}

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp'];

function isImageFile(path: string): boolean {
  const lower = path.toLowerCase();
  return IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function AssetsPanel({ projectId, version }: AssetsPanelProps) {
  const t = useTranslations();
  const [files, setFiles] = useState<AssetFile[]>([]);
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
        const assetFiles: AssetFile[] = Object.entries(fileMap)
          .filter(([path]) => path.startsWith('assets/'))
          .map(([path, url]) => ({ path, url }));
        setFiles(assetFiles);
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
        <MimoLoader />
      </div>
    );
  }

  if (files.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground px-4 text-center">
        {t('common.noAssets')}
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      <div className="h-10 border-b border-border flex items-center px-3 bg-muted">
        <span className="text-xs text-muted-foreground font-medium">{t('common.assets')}</span>
      </div>
      <ScrollArea className="flex-1">
        <div className="p-2 space-y-0.5">
          {files.map(({ path, url }) => {
            const fileName = path.split('/').pop() || path;
            const isImage = isImageFile(path);
            return (
              <div
                key={path}
                className="flex items-center gap-2 px-2 py-1.5 rounded-md text-sm text-foreground/80 hover:bg-accent/50"
              >
                {isImage ? (
                  <img
                    src={url}
                    alt={fileName}
                    className="h-8 w-8 rounded object-cover flex-shrink-0 bg-muted"
                  />
                ) : (
                  <FileIcon className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
                )}
                <span className="truncate">{fileName}</span>
              </div>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}
