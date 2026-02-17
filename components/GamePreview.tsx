'use client';

import { useMemo, useState, useEffect, useCallback, useRef } from 'react';
import { useTranslations } from 'next-intl';
import {
  SandpackProvider,
  SandpackPreview,
  SandpackConsole,
  useSandpackConsole,
  useSandpack,
} from '@codesandbox/sandpack-react';
import { motion, AnimatePresence } from '@/components/ui/motion';
import { Skeleton } from '@/components/ui/skeleton';
import { AlertCircle, Download } from 'lucide-react';

interface TscDiagnostic {
  file: string;
  line: number;
  column: number;
  message: string;
  severity: 'error' | 'warning';
  code: number;
}

interface GamePreviewProps {
  files: {
    html?: string;
    css?: string;
    js?: string;
    // React files (Sandpack uses .js extension)
    'App.js'?: string;
    // TypeScript React files
    'App.tsx'?: string;
    // Package.json for Sandpack dependencies
    'package.json'?: string;
    [key: string]: string | undefined;
  };
  className?: string;
  isUpdating?: boolean;
  showConsole?: boolean;
  showDownload?: boolean;
  projectTitle?: string;
  onConsoleErrors?: (errors: string[]) => void;
  tscDiagnostics?: TscDiagnostic[];
}

// 内部组件：下载按钮（必须在 SandpackProvider 内部）
function DownloadButton({ projectTitle }: { projectTitle: string }) {
  const { sandpack } = useSandpack();
  const t = useTranslations();
  const [isDownloading, setIsDownloading] = useState(false);

  const handleDownload = useCallback(async () => {
    setIsDownloading(true);
    try {
      const JSZip = (await import('jszip')).default;
      const { saveAs } = await import('file-saver');

      const zip = new JSZip();

      Object.entries(sandpack.files).forEach(([filePath, file]) => {
        const relativePath = filePath.startsWith('/') ? filePath.slice(1) : filePath;
        zip.file(relativePath, file.code);
      });

      const blob = await zip.generateAsync({ type: 'blob' });
      const safeName = projectTitle.replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]/g, '_').slice(0, 50) || 'project';
      saveAs(blob, `${safeName}.zip`);
    } catch (err) {
      console.error('Failed to download project:', err);
    } finally {
      setIsDownloading(false);
    }
  }, [sandpack.files, projectTitle]);

  return (
    <button
      onClick={handleDownload}
      disabled={isDownloading}
      className="p-1.5 rounded text-zinc-400 hover:text-white hover:bg-zinc-700 transition-colors disabled:opacity-50"
      title={t('common.download')}
    >
      <Download className="h-4 w-4" />
    </button>
  );
}

// 内部组件：使用 useSandpackConsole hook 监听错误
function SandpackContent({
  activeTab,
  setActiveTab,
  isLoaded,
  setIsLoaded,
  isUpdating,
  showConsole,
  showDownload,
  projectTitle,
  onConsoleErrors,
  tscDiagnostics,
}: {
  activeTab: 'preview' | 'console' | 'types';
  setActiveTab: (tab: 'preview' | 'console' | 'types') => void;
  isLoaded: boolean;
  setIsLoaded: (loaded: boolean) => void;
  isUpdating?: boolean;
  showConsole: boolean;
  showDownload?: boolean;
  projectTitle?: string;
  onConsoleErrors?: (errors: string[]) => void;
  tscDiagnostics?: TscDiagnostic[];
}) {
  const t = useTranslations();
  const { logs } = useSandpackConsole({ resetOnPreviewRestart: true });
  const previewRootRef = useRef<HTMLDivElement>(null);

  const removePreviewTooltipTitle = useCallback(() => {
    if (!previewRootRef.current) return;

    const iframes = previewRootRef.current.querySelectorAll<HTMLIFrameElement>('.sp-preview-iframe');
    iframes.forEach((iframe) => {
      iframe.removeAttribute('title');
    });
  }, []);

  // 提取错误日志
  const errorLogs = useMemo(() => {
    return logs
      .filter((log) => log.method === 'error')
      .map((log) => log.data?.map((d: unknown) => String(d)).join(' ') ?? 'Unknown error');
  }, [logs]);

  const errorCount = errorLogs.length;

  // 将错误传递给父组件
  useEffect(() => {
    onConsoleErrors?.(errorLogs);
  }, [errorLogs, onConsoleErrors]);

  // 有新错误时自动切换到控制台
  useEffect(() => {
    if (errorCount > 0 && activeTab === 'preview') {
      // 可选：自动切换到控制台显示错误
      // setActiveTab('console');
    }
  }, [errorCount, activeTab]);

  useEffect(() => {
    removePreviewTooltipTitle();

    if (!previewRootRef.current) return;

    const observer = new MutationObserver(() => {
      removePreviewTooltipTitle();
    });

    observer.observe(previewRootRef.current, {
      childList: true,
      subtree: true,
    });

    return () => {
      observer.disconnect();
    };
  }, [removePreviewTooltipTitle]);

  // 不显示控制台时，直接渲染预览
  if (!showConsole) {
    return (
      <div ref={previewRootRef} className="flex-1 min-h-0 relative overflow-hidden">
        <AnimatePresence>
          {!isLoaded && (
            <motion.div
              initial={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 z-10 bg-zinc-900 p-4"
            >
              <Skeleton className="w-full h-full rounded-lg" />
            </motion.div>
          )}
        </AnimatePresence>
        <SandpackPreview
          showNavigator={false}
          showRefreshButton={false}
          showOpenInCodeSandbox={false}
          style={{ height: '100%', width: '100%' }}
        />
      </div>
    );
  }

  return (
    <>
      {/* 标签栏 */}
      <div className="flex items-center border-b border-zinc-800 px-2">
        <motion.button
          onClick={() => setActiveTab('preview')}
          className={`px-4 py-2 text-sm font-medium transition-colors relative ${
            activeTab === 'preview'
              ? 'text-white'
              : 'text-zinc-500 hover:text-zinc-300'
          }`}
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.98 }}
        >
          {t('gamePreview.preview')}
          {activeTab === 'preview' && (
            <motion.div
              layoutId="activeTab"
              className="absolute bottom-0 left-0 right-0 h-0.5 bg-blue-500"
              transition={{ type: 'spring', stiffness: 500, damping: 30 }}
            />
          )}
        </motion.button>
        <motion.button
          onClick={() => setActiveTab('console')}
          className={`px-4 py-2 text-sm font-medium transition-colors relative flex items-center gap-2 ${
            activeTab === 'console'
              ? 'text-white'
              : 'text-zinc-500 hover:text-zinc-300'
          }`}
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.98 }}
        >
          {t('gamePreview.console')}
          {/* 错误数量徽章 */}
          {errorCount > 0 && (
            <span className="flex items-center gap-1 text-xs bg-red-500 text-white px-1.5 py-0.5 rounded-full">
              <AlertCircle className="w-3 h-3" />
              {errorCount}
            </span>
          )}
          {activeTab === 'console' && (
            <motion.div
              layoutId="activeTab"
              className="absolute bottom-0 left-0 right-0 h-0.5 bg-blue-500"
              transition={{ type: 'spring', stiffness: 500, damping: 30 }}
            />
          )}
        </motion.button>
        {tscDiagnostics && tscDiagnostics.length > 0 && (
          <motion.button
            onClick={() => setActiveTab('types')}
            className={`px-4 py-2 text-sm font-medium transition-colors relative flex items-center gap-2 ${
              activeTab === 'types'
                ? 'text-white'
                : 'text-zinc-500 hover:text-zinc-300'
            }`}
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
          >
            Types
            <span className="flex items-center gap-1 text-xs bg-amber-500 text-white px-1.5 py-0.5 rounded-full">
              <AlertCircle className="w-3 h-3" />
              {tscDiagnostics.length}
            </span>
            {activeTab === 'types' && (
              <motion.div
                layoutId="activeTab"
                className="absolute bottom-0 left-0 right-0 h-0.5 bg-blue-500"
                transition={{ type: 'spring', stiffness: 500, damping: 30 }}
              />
            )}
          </motion.button>
        )}

        {/* 右侧：更新指示器 + 下载按钮 */}
        <div className="ml-auto flex items-center gap-1 mr-1">
          <AnimatePresence>
            {isUpdating && (
              <motion.div
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                className="flex items-center gap-2 text-xs text-blue-400 mr-1"
              >
                <motion.div
                  className="w-2 h-2 bg-blue-400 rounded-full"
                  animate={{ opacity: [1, 0.3, 1] }}
                  transition={{ duration: 1, repeat: Infinity }}
                />
                {t('gamePreview.updating')}
              </motion.div>
            )}
          </AnimatePresence>
          {showDownload && projectTitle && (
            <DownloadButton projectTitle={projectTitle} />
          )}
        </div>
      </div>

      {/* 内容区 */}
      <div ref={previewRootRef} className="flex-1 min-h-0 relative overflow-hidden">
        {/* Preview - 始终渲染但根据 tab 显示/隐藏 */}
        <div
          className="absolute inset-0"
          style={{ display: activeTab === 'preview' ? 'block' : 'none' }}
        >
          {/* 加载骨架屏 */}
          <AnimatePresence>
            {!isLoaded && (
              <motion.div
                initial={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="absolute inset-0 z-10 bg-zinc-900 p-4"
              >
                <Skeleton className="w-full h-full rounded-lg" />
              </motion.div>
            )}
          </AnimatePresence>

          <SandpackPreview
            showNavigator={false}
            showRefreshButton={true}
            showOpenInCodeSandbox={false}
            style={{ height: '100%', width: '100%' }}
          />
        </div>

        {/* Console - 始终渲染但根据 tab 显示/隐藏 */}
        <div
          className="absolute inset-0"
          style={{ display: activeTab === 'console' ? 'block' : 'none' }}
        >
          <SandpackConsole
            style={{ height: '100%', width: '100%' }}
            showHeader={false}
          />
        </div>

        {/* Types - TSC diagnostics panel */}
        {tscDiagnostics && tscDiagnostics.length > 0 && (
          <div
            className="absolute inset-0 overflow-auto bg-zinc-900 p-3"
            style={{ display: activeTab === 'types' ? 'block' : 'none' }}
          >
            <div className="space-y-1.5 font-mono text-xs">
              {tscDiagnostics.map((diag, i) => (
                <div
                  key={i}
                  className={`p-2 rounded ${
                    diag.severity === 'error'
                      ? 'bg-red-950/50 text-red-300 border border-red-800/50'
                      : 'bg-amber-950/50 text-amber-300 border border-amber-800/50'
                  }`}
                >
                  <span className="text-zinc-400">
                    {diag.file}:{diag.line}:{diag.column}
                  </span>
                  {' - '}
                  <span className={diag.severity === 'error' ? 'text-red-400' : 'text-amber-400'}>
                    {diag.severity}
                  </span>
                  {' '}
                  <span className="text-zinc-500">TS{diag.code}</span>
                  {': '}
                  {diag.message}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}

export function GamePreview({ files, className, isUpdating, showConsole = true, showDownload, projectTitle, onConsoleErrors, tscDiagnostics }: GamePreviewProps) {
  const t = useTranslations();
  const [isLoaded, setIsLoaded] = useState(false);
  const [activeTab, setActiveTab] = useState<'preview' | 'console' | 'types'>('preview');

  // 当文件变化时，触发加载动画
  useEffect(() => {
    setIsLoaded(false);
    const timer = setTimeout(() => setIsLoaded(true), 300);
    return () => clearTimeout(timer);
  }, [files]);

  // 检测是否是 React 项目
  const isReactProject = useMemo(() => {
    return !!(files['App.js'] || files['App.tsx']);
  }, [files]);

  // 检测是否是 TypeScript 项目
  const isTypeScript = useMemo(() => {
    return !!files['App.tsx'];
  }, [files]);

  // Parse package.json for custom dependencies
  const customDependencies = useMemo(() => {
    if (!files['package.json']) return undefined;
    try {
      const pkg = JSON.parse(files['package.json']);
      return pkg.dependencies as Record<string, string> | undefined;
    } catch {
      return undefined;
    }
  }, [files]);

  // 构建 Sandpack 文件结构
  const sandpackFiles = useMemo(() => {
    const result: Record<string, { code: string; active?: boolean }> = {};

    if (isReactProject) {
      // React project file structure
      // TypeScript projects use App.tsx, JS projects use App.js
      const appEntry = isTypeScript ? 'App.tsx' : 'App.js';
      const appCode = files[appEntry]!;
      result[`/${appEntry}`] = { code: appCode, active: true };

      if (files.css) {
        result['/styles.css'] = { code: files.css };
      } else {
        result['/styles.css'] = {
          code: `* {
  box-sizing: border-box;
}

body {
  margin: 0;
  padding: 20px;
  font-family: system-ui, -apple-system, sans-serif;
  background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
  color: #eee;
  min-height: 100vh;
}

.game-container {
  max-width: 800px;
  margin: 0 auto;
}`,
        };
      }

      // Include other JS files (components, hooks, etc.) - exclude vanilla script.js
      for (const [path, content] of Object.entries(files)) {
        if (content && path.endsWith('.js') && !['script.js', 'App.js'].includes(path)) {
          result[`/${path}`] = { code: content };
        }
      }

      // Include .ts/.tsx files (TypeScript components, hooks, etc.)
      for (const [path, content] of Object.entries(files)) {
        if (content && (path.endsWith('.ts') || path.endsWith('.tsx')) && path !== 'App.tsx') {
          result[`/${path}`] = { code: content };
        }
      }
    } else {
      // Vanilla JS 项目文件结构
      if (files.html) {
        result['/index.html'] = { code: files.html, active: true };
      } else {
        // 默认 HTML 模板
        result['/index.html'] = {
          code: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Game Preview</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <div id="game">
    <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 80vh; text-align: center;">
      <div style="font-size: 48px; margin-bottom: 16px;">🎮</div>
      <p style="font-size: 18px; opacity: 0.7;">${t('gamePreview.waitingForGame')}</p>
      <p style="font-size: 14px; opacity: 0.5; margin-top: 8px;">${t('gamePreview.describeGame')}</p>
    </div>
  </div>
  <script src="https://unpkg.com/playkit-sdk@latest/dist/playkit-sdk.umd.js"></script>
  <script src="script.js"></script>
</body>
</html>`,
          active: true,
        };
      }

      if (files.css) {
        result['/style.css'] = { code: files.css };
      } else {
        result['/style.css'] = {
          code: `* {
  box-sizing: border-box;
}

body {
  margin: 0;
  padding: 20px;
  font-family: system-ui, -apple-system, sans-serif;
  background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
  color: #eee;
  min-height: 100vh;
}

#game {
  max-width: 800px;
  margin: 0 auto;
}`,
        };
      }

      if (files.js) {
        result['/script.js'] = { code: files.js };
      } else {
        result['/script.js'] = {
          code: `// Game script will be generated here
console.log('🎮 Mimo - Waiting for game generation...');`,
        };
      }

      // Include other JS files (game/config.js, game/ui.js, etc.)
      for (const [path, content] of Object.entries(files)) {
        if (content && path.endsWith('.js') && path !== 'script.js' && !path.includes('App.js')) {
          // Ensure path starts with /
          const sandpackPath = path.startsWith('/') ? path : `/${path}`;
          result[sandpackPath] = { code: content };
        }
      }
    }

    // Debug: 打印传入的文件和 Sandpack 文件
    console.log('[GamePreview] files prop keys:', Object.keys(files));
    console.log('[GamePreview] sandpackFiles keys:', Object.keys(result));

    return result;
  }, [files, t, isReactProject]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className={`flex flex-col h-full bg-zinc-900 ${className}`}
    >
      <SandpackProvider
        template={isReactProject ? (isTypeScript ? "react-ts" : "react") : "static"}
        files={sandpackFiles}
        customSetup={isReactProject ? {
          dependencies: {
            'playkit-sdk': 'latest',
            ...(customDependencies || {}),
          },
        } : undefined}
        options={{
          externalResources: isReactProject ? [] : [
            'https://unpkg.com/playkit-sdk@latest/dist/playkit-sdk.umd.js',
          ],
          // Enable service worker to serve files from nested directories (e.g., /game/config.js)
          experimental_enableServiceWorker: true,
        }}
        theme="dark"
        style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
      >
        <div className="flex flex-col flex-1 min-h-0">
          <SandpackContent
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            isLoaded={isLoaded}
            setIsLoaded={setIsLoaded}
            isUpdating={isUpdating}
            showConsole={showConsole}
            showDownload={showDownload}
            projectTitle={projectTitle}
            onConsoleErrors={onConsoleErrors}
            tscDiagnostics={tscDiagnostics}
          />
        </div>
      </SandpackProvider>
    </motion.div>
  );
}
