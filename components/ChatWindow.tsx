'use client';

import { useChat } from '@ai-sdk/react';
import { WorkflowChatTransport } from '@workflow/ai';
import { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Loader } from '@/components/ai-elements/loader';
import { MimoLoader } from '@/components/ai-elements/mimo-loader';
import {
  Commit,
  CommitHeader,
  CommitInfo,
  CommitMessage,
  CommitMetadata,
  CommitContent,
  CommitFiles,
  CommitFile,
  CommitFileInfo,
  CommitFileIcon,
  CommitFilePath,
  CommitFileStatus,
} from '@/components/ai-elements/commit';
import { MessageResponse } from '@/components/ai-elements/message';
import { Shimmer } from '@/components/ai-elements/shimmer';
import { cn } from '@/lib/utils';
import { getStoredToken } from '@/lib/playkit/auth';
import {
  isStaticToolUIPart,
  isToolUIPart,
  getStaticToolName,
  getToolOrDynamicToolName,
  type UIMessage,
  type DynamicToolUIPart,
} from 'ai';
import { Send, Pencil, X, Check, Square, MoreHorizontal, RotateCcw, Bug } from 'lucide-react';
import NextImage from 'next/image';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { ToolCall } from '@/lib/db';
import {
  isChatEngineAcceptedPayload,
  isChatEngineErrorPayload,
  isCodexTurnEventsPayload,
  type ChatEngineAcceptedPayload,
  type ChatEngineErrorPayload,
} from '@/lib/chat-engine-contract';
import { DEFAULT_MODEL, type AnyModelId, isModelFree, isOfficialModelId } from '@/lib/models/config';

type ChatEngineMode = 'legacy' | 'codex';

interface CodexTurnFeedResponse {
  ok: true;
  turn: {
    id: string;
    state: 'accepted' | 'streaming' | 'completed' | 'failed' | 'cancelled';
    resultSummary: string | null;
    errorCode: string | null;
    errorMessage: string | null;
    imagePreviews: CodexImagePreview[];
  };
  events: Array<{
    id: string;
    cursor: string;
    sequence: number;
    kind: 'status' | 'text-delta';
    status?: 'accepted' | 'streaming' | 'completed' | 'failed' | 'cancelled';
    message: string;
    deltaText?: string;
  }>;
  cursor: string | null;
  done: boolean;
  pollAfterMs: number | null;
}

interface CodexImagePreview {
  id: string;
  prompt: string;
  requestedAssetPath: string | null;
  suggestedAssetPath: string;
  image: {
    base64: string;
    mimeType: string;
    byteSize: number;
  };
  metadata: {
    provider: 'google';
    model: 'gemini-2.5-flash-image';
    aspectRatio: string;
    transparent: boolean;
    generatedAt: string;
    source: 'legacy-agent' | 'codex-host-tool';
    toolName: 'generateImage';
    toolCallId: string | null;
    requestedSize: '256x256' | '512x512' | '1024x1024' | null;
  };
}

interface ConfirmedCodexImageAsset {
  path: string;
  url: string;
  mimeType: string;
  byteSize: number;
  version: number;
}

export interface CodexAcceptedTurnHandle {
  sessionId: string;
  turnId: string;
  state: 'accepted' | 'streaming' | 'completed' | 'failed' | 'cancelled';
  baseVersion?: number;
}

// 将数据库中的 toolCalls 转换为 AI SDK 的 DynamicToolUIPart
function convertToolCallsToUIParts(toolCalls?: ToolCall[]): DynamicToolUIPart[] {
  if (!toolCalls || toolCalls.length === 0) return [];

  return toolCalls.map(tc => ({
    type: 'dynamic-tool' as const,
    toolCallId: tc.id,
    toolName: tc.toolName,
    input: tc.input,
    state: 'output-available' as const,  // 历史消息的工具调用都已完成
    output: tc.output ?? { success: true },
  }));
}

function buildUiMessagesFromInitialMessages(initialMessages: ChatWindowProps['initialMessages'] = []): UIMessage[] {
  return initialMessages.map((message) => {
    const parts: UIMessage['parts'] = [];

    if (message.content) {
      parts.push({ type: 'text' as const, text: message.content });
    }

    if (message.role === 'assistant' && message.toolCalls && message.toolCalls.length > 0) {
      parts.push(...convertToolCallsToUIParts(message.toolCalls));
    }

    return {
      id: message.id,
      role: message.role,
      parts,
      createdAt: new Date(),
    };
  });
}

function createTextMessage(id: string, role: 'user' | 'assistant', text: string): UIMessage {
  return {
    id,
    role,
    parts: [{ type: 'text', text }],
  };
}

function appendTextToMessage(message: UIMessage, text: string): UIMessage {
  if (!text) {
    return message;
  }

  const textIndex = message.parts.findIndex((part) => part.type === 'text');
  if (textIndex === -1) {
    return {
      ...message,
      parts: [...message.parts, { type: 'text', text }],
    };
  }

  return {
    ...message,
    parts: message.parts.map((part, index) => (
      part.type === 'text' && index === textIndex
        ? { ...part, text: `${part.text}${text}` }
        : part
    )),
  };
}

function formatCodexStatusLine(message: string, status?: string): string {
  const prefix = status ? `[${status}] ` : '';
  return `${prefix}${message}\n\n`;
}

function extractCodexErrorMessage(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  if (isChatEngineErrorPayload(payload)) {
    const engineError = payload as ChatEngineErrorPayload;
    if (engineError.error?.message) {
      const actionHint = engineError.error.action?.href
        ? ` (${engineError.error.action.label}: ${engineError.error.action.href})`
        : '';
      return `${engineError.error.message}${actionHint}`;
    }
  }

  if ('message' in payload && typeof payload.message === 'string') {
    return payload.message;
  }

  if ('error' in payload && typeof payload.error === 'string') {
    return payload.error;
  }

  return null;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);

    const handleAbort = () => {
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', handleAbort);
    };

    if (signal) {
      signal.addEventListener('abort', handleAbort, { once: true });
    }
  });
}

interface ChatWindowProps {
  projectId: string;
  projectTitle?: string;
  isTitleGenerated?: boolean;  // 标题是否已由 AI 生成（来自数据库）
  selectedModel?: AnyModelId;
  chatEngine?: ChatEngineMode;
  executionMode?: 'build' | 'plan';
  codexSessionId?: string | null;
  initialMessages?: Array<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
    toolCalls?: ToolCall[];
    versionCreated?: number;
    versionBefore?: number;
  }>;
  initialPrompt?: string | null;
  onToolCall?: (toolName: string, args: unknown) => void;
  onMessageEdit?: () => void;
  onFinish?: () => void;  // 对话完成后的回调（流结束时触发）
  onFirstUserMessage?: (message: string) => void;  // 第一条用户消息发送时立即回调（用于并行标题生成）
  onStreamingChange?: (isStreaming: boolean) => void;  // 流式状态变化回调
  className?: string;
  /** Optional slot to render additional controls in the input area (e.g. model selector) */
  inputSlot?: React.ReactNode;
  /** User's credit balance */
  balance?: number | null;
  /** Cooldown seconds remaining (for free models when balance is 0) */
  cooldownSeconds?: number;
  /** Callback when cooldown ends */
  onCooldownEnd?: () => void;
  /** Current project version */
  currentVersion?: number;
  /** Callback when user wants to restore a version */
  onRestore?: (version: number) => void;
  /** Console errors from preview runtime */
  consoleErrors?: string[];
  /** External message to inject into the chat (changes trigger send) */
  externalMessage?: string | null;
  /** Called after the external message has been sent */
  onExternalMessageSent?: () => void;
  /** Called when a Codex turn has been accepted and resumable ids are available */
  onCodexTurnAccepted?: (turn: CodexAcceptedTurnHandle) => void;
}

// 工具名称到翻译 key 的映射
const toolTranslationKeys: Record<string, string> = {
  writeFile: 'chat.tools.writeFile',
  readFile: 'chat.tools.readFile',
  editFile: 'chat.tools.editFile',
  searchCode: 'chat.tools.searchCode',
  deleteFile: 'chat.tools.deleteFile',
  listFiles: 'chat.tools.listFiles',
  generateImage: 'chat.tools.generateImage',
  game_design: 'chat.tools.game_design',
  architect: 'chat.tools.architect',
  art_design: 'chat.tools.art_design',
  character_design: 'chat.tools.character_design',
  prompt_engineering: 'chat.tools.prompt_engineering',
  initialize_project: 'chat.tools.initialize_project',
  tsc_check: 'chat.tools.tsc_check',
  skill: 'chat.tools.skill',
};

// Mimo 类型映射
type MimoType = 'design' | 'logic' | 'art';

const toolToMimoType: Record<string, MimoType> = {
  game_design: 'design',
  architect: 'logic',
  art_design: 'art',
  character_design: 'design',
  prompt_engineering: 'design',
  writeFile: 'logic',
  editFile: 'logic',
  readFile: 'logic',
  deleteFile: 'logic',
  listFiles: 'logic',
  searchCode: 'logic',
  generateImage: 'art',
  initialize_project: 'logic',
  tsc_check: 'logic',
  skill: 'logic',
};

const mimoImages: Record<MimoType, string> = {
  design: '/mimos/mimo_design.png',
  logic: '/mimos/mimo_logic.png',
  art: '/mimos/mimo_art.png',
};

// 获取消息文本内容
function getMessageText(message: UIMessage): string {
  if (!message.parts) return '';
  return message.parts
    .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
    .map((part) => part.text)
    .join('');
}

// 用户消息组件
function UserMessage({
  message,
  onEdit,
  isLoading,
}: {
  message: UIMessage;
  onEdit: (content: string) => void;
  isLoading: boolean;
}) {
  const t = useTranslations();
  const [isEditing, setIsEditing] = useState(false);
  const [editContent, setEditContent] = useState('');
  const textContent = getMessageText(message);

  if (isEditing) {
    return (
      <div className="flex gap-3 justify-end">
        <div className="max-w-[85%] w-full space-y-2">
          <Textarea
            value={editContent}
            onChange={(e) => setEditContent(e.target.value)}
            className="min-h-[80px]"
            autoFocus
          />
          <div className="flex gap-2 justify-end">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsEditing(false)}
            >
              <X className="h-4 w-4 mr-1" /> {t('common.cancel')}
            </Button>
            <Button
              size="sm"
              onClick={() => {
                onEdit(editContent);
                setIsEditing(false);
              }}
              disabled={!editContent.trim()}
            >
              <Check className="h-4 w-4 mr-1" /> {t('chat.saveAndRegenerate')}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="group flex gap-3 justify-end">
      <Button
        variant="ghost"
        size="icon"
        className="opacity-0 group-hover:opacity-100 h-8 w-8 transition-opacity"
        onClick={() => {
          setEditContent(textContent);
          setIsEditing(true);
        }}
        disabled={isLoading}
      >
        <Pencil className="h-4 w-4" />
      </Button>
      <div className="max-w-[85%] rounded-2xl px-4 py-3 bg-primary text-primary-foreground">
        <div className="whitespace-pre-wrap text-sm leading-relaxed">
          {textContent}
        </div>
      </div>
    </div>
  );
}

// 版本卡片组件
function VersionCard({
  version,
  projectTitle,
  filesChanged,
  projectId,
  currentVersion,
  onRestore,
}: {
  version: number;
  projectTitle?: string;
  filesChanged: Array<{ path: string; status: 'added' | 'modified' | 'deleted' }>;
  projectId?: string;
  currentVersion?: number;
  onRestore?: (version: number) => void;
}) {
  const t = useTranslations();
  const [isRestoring, setIsRestoring] = useState(false);

  if (filesChanged.length === 0) return null;

  const displayVersion = version > 0 ? `v${version}` : 'New';
  const canRestore = projectId && currentVersion && version < currentVersion && onRestore;

  const handleRestore = async () => {
    if (!canRestore) return;
    setIsRestoring(true);
    try {
      await onRestore(version);
    } finally {
      setIsRestoring(false);
    }
  };

  return (
    <div className="relative">
      <Commit defaultOpen={false}>
        <CommitHeader>
          <CommitInfo>
            <CommitMessage>
              {t('chat.generated')} {projectTitle || 'Game'}
            </CommitMessage>
            <CommitMetadata>
              <span className="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded">
                {displayVersion}
              </span>
              <span>{filesChanged.length} {t('chat.files')}</span>
            </CommitMetadata>
          </CommitInfo>
          {canRestore && (
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="sm" className="h-6 w-6 p-0 ml-2">
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-40 p-1" align="end">
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start text-sm"
                  onClick={handleRestore}
                  disabled={isRestoring}
                >
                  <RotateCcw className="h-4 w-4 mr-2" />
                  {isRestoring ? t('chat.restoring') : t('chat.restore')}
                </Button>
              </PopoverContent>
            </Popover>
          )}
        </CommitHeader>
        <CommitContent>
          <CommitFiles>
            {filesChanged.map((file) => (
              <CommitFile key={file.path}>
                <CommitFileInfo>
                  <CommitFileStatus status={file.status} />
                  <CommitFileIcon />
                  <CommitFilePath>{file.path}</CommitFilePath>
                </CommitFileInfo>
              </CommitFile>
            ))}
          </CommitFiles>
        </CommitContent>
      </Commit>
      {/* Mimo 吉祥物 */}
      <div className="absolute right-4 bottom-2 pointer-events-none">
        <NextImage
          src="/mimos/mimo_design.png"
          alt="Mimo"
          width={48}
          height={36}
          className="object-contain"
        />
      </div>
    </div>
  );
}

// Mimo 工具项组件
function MimoToolItem({
  toolName,
  title,
  isRunning
}: {
  toolName: string;
  title: string;
  isRunning?: boolean;
}) {
  const mimoType = toolToMimoType[toolName] || 'logic';
  const imageSrc = mimoImages[mimoType];

  return (
    <div className="flex flex-col items-center w-20 animate-in fade-in slide-in-from-bottom-2 duration-300">
      <div
        className="relative w-16 h-12 origin-bottom"
        style={isRunning ? {
          animation: 'mimo-working 1.2s ease-in-out infinite',
        } : undefined}
      >
        <NextImage
          src={imageSrc}
          alt={title}
          fill
          className="object-contain"
        />
      </div>
      {isRunning ? (
        <Shimmer className="text-xs text-center mt-1 truncate w-full" duration={2}>
          {title}
        </Shimmer>
      ) : (
        <span className="text-xs text-muted-foreground text-center mt-1 truncate w-full">
          {title}
        </span>
      )}
    </div>
  );
}

// 从消息 parts 中提取文件变更（用于实时显示）
function extractFilesFromParts(parts: UIMessage['parts']): Array<{ path: string; status: 'added' | 'modified' | 'deleted' }> {
  const files: Array<{ path: string; status: 'added' | 'modified' | 'deleted' }> = [];

  for (const part of parts) {
    if (isToolUIPart(part)) {
      const toolName = getToolOrDynamicToolName(part);
      if (toolName === 'writeFile' || toolName === 'deleteFile' || toolName === 'generateImage' || toolName === 'editFile') {
        const input = (part.input ?? {}) as Record<string, unknown>;
        const path = input.path as string;
        if (path) {
          files.push({
            path,
            status: toolName === 'deleteFile' ? 'deleted' : toolName === 'editFile' ? 'modified' : 'added',
          });
        }
      }
    }
  }

  return files;
}

function CodexImagePreviewCard({
  projectId,
  preview,
}: {
  projectId: string;
  preview: CodexImagePreview;
}) {
  const [isConfirming, setIsConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmedAsset, setConfirmedAsset] = useState<ConfirmedCodexImageAsset | null>(null);

  async function handleConfirm() {
    if (isConfirming || confirmedAsset) {
      return;
    }

    setIsConfirming(true);
    setError(null);

    try {
      const response = await fetch(`/api/projects/${projectId}/images/confirm`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          assetPath: preview.suggestedAssetPath,
          base64: preview.image.base64,
          mimeType: preview.image.mimeType,
        }),
      });

      const payload = await response.json().catch(() => null) as { asset?: ConfirmedCodexImageAsset; error?: string } | null;
      if (!response.ok || !payload?.asset) {
        throw new Error(payload?.error ?? 'Failed to confirm image preview');
      }

      setConfirmedAsset(payload.asset);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to confirm image preview');
    } finally {
      setIsConfirming(false);
    }
  }

  return (
    <div className="rounded-xl border border-border/70 bg-background p-3 space-y-3">
      <div className="overflow-hidden rounded-lg border border-border bg-muted/30">
        <img
          src={`data:${preview.image.mimeType};base64,${preview.image.base64}`}
          alt={preview.prompt}
          className="h-48 w-full object-contain bg-muted/20"
        />
      </div>
      <div className="space-y-1 text-xs text-muted-foreground">
        <p className="text-sm text-foreground whitespace-pre-wrap">{preview.prompt}</p>
        <p>{preview.suggestedAssetPath}</p>
        <p>{preview.metadata.aspectRatio} · {Math.max(1, Math.round(preview.image.byteSize / 1024))} KB</p>
      </div>
      {confirmedAsset ? (
        <div className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-xs text-green-700 dark:border-green-900 dark:bg-green-950/40 dark:text-green-300">
          Saved to {confirmedAsset.path}
        </div>
      ) : (
        <Button size="sm" onClick={handleConfirm} disabled={isConfirming}>
          {isConfirming ? 'Confirming...' : 'Confirm image'}
        </Button>
      )}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}
    </div>
  );
}

function CodexImagePreviewPanel({
  projectId,
  previews,
}: {
  projectId?: string;
  previews: CodexImagePreview[];
}) {
  if (!projectId || previews.length === 0) {
    return null;
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {previews.map((preview) => (
        <CodexImagePreviewCard key={preview.id} projectId={projectId} preview={preview} />
      ))}
    </div>
  );
}

// 助手消息组件
function AssistantMessage({
  message,
  versionCreated,
  projectTitle,
  toolCalls,
  isStreaming,
  projectId,
  currentVersion,
  onRestore,
  codexImagePreviews,
}: {
  message: UIMessage;
  versionCreated?: number;
  projectTitle?: string;
  toolCalls?: ToolCall[];
  isStreaming?: boolean;
  projectId?: string;
  currentVersion?: number;
  onRestore?: (version: number) => void;
  codexImagePreviews?: CodexImagePreview[];
}) {
  const t = useTranslations();

  // 从数据库 toolCalls 或实时 parts 中提取文件变更
  const filesChanged = useMemo(() => {
    // 优先使用数据库中的 toolCalls（已完成的消息）
    if (toolCalls && toolCalls.length > 0) {
      return toolCalls
        .filter((tc) => tc.toolName === 'writeFile' || tc.toolName === 'deleteFile' || tc.toolName === 'generateImage' || tc.toolName === 'editFile')
        .map((tc) => ({
          path: (tc.input as { path?: string })?.path || 'unknown',
          status: tc.toolName === 'deleteFile' ? 'deleted' as const : tc.toolName === 'editFile' ? 'modified' as const : 'added' as const,
        }));
    }

    // 否则从消息 parts 中实时提取（流式响应）
    return extractFilesFromParts(message.parts);
  }, [toolCalls, message.parts]);

  // 检查是否所有工具都已完成
  const allToolsComplete = useMemo(() => {
    for (const part of message.parts) {
      if (isToolUIPart(part)) {
        if (part.state !== 'output-available') {
          return false;
        }
      }
    }
    return true;
  }, [message.parts]);

  // 只在流结束后且有文件变更时显示版本卡片
  const showVersionCard = !isStreaming && allToolsComplete && filesChanged.length > 0;

  // 按顺序渲染文本和工具，文本有气泡包裹，工具以 Mimo 网格显示
  // 当文本和工具交错出现时，保持原有顺序
  const renderedBlocks = useMemo(() => {
    const blocks: React.ReactNode[] = [];
    let textBuffer = '';
    let keyIndex = 0;

    // 收集连续的工具调用
    const pendingTools: Array<{toolName: string; title: string; isRunning: boolean}> = [];

    // 将累积的文本输出为带气泡的块
    const flushTextBuffer = () => {
      const trimmed = textBuffer.trim();
      if (trimmed) {
        blocks.push(
          <div key={`text-block-${keyIndex}`} className="flex gap-3 justify-start">
            <div className="max-w-[85%] rounded-2xl px-4 py-3 bg-muted text-foreground">
              <MessageResponse className="text-sm leading-relaxed">
                {trimmed}
              </MessageResponse>
            </div>
          </div>
        );
        keyIndex++;
      }
      textBuffer = '';
    };

    // 将收集的工具以网格形式渲染
    const flushToolsBuffer = () => {
      if (pendingTools.length === 0) return;

      blocks.push(
        <div key={`tools-grid-${keyIndex}`} className="flex flex-wrap gap-3 my-3 ml-1">
          {pendingTools.map((tool, idx) => (
            <MimoToolItem
              key={idx}
              toolName={tool.toolName}
              title={tool.title}
              isRunning={tool.isRunning}
            />
          ))}
        </div>
      );
      keyIndex++;
      pendingTools.length = 0;
    };

    for (const part of message.parts) {
      if (part.type === 'text') {
        // 遇到文本，先输出累积的工具
        flushToolsBuffer();
        // 累积文本内容
        textBuffer += part.text;
      } else if (isToolUIPart(part)) {
        // 遇到工具调用，先输出累积的文本
        flushTextBuffer();

        const toolName = getToolOrDynamicToolName(part);

        const translationKey = toolTranslationKeys[toolName];
        const title = translationKey ? t(translationKey) : toolName;
        const isRunning = part.state === 'input-available' || part.state === 'input-streaming';

        // 收集工具到缓冲区
        pendingTools.push({ toolName, title, isRunning });
      }
    }

    // 输出剩余的工具和文本
    flushToolsBuffer();
    flushTextBuffer();

    return blocks;
  }, [message.parts, t]);

  return (
    <div className="flex flex-col gap-2">
      {/* 按顺序渲染所有块（文本气泡和工具调用交错） */}
      {renderedBlocks}

      {/* 版本卡片 - 放在消息下方，流结束后显示 */}
      {showVersionCard && (
        <VersionCard
          version={versionCreated || 0}
          projectTitle={projectTitle}
          filesChanged={filesChanged}
          projectId={projectId}
          currentVersion={currentVersion}
          onRestore={onRestore}
        />
      )}

      <CodexImagePreviewPanel projectId={projectId} previews={codexImagePreviews ?? []} />
    </div>
  );
}

export function ChatWindow({
  projectId,
  projectTitle,
  isTitleGenerated = false,
  selectedModel = DEFAULT_MODEL,
  chatEngine = 'legacy',
  executionMode = 'build',
  codexSessionId,
  initialMessages = [],
  initialPrompt,
  onToolCall,
  onMessageEdit,
  onFinish,
  onFirstUserMessage,
  onStreamingChange,
  className,
  inputSlot,
  balance,
  cooldownSeconds = 0,
  onCooldownEnd,
  currentVersion,
  onRestore,
  consoleErrors = [],
  externalMessage,
  onExternalMessageSent,
  onCodexTurnAccepted,
}: ChatWindowProps) {
  const t = useTranslations();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [input, setInput] = useState('');
  const isCodexMode = chatEngine === 'codex';
  const usesLegacyExecutionBilling = !isCodexMode;

  // Cooldown countdown state
  const [countdown, setCountdown] = useState(cooldownSeconds);

  // Update countdown when cooldownSeconds prop changes
  useEffect(() => {
    setCountdown(cooldownSeconds);
  }, [cooldownSeconds]);

  // Countdown timer effect
  useEffect(() => {
    if (countdown <= 0) return;
    const timer = setInterval(() => {
      setCountdown(prev => {
        if (prev <= 1) {
          onCooldownEnd?.();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [countdown, onCooldownEnd]);

  // 追踪是否已发送初始 prompt
  const hasAutoSentRef = useRef(false);

  // 追踪是否已通知第一条用户消息（用于并行标题生成）
  const hasNotifiedFirstUserMessageRef = useRef(false);

  function notifyFirstUserMessage(text: string) {
    if (!hasNotifiedFirstUserMessageRef.current && onFirstUserMessage) {
      hasNotifiedFirstUserMessageRef.current = true;
      onFirstUserMessage(text);
    }
  }


  // 存储初始消息的元数据（toolCalls, versionCreated等）
  const messageMetaRef = useRef<
    Map<string, { toolCalls?: ToolCall[]; versionCreated?: number; versionBefore?: number }>
  >(new Map());

  // 追踪已处理的 tool call IDs，避免重复触发 onToolCall
  const processedToolCallsRef = useRef<Set<string>>(new Set());

  // 追踪是否正在编辑消息（用于跳过消息恢复逻辑）
  const isEditingRef = useRef(false);

  // 追踪流完成时间，避免在短时间内恢复消息导致闪烁
  const streamFinishedAtRef = useRef<number>(0);

  // 追踪是否正在等待 loadProject 完成
  const isWaitingForReloadRef = useRef(false);

  // 初始化消息元数据
  useEffect(() => {
    const metaMap = new Map<
      string,
      { toolCalls?: ToolCall[]; versionCreated?: number; versionBefore?: number }
    >();
    initialMessages.forEach((m) => {
      metaMap.set(m.id, {
        toolCalls: m.toolCalls,
        versionCreated: m.versionCreated,
        versionBefore: m.versionBefore,
      });
    });
    messageMetaRef.current = metaMap;
  }, [initialMessages]);

  // 使用 WorkflowChatTransport 实现可恢复流
  // 通过 prepareSendMessagesRequest 添加 X-Player-Token header，避免服务器端调用 get-player-global-token 造成竞态
  const transport = useMemo(
    () =>
      new WorkflowChatTransport({
        api: '/api/chat',
        prepareSendMessagesRequest: ({ api, body, headers }) => {
          const playerToken = getStoredToken();
          const newHeaders = new Headers(headers);
          if (playerToken) {
            newHeaders.set('X-Player-Token', playerToken);
          }
          // body 必须原样传递，否则会丢失 messages
          return {
            api: `${api}?projectId=${encodeURIComponent(projectId)}&model=${encodeURIComponent(selectedModel)}&engine=legacy`,
            headers: newHeaders,
            body: {
              ...(body as object),
              engine: 'legacy',
              executionMode,
            },
          };
        },
        prepareReconnectToStreamRequest: ({ api, headers }) => {
          const playerToken = getStoredToken();
          const newHeaders = new Headers(headers);
          if (playerToken) {
            newHeaders.set('X-Player-Token', playerToken);
          }
          return { api, headers: newHeaders };
        },
      }),
    [executionMode, projectId, selectedModel]
  );

  const { messages, sendMessage, setMessages, status, error, stop } = useChat({
    transport,
  });
  const [codexStatus, setCodexStatus] = useState<'ready' | 'submitted' | 'streaming'>('ready');
  const [codexError, setCodexError] = useState<Error | null>(null);
  const [codexImagePreviewsByMessageId, setCodexImagePreviewsByMessageId] = useState<Record<string, CodexImagePreview[]>>({});
  const codexPollAbortRef = useRef<AbortController | null>(null);

  const setAssistantMessageText = useCallback((messageId: string, text: string) => {
    setMessages((currentMessages) => currentMessages.map((message) => (
      message.id === messageId
        ? {
          ...message,
          parts: [{ type: 'text', text }],
        }
        : message
    )));
  }, [setMessages]);

  const appendAssistantMessageText = useCallback((messageId: string, text: string) => {
    setMessages((currentMessages) => currentMessages.map((message) => (
      message.id === messageId
        ? appendTextToMessage(message, text)
        : message
    )));
  }, [setMessages]);

  const setCodexImagePreviews = useCallback((messageId: string, previews: CodexImagePreview[]) => {
    setCodexImagePreviewsByMessageId((current) => {
      const nextPreviews = previews.length > 0 ? previews : [];
      const previousPreviews = current[messageId] ?? [];
      if (JSON.stringify(previousPreviews) === JSON.stringify(nextPreviews)) {
        return current;
      }

      if (nextPreviews.length === 0) {
        if (!(messageId in current)) {
          return current;
        }

        const updated = { ...current };
        delete updated[messageId];
        return updated;
      }

      return {
        ...current,
        [messageId]: nextPreviews,
      };
    });
  }, []);

  const pollCodexTurn = useCallback(async ({
    sessionId,
    turnId,
    assistantMessageId,
  }: {
    sessionId: string;
    turnId: string;
    assistantMessageId: string;
  }) => {
    const controller = new AbortController();
    codexPollAbortRef.current?.abort();
    codexPollAbortRef.current = controller;
    setCodexStatus('streaming');

    let cursor: string | null = null;
    // Transient upstream failures (Neon DB ECONNRESET, cross-region TLS hiccups,
    // cold-compile 500s) can return a 5xx for one poll tick. A single blip must
    // not kill the whole turn — back off and keep polling until we exceed
    // MAX_TRANSIENT_POLL_FAILURES consecutive failures.
    const MAX_TRANSIENT_POLL_FAILURES = 5;
    let consecutiveTransientFailures = 0;

    try {
      while (!controller.signal.aborted) {
        const search = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
        let response: Response;
        try {
          response = await fetch(`/api/chat/codex/sessions/${sessionId}/turns/${turnId}/events${search}`, {
            signal: controller.signal,
          });
        } catch (fetchErr) {
          if (fetchErr instanceof DOMException && fetchErr.name === 'AbortError') {
            throw fetchErr;
          }
          // Network-level failure (e.g. TLS reset talking to the dev server).
          consecutiveTransientFailures += 1;
          if (consecutiveTransientFailures >= MAX_TRANSIENT_POLL_FAILURES) {
            throw new Error('Failed to poll Codex turn events (network)');
          }
          await delay(Math.min(1500 * consecutiveTransientFailures, 5000), controller.signal);
          continue;
        }

        if (!response.ok) {
          // 5xx is almost always transient (Neon cold start, cross-region ECONNRESET,
          // Next.js cold-compile). Treat 4xx as hard failure — it means the session
          // or turn really isn't there.
          if (response.status >= 500 && response.status < 600) {
            consecutiveTransientFailures += 1;
            if (consecutiveTransientFailures >= MAX_TRANSIENT_POLL_FAILURES) {
              throw new Error(`Failed to poll Codex turn events (persistent ${response.status})`);
            }
            await delay(Math.min(1500 * consecutiveTransientFailures, 5000), controller.signal);
            continue;
          }
          throw new Error(`Failed to poll Codex turn events (${response.status})`);
        }

        consecutiveTransientFailures = 0;
        const payload = await response.json() as CodexTurnFeedResponse | null;

        if (!isCodexTurnEventsPayload(payload)) {
          throw new Error('Unexpected Codex turn feed response');
        }

        setCodexImagePreviews(assistantMessageId, payload.turn.imagePreviews ?? []);

        if (payload.events.length > 0) {
          const delta = payload.events.map((event) => (
            event.kind === 'text-delta'
              ? (event.deltaText ?? '')
              : formatCodexStatusLine(event.message, event.status)
          )).join('');

          if (delta) {
            appendAssistantMessageText(assistantMessageId, delta);
          }
        }

        cursor = payload.cursor;

        if (payload.done) {
          if ((payload.turn.state === 'failed' || payload.turn.state === 'cancelled') && payload.turn.errorMessage) {
            appendAssistantMessageText(
              assistantMessageId,
              formatCodexStatusLine(payload.turn.errorMessage, payload.turn.state),
            );
          }
          codexPollAbortRef.current = null;
          setCodexStatus('ready');
          return;
        }

        await delay(payload.pollAfterMs ?? 700, controller.signal);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }

      const requestError = err instanceof Error ? err : new Error('Codex polling failed');
      setCodexError(requestError);
      appendAssistantMessageText(
        assistantMessageId,
        formatCodexStatusLine(requestError.message, 'failed'),
      );
      codexPollAbortRef.current = null;
      setCodexStatus('ready');
    }
  }, [appendAssistantMessageText, setCodexImagePreviews]);

  const sendCodexMessage = useCallback(async (text: string) => {
    const trimmedText = text.trim();
    if (!trimmedText) {
      return;
    }

    setCodexError(null);
    codexPollAbortRef.current?.abort();
    codexPollAbortRef.current = null;
    setCodexStatus('submitted');

    const userMessage = createTextMessage(crypto.randomUUID(), 'user', trimmedText);
    const assistantMessageId = crypto.randomUUID();
    const assistantMessage = createTextMessage(assistantMessageId, 'assistant', '');
    const outgoingMessages = [...messages, userMessage];

    setCodexImagePreviews(assistantMessageId, []);
    setMessages((currentMessages) => [...currentMessages, userMessage, assistantMessage]);

    try {
      const playerToken = getStoredToken();
      const response = await fetch(
        `/api/chat?projectId=${encodeURIComponent(projectId)}&model=${encodeURIComponent(selectedModel)}&engine=codex`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(playerToken ? { 'X-Player-Token': playerToken } : {}),
          },
          body: JSON.stringify({
            messages: outgoingMessages,
            engine: 'codex',
            executionMode,
            ...(codexSessionId ? { codexSessionId } : {}),
          }),
        },
      );

      const payload = await response.json().catch(() => null) as ChatEngineAcceptedPayload | ChatEngineErrorPayload | { message?: string; error?: string } | null;

      if (!response.ok) {
        const errorMessage = extractCodexErrorMessage(payload) ?? 'Failed to submit Codex turn';
        throw new Error(errorMessage);
      }

      if (!isChatEngineAcceptedPayload(payload)) {
        throw new Error('Unexpected Codex response');
      }

      setAssistantMessageText(
        assistantMessageId,
        formatCodexStatusLine(payload.message, payload.turn.state),
      );

      const sessionId = payload.session.id ?? payload.turn.sessionId;
      const turnId = payload.turn.id;

      if (!sessionId || !turnId) {
        throw new Error('Codex turn was accepted without resumable ids');
      }

      onCodexTurnAccepted?.({
        sessionId,
        turnId,
        state: payload.turn.state,
        baseVersion: payload.session.baseVersion,
      });

      await pollCodexTurn({
        sessionId,
        turnId,
        assistantMessageId,
      });
    } catch (err) {
      const requestError = err instanceof Error ? err : new Error('Codex request failed');
      setCodexError(requestError);
      setAssistantMessageText(
        assistantMessageId,
        formatCodexStatusLine(requestError.message, 'failed'),
      );
      setCodexImagePreviews(assistantMessageId, []);
      setCodexStatus('ready');
    }
  }, [codexSessionId, executionMode, messages, onCodexTurnAccepted, pollCodexTurn, projectId, selectedModel, setAssistantMessageText, setCodexImagePreviews, setMessages]);

  const dispatchMessage = useCallback((text: string) => {
    if (isCodexMode) {
      void sendCodexMessage(text);
      return;
    }

    sendMessage({ text });
  }, [isCodexMode, sendCodexMessage, sendMessage]);

  // 加载初始消息
  const [hasLoadedInitial, setHasLoadedInitial] = useState(false);
  useEffect(() => {
    // 如果有 initialPrompt 且还没发送过，跳过加载初始消息
    // 因为 initialPrompt 会通过 sendMessage 发送，避免重复
    if (initialPrompt && !hasAutoSentRef.current && messages.length === 0) {
      return;
    }

    if (initialMessages.length > 0 && !hasLoadedInitial) {
      setHasLoadedInitial(true);
      setMessages(buildUiMessagesFromInitialMessages(initialMessages));
    }
  }, [initialMessages, hasLoadedInitial, setMessages, initialPrompt, messages.length]);

  // 在初始消息加载后，同步新的元数据到 ref（处理 onFinish 后 loadProject 带来的更新）
  // 同时检查是否需要恢复丢失的消息
  useEffect(() => {
    if (hasLoadedInitial && initialMessages.length > 0) {
      // 更新元数据 ref，合并新的数据
      initialMessages.forEach((m) => {
        const existing = messageMetaRef.current.get(m.id);
        // 如果是新消息或者有新的元数据，则更新
        if (!existing || (m.toolCalls && m.toolCalls.length > 0) || m.versionCreated !== undefined) {
          messageMetaRef.current.set(m.id, {
            toolCalls: m.toolCalls || existing?.toolCalls,
            versionCreated: m.versionCreated ?? existing?.versionCreated,
            versionBefore: m.versionBefore ?? existing?.versionBefore,
          });
        }
      });

      // 如果正在等待 loadProject 完成，现在 initialMessages 已更新，清除等待标记
      // 并同步消息到 useChat（因为 loadProject 返回了最新的消息）
      if (isWaitingForReloadRef.current) {
        console.log('[ChatWindow] loadProject completed, syncing messages from initialMessages');
        isWaitingForReloadRef.current = false;

        // 同步最新的消息到 useChat
        setMessages(buildUiMessagesFromInitialMessages(initialMessages));
        return;
      }

      // 如果 useChat 的消息为空但 initialMessages 有数据，说明消息丢失了，需要恢复
      // 但如果正在编辑消息，则不恢复（编辑时会清空消息并发送新的）
      // 添加时间检查：如果流刚结束（5秒内），不要恢复消息，避免状态竞争
      const timeSinceStreamFinished = Date.now() - streamFinishedAtRef.current;
      const recentlyFinishedStreaming = timeSinceStreamFinished < 5000;

      if (messages.length === 0 && initialMessages.length > 0 && !isEditingRef.current && !recentlyFinishedStreaming) {
        console.log('[ChatWindow] Messages lost, restoring from initialMessages');
        setMessages(buildUiMessagesFromInitialMessages(initialMessages));
      }
    }
  }, [initialMessages, hasLoadedInitial, messages.length, setMessages]);

  const effectiveStatus = isCodexMode ? codexStatus : status;
  const effectiveError = isCodexMode ? codexError : error;
  const isLoading = effectiveStatus === 'streaming' || effectiveStatus === 'submitted';

  // 通知父组件流式状态变化
  useEffect(() => {
    onStreamingChange?.(isLoading);
  }, [isLoading, onStreamingChange]);

  // 追踪上一次的状态，用于检测流完成
  const prevStatusRef = useRef(effectiveStatus);

  // 监听流完成事件
  useEffect(() => {
    // 当状态从 streaming 变为 ready 时，触发 onFinish
    if ((prevStatusRef.current === 'streaming' || prevStatusRef.current === 'submitted') && effectiveStatus === 'ready') {
      console.log('[ChatWindow] Stream finished');
      streamFinishedAtRef.current = Date.now();  // 记录流完成时间
      isWaitingForReloadRef.current = true;  // 标记正在等待 loadProject 完成
      onFinish?.();
    }
    prevStatusRef.current = effectiveStatus;
  }, [effectiveStatus, onFinish]);

  // 监听工具调用（使用 ref 追踪已处理的 tool calls，避免重复触发）
  useEffect(() => {
    const lastMessage = messages[messages.length - 1];
    if (lastMessage?.role === 'assistant' && lastMessage.parts) {
      for (const part of lastMessage.parts) {
        if (isStaticToolUIPart(part) && part.state === 'input-available') {
          // 使用 toolCallId 作为唯一标识，避免重复处理
          const toolCallId = 'toolCallId' in part ? (part as { toolCallId: string }).toolCallId : null;
          if (toolCallId && !processedToolCallsRef.current.has(toolCallId)) {
            processedToolCallsRef.current.add(toolCallId);
            onToolCall?.(getStaticToolName(part), part.input);
          }
        }
      }
    }
  }, [messages, onToolCall]);

  // 自动滚动到底部
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: 'smooth',
      });
    }
  }, [messages]);

  useEffect(() => () => {
    codexPollAbortRef.current?.abort();
  }, []);

  // 自动发送初始 prompt
  // 检查 initialMessages 是否已有用户消息，避免重复发送
  const hasExistingUserMessage = initialMessages.some(m => m.role === 'user');

  useEffect(() => {
    // 如果 DB 中已有用户消息，说明 prompt 已经发送过了
    if (hasExistingUserMessage) {
      hasAutoSentRef.current = true;
      return;
    }

    if (initialPrompt && !hasAutoSentRef.current && messages.length === 0) {
      hasAutoSentRef.current = true;
      notifyFirstUserMessage(initialPrompt);
      dispatchMessage(initialPrompt);
    }
  }, [initialPrompt, messages.length, dispatchMessage, hasExistingUserMessage]);

  // 处理外部注入消息
  useEffect(() => {
    if (externalMessage) {
      notifyFirstUserMessage(externalMessage);
      dispatchMessage(externalMessage);
      onExternalMessageSent?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalMessage]);

  // 处理发送
  function handleSend() {
    if (input.trim() && !isLoading) {
      notifyFirstUserMessage(input);
      dispatchMessage(input);
      setInput('');
    }
  }

  // 自动修复控制台错误
  function handleFixErrors() {
    if (consoleErrors.length === 0 || isLoading) return;
    // 去重并限制数量
    const uniqueErrors = [...new Set(consoleErrors)].slice(0, 20);
    const errorList = uniqueErrors.map((e, i) => `${i + 1}. ${e}`).join('\n');
    const prompt = t('chat.fixErrorsPrompt', { errors: errorList });
    dispatchMessage(prompt);
  }

  // 处理消息编辑
  async function handleEditMessage(messageId: string, originalContent: string, newContent: string) {
    try {
      // 标记正在编辑，防止消息恢复逻辑干扰
      isEditingRef.current = true;
      console.log('[ChatWindow] Starting message edit, messageId:', messageId);

      // 调用编辑 API（删除被编辑消息及之后的所有消息，回滚版本）
      // Pass both messageId and originalContent - the API will use messageId if it's a valid UUID,
      // otherwise fall back to finding by originalContent (for newly created messages)
      const res = await fetch('/api/chat/edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, messageId, originalContent, newContent }),
      });

      if (!res.ok) {
        throw new Error('Failed to edit message');
      }

      const editResult = await res.json();
      console.log('[ChatWindow] Edit API response, rolling back to version:', editResult.rollbackVersion);

      // 清空本地消息和元数据
      setMessages([]);
      setCodexImagePreviewsByMessageId({});
      messageMetaRef.current.clear();
      processedToolCallsRef.current.clear();

      // 发送编辑后的消息（这会开始新的对话流程）
      // Agent 将从 rollbackVersion 开始工作，新版本号会在 workflow 中的 ensureNewVersion 创建
      console.log('[ChatWindow] Sending edited message, agent will start from version:', editResult.rollbackVersion);
      dispatchMessage(newContent);

      // 通知父组件刷新项目数据
      // 这主要是为了更新版本号显示和文件预览
      // 注意：新的版本号会在 onFinish 时通过 loadProject 获取
      onMessageEdit?.();

      // 延迟清除编辑标记，确保新消息已开始流式传输
      setTimeout(() => {
        isEditingRef.current = false;
        console.log('[ChatWindow] Edit mode cleared');
      }, 1000);
    } catch (err) {
      console.error('Failed to edit message:', err);
      isEditingRef.current = false;
    }
  }

  return (
    <div className={cn('flex flex-col h-full min-h-0 bg-background', className)}>
      {/* 消息列表 */}
      <ScrollArea className="flex-1 min-h-0" ref={scrollRef}>
        <div className="max-w-3xl mx-auto space-y-4 p-4 pt-6">
          {messages.length === 0 && !initialPrompt && (
            <div className="text-center text-muted-foreground py-12">
              {t('chat.startConversation')}
            </div>
          )}

          {messages.map((message, index) => {
            const meta = messageMetaRef.current.get(message.id);

            if (message.role === 'user') {
              const originalContent = getMessageText(message);
              return (
                <UserMessage
                  key={message.id}
                  message={message}
                  onEdit={(newContent) => handleEditMessage(message.id, originalContent, newContent)}
                  isLoading={isLoading}
                />
              );
            }

            // 判断是否是当前正在流式响应的消息
            const isLastMessage = index === messages.length - 1;
            const isCurrentlyStreaming = isLastMessage && isLoading;

            return (
              <AssistantMessage
                key={message.id}
                message={message}
                versionCreated={meta?.versionCreated}
                projectTitle={projectTitle}
                toolCalls={meta?.toolCalls}
                isStreaming={isCurrentlyStreaming}
                projectId={projectId}
                currentVersion={currentVersion}
                onRestore={onRestore}
                codexImagePreviews={codexImagePreviewsByMessageId[message.id]}
              />
            );
          })}

          {/* Only show "Thinking..." when loading and no content has been received yet */}
          {isLoading && (() => {
            const lastMessage = messages[messages.length - 1];
            // Hide thinking if we have any content (text or tool calls)
            const hasAnyContent = lastMessage?.role === 'assistant' &&
              lastMessage.parts?.length > 0;
            return !hasAnyContent;
          })() && (
            <div className="flex gap-3 justify-start">
              <div className="bg-muted rounded-2xl px-4 py-3">
                <div className="flex items-center gap-2">
                  <MimoLoader label={t('chat.thinking')} />
                </div>
              </div>
            </div>
          )}

          {effectiveError && (
            <div className="flex justify-center">
              <div className="bg-red-50 text-red-600 text-sm py-2 px-4 rounded-lg border border-red-200 dark:bg-red-950/50 dark:border-red-800 dark:text-red-400">
                Error: {effectiveError.message}
              </div>
            </div>
          )}
        </div>
      </ScrollArea>

      {/* 输入区域 */}
      <div className="border-t border-border p-4">
        <div className="max-w-3xl mx-auto">
          {/* Balance/Cooldown warning message */}
          {/* Show insufficient balance for paid models when balance <= 0 */}
          {usesLegacyExecutionBilling && balance !== undefined && balance !== null && balance <= 0 && isOfficialModelId(selectedModel) && !isModelFree(selectedModel) && (
            <div className="mb-3">
              <div className="text-sm text-amber-600 bg-amber-50 border border-amber-200 dark:bg-amber-950/50 dark:border-amber-800 dark:text-amber-400 rounded-lg px-3 py-2">
                {t('chat.insufficientBalance')}
              </div>
            </div>
          )}
          {/* Show cooldown for free models (regardless of balance) */}
          {usesLegacyExecutionBilling && isOfficialModelId(selectedModel) && isModelFree(selectedModel) && countdown > 0 && (
            <div className="mb-3">
              <div className="text-sm text-blue-600 bg-blue-50 border border-blue-200 dark:bg-blue-950/50 dark:border-blue-800 dark:text-blue-400 rounded-lg px-3 py-2">
                {t('chat.cooldownMessage', { seconds: countdown })}
              </div>
            </div>
          )}
          <div className="@container relative border border-border rounded-xl focus-within:border-ring focus-within:ring-1 focus-within:ring-ring">
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={t('chat.inputPlaceholder')}
              className="min-h-[80px] resize-none border-0 focus-visible:ring-0 rounded-xl pr-4 pb-14"
               disabled={isLoading || (usesLegacyExecutionBilling && balance !== undefined && balance !== null && balance <= 0 && isOfficialModelId(selectedModel) && !isModelFree(selectedModel)) || (usesLegacyExecutionBilling && isOfficialModelId(selectedModel) && isModelFree(selectedModel) && countdown > 0)}
            />
            <div className="absolute bottom-3 right-3 flex items-center gap-2">
              {consoleErrors.length > 0 && !isLoading && (
                <Button
                  size="icon"
                  variant="outline"
                  onClick={handleFixErrors}
                  className="h-8 w-8 rounded-lg border-red-300 text-red-500 hover:bg-red-50 hover:text-red-600 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-950 dark:hover:text-red-300"
                  title={t('chat.fixErrorsTooltip', { count: consoleErrors.length })}
                >
                  <Bug className="h-4 w-4" />
                </Button>
              )}
              {inputSlot}
              {isLoading ? (
                <Button
                  size="icon"
                  variant="destructive"
                  onClick={() => {
                    if (isCodexMode) {
                      codexPollAbortRef.current?.abort();
                      codexPollAbortRef.current = null;
                      setCodexStatus('ready');
                      return;
                    }

                    stop();
                  }}
                  className="h-8 w-8 rounded-lg"
                  title="Stop generating"
                >
                  <Square className="h-4 w-4" />
                </Button>
              ) : (
                <Button
                  size="icon"
                  onClick={handleSend}
                   disabled={!input.trim() || (usesLegacyExecutionBilling && balance !== undefined && balance !== null && balance <= 0 && isOfficialModelId(selectedModel) && !isModelFree(selectedModel)) || (usesLegacyExecutionBilling && isOfficialModelId(selectedModel) && isModelFree(selectedModel) && countdown > 0)}
                  className="h-8 w-8 rounded-lg"
                >
                  <Send className="h-4 w-4" />
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
