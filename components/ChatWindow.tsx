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
  Task,
  TaskTrigger,
  TaskContent,
  TaskItem,
} from '@/components/ai-elements/task';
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
import { Send, Pencil, X, Check, Square, CheckCircle2, XCircle, FileCode, FilePlus, FileX, MoreHorizontal, RotateCcw } from 'lucide-react';
import NextImage from 'next/image';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { ToolCall } from '@/lib/db/schema';
import { DEFAULT_MODEL, type ModelId, isModelFree } from '@/lib/models/config';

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
  selectedModel?: ModelId;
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
  onFinish?: (firstUserMessage?: string) => void;  // 对话完成后的回调，传递第一条用户消息用于标题生成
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
};

// Mimo 类型映射
type MimoType = 'design' | 'logic' | 'art';

const toolToMimoType: Record<string, MimoType> = {
  game_design: 'design',
  architect: 'logic',
  art_design: 'art',
  writeFile: 'logic',
  editFile: 'logic',
  readFile: 'logic',
  deleteFile: 'logic',
  listFiles: 'logic',
  searchCode: 'logic',
  generateImage: 'art',
};

const mimoImages: Record<MimoType, string> = {
  design: '/mimos/mimo_design.png',
  logic: '/mimos/mimo_logic.png',
  art: '/mimos/mimo_art.png',
};

// Plan approval constants (shared with backend)
const PLAN_APPROVAL = {
  APPROVED: 'APPROVED: User approved the plan. Proceed with implementation.',
  REJECTED: 'REJECTED: User rejected the plan.',
} as const;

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
      <div className="max-w-[85%] rounded-2xl px-4 py-3 bg-zinc-900 text-white">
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
  );
}

// Plan step type
interface PlanStep {
  action: 'create' | 'modify' | 'delete' | 'generate_image' | 'other';
  target: string;
  description: string;
}

// Plan input type
interface PlanInput {
  title: string;
  steps: PlanStep[];
  summary?: string;
}

// Action icon mapping
function getActionIcon(action: PlanStep['action']) {
  switch (action) {
    case 'create': return <FilePlus className="h-4 w-4 text-green-600" />;
    case 'modify': return <FileCode className="h-4 w-4 text-blue-600" />;
    case 'delete': return <FileX className="h-4 w-4 text-red-600" />;
    case 'generate_image': return <Image className="h-4 w-4 text-purple-600" />;
    default: return <MoreHorizontal className="h-4 w-4 text-zinc-600" />;
  }
}

// Plan Approval Card component
function PlanApprovalCard({
  plan,
  toolCallId,
  onApprove,
  onReject,
  isApproved,
  isRejected,
}: {
  plan: PlanInput;
  toolCallId: string;
  onApprove: () => void;
  onReject: () => void;
  isApproved?: boolean;
  isRejected?: boolean;
}) {
  const t = useTranslations();
  const isPending = !isApproved && !isRejected;

  return (
    <div className="border border-zinc-200 rounded-xl overflow-hidden bg-white shadow-sm">
      {/* Header */}
      <div className="bg-zinc-50 px-4 py-3 border-b border-zinc-200">
        <div className="flex items-center justify-between">
          <h3 className="font-medium text-zinc-900">{plan.title}</h3>
          {isApproved && (
            <span className="flex items-center gap-1 text-sm text-green-600">
              <CheckCircle2 className="h-4 w-4" />
              {t('chat.plan.approved')}
            </span>
          )}
          {isRejected && (
            <span className="flex items-center gap-1 text-sm text-red-600">
              <XCircle className="h-4 w-4" />
              {t('chat.plan.rejected')}
            </span>
          )}
        </div>
      </div>

      {/* Steps */}
      <div className="p-4 space-y-3">
        {plan.steps.map((step, index) => (
          <div key={index} className="flex items-start gap-3">
            <div className="flex-shrink-0 mt-0.5">
              {getActionIcon(step.action)}
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-mono text-sm text-zinc-700 truncate">{step.target}</div>
              <div className="text-sm text-zinc-500">{step.description}</div>
            </div>
          </div>
        ))}

        {plan.summary && (
          <div className="mt-3 pt-3 border-t border-zinc-100 text-sm text-zinc-600">
            {plan.summary}
          </div>
        )}
      </div>

      {/* Actions */}
      {isPending && (
        <div className="px-4 py-3 bg-zinc-50 border-t border-zinc-200 flex gap-2 justify-end">
          <Button
            variant="outline"
            size="sm"
            onClick={onReject}
            className="text-red-600 hover:text-red-700 hover:bg-red-50"
          >
            <XCircle className="h-4 w-4 mr-1" />
            {t('chat.plan.reject')}
          </Button>
          <Button
            size="sm"
            onClick={onApprove}
            className="bg-green-600 hover:bg-green-700 text-white"
          >
            <CheckCircle2 className="h-4 w-4 mr-1" />
            {t('chat.plan.approve')}
          </Button>
        </div>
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
  onPlanApprove,
  onPlanReject,
  projectId,
  currentVersion,
  onRestore,
}: {
  message: UIMessage;
  versionCreated?: number;
  projectTitle?: string;
  toolCalls?: ToolCall[];
  isStreaming?: boolean;
  onPlanApprove?: (toolCallId: string) => void;
  onPlanReject?: (toolCallId: string) => void;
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

  // 按顺序渲染文本和工具，文本有气泡包裹，工具无气泡
  // 当文本和工具交错出现时，保持原有顺序
  const renderedBlocks = useMemo(() => {
    const blocks: React.ReactNode[] = [];
    let textBuffer = '';
    let keyIndex = 0;

    // 将累积的文本输出为带气泡的块
    const flushTextBuffer = () => {
      const trimmed = textBuffer.trim();
      if (trimmed) {
        blocks.push(
          <div key={`text-block-${keyIndex}`} className="flex gap-3 justify-start">
            <div className="max-w-[85%] rounded-2xl px-4 py-3 bg-zinc-100 text-zinc-900">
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

    for (const part of message.parts) {
      if (part.type === 'text') {
        // 累积文本内容
        textBuffer += part.text;
      } else if (isToolUIPart(part)) {
        // 遇到工具调用，先输出累积的文本
        flushTextBuffer();

        const toolName = getToolOrDynamicToolName(part);
        const toolCallId = 'toolCallId' in part ? (part as { toolCallId: string }).toolCallId : '';

        // Special handling for plan tool (Human-in-the-Loop)
        if (toolName === 'plan') {
          const planInput = part.input as PlanInput | undefined;
          const isInputStreaming = part.state === 'input-streaming';
          const isWaitingForApproval = part.state === 'input-available'; // No execute = waits for client
          const hasResult = part.state === 'output-available';

          // Check approval status from output
          const outputStr = typeof part.output === 'string' ? part.output : '';
          const isApproved = hasResult && outputStr.startsWith('APPROVED');
          const isRejected = hasResult && outputStr.startsWith('REJECTED');

          // Debug logging
          console.log('[ChatWindow] Plan tool detected:', {
            state: part.state,
            input: planInput,
            output: part.output,
            toolCallId,
            isWaitingForApproval,
            isApproved,
            isRejected
          });

          // If still streaming input, show generating state
          if (isInputStreaming) {
            blocks.push(
              <div key={`plan-loading-${keyIndex}`} className="ml-1 p-4 border border-zinc-200 rounded-xl bg-zinc-50">
                <div className="flex items-center gap-2 text-zinc-500">
                  <div className="w-4 h-4 border-2 border-zinc-400 border-t-transparent rounded-full animate-spin" />
                  <span>{t('chat.plan.generating')}</span>
                </div>
              </div>
            );
            keyIndex++;
            continue;
          }

          // If input is available but data is incomplete, show error
          if (isWaitingForApproval && !planInput?.title) {
            console.error('[ChatWindow] Plan input incomplete:', planInput);
            blocks.push(
              <div key={`plan-error-${keyIndex}`} className="ml-1 p-4 border border-red-200 rounded-xl bg-red-50">
                <div className="text-red-600 text-sm">
                  {t('chat.plan.error')}
                </div>
              </div>
            );
            keyIndex++;
            continue;
          }

          // Show plan approval card (planInput is guaranteed to have title at this point)
          if (planInput?.title) {
            blocks.push(
              <div key={`plan-${keyIndex}`} className="ml-1">
                <PlanApprovalCard
                  plan={planInput}
                  toolCallId={toolCallId}
                  onApprove={() => onPlanApprove?.(toolCallId)}
                  onReject={() => onPlanReject?.(toolCallId)}
                  isApproved={isApproved}
                  isRejected={isRejected}
                />
              </div>
            );
          }
          keyIndex++;
          continue;
        }

        const translationKey = toolTranslationKeys[toolName];
        const title = translationKey ? t(translationKey) : toolName;
        const isComplete = part.state === 'output-available';
        const isError = part.state === 'output-error' || part.state === 'output-denied';
        const isRunning = part.state === 'input-available' || part.state === 'input-streaming';

        blocks.push(
          <div key={`tool-${keyIndex}`} className="ml-1">
            <Task defaultOpen={false}>
              <TaskTrigger title={title} />
              <TaskContent>
                <TaskItem>
                  {isRunning && <span className="text-yellow-600">{t('chat.toolStatus.running')}</span>}
                  {isComplete && <span className="text-green-600">{t('chat.toolStatus.completed')}</span>}
                  {isError && <span className="text-red-600">{t('chat.toolStatus.failed')}</span>}
                </TaskItem>
              </TaskContent>
            </Task>
          </div>
        );
        keyIndex++;
      }
    }

    // 输出剩余的文本
    flushTextBuffer();

    return blocks;
  }, [message.parts, t, onPlanApprove, onPlanReject]);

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
  onStreamingChange,
  className,
  inputSlot,
  balance,
  cooldownSeconds = 0,
  onCooldownEnd,
  currentVersion,
  onRestore,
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
        api: `/api/chat?projectId=${encodeURIComponent(projectId)}&model=${encodeURIComponent(selectedModel)}`,
        prepareSendMessagesRequest: ({ api, body, headers }) => {
          const playerToken = getStoredToken();
          const newHeaders = new Headers(headers);
          if (playerToken) {
            newHeaders.set('X-Player-Token', playerToken);
          }
          // body 必须原样传递，否则会丢失 messages
          return {
            api,
            headers: newHeaders,
            body: body as object,
          };
        },
      }),
    [projectId, selectedModel]
  );

  const { messages, sendMessage, setMessages, status, error, stop, addToolOutput } = useChat({
    transport,
  });

  // Handle plan approval (Human-in-the-Loop)
  const handlePlanApprove = async (toolCallId: string) => {
    console.log('[ChatWindow] Approving plan:', toolCallId);
    await addToolOutput({
      toolCallId,
      tool: 'plan',
      output: PLAN_APPROVAL.APPROVED,
    });
    sendMessage();
  };

  // Handle plan rejection (Human-in-the-Loop)
  const handlePlanReject = async (toolCallId: string) => {
    console.log('[ChatWindow] Rejecting plan:', toolCallId);
    await addToolOutput({
      toolCallId,
      tool: 'plan',
      output: PLAN_APPROVAL.REJECTED,
    });
    sendMessage();
  };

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

      // 如果 useChat 的消息为空但 initialMessages 有数据，说明消息丢失了，需要恢复
      // 但如果正在编辑消息，则不恢复（编辑时会清空消息并发送新的）
      // 添加时间检查：如果流刚结束（2秒内），不要恢复消息，避免状态竞争
      const timeSinceStreamFinished = Date.now() - streamFinishedAtRef.current;
      const recentlyFinishedStreaming = timeSinceStreamFinished < 2000;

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
      // 获取第一条用户消息，传递给父组件用于标题生成
      const firstUserMessage = messages.find(m => m.role === 'user');
      const userText = firstUserMessage ? getMessageText(firstUserMessage) : undefined;
      console.log('[ChatWindow] Calling onFinish with firstUserMessage:', userText?.slice(0, 50));
      onFinish?.(userText);
    }
    prevStatusRef.current = status;
  }, [status, onFinish, messages]);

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
      sendMessage({ text: initialPrompt });
    }
  }, [initialPrompt, messages.length, sendMessage, hasExistingUserMessage]);

  // 处理发送
  function handleSend() {
    if (input.trim() && !isLoading) {
      sendMessage({ text: input });
      setInput('');
    }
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
    <div className={cn('flex flex-col h-full min-h-0 bg-white', className)}>
      {/* 消息列表 */}
      <ScrollArea className="flex-1 min-h-0" ref={scrollRef}>
        <div className="max-w-3xl mx-auto space-y-4 p-4 pt-6">
          {messages.length === 0 && !initialPrompt && (
            <div className="text-center text-zinc-400 py-12">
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
                onPlanApprove={handlePlanApprove}
                onPlanReject={handlePlanReject}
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
              <div className="bg-zinc-100 rounded-2xl px-4 py-3">
                <div className="flex items-center gap-2">
                  <Loader className="h-4 w-4" />
                  <span className="text-sm text-zinc-500">{t('chat.thinking')}</span>
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="flex justify-center">
              <div className="bg-red-50 text-red-600 text-sm py-2 px-4 rounded-lg border border-red-200">
                Error: {error.message}
              </div>
            </div>
          )}
        </div>
      </ScrollArea>

      {/* 输入区域 */}
      <div className="border-t border-zinc-200 p-4">
        <div className="max-w-3xl mx-auto">
          {/* Balance/Cooldown warning message */}
          {/* Show insufficient balance for paid models when balance <= 0 */}
          {balance !== undefined && balance !== null && balance <= 0 && !isModelFree(selectedModel) && (
            <div className="mb-3">
              <div className="text-sm text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                {t('chat.insufficientBalance')}
              </div>
            </div>
          )}
          {/* Show cooldown for free models (regardless of balance) */}
          {isModelFree(selectedModel) && countdown > 0 && (
            <div className="mb-3">
              <div className="text-sm text-blue-600 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
                {t('chat.cooldownMessage', { seconds: countdown })}
              </div>
            </div>
          )}
          <div className="relative border border-zinc-200 rounded-xl focus-within:border-zinc-400 focus-within:ring-1 focus-within:ring-zinc-400">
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
              disabled={isLoading || (balance !== undefined && balance !== null && balance <= 0 && !isModelFree(selectedModel)) || (isModelFree(selectedModel) && countdown > 0)}
            />
            <div className="absolute bottom-3 right-3 flex items-center gap-2">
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
                  disabled={!input.trim() || (balance !== undefined && balance !== null && balance <= 0 && !isModelFree(selectedModel)) || (isModelFree(selectedModel) && countdown > 0)}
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
