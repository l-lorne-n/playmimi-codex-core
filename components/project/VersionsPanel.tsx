'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Eye, RotateCcw } from 'lucide-react';
import { GitHubSection } from './GitHubSection';
import { cn } from '@/lib/utils';

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  versionCreated?: number;
}

interface VersionEntry {
  version: number;
  messageId: string;
  content: string;
}

interface VersionsPanelProps {
  projectId: string;
  currentVersion: number;
  messages: Message[];
  previewingVersion: number | null;
  onPreviewVersion: (version: number) => void;
  onRestore: (version: number) => void;
  onExitPreview: () => void;
}

export function VersionsPanel({
  projectId,
  currentVersion,
  messages,
  previewingVersion,
  onPreviewVersion,
  onRestore,
  onExitPreview,
}: VersionsPanelProps) {
  const t = useTranslations();

  const versions = useMemo<VersionEntry[]>(() => {
    return messages
      .filter((m): m is Message & { versionCreated: number } =>
        m.role === 'assistant' && m.versionCreated != null
      )
      .map((m) => ({
        version: m.versionCreated,
        messageId: m.id,
        content: m.content.slice(0, 60),
      }))
      .sort((a, b) => b.version - a.version);
  }, [messages]);

  return (
    <div className="flex flex-col h-full" data-testid="versions-panel">
      {/* Header */}
      <div className="h-10 border-b border-border flex items-center px-3 bg-muted">
        <span className="text-xs text-muted-foreground font-medium">
          {t('common.versions')}
        </span>
      </div>

      {/* GitHub Push */}
      <GitHubSection projectId={projectId} currentVersion={currentVersion} />

      <Separator />

      {/* Version History label */}
      <div className="px-3 py-2 text-xs font-medium text-muted-foreground">
        {t('common.versionHistory')}
      </div>

      {/* Version list */}
      {versions.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground px-4 text-center">
          {t('common.noVersions')}
        </div>
      ) : (
        <ScrollArea className="flex-1">
          <div className="px-2 pb-2 space-y-1">
            {versions.map(({ version, content }) => {
              const isCurrent = version === currentVersion;
              const isPreviewing = previewingVersion === version;

              return (
                <div
                  key={version}
                  className={cn(
                    'relative rounded-md transition-colors',
                    isPreviewing && 'bg-accent'
                  )}
                >
                  {/* Blue indicator for previewing version */}
                  {isPreviewing && (
                    <div className="absolute left-0 top-1.5 bottom-1.5 w-0.5 bg-blue-500 rounded-r" />
                  )}

                  <button
                    data-testid={`version-entry-${version}`}
                    type="button"
                    className={cn(
                      'w-full rounded-md px-2.5 py-2 text-left transition-colors',
                      'hover:bg-accent/50'
                    )}
                    onClick={() => {
                      if (isCurrent && previewingVersion !== null) {
                        onExitPreview();
                      } else if (!isCurrent) {
                        onPreviewVersion(version);
                      }
                    }}
                  >
                    <div className="flex items-center gap-2">
                      {/* Version badge */}
                      <span
                        className={cn(
                          'inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium',
                          isCurrent
                            ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-400'
                            : 'bg-muted text-muted-foreground'
                        )}
                      >
                        v{version}
                      </span>

                      {isCurrent && (
                        <span className="text-[10px] text-green-600 dark:text-green-400 font-medium">
                          {t('common.currentVersion')}
                        </span>
                      )}

                      {isPreviewing && !isCurrent && (
                        <Eye className="h-3 w-3 text-blue-500 ml-auto" />
                      )}
                    </div>

                    {/* Content summary */}
                    {content && (
                      <p className="text-[11px] text-muted-foreground mt-1 line-clamp-2 leading-relaxed">
                        {content}
                      </p>
                    )}
                  </button>

                  {/* Restore button for non-current versions */}
                  {!isCurrent && isPreviewing && (
                    <div className="flex gap-1.5 px-2.5 pb-2">
                      <Button
                        data-testid={`restore-version-${version}`}
                        variant="outline"
                        size="sm"
                        className="h-6 text-[10px] px-2"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRestore(version);
                        }}
                      >
                        <RotateCcw className="h-3 w-3 mr-1" />
                        {t('common.restoreVersion')}
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}
