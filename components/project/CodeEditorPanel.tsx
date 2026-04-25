'use client';

import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useTheme } from 'next-themes';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Button } from '@/components/ui/button';
import { MimoLoader } from '@/components/ai-elements/mimo-loader';
import { cn } from '@/lib/utils';
import {
  File as FileIcon,
  FolderOpen,
  FolderClosed,
  X,
  Save,
  Check,
  Code2,
  Circle,
  ChevronRight,
  AlertCircle,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

const MonacoEditor = dynamic(
  () => import('@monaco-editor/react').then((mod) => mod.default),
  {
    ssr: false,
    loading: () => (
      <div className="flex-1 flex items-center justify-center bg-muted/30">
        <MimoLoader />
      </div>
    ),
  }
);

// ─── Types ────────────────────────────────────────────────────────────────────

interface FileEntry {
  path: string;
  url: string;
}

interface CodeEditorPanelProps {
  projectId: string;
  version: number;
  onFileSaved?: () => void;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const EXT_LANG_MAP: Record<string, string> = {
  '.html': 'html',
  '.htm': 'html',
  '.css': 'css',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.json': 'json',
  '.md': 'markdown',
  '.svg': 'xml',
  '.xml': 'xml',
};

function getLanguage(path: string): string {
  const ext = path.substring(path.lastIndexOf('.'));
  return EXT_LANG_MAP[ext] || 'plaintext';
}

const EXT_COLOR_MAP: Record<string, string> = {
  '.html': 'text-orange-500',
  '.css': 'text-blue-500',
  '.js': 'text-yellow-500',
  '.jsx': 'text-yellow-500',
  '.ts': 'text-blue-600',
  '.tsx': 'text-blue-600',
  '.json': 'text-green-500',
  '.md': 'text-muted-foreground',
};

function getFileIconColor(path: string): string {
  const ext = path.substring(path.lastIndexOf('.')).toLowerCase();
  return EXT_COLOR_MAP[ext] || 'text-muted-foreground';
}

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp',
  '.mp3', '.wav', '.ogg', '.mp4', '.webm', '.mov',
  '.woff', '.woff2', '.ttf', '.eot',
  '.zip', '.gz', '.tar', '.pdf',
]);

function isTextFile(path: string): boolean {
  const ext = path.substring(path.lastIndexOf('.')).toLowerCase();
  return !BINARY_EXTS.has(ext);
}

/** Build a nested directory tree */
interface DirNode {
  name: string;
  path: string;
  files: FileEntry[];
  children: DirNode[];
}

function buildTree(files: FileEntry[]): DirNode {
  const root: DirNode = { name: '', path: '', files: [], children: [] };

  for (const file of files) {
    const parts = file.path.split('/');
    let current = root;

    // Navigate/create directories
    for (let i = 0; i < parts.length - 1; i++) {
      const dirName = parts[i];
      const dirPath = parts.slice(0, i + 1).join('/');
      let child = current.children.find((c) => c.name === dirName);
      if (!child) {
        child = { name: dirName, path: dirPath, files: [], children: [] };
        current.children.push(child);
      }
      current = child;
    }
    current.files.push(file);
  }

  return root;
}

// ─── Auto-open priority (first match wins) ────────────────────────────────────
const AUTO_OPEN_PRIORITY = ['index.html', 'App.tsx', 'App.js', 'script.js', 'style.css'];

// ─── Component ────────────────────────────────────────────────────────────────

export function CodeEditorPanel({ projectId, version, onFileSaved }: CodeEditorPanelProps) {
  const t = useTranslations();
  const { resolvedTheme } = useTheme();

  const [files, setFiles] = useState<FileEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [fileContents, setFileContents] = useState<Record<string, string>>({});
  const [originalContents, setOriginalContents] = useState<Record<string, string>>({});
  const [dirtyFiles, setDirtyFiles] = useState<Set<string>>(new Set());
  const [saveState, setSaveState] = useState<Record<string, 'idle' | 'saving' | 'saved' | 'error'>>({});
  const [loadingFile, setLoadingFile] = useState<string | null>(null);
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(new Set());
  const [pendingClose, setPendingClose] = useState<string | null>(null);

  // Refs to avoid stale closures in Monaco keybinding
  const fileContentsRef = useRef(fileContents);
  const dirtyFilesRef = useRef(dirtyFiles);
  fileContentsRef.current = fileContents;
  dirtyFilesRef.current = dirtyFiles;

  const editorRef = useRef<any>(null);
  const fileListRequestRef = useRef<{ key: string; promise: Promise<void> } | null>(null);
  const fileContentRequestsRef = useRef<Map<string, Promise<void>>>(new Map());

  // ─── Fetch file list ──────────────────────────────────────────────────────
  const fetchFiles = useCallback(async () => {
    if (version <= 0) {
      setIsLoading(false);
      return;
    }

    const requestKey = `${projectId}:${version}`;
    if (fileListRequestRef.current?.key === requestKey) {
      await fileListRequestRef.current.promise;
      return;
    }

    setIsLoading(true);
    const request = (async () => {
      const res = await fetch(`/api/projects/${projectId}/files?version=${version}`);
      if (!res.ok) { setFiles([]); return; }
      const data = await res.json();
      const fileList: FileEntry[] = (data.fileList || [])
        .filter((f: FileEntry) => isTextFile(f.path))
        .sort((a: FileEntry, b: FileEntry) => a.path.localeCompare(b.path));
      setFiles(fileList);
    })();

    fileListRequestRef.current = { key: requestKey, promise: request };
    try {
      await request;
    } catch {
      setFiles([]);
    } finally {
      if (fileListRequestRef.current?.key === requestKey) {
        fileListRequestRef.current = null;
      }
      setIsLoading(false);
    }
  }, [projectId, version]);

  useEffect(() => { fetchFiles(); }, [fetchFiles]);

  // ─── Auto-open first meaningful file ──────────────────────────────────────
  useEffect(() => {
    if (files.length === 0 || openTabs.length > 0) return;
    const fileNames = files.map((f) => f.path.split('/').pop() || '');
    for (const name of AUTO_OPEN_PRIORITY) {
      const found = files.find((f) => f.path.split('/').pop() === name);
      if (found) {
        openFile(found.path);
        return;
      }
    }
    // Fallback: open first file
    openFile(files[0].path);
  }, [files]); // eslint-disable-line react-hooks/exhaustive-deps

  // ─── Fetch file content ────────────────────────────────────────────────────
  const loadFileContent = useCallback(async (path: string) => {
    // Already loaded
    if (fileContentsRef.current[path] !== undefined) return;

    const requestKey = `${projectId}:${version}:${path}`;
    const existingRequest = fileContentRequestsRef.current.get(requestKey);
    if (existingRequest) {
      await existingRequest;
      return;
    }

    setLoadingFile(path);
    const request = (async () => {
      const res = await fetch(
        `/api/projects/${projectId}/file?path=${encodeURIComponent(path)}&version=${version}`
      );
      if (res.ok) {
        const { content } = await res.json();
        setFileContents((prev) => ({ ...prev, [path]: content }));
        setOriginalContents((prev) => ({ ...prev, [path]: content }));
      }
    })();

    fileContentRequestsRef.current.set(requestKey, request);
    try {
      await request;
    } catch {
      // ignore
    } finally {
      fileContentRequestsRef.current.delete(requestKey);
      setLoadingFile((current) => (current === path ? null : current));
    }
  }, [projectId, version]); // removed fileContents dependency — use ref instead

  // ─── Open file ─────────────────────────────────────────────────────────────
  const openFile = useCallback(
    async (path: string) => {
      setOpenTabs((prev) => (prev.includes(path) ? prev : [...prev, path]));
      setActiveFile(path);
      await loadFileContent(path);
    },
    [loadFileContent]
  );

  // ─── Close tab (with unsaved check) ────────────────────────────────────────
  const requestCloseTab = useCallback(
    (path: string) => {
      if (dirtyFilesRef.current.has(path)) {
        setPendingClose(path);
      } else {
        doCloseTab(path);
      }
    },
    [] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const doCloseTab = useCallback(
    (path: string) => {
      setOpenTabs((prev) => {
        const next = prev.filter((p) => p !== path);
        setActiveFile((current) => {
          if (current === path) {
            return next.length > 0 ? next[next.length - 1] : null;
          }
          return current;
        });
        return next;
      });
      setDirtyFiles((prev) => {
        const next = new Set(prev);
        next.delete(path);
        return next;
      });
      setFileContents((prev) => {
        const next = { ...prev };
        delete next[path];
        return next;
      });
      setOriginalContents((prev) => {
        const next = { ...prev };
        delete next[path];
        return next;
      });
      setPendingClose(null);
    },
    []
  );

  // ─── Editor change ─────────────────────────────────────────────────────────
  const handleEditorChange = useCallback(
    (value: string | undefined) => {
      if (!activeFile || value === undefined) return;
      setFileContents((prev) => ({ ...prev, [activeFile]: value }));
      // Compare with original to determine dirty
      setOriginalContents((prev) => {
        const original = prev[activeFile];
        if (value === original) {
          setDirtyFiles((d) => {
            const next = new Set(d);
            next.delete(activeFile);
            return next;
          });
        } else {
          setDirtyFiles((d) => new Set(d).add(activeFile));
        }
        return prev;
      });
      setSaveState((prev) => ({ ...prev, [activeFile]: 'idle' }));
    },
    [activeFile]
  );

  // ─── Save file ─────────────────────────────────────────────────────────────
  const saveFile = useCallback(
    async (path: string) => {
      // Use ref to get latest content (avoids stale closure in Monaco keybinding)
      const content = fileContentsRef.current[path];
      if (content === undefined) return;

      setSaveState((prev) => ({ ...prev, [path]: 'saving' }));
      try {
        const res = await fetch(`/api/projects/${projectId}/file`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path, content }),
        });

        if (res.ok) {
          // Update original to current (no longer dirty)
          setOriginalContents((prev) => ({ ...prev, [path]: content }));
          setDirtyFiles((prev) => {
            const next = new Set(prev);
            next.delete(path);
            return next;
          });
          setSaveState((prev) => ({ ...prev, [path]: 'saved' }));
          setTimeout(() => setSaveState((prev) => ({ ...prev, [path]: 'idle' })), 1500);
          onFileSaved?.();
        } else {
          setSaveState((prev) => ({ ...prev, [path]: 'error' }));
          setTimeout(() => setSaveState((prev) => ({ ...prev, [path]: 'idle' })), 3000);
        }
      } catch {
        setSaveState((prev) => ({ ...prev, [path]: 'error' }));
        setTimeout(() => setSaveState((prev) => ({ ...prev, [path]: 'idle' })), 3000);
      }
    },
    [projectId, onFileSaved]
  );

  // ─── Monaco mount — register Ctrl+S ────────────────────────────────────────
  const saveFileRef = useRef(saveFile);
  saveFileRef.current = saveFile;

  const handleEditorMount = useCallback((editor: any, monaco: any) => {
    editorRef.current = editor;
    editor.addAction({
      id: 'save-file',
      label: 'Save File',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
      run: () => {
        const currentPath = editor.getModel()?.uri?.path?.substring(1);
        if (currentPath) {
          saveFileRef.current(currentPath);
        }
      },
    });
  }, []);

  // ─── Toggle directory collapse ─────────────────────────────────────────────
  const toggleDir = useCallback((dirPath: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) {
        next.delete(dirPath);
      } else {
        next.add(dirPath);
      }
      return next;
    });
  }, []);

  // ─── Memoized tree ─────────────────────────────────────────────────────────
  const tree = useMemo(() => buildTree(files), [files]);
  const monacoTheme = resolvedTheme === 'dark' ? 'vs-dark' : 'vs';

  // ─── Render tree node ──────────────────────────────────────────────────────
  const renderNode = (node: DirNode, depth: number = 0) => {
    const isCollapsed = collapsedDirs.has(node.path);
    const hasContent = node.files.length > 0 || node.children.length > 0;

    return (
      <div key={node.path || '__root'}>
        {/* Directory header (skip for root) */}
        {node.name && (
          <button
            className="w-full flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-accent/30 transition-colors"
            style={{ paddingLeft: `${depth * 12 + 8}px` }}
            onClick={() => toggleDir(node.path)}
          >
            <ChevronRight
              className={cn(
                'h-3 w-3 shrink-0 transition-transform duration-150',
                !isCollapsed && 'rotate-90'
              )}
            />
            {isCollapsed ? (
              <FolderClosed className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" />
            ) : (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" />
            )}
            <span className="truncate">{node.name}</span>
          </button>
        )}

        {/* Children (dirs then files) */}
        {(!node.name || !isCollapsed) && (
          <>
            {node.children
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((child) => renderNode(child, node.name ? depth + 1 : depth))}
            {node.files
              .sort((a, b) => a.path.localeCompare(b.path))
              .map((file) => {
                const fileName = file.path.split('/').pop() || file.path;
                const isDirty = dirtyFiles.has(file.path);
                const fileDepth = node.name ? depth + 1 : depth;
                return (
                  <button
                    key={file.path}
                    className={cn(
                      'w-full flex items-center gap-1.5 py-1 text-xs text-left hover:bg-accent/50 transition-colors',
                      activeFile === file.path && 'bg-accent text-accent-foreground'
                    )}
                    style={{ paddingLeft: `${fileDepth * 12 + 20}px`, paddingRight: '8px' }}
                    onClick={() => openFile(file.path)}
                    title={file.path}
                  >
                    <FileIcon className={cn('h-3.5 w-3.5 shrink-0', getFileIconColor(file.path))} />
                    <span className="truncate flex-1">{fileName}</span>
                    {isDirty && <Circle className="h-2 w-2 fill-current text-orange-500 shrink-0" />}
                  </button>
                );
              })}
          </>
        )}
      </div>
    );
  };

  // ─── Loading state ─────────────────────────────────────────────────────────
  if (isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <MimoLoader />
      </div>
    );
  }

  // ─── Empty state ───────────────────────────────────────────────────────────
  if (files.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 px-4 text-center">
        <Code2 className="h-8 w-8 text-muted-foreground" />
        <span className="text-sm text-muted-foreground">{t('common.noFiles')}</span>
      </div>
    );
  }

  const hasDirtyFiles = dirtyFiles.size > 0;

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Header bar */}
      <div className="h-10 border-b border-border flex items-center px-3 bg-muted shrink-0 gap-2">
        <Code2 className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        <span className="text-xs text-muted-foreground font-medium">{t('common.code')}</span>

        <div className="flex-1" />

        {/* Save status for active file */}
        {activeFile && saveState[activeFile] === 'error' && (
          <span className="flex items-center gap-1 text-[11px] text-red-500">
            <AlertCircle className="h-3 w-3" />
            {t('common.saveFailed')}
          </span>
        )}
        {activeFile && saveState[activeFile] === 'saved' && (
          <span className="flex items-center gap-1 text-[11px] text-green-600">
            <Check className="h-3 w-3" />
            {t('common.saved')}
          </span>
        )}
        {activeFile && dirtyFiles.has(activeFile) && saveState[activeFile] !== 'saving' && (
          <Button
            variant="ghost"
            size="sm"
            className="h-6 gap-1 text-xs"
            onClick={() => saveFile(activeFile)}
          >
            <Save className="h-3 w-3" />
            {t('common.savePrompt')}
          </Button>
        )}
        {activeFile && saveState[activeFile] === 'saving' && (
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
            {t('common.saving')}
          </span>
        )}
      </div>

      <div className="flex-1 flex min-h-0">
        {/* ─── File tree sidebar ──────────────────────────────────────────── */}
        <div className="w-48 border-r border-border flex flex-col min-h-0 shrink-0 bg-muted/30">
          <ScrollArea className="flex-1">
            <div className="py-1">
              {renderNode(tree)}
            </div>
          </ScrollArea>
        </div>

        {/* ─── Editor area ────────────────────────────────────────────────── */}
        <div className="flex-1 flex flex-col min-h-0 min-w-0">
          {/* Tab bar */}
          {openTabs.length > 0 && (
            <div className="flex border-b border-border bg-muted/50 overflow-x-auto shrink-0">
              {openTabs.map((path) => {
                const fileName = path.split('/').pop() || path;
                const isDirty = dirtyFiles.has(path);
                const isActive = activeFile === path;
                return (
                  <div
                    key={path}
                    className={cn(
                      'group flex items-center gap-1.5 pl-3 pr-1 py-1.5 text-xs border-r border-border cursor-pointer shrink-0 max-w-[180px]',
                      isActive
                        ? 'bg-background text-foreground border-b-2 border-b-primary -mb-px'
                        : 'text-muted-foreground hover:bg-background/50'
                    )}
                    onClick={() => setActiveFile(path)}
                  >
                    <FileIcon className={cn('h-3 w-3 shrink-0', getFileIconColor(path))} />
                    <span className="truncate">{fileName}</span>
                    {isDirty && (
                      <Circle className="h-1.5 w-1.5 fill-current text-orange-500 shrink-0" />
                    )}
                    <button
                      className={cn(
                        'p-0.5 rounded shrink-0 ml-0.5',
                        'opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity',
                        'hover:bg-accent'
                      )}
                      onClick={(e) => {
                        e.stopPropagation();
                        requestCloseTab(path);
                      }}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Monaco Editor or placeholder */}
          {activeFile && fileContents[activeFile] !== undefined ? (
            <MonacoEditor
              height="100%"
              theme={monacoTheme}
              path={activeFile}
              defaultLanguage={getLanguage(activeFile)}
              defaultValue={fileContents[activeFile]}
              onChange={handleEditorChange}
              onMount={handleEditorMount}
              options={{
                automaticLayout: true,
                minimap: { enabled: false },
                fontSize: 13,
                lineNumbers: 'on',
                wordWrap: 'on',
                scrollBeyondLastLine: false,
                padding: { top: 8, bottom: 8 },
                renderWhitespace: 'selection',
                bracketPairColorization: { enabled: true },
                tabSize: 2,
                smoothScrolling: true,
                cursorSmoothCaretAnimation: 'on',
              }}
            />
          ) : activeFile && loadingFile === activeFile ? (
            <div className="flex-1 flex items-center justify-center">
              <MimoLoader />
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 text-muted-foreground">
              <Code2 className="h-6 w-6" />
              <span className="text-sm">{t('common.openFile')}</span>
            </div>
          )}
        </div>
      </div>

      {/* ─── Unsaved changes confirmation dialog ──────────────────────────── */}
      <Dialog open={!!pendingClose} onOpenChange={() => setPendingClose(null)}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{t('common.unsavedChanges')}</DialogTitle>
            <DialogDescription>
              <span className="font-mono text-foreground">{pendingClose?.split('/').pop()}</span>{' '}
              {t('common.unsavedChangesDesc')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPendingClose(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="outline"
              onClick={() => pendingClose && doCloseTab(pendingClose)}
            >
              {t('common.discard')}
            </Button>
            <Button
              onClick={async () => {
                if (pendingClose) {
                  await saveFile(pendingClose);
                  doCloseTab(pendingClose);
                }
              }}
            >
              {t('common.saveAndClose')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
