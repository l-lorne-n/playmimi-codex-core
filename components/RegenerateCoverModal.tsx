'use client';

import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Loader } from '@/components/ai-elements/loader';
import { Sparkles, ImagePlus } from 'lucide-react';

interface RegenerateCoverModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  projectTitle: string;
  onCoverGenerated: (coverUrl: string) => void;
}

// 生成图片的价格（显示用）
const IMAGE_GENERATION_PRICE = '$0.02';

export function RegenerateCoverModal({
  open,
  onOpenChange,
  projectId,
  projectTitle,
  onCoverGenerated,
}: RegenerateCoverModalProps) {
  const t = useTranslations();
  const [isLoadingPrompt, setIsLoadingPrompt] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState<string | null>(null);

  // 当对话框打开时，自动加载 AI 生成的提示词
  useEffect(() => {
    if (open) {
      loadPrompt();
    } else {
      // 关闭时重置状态
      setPrompt('');
      setError(null);
    }
  }, [open, projectId]);

  async function loadPrompt() {
    setIsLoadingPrompt(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/cover-prompt`, {
        method: 'POST',
      });
      if (!res.ok) {
        throw new Error('Failed to generate prompt');
      }
      const data = await res.json();
      setPrompt(data.prompt);
    } catch (err) {
      console.error('Failed to load prompt:', err);
      setError(t('publish.regenerateCover.promptError'));
    } finally {
      setIsLoadingPrompt(false);
    }
  }

  async function handleGenerate() {
    if (!prompt.trim()) return;

    setIsGenerating(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/cover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: prompt.trim(),
          regenerate: true,
        }),
      });

      if (!res.ok) {
        throw new Error('Failed to generate cover');
      }

      const data = await res.json();
      onCoverGenerated(data.coverUrl);
      onOpenChange(false);
    } catch (err) {
      console.error('Failed to generate cover:', err);
      setError(t('publish.regenerateCover.generateError'));
    } finally {
      setIsGenerating(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ImagePlus className="h-5 w-5" />
            {t('publish.regenerateCover.title')}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-4">
          {/* 提示词区域 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium text-zinc-700">
                {t('publish.regenerateCover.promptLabel')}
              </label>
              <button
                onClick={loadPrompt}
                disabled={isLoadingPrompt}
                className="text-xs text-blue-600 hover:text-blue-700 flex items-center gap-1 disabled:opacity-50"
              >
                <Sparkles className="h-3 w-3" />
                {t('publish.regenerateCover.regeneratePrompt')}
              </button>
            </div>

            {isLoadingPrompt ? (
              <div className="flex items-center justify-center h-32 bg-zinc-50 rounded-lg">
                <div className="flex flex-col items-center gap-2">
                  <Loader className="h-6 w-6" />
                  <span className="text-sm text-zinc-500">
                    {t('publish.regenerateCover.loadingPrompt')}
                  </span>
                </div>
              </div>
            ) : (
              <Textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={t('publish.regenerateCover.promptPlaceholder')}
                className="min-h-32 resize-none"
                disabled={isGenerating}
              />
            )}
          </div>

          {/* 错误信息 */}
          {error && (
            <p className="text-sm text-red-500">{error}</p>
          )}

          {/* 生成按钮 */}
          <Button
            onClick={handleGenerate}
            disabled={isLoadingPrompt || isGenerating || !prompt.trim()}
            className="w-full"
          >
            {isGenerating ? (
              <span className="flex items-center gap-2">
                <Loader className="h-4 w-4" />
                {t('publish.regenerateCover.generating')}
              </span>
            ) : (
              <span className="flex items-center gap-2">
                <ImagePlus className="h-4 w-4" />
                {t('publish.regenerateCover.generate')} ({IMAGE_GENERATION_PRICE})
              </span>
            )}
          </Button>

          <p className="text-xs text-zinc-500 text-center">
            {t('publish.regenerateCover.priceNote')}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
