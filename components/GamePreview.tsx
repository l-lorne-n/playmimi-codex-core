'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertCircle, ArrowLeft, Eye, ExternalLink, Loader2, RefreshCw } from 'lucide-react';

import {
  WebPreview,
  WebPreviewBody,
  WebPreviewNavigation,
  WebPreviewNavigationButton,
} from '@/components/ai-elements/web-preview';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface TscDiagnostic {
  file: string;
  line: number;
  column: number;
  message: string;
  severity: 'error' | 'warning';
  code: number;
}

interface PreviewRoutePayload {
  ok: true;
  preview: {
    target: 'live' | 'history';
    readonly: boolean;
    requestedVersion: number | null;
    durableProjectVersion: number;
    url: string;
    healthUrl: string;
    runtime: {
      status: 'starting' | 'ready' | 'failed';
      error: string | null;
      strategy: 'package-dev' | 'next-dev' | 'vite-dev' | 'static-http-server';
      installStatus: 'skipped' | 'ran';
      installReason: string;
      command: string[];
      logPath: string;
    };
  };
  session?: {
    id?: string;
    status?: string;
    baseVersion?: number;
    workspaceVersion?: number;
  };
}

interface PreviewRouteErrorPayload {
  ok?: false;
  error?: {
    code?: string;
    message?: string;
  };
}

interface ResolvedPreview {
  url: string;
  target: 'live' | 'history';
  readonly: boolean;
  requestedVersion: number | null;
  durableProjectVersion: number | null;
  runtimeStatus: 'starting' | 'ready' | 'failed' | 'direct';
  workspaceVersion: number | null;
}

type PreviewErrorState = {
  title: string;
  description: string;
  code?: string;
};

type CachedPreviewResult = ResolvedPreview;

const previewResultCache = new Map<string, CachedPreviewResult>();
const previewInFlightRequests = new Map<string, Promise<ResolvedPreview>>();
const LIVE_IFRAME_LOAD_TIMEOUT_MS = 30_000;
const HISTORY_IFRAME_LOAD_TIMEOUT_MS = 90_000;
const LIVE_PREVIEW_REVALIDATE_MS = 45_000;

interface GamePreviewProps {
  className?: string;
  isUpdating?: boolean;
  previewUrl?: string | null;
  sessionId?: string | null;
  previewVersion?: number | null;
  previewRevision?: string | null;
  projectTitle?: string;
  showReturnToLive?: boolean;
  onReturnToLive?: () => void;
  tscDiagnostics?: TscDiagnostic[];
}

function buildPreviewError(
  t: ReturnType<typeof useTranslations>,
  code?: string,
  fallbackMessage?: string,
): PreviewErrorState {
  switch (code) {
    case 'preview_session_missing':
      return {
        title: t('gamePreview.unavailableTitle'),
        description: fallbackMessage || t('gamePreview.unavailableDescription'),
        code,
      };
    case 'preview_dependency_install_failed':
      return {
        title: t('gamePreview.installFailedTitle'),
        description: fallbackMessage || t('gamePreview.installFailedDescription'),
        code,
      };
    case 'preview_supervisor_start_failed':
    case 'preview_entrypoint_missing':
    case 'preview_manifest_invalid':
      return {
        title: t('gamePreview.bootFailedTitle'),
        description: fallbackMessage || t('gamePreview.bootFailedDescription'),
        code,
      };
    case 'preview_healthcheck_failed':
      return {
        title: t('gamePreview.unreachableTitle'),
        description: fallbackMessage || t('gamePreview.unreachableDescription'),
        code,
      };
    case 'preview_invalid_historical_version':
      return {
        title: t('gamePreview.invalidVersionTitle'),
        description: fallbackMessage || t('gamePreview.invalidVersionDescription'),
        code,
      };
    default:
      return {
        title: t('gamePreview.unavailableTitle'),
        description: fallbackMessage || t('gamePreview.unavailableDescription'),
        code,
      };
  }
}

function getRuntimeFailureDescription(
  t: ReturnType<typeof useTranslations>,
  code: string,
  fallbackMessage?: string,
): string {
  const nextError = buildPreviewError(t, code);
  if (!fallbackMessage) {
    return nextError.description;
  }

  const normalizedMessage = fallbackMessage.trim();
  if (!normalizedMessage) {
    return nextError.description;
  }

  const looksLikeStackTrace = normalizedMessage.includes('\n')
    || normalizedMessage.includes('Error:')
    || normalizedMessage.includes('ENOENT')
    || normalizedMessage.includes(' at ')
    || normalizedMessage.includes('.playmimi-preview/')
    || normalizedMessage.length > 180;

  return looksLikeStackTrace ? nextError.description : normalizedMessage;
}

function DiagnosticsPanel({ tscDiagnostics }: { tscDiagnostics?: TscDiagnostic[] }) {
  if (!tscDiagnostics || tscDiagnostics.length === 0) {
    return null;
  }

  return (
    <div className="border-t border-border bg-background/95 px-3 py-2">
      <div className="mb-2 flex items-center gap-2 text-xs font-medium text-amber-600 dark:text-amber-300">
        <AlertCircle className="h-3.5 w-3.5" />
        <span>{tscDiagnostics.length} TypeScript diagnostics</span>
      </div>
      <div className="max-h-24 space-y-1 overflow-auto font-mono text-[11px]">
        {tscDiagnostics.map((diag, index) => (
          <div
            key={`${diag.file}-${diag.line}-${diag.column}-${index}`}
            className={cn(
              'rounded border px-2 py-1.5',
              diag.severity === 'error'
                ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/70 dark:bg-red-950/60 dark:text-red-300'
                : 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300',
            )}
          >
            <span className="text-muted-foreground">
              {diag.file}:{diag.line}:{diag.column}
            </span>
            {' - TS'}
            {diag.code}
            {': '}
            {diag.message}
          </div>
        ))}
      </div>
    </div>
  );
}

export function GamePreview({
  className,
  isUpdating,
  previewUrl,
  sessionId,
  previewVersion,
  previewRevision,
  projectTitle,
  showReturnToLive = false,
  onReturnToLive,
  tscDiagnostics,
}: GamePreviewProps) {
  const t = useTranslations();
  const [resolvedPreview, setResolvedPreview] = useState<ResolvedPreview | null>(null);
  const [isResolving, setIsResolving] = useState(false);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [errorState, setErrorState] = useState<PreviewErrorState | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const previewRequestKey = useMemo(() => {
    if (!sessionId) {
      return null;
    }

    return `${sessionId}:${previewVersion ?? 'live'}:${previewRevision ?? 'base'}`;
  }, [previewRevision, previewVersion, sessionId]);

  const requestPath = useMemo(() => {
    if (!previewRequestKey || !sessionId) {
      return null;
    }

    const params = new URLSearchParams();
    if (previewVersion != null) {
      params.set('version', String(previewVersion));
    }

    const query = params.toString();
    return `/api/chat/codex/sessions/${sessionId}/preview${query ? `?${query}` : ''}`;
  }, [previewRequestKey, previewVersion, sessionId]);

  useEffect(() => {
    let cancelled = false;

    async function resolvePreview() {
      setIframeLoaded(false);
      setErrorState(null);

      if (previewUrl) {
        setResolvedPreview({
          url: previewUrl,
          target: previewVersion != null ? 'history' : 'live',
          readonly: previewVersion != null,
          requestedVersion: previewVersion ?? null,
          durableProjectVersion: null,
          runtimeStatus: 'direct',
          workspaceVersion: null,
        });
        setIsResolving(false);
        return;
      }

      if (!requestPath) {
        setResolvedPreview(null);
        setIsResolving(false);
        setErrorState(buildPreviewError(
          t,
          'preview_session_missing',
          previewVersion != null
            ? 'Historical preview is unavailable because there is no active Codex session for this project.'
            : 'Live preview is unavailable because there is no active Codex session for this project.',
        ));
        return;
      }

      setIsResolving(true);

      try {
        const isLivePreviewRequest = previewVersion == null;
        const canReuseCachedPreview = Boolean(previewRequestKey) && reloadNonce === 0 && !isLivePreviewRequest;
        const cachedPreview = canReuseCachedPreview
          ? previewResultCache.get(previewRequestKey!)
          : undefined;
        if (cachedPreview) {
          setResolvedPreview(cachedPreview);
          setIsResolving(false);
          return;
        }

        const fetchPreview = async () => {
          const response = await fetch(requestPath, { cache: 'no-store' });
          const payload = await response.json().catch(() => null) as PreviewRoutePayload | PreviewRouteErrorPayload | null;

          if (!response.ok || !payload || !(('ok' in payload)) || payload.ok !== true) {
            const errorPayload = payload as PreviewRouteErrorPayload | null;
            throw buildPreviewError(
              t,
              errorPayload?.error?.code,
              errorPayload?.error?.message,
            );
          }

          const preview = payload.preview;
          if (preview.runtime.status === 'failed') {
            throw buildPreviewError(
              t,
              'preview_supervisor_start_failed',
              getRuntimeFailureDescription(t, 'preview_supervisor_start_failed', preview.runtime.error || undefined),
            );
          }

          return {
            url: preview.url,
            target: preview.target,
            readonly: preview.readonly,
            requestedVersion: preview.requestedVersion,
            durableProjectVersion: preview.durableProjectVersion,
            runtimeStatus: preview.runtime.status,
            workspaceVersion: payload.session?.workspaceVersion ?? null,
          } satisfies ResolvedPreview;
        };

        const inFlightRequest = canReuseCachedPreview
          ? previewInFlightRequests.get(previewRequestKey!)
          : null;
        const requestPromise = inFlightRequest ?? fetchPreview();

        if (canReuseCachedPreview && !inFlightRequest) {
          previewInFlightRequests.set(previewRequestKey!, requestPromise);
        }

        let previewResult: ResolvedPreview;
        try {
          previewResult = await requestPromise;
        } catch (error) {
          const errorCode = error && typeof error === 'object' && 'code' in error
            ? (error as { code?: string }).code
            : undefined;
          const canRetryTransient = canReuseCachedPreview
            && errorCode === 'preview_healthcheck_failed'
            && !inFlightRequest;
          if (!canRetryTransient) {
            throw error;
          }
          previewInFlightRequests.delete(previewRequestKey!);
          await new Promise((resolve) => setTimeout(resolve, 1500));
          if (cancelled) {
            return;
          }
          const retryPromise = fetchPreview();
          previewInFlightRequests.set(previewRequestKey!, retryPromise);
          previewResult = await retryPromise;
        }

        if (canReuseCachedPreview) {
          previewResultCache.set(previewRequestKey!, previewResult);
        }

        if (cancelled) {
          return;
        }
        setResolvedPreview(previewResult);
      } catch (error) {
        if (cancelled) {
          return;
        }

        setResolvedPreview(null);
        if (error && typeof error === 'object' && 'title' in error && 'description' in error) {
          setErrorState(error as PreviewErrorState);
          return;
        }

        setErrorState(buildPreviewError(
          t,
          'preview_healthcheck_failed',
          error instanceof Error ? error.message : t('gamePreview.unreachableDescription'),
        ));
      } finally {
        if (previewRequestKey && reloadNonce === 0) {
          previewInFlightRequests.delete(previewRequestKey);
        }
        if (!cancelled) {
          setIsResolving(false);
        }
      }
    }

    void resolvePreview();

    return () => {
      cancelled = true;
    };
  }, [previewRequestKey, previewUrl, previewVersion, reloadNonce, requestPath, t]);

  const isHistoryPreview = resolvedPreview?.readonly || previewVersion != null;

  useEffect(() => {
    if (!resolvedPreview?.url || iframeLoaded || errorState) {
      return;
    }

    const timeoutMs = isHistoryPreview ? HISTORY_IFRAME_LOAD_TIMEOUT_MS : LIVE_IFRAME_LOAD_TIMEOUT_MS;
    const timeout = window.setTimeout(() => {
      setErrorState(buildPreviewError(t, 'preview_healthcheck_failed'));
    }, timeoutMs);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [errorState, iframeLoaded, isHistoryPreview, resolvedPreview?.url, t]);

  useEffect(() => {
    if (!resolvedPreview?.url || isHistoryPreview || !requestPath || errorState) {
      return;
    }

    const interval = window.setInterval(() => {
      void fetch(requestPath, { cache: 'no-store' }).catch(() => {
        // The normal iframe timeout/retry UI remains responsible for surfacing errors.
      });
    }, LIVE_PREVIEW_REVALIDATE_MS);

    return () => {
      window.clearInterval(interval);
    };
  }, [errorState, isHistoryPreview, requestPath, resolvedPreview?.url]);

  const iframeKey = resolvedPreview?.url
    ? [
      resolvedPreview.url,
      resolvedPreview.target,
      resolvedPreview.requestedVersion ?? 'live',
      resolvedPreview.workspaceVersion ?? 'workspace-unknown',
      previewRevision ?? 'base',
      reloadNonce,
    ].join(':')
    : null;
  const showLoadingOverlay = !errorState && (
    isResolving
    || ((Boolean(resolvedPreview?.url) || Boolean(previewUrl)) && (!iframeLoaded || Boolean(isUpdating)))
  );

  return (
    <WebPreview data-testid="game-preview" className={cn('h-full overflow-hidden border-border bg-background', className)} defaultUrl={resolvedPreview?.url || ''}>
      <WebPreviewNavigation className={cn(
        'gap-2 border-border px-3 py-2',
        isHistoryPreview && 'bg-amber-50 dark:bg-amber-950/50',
      )}>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium text-foreground">
              {projectTitle || t('gamePreview.preview')}
            </span>
            <span data-testid="preview-mode-badge" className={cn(
              'inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide',
              isHistoryPreview
                ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200'
                : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200',
            )}>
              {isHistoryPreview ? t('gamePreview.readOnly') : t('gamePreview.live')}
            </span>
            {isUpdating && (
              <span className="inline-flex items-center gap-1 text-[11px] text-blue-500">
                <Loader2 className="h-3 w-3 animate-spin" />
                {t('gamePreview.updating')}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
            {isHistoryPreview ? (
              <>
                <Eye className="h-3.5 w-3.5" />
                <span>
                  {t('gamePreview.historyHint', {
                    version: resolvedPreview?.requestedVersion ?? previewVersion ?? 0,
                  })}
                </span>
              </>
            ) : (
              <span>{t('gamePreview.liveHint')}</span>
            )}
          </div>
        </div>

        {showReturnToLive && onReturnToLive && (
          <Button data-testid="return-to-live-button" variant="outline" size="sm" className="h-8 gap-1.5" onClick={onReturnToLive}>
            <ArrowLeft className="h-3.5 w-3.5" />
            {t('gamePreview.returnToLive')}
          </Button>
        )}

        <WebPreviewNavigationButton
          tooltip={t('gamePreview.reload')}
          onClick={() => {
            setReloadNonce((value) => value + 1);
            setIframeLoaded(false);
          }}
        >
          <RefreshCw className="h-4 w-4" />
        </WebPreviewNavigationButton>

        {resolvedPreview?.url && (
          <WebPreviewNavigationButton tooltip={t('gamePreview.openInNewTab')} asChild>
            <a href={resolvedPreview.url} rel="noreferrer" target="_blank">
              <ExternalLink className="h-4 w-4" />
            </a>
          </WebPreviewNavigationButton>
        )}
      </WebPreviewNavigation>

        <div className="relative flex-1 min-h-0 overflow-hidden bg-zinc-950">
        {resolvedPreview?.url ? (
          <WebPreviewBody
            key={iframeKey}
            className={cn('border-0 bg-white h-full', errorState && 'opacity-0')}
            onLoad={() => setIframeLoaded(true)}
            src={resolvedPreview.url}
          />
        ) : (
          <div className="absolute inset-0" />
        )}

        {showLoadingOverlay && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-zinc-950/92 px-6 text-center text-zinc-100">
            <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
            <div className="space-y-1">
              <p className="text-sm font-medium">
                {isHistoryPreview ? t('gamePreview.loadingHistory') : t('gamePreview.loadingLive')}
              </p>
              <p className="max-w-md text-xs text-zinc-400">
                {isHistoryPreview ? t('gamePreview.loadingHistoryDescription') : t('gamePreview.loadingLiveDescription')}
              </p>
            </div>
          </div>
        )}

        {errorState && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-zinc-950 px-6">
            <div
              data-testid="preview-error-card"
              className="max-w-md rounded-2xl border border-red-500/30 bg-red-950/30 p-5 text-left shadow-2xl shadow-black/20"
            >
              <div className="mb-3 flex items-center gap-2 text-red-300">
                <AlertCircle className="h-5 w-5" />
                <h3 data-testid="preview-error-title" className="text-sm font-semibold">{errorState.title}</h3>
              </div>
              <p data-testid="preview-error-description" className="text-sm leading-6 text-red-100/90">{errorState.description}</p>
              {errorState.code && (
                <p data-testid="preview-error-code" className="mt-3 text-xs text-red-200/70">{errorState.code}</p>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  data-testid="preview-error-retry-button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setReloadNonce((value) => value + 1);
                    setIframeLoaded(false);
                  }}
                >
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  {t('gamePreview.retry')}
                </Button>
                {showReturnToLive && onReturnToLive && (
                  <Button size="sm" variant="outline" onClick={onReturnToLive}>
                    <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
                    {t('gamePreview.returnToLive')}
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <DiagnosticsPanel tscDiagnostics={tscDiagnostics} />
    </WebPreview>
  );
}
