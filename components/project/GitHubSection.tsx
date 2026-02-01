'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Github,
  CheckCircle2,
  XCircle,
  ExternalLink,
  Loader2,
} from 'lucide-react';

interface GitHubSectionProps {
  projectId: string;
  currentVersion: number;
}

interface RepoConfig {
  repo: string | null;
  lastPushedVersion: number | null;
  lastPushedAt: string | null;
}

interface PushResult {
  success: boolean;
  commitUrl?: string;
  error?: string;
  version?: number;
}

export function GitHubSection({ projectId, currentVersion }: GitHubSectionProps) {
  const t = useTranslations('github');
  const tc = useTranslations('common');

  const [status, setStatus] = useState<'loading' | 'disconnected' | 'connected'>('loading');
  const [username, setUsername] = useState<string | null>(null);
  const [repo, setRepo] = useState<string | null>(null);
  const [repoInput, setRepoInput] = useState('');
  const [lastPushedVersion, setLastPushedVersion] = useState<number | null>(null);
  const [connectDialogOpen, setConnectDialogOpen] = useState(false);
  const [patInput, setPatInput] = useState('');
  const [isConnecting, setIsConnecting] = useState(false);
  const [isSavingRepo, setIsSavingRepo] = useState(false);
  const [isPushing, setIsPushing] = useState(false);
  const [pushResult, setPushResult] = useState<PushResult | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [isEditingRepo, setIsEditingRepo] = useState(false);

  const loadRepoConfig = useCallback(async () => {
    try {
      const res = await fetch(`/api/projects/${projectId}/github`);
      if (res.ok) {
        const data: RepoConfig = await res.json();
        setRepo(data.repo);
        setLastPushedVersion(data.lastPushedVersion);
        if (data.repo) {
          setRepoInput(data.repo);
        }
      }
    } catch {
      // ignore
    }
  }, [projectId]);

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch('/api/github/status');
        if (res.ok) {
          const data = await res.json();
          if (data.connected) {
            setStatus('connected');
            setUsername(data.username);
            await loadRepoConfig();
          } else {
            setStatus('disconnected');
          }
        } else {
          setStatus('disconnected');
        }
      } catch {
        setStatus('disconnected');
      }
    }
    load();
  }, [loadRepoConfig]);

  async function handleConnect() {
    if (!patInput.trim()) return;
    setIsConnecting(true);
    setConnectError(null);

    try {
      const res = await fetch('/api/github/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: patInput.trim() }),
      });
      const data = await res.json();

      if (res.ok) {
        setUsername(data.username);
        setStatus('connected');
        setConnectDialogOpen(false);
        setPatInput('');
        await loadRepoConfig();
      } else {
        setConnectError(t('invalidToken'));
      }
    } catch {
      setConnectError(t('invalidToken'));
    } finally {
      setIsConnecting(false);
    }
  }

  async function handleDisconnect() {
    if (!confirm(t('disconnectConfirm'))) return;

    try {
      await fetch('/api/github/connect', { method: 'DELETE' });
      setStatus('disconnected');
      setUsername(null);
    } catch {
      // ignore
    }
  }

  async function handleSaveRepo() {
    if (!repoInput.trim()) return;
    setIsSavingRepo(true);
    setRepoError(null);

    try {
      const res = await fetch(`/api/projects/${projectId}/github`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repo: repoInput.trim() }),
      });

      if (res.ok) {
        const data = await res.json();
        setRepo(data.repo);
        setIsEditingRepo(false);
      } else {
        const data = await res.json();
        setRepoError(data.error || t('repoNotFound'));
      }
    } catch {
      setRepoError(t('repoNotFound'));
    } finally {
      setIsSavingRepo(false);
    }
  }

  async function handlePush() {
    setIsPushing(true);
    setPushResult(null);

    try {
      const res = await fetch(`/api/projects/${projectId}/github/push`, {
        method: 'POST',
      });
      const data = await res.json();

      if (res.ok) {
        setPushResult({ success: true, commitUrl: data.commitUrl, version: data.version });
        setLastPushedVersion(data.version);
        setTimeout(() => setPushResult(null), 8000);
      } else {
        let errorMsg = data.error || t('pushFailed');
        if (res.status === 401) errorMsg = t('tokenExpired');
        if (res.status === 403) errorMsg = t('noPermission');
        if (res.status === 404) errorMsg = t('repoNotFound');
        setPushResult({ success: false, error: errorMsg });
      }
    } catch {
      setPushResult({ success: false, error: t('pushFailed') });
    } finally {
      setIsPushing(false);
    }
  }

  // Loading state
  if (status === 'loading') {
    return (
      <div className="px-3 py-2.5 flex items-center gap-2 text-xs text-muted-foreground/60">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      </div>
    );
  }

  // Disconnected state
  if (status === 'disconnected') {
    return (
      <>
        <div className="px-3 py-2.5">
          <Button
            variant="ghost"
            size="sm"
            className="h-6 text-[10px] px-2 text-muted-foreground"
            onClick={() => setConnectDialogOpen(true)}
          >
            <Github className="h-3.5 w-3.5 mr-1.5" />
            {t('connectGitHub')}
          </Button>
        </div>

        <Dialog open={connectDialogOpen} onOpenChange={setConnectDialogOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t('connectGitHub')}</DialogTitle>
              <DialogDescription>{t('patHint')}</DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-foreground mb-1.5 block">
                  {t('enterPAT')}
                </label>
                <Input
                  type="password"
                  placeholder={t('patPlaceholder')}
                  value={patInput}
                  onChange={(e) => setPatInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleConnect()}
                />
              </div>
              <a
                href="https://github.com/settings/personal-access-tokens/new"
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-blue-500 hover:underline inline-flex items-center gap-1"
              >
                {t('createToken')}
                <ExternalLink className="h-3 w-3" />
              </a>
              {connectError && (
                <p className="text-xs text-destructive">{connectError}</p>
              )}
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setConnectDialogOpen(false);
                  setPatInput('');
                  setConnectError(null);
                }}
              >
                {tc('cancel')}
              </Button>
              <Button
                size="sm"
                onClick={handleConnect}
                disabled={!patInput.trim() || isConnecting}
              >
                {isConnecting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                    {t('connecting')}
                  </>
                ) : (
                  t('connectGitHub')
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  // Connected state
  return (
    <div className="px-3 py-2.5 space-y-2">
      {/* Username + disconnect */}
      <div className="flex items-center gap-2">
        <Github className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="text-xs text-foreground font-medium">@{username}</span>
        <button
          className="text-[10px] text-muted-foreground hover:text-destructive ml-auto"
          onClick={handleDisconnect}
        >
          {t('disconnect')}
        </button>
      </div>

      {/* Repo config */}
      {!repo || isEditingRepo ? (
        <div className="space-y-1.5">
          <label className="text-[10px] text-muted-foreground">{t('repoLabel')}</label>
          <div className="flex gap-1.5">
            <Input
              className="h-6 text-xs"
              placeholder={t('repoPlaceholder')}
              value={repoInput}
              onChange={(e) => setRepoInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSaveRepo()}
            />
            <Button
              size="sm"
              className="h-6 text-[10px] px-2"
              onClick={handleSaveRepo}
              disabled={!repoInput.trim() || isSavingRepo}
            >
              {isSavingRepo ? t('savingRepo') : t('saveRepo')}
            </Button>
          </div>
          <p className="text-[10px] text-muted-foreground/70">{t('repoHint')}</p>
          {repoError && (
            <p className="text-[10px] text-destructive">{repoError}</p>
          )}
        </div>
      ) : (
        <div className="space-y-1.5">
          {/* Repo link + change */}
          <div className="flex items-center gap-1.5">
            <a
              href={`https://github.com/${repo}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-blue-500 hover:underline truncate"
            >
              {repo}
            </a>
            <button
              className="text-[10px] text-muted-foreground hover:text-foreground shrink-0"
              onClick={() => setIsEditingRepo(true)}
            >
              {t('changeRepo')}
            </button>
          </div>

          {/* Last pushed info */}
          {lastPushedVersion != null && (
            <p className="text-[10px] text-muted-foreground">
              {t('lastPushed', { version: lastPushedVersion })}
            </p>
          )}

          {/* Push button / result */}
          {pushResult ? (
            pushResult.success ? (
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-green-500" />
                <span className="text-xs text-green-600 dark:text-green-400">
                  {t('pushSuccess', { version: pushResult.version ?? 0 })}
                </span>
                {pushResult.commitUrl && (
                  <a
                    href={pushResult.commitUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[10px] text-blue-500 hover:underline inline-flex items-center gap-0.5 ml-auto"
                  >
                    {t('viewOnGitHub')}
                    <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                )}
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center gap-1.5">
                  <XCircle className="h-3.5 w-3.5 text-destructive" />
                  <span className="text-xs text-destructive">{pushResult.error}</span>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6 text-[10px] px-2"
                  onClick={() => {
                    setPushResult(null);
                    handlePush();
                  }}
                >
                  {t('retry')}
                </Button>
              </div>
            )
          ) : (
            <Button
              variant="outline"
              size="sm"
              className="h-6 text-[10px] px-2"
              onClick={handlePush}
              disabled={isPushing || currentVersion === 0}
            >
              {isPushing ? (
                <>
                  <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                  {t('pushing')}
                </>
              ) : (
                <>
                  <Github className="h-3 w-3 mr-1" />
                  {t('pushVersion', { version: currentVersion })}
                </>
              )}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
