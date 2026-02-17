'use client';

import { useEffect, useState, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Textarea } from '@/components/ui/textarea';
import { Loader } from '@/components/ai-elements/loader';
import { MimoLoader } from '@/components/ai-elements/mimo-loader';
import { ScrollText, Sparkles, ChevronLeft, Save, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { parsePromptFile, buildPromptFile, type ParsedPrompt } from '@/lib/prompt-parser';

interface PromptItem {
  /** File path, e.g. prompts/npc-wizard.js */
  filePath: string;
  /** Parsed metadata + content (null if file didn't match convention) */
  parsed: ParsedPrompt | null;
  /** Raw file content (fallback display when parsing fails) */
  raw: string;
}

interface PromptsPanelProps {
  projectId: string;
  version: number;
  onOrganizePrompts?: () => void;
}

export function PromptsPanel({ projectId, version, onOrganizePrompts }: PromptsPanelProps) {
  const t = useTranslations();
  const [prompts, setPrompts] = useState<PromptItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');

  // Fetch prompt files and their contents
  const fetchPrompts = useCallback(async () => {
    if (version <= 0) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/files?version=${version}`);
      if (!res.ok) { setPrompts([]); return; }

      const data = await res.json();
      const fileMap = data.files as Record<string, string>;
      const promptPaths = Object.keys(fileMap).filter(
        (path) =>
          (path.startsWith('prompts/') || path.startsWith('prompt/')) &&
          path.endsWith('.js')
      );

      // Fetch content for each prompt file in parallel
      const items = await Promise.all(
        promptPaths.map(async (filePath): Promise<PromptItem> => {
          try {
            const r = await fetch(`/api/projects/${projectId}/file?path=${encodeURIComponent(filePath)}&version=${version}`);
            if (!r.ok) return { filePath, parsed: null, raw: '' };
            const { content } = await r.json();
            return { filePath, parsed: parsePromptFile(content), raw: content };
          } catch {
            return { filePath, parsed: null, raw: '' };
          }
        })
      );

      setPrompts(items);
    } catch {
      setPrompts([]);
    } finally {
      setIsLoading(false);
    }
  }, [projectId, version]);

  useEffect(() => { fetchPrompts(); }, [fetchPrompts]);

  // When selecting a prompt, populate the editor
  function selectPrompt(filePath: string) {
    console.log('[PromptsPanel] selectPrompt called:', filePath);
    const item = prompts.find((p) => p.filePath === filePath);
    console.log('[PromptsPanel] found item:', !!item, 'prompts count:', prompts.length);
    if (!item) return;
    setSelectedPath(filePath);
    setEditContent(item.parsed?.content ?? item.raw);
    setSaveState('idle');
    console.log('[PromptsPanel] state updated, selectedPath =', filePath);
  }

  function goBack() {
    setSelectedPath(null);
    setSaveState('idle');
  }

  // Save edited prompt content
  async function handleSave() {
    if (!selectedPath) return;
    const item = prompts.find((p) => p.filePath === selectedPath);
    if (!item) return;

    setSaveState('saving');
    try {
      let newFileContent: string;
      if (item.parsed) {
        // Rebuild the .js file with the convention structure
        newFileContent = buildPromptFile({ ...item.parsed, content: editContent });
      } else {
        // Fallback: save raw
        newFileContent = editContent;
      }

      const res = await fetch(`/api/projects/${projectId}/file`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: selectedPath, content: newFileContent }),
      });

      if (res.ok) {
        // Update local state
        setPrompts((prev) =>
          prev.map((p) =>
            p.filePath === selectedPath
              ? { ...p, parsed: p.parsed ? { ...p.parsed, content: editContent } : null, raw: newFileContent }
              : p
          )
        );
        setSaveState('saved');
        setTimeout(() => setSaveState('idle'), 1500);
      } else {
        setSaveState('idle');
      }
    } catch {
      setSaveState('idle');
    }
  }

  // Debug render state
  console.log('[PromptsPanel] render — selectedPath:', selectedPath, 'prompts:', prompts.length, 'isLoading:', isLoading);

  // --- Loading ---
  if (isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <MimoLoader />
      </div>
    );
  }

  // --- Empty state ---
  if (prompts.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 px-4 text-center">
        <span className="text-sm text-muted-foreground">{t('common.noPrompts')}</span>
        {onOrganizePrompts && (
          <Button variant="outline" size="sm" className="gap-1.5" onClick={onOrganizePrompts}>
            <Sparkles className="h-3.5 w-3.5" />
            {t('common.organizePrompts')}
          </Button>
        )}
      </div>
    );
  }

  // --- Detail / edit view ---
  if (selectedPath) {
    const item = prompts.find((p) => p.filePath === selectedPath);
    const displayName = item?.parsed?.name || selectedPath.split('/').pop()?.replace('.js', '') || selectedPath;
    const description = item?.parsed?.description || '';

    return (
      <div className="flex-1 flex flex-col min-h-0">
        {/* Header */}
        <div className="border-b border-border flex items-center gap-1 px-2 py-1.5 bg-muted">
          <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" onClick={goBack}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <div className="flex-1 min-w-0">
            <div className="text-xs font-medium truncate">{displayName}</div>
            {description && (
              <div className="text-[10px] text-muted-foreground truncate">{description}</div>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            className={cn(
              "h-7 gap-1 text-xs shrink-0",
              saveState === 'saved' && "text-green-600"
            )}
            disabled={saveState === 'saving'}
            onClick={handleSave}
          >
            {saveState === 'saving' ? (
              <Loader className="h-3 w-3" />
            ) : saveState === 'saved' ? (
              <Check className="h-3 w-3" />
            ) : (
              <Save className="h-3 w-3" />
            )}
            {saveState === 'saving'
              ? t('common.saving')
              : saveState === 'saved'
                ? t('common.saved')
                : t('common.savePrompt')}
          </Button>
        </div>

        {/* Editor */}
        <div className="flex-1 p-2 min-h-0">
          <Textarea
            value={editContent}
            onChange={(e) => { setEditContent(e.target.value); setSaveState('idle'); }}
            className="h-full resize-none text-sm font-mono leading-relaxed"
            placeholder={t('common.promptContent')}
          />
        </div>
      </div>
    );
  }

  // --- List view ---
  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="h-10 border-b border-border flex items-center px-3 bg-muted">
        <span className="text-xs text-muted-foreground font-medium">{t('common.prompts')}</span>
      </div>
      <ScrollArea className="flex-1">
        <div className="p-2 space-y-0.5">
          {prompts.map((item) => {
            const displayName = item.parsed?.name || item.filePath.split('/').pop()?.replace('.js', '') || item.filePath;
            const description = item.parsed?.description || '';
            return (
              <button
                key={item.filePath}
                className="w-full flex items-start gap-2 px-2 py-2 rounded-md text-left hover:bg-accent/50 transition-colors"
                onClick={() => selectPrompt(item.filePath)}
              >
                <ScrollText className="h-4 w-4 flex-shrink-0 text-muted-foreground mt-0.5" />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium truncate">{displayName}</div>
                  {description && (
                    <div className="text-xs text-muted-foreground truncate">{description}</div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}
