'use client';

import { useChat } from '@ai-sdk/react';
import { WorkflowChatTransport } from '@workflow/ai';
import { useEffect, useRef, useState, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Loader } from '@/components/ai-elements/loader';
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
import { DEFAULT_MODEL, type AnyModelId, isModelFree, isOfficialModelId } from '@/lib/models/config';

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

interface ChatWindowProps {
  projectId: string;
  projectTitle?: string;
  isTitleGenerated?: boolean;  // 标题是否已由 AI 生成（来自数据库）
  selectedModel?: AnyModelId;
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
  /** Console errors from Sandpack preview */
  consoleErrors?: string[];
  /** External message to inject into the chat (changes trigger send) */
  externalMessage?: string | null;
  /** Called after the external message has been sent */
  onExternalMessageSent?: () => void;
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
}: {
  message: UIMessage;
  versionCreated?: number;
  projectTitle?: string;
  toolCalls?: ToolCall[];
  isStreaming?: boolean;
  projectId?: string;
  currentVersion?: number;
  onRestore?: (version: number) => void;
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
    </div>
  );
}

export function ChatWindow({
  projectId,
  projectTitle,
  isTitleGenerated = false,
  selectedModel = DEFAULT_MODEL,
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
}: ChatWindowProps) {
  const t = useTranslations();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [input, setInput] = useState('');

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
            api: `${api}?projectId=${encodeURIComponent(projectId)}&model=${encodeURIComponent(selectedModel)}`,
            headers: newHeaders,
            body: body as object,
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
    [projectId, selectedModel]
  );

  const { messages, sendMessage, setMessages, status, error, stop } = useChat({
    transport,
  });

  // 加载初始消息
  const [hasLoadedInitial, setHasLoadedInitial] = useState(false);
  useEffect(() => {
    // 如果有 initialPrompt 且还没发送过，跳过加载初始消息
    // 因为 initialPrompt 会通过 sendMessage 发送，避免重复
    if (initialPrompt && !hasAutoSentRef.current) {
      return;
    }

    if (initialMessages.length > 0 && !hasLoadedInitial) {
      setHasLoadedInitial(true);
      const uiMessages: UIMessage[] = initialMessages.map((m) => {
        const parts: UIMessage['parts'] = [];

        // 添加文本 part
        if (m.content) {
          parts.push({ type: 'text' as const, text: m.content });
        }

        // 添加 tool UI parts（仅 assistant 消息）
        if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
          const toolParts = convertToolCallsToUIParts(m.toolCalls);
          parts.push(...toolParts);
        }

        return {
          id: m.id,
          role: m.role,
          parts,
          createdAt: new Date(),
        };
      });
      setMessages(uiMessages);
    }
  }, [initialMessages, hasLoadedInitial, setMessages, initialPrompt]);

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
        const uiMessages: UIMessage[] = initialMessages.map((m) => {
          const parts: UIMessage['parts'] = [];
          if (m.content) {
            parts.push({ type: 'text' as const, text: m.content });
          }
          if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
            const toolParts = convertToolCallsToUIParts(m.toolCalls);
            parts.push(...toolParts);
          }
          return {
            id: m.id,
            role: m.role,
            parts,
            createdAt: new Date(),
          };
        });
        setMessages(uiMessages);
        return;
      }

      // 如果 useChat 的消息为空但 initialMessages 有数据，说明消息丢失了，需要恢复
      // 但如果正在编辑消息，则不恢复（编辑时会清空消息并发送新的）
      // 添加时间检查：如果流刚结束（5秒内），不要恢复消息，避免状态竞争
      const timeSinceStreamFinished = Date.now() - streamFinishedAtRef.current;
      const recentlyFinishedStreaming = timeSinceStreamFinished < 5000;

      if (messages.length === 0 && initialMessages.length > 0 && !isEditingRef.current && !recentlyFinishedStreaming) {
        console.log('[ChatWindow] Messages lost, restoring from initialMessages');
        const uiMessages: UIMessage[] = initialMessages.map((m) => {
          const parts: UIMessage['parts'] = [];

          // 添加文本 part
          if (m.content) {
            parts.push({ type: 'text' as const, text: m.content });
          }

          // 添加 tool UI parts（仅 assistant 消息）
          if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
            const toolParts = convertToolCallsToUIParts(m.toolCalls);
            parts.push(...toolParts);
          }

          return {
            id: m.id,
            role: m.role,
            parts,
            createdAt: new Date(),
          };
        });
        setMessages(uiMessages);
      }
    }
  }, [initialMessages, hasLoadedInitial, messages.length, setMessages]);

  const isLoading = status === 'streaming' || status === 'submitted';

  // 通知父组件流式状态变化
  useEffect(() => {
    onStreamingChange?.(isLoading);
  }, [isLoading, onStreamingChange]);

  // 追踪上一次的状态，用于检测流完成
  const prevStatusRef = useRef(status);

  // 监听流完成事件
  useEffect(() => {
    // 当状态从 streaming 变为 ready 时，触发 onFinish
    if (prevStatusRef.current === 'streaming' && status === 'ready') {
      console.log('[ChatWindow] Stream finished');
      streamFinishedAtRef.current = Date.now();  // 记录流完成时间
      isWaitingForReloadRef.current = true;  // 标记正在等待 loadProject 完成
      onFinish?.();
    }
    prevStatusRef.current = status;
  }, [status, onFinish]);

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
      sendMessage({ text: initialPrompt });
    }
  }, [initialPrompt, messages.length, sendMessage, hasExistingUserMessage]);

  // 处理外部注入消息
  useEffect(() => {
    if (externalMessage) {
      notifyFirstUserMessage(externalMessage);
      sendMessage({ text: externalMessage });
      onExternalMessageSent?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalMessage]);

  // 处理发送
  function handleSend() {
    if (input.trim() && !isLoading) {
      notifyFirstUserMessage(input);
      sendMessage({ text: input });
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
    sendMessage({ text: prompt });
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
      messageMetaRef.current.clear();
      processedToolCallsRef.current.clear();

      // 发送编辑后的消息（这会开始新的对话流程）
      // Agent 将从 rollbackVersion 开始工作，新版本号会在 workflow 中的 ensureNewVersion 创建
      console.log('[ChatWindow] Sending edited message, agent will start from version:', editResult.rollbackVersion);
      sendMessage({ text: newContent });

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
                  <Loader className="h-4 w-4" />
                  <span className="text-sm text-muted-foreground">{t('chat.thinking')}</span>
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="flex justify-center">
              <div className="bg-red-50 text-red-600 text-sm py-2 px-4 rounded-lg border border-red-200 dark:bg-red-950/50 dark:border-red-800 dark:text-red-400">
                Error: {error.message}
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
          {balance !== undefined && balance !== null && balance <= 0 && isOfficialModelId(selectedModel) && !isModelFree(selectedModel) && (
            <div className="mb-3">
              <div className="text-sm text-amber-600 bg-amber-50 border border-amber-200 dark:bg-amber-950/50 dark:border-amber-800 dark:text-amber-400 rounded-lg px-3 py-2">
                {t('chat.insufficientBalance')}
              </div>
            </div>
          )}
          {/* Show cooldown for free models (regardless of balance) */}
          {isOfficialModelId(selectedModel) && isModelFree(selectedModel) && countdown > 0 && (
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
              disabled={isLoading || (balance !== undefined && balance !== null && balance <= 0 && isOfficialModelId(selectedModel) && !isModelFree(selectedModel)) || (isOfficialModelId(selectedModel) && isModelFree(selectedModel) && countdown > 0)}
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
                  onClick={() => stop()}
                  className="h-8 w-8 rounded-lg"
                  title="Stop generating"
                >
                  <Square className="h-4 w-4" />
                </Button>
              ) : (
                <Button
                  size="icon"
                  onClick={handleSend}
                  disabled={!input.trim() || (balance !== undefined && balance !== null && balance <= 0 && isOfficialModelId(selectedModel) && !isModelFree(selectedModel)) || (isOfficialModelId(selectedModel) && isModelFree(selectedModel) && countdown > 0)}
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
