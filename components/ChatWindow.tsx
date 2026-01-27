'use client';

import { useChat } from '@ai-sdk/react';
import { WorkflowChatTransport } from '@workflow/ai';
import { useEffect, useRef, useState, useMemo } from 'react';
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
import {
  isStaticToolUIPart,
  isToolUIPart,
  getStaticToolName,
  getToolOrDynamicToolName,
  type UIMessage,
} from 'ai';
import { Send, Pencil, X, Check, Square } from 'lucide-react';
import type { ToolCall } from '@/lib/db/schema';
import { DEFAULT_MODEL, type ModelId } from '@/lib/models/config';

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
  onFinish?: () => void;  // 对话完成后的回调
  onStreamingChange?: (isStreaming: boolean) => void;  // 流式状态变化回调
  onTitleGenerated?: (title: string) => void;  // 标题生成后的回调
  className?: string;
  /** Optional slot to render additional controls in the input area (e.g. model selector) */
  inputSlot?: React.ReactNode;
}

// 工具名称到友好显示的映射
const toolDisplayInfo: Record<string, { title: string }> = {
  writeFile: { title: 'Making logics' },
  readFile: { title: 'Reading file' },
  deleteFile: { title: 'Removing logics' },
  listFiles: { title: 'Understanding game' },
  generateImage: { title: 'Making visuals' },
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
              <X className="h-4 w-4 mr-1" /> Cancel
            </Button>
            <Button
              size="sm"
              onClick={() => {
                onEdit(editContent);
                setIsEditing(false);
              }}
              disabled={!editContent.trim()}
            >
              <Check className="h-4 w-4 mr-1" /> Save & Regenerate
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
}: {
  version: number;
  projectTitle?: string;
  filesChanged: Array<{ path: string; status: 'added' | 'modified' | 'deleted' }>;
}) {
  if (filesChanged.length === 0) return null;

  const displayVersion = version > 0 ? `v${version}` : 'New';

  return (
    <Commit defaultOpen={false}>
      <CommitHeader>
        <CommitInfo>
          <CommitMessage>
            Generated {projectTitle || 'Game'}
          </CommitMessage>
          <CommitMetadata>
            <span className="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded">
              {displayVersion}
            </span>
            <span>{filesChanged.length} files</span>
          </CommitMetadata>
        </CommitInfo>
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

// 从消息 parts 中提取文件变更（用于实时显示）
function extractFilesFromParts(parts: UIMessage['parts']): Array<{ path: string; status: 'added' | 'deleted' }> {
  const files: Array<{ path: string; status: 'added' | 'deleted' }> = [];

  for (const part of parts) {
    if (isToolUIPart(part)) {
      const toolName = getToolOrDynamicToolName(part);
      if (toolName === 'writeFile' || toolName === 'deleteFile' || toolName === 'generateImage') {
        const input = (part.input ?? {}) as Record<string, unknown>;
        const path = input.path as string;
        if (path) {
          files.push({
            path,
            status: toolName === 'deleteFile' ? 'deleted' : 'added',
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
}: {
  message: UIMessage;
  versionCreated?: number;
  projectTitle?: string;
  toolCalls?: ToolCall[];
  isStreaming?: boolean;
}) {
  // 从数据库 toolCalls 或实时 parts 中提取文件变更
  const filesChanged = useMemo(() => {
    // 优先使用数据库中的 toolCalls（已完成的消息）
    if (toolCalls && toolCalls.length > 0) {
      return toolCalls
        .filter((tc) => tc.toolName === 'writeFile' || tc.toolName === 'deleteFile' || tc.toolName === 'generateImage')
        .map((tc) => ({
          path: (tc.input as { path?: string })?.path || 'unknown',
          status: tc.toolName === 'deleteFile' ? 'deleted' as const : 'added' as const,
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

  // 将连续的 text parts 合并，保持工具调用分开显示
  const renderedParts = useMemo(() => {
    const result: React.ReactNode[] = [];
    let textBuffer = '';
    let keyIndex = 0;

    const flushTextBuffer = () => {
      if (textBuffer) {
        result.push(
          <MessageResponse key={`text-${keyIndex}`} className="text-sm leading-relaxed">
            {textBuffer}
          </MessageResponse>
        );
        textBuffer = '';
        keyIndex++;
      }
    };

    for (const part of message.parts) {
      if (part.type === 'text') {
        // 累积文本内容
        textBuffer += part.text;
      } else if (isToolUIPart(part)) {
        // 遇到工具调用，先输出累积的文本
        flushTextBuffer();

        const toolName = getToolOrDynamicToolName(part);
        const toolInfo = toolDisplayInfo[toolName];
        const title = toolInfo?.title || toolName;
        const isComplete = part.state === 'output-available';
        const isError = part.state === 'output-error' || part.state === 'output-denied';
        const isRunning = part.state === 'input-available' || part.state === 'input-streaming';

        result.push(
          <Task key={`tool-${keyIndex}`} defaultOpen={false}>
            <TaskTrigger title={title} />
            <TaskContent>
              <TaskItem>
                {isRunning && <span className="text-yellow-600">Running...</span>}
                {isComplete && <span className="text-green-600">Completed</span>}
                {isError && <span className="text-red-600">Failed</span>}
              </TaskItem>
            </TaskContent>
          </Task>
        );
        keyIndex++;
      }
    }

    // 输出剩余的文本
    flushTextBuffer();

    return result;
  }, [message.parts]);

  return (
    <div className="flex flex-col gap-3">
      {/* 消息内容 */}
      <div className="flex gap-3 justify-start">
        <div className="max-w-[85%] rounded-2xl px-4 py-3 bg-zinc-100 text-zinc-900 space-y-3">
          {renderedParts}
        </div>
      </div>

      {/* 版本卡片 - 放在消息下方，流结束后显示 */}
      {showVersionCard && (
        <VersionCard
          version={versionCreated || 0}
          projectTitle={projectTitle}
          filesChanged={filesChanged}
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
  onTitleGenerated,
  className,
  inputSlot,
}: ChatWindowProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [input, setInput] = useState('');

  // 使用 ref 追踪已发送的初始 prompt，避免 React 严格模式下重复发送
  const hasAutoSentRef = useRef(false);

  // 追踪是否已经生成过标题（使用数据库字段）
  const hasTitleGeneratedRef = useRef(isTitleGenerated);

  // 使用 ref 存储最新的 onTitleGenerated 回调，避免闭包捕获过时的回调
  const onTitleGeneratedRef = useRef(onTitleGenerated);
  useEffect(() => {
    onTitleGeneratedRef.current = onTitleGenerated;
  }, [onTitleGenerated]);

  // 存储初始消息的元数据（toolCalls, versionCreated等）
  const messageMetaRef = useRef<
    Map<string, { toolCalls?: ToolCall[]; versionCreated?: number; versionBefore?: number }>
  >(new Map());

  // 追踪已处理的 tool call IDs，避免重复触发 onToolCall
  const processedToolCallsRef = useRef<Set<string>>(new Set());

  // 追踪是否正在编辑消息（用于跳过消息恢复逻辑）
  const isEditingRef = useRef(false);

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
  const transport = useMemo(
    () =>
      new WorkflowChatTransport({
        api: `/api/chat?projectId=${encodeURIComponent(projectId)}&model=${encodeURIComponent(selectedModel)}`,
      }),
    [projectId, selectedModel]
  );

  const { messages, sendMessage, setMessages, status, error, stop } = useChat({
    transport,
  });

  // 加载初始消息
  const [hasLoadedInitial, setHasLoadedInitial] = useState(false);
  useEffect(() => {
    if (initialMessages.length > 0 && !hasLoadedInitial) {
      setHasLoadedInitial(true);
      const uiMessages: UIMessage[] = initialMessages.map((m) => ({
        id: m.id,
        role: m.role,
        parts: [{ type: 'text' as const, text: m.content }],
        createdAt: new Date(),
      }));
      setMessages(uiMessages);
    }
  }, [initialMessages, hasLoadedInitial, setMessages]);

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
      if (messages.length === 0 && initialMessages.length > 0 && !isEditingRef.current) {
        console.log('[ChatWindow] Messages lost, restoring from initialMessages');
        const uiMessages: UIMessage[] = initialMessages.map((m) => ({
          id: m.id,
          role: m.role,
          parts: [{ type: 'text' as const, text: m.content }],
          createdAt: new Date(),
        }));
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
      console.log('[ChatWindow] Stream finished, calling onFinish');
      onFinish?.();

      // 如果是第一次对话完成且还没生成标题，则生成标题
      // 检查是否有用户消息（说明是首次对话）
      console.log('[ChatWindow] Checking title generation:', {
        hasTitleGenerated: hasTitleGeneratedRef.current,
        hasCallback: !!onTitleGeneratedRef.current,
      });
      if (!hasTitleGeneratedRef.current && onTitleGeneratedRef.current) {
        const firstUserMessage = messages.find(m => m.role === 'user');
        console.log('[ChatWindow] First user message:', firstUserMessage ? 'found' : 'not found');
        if (firstUserMessage) {
          hasTitleGeneratedRef.current = true;
          const userText = getMessageText(firstUserMessage);
          console.log('[ChatWindow] User text for title:', userText?.slice(0, 50));
          if (userText) {
            // 异步生成标题
            console.log('[ChatWindow] Calling title API...');
            fetch(`/api/projects/${projectId}/title`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ userMessage: userText }),
            })
              .then(res => res.json())
              .then(data => {
                console.log('[ChatWindow] Title API response:', data);
                if (data.title && onTitleGeneratedRef.current) {
                  console.log('[ChatWindow] Calling onTitleGenerated with:', data.title);
                  onTitleGeneratedRef.current(data.title);
                } else {
                  console.log('[ChatWindow] Skipping onTitleGenerated:', {
                    hasTitle: !!data.title,
                    hasCallback: !!onTitleGeneratedRef.current,
                  });
                }
              })
              .catch(err => console.error('[ChatWindow] Failed to generate title:', err));
          }
        }
      }
    }
    prevStatusRef.current = status;
  }, [status, onFinish, messages, projectId]);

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

  // 自动发送初始 prompt（使用 ref 避免 React 严格模式下重复发送）
  useEffect(() => {
    if (initialPrompt && !hasAutoSentRef.current && messages.length === 0) {
      hasAutoSentRef.current = true;
      sendMessage({ text: initialPrompt });
    }
  }, [initialPrompt, messages.length, sendMessage]);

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
      console.log('[ChatWindow] Edit API response:', editResult);

      // 清空本地消息和元数据
      setMessages([]);
      messageMetaRef.current.clear();
      processedToolCallsRef.current.clear();

      // 发送编辑后的消息（这会开始新的对话流程）
      // 新版本号会在 workflow 中的 ensureNewVersion 创建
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
              Start a conversation to create your game...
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
              />
            );
          })}

          {isLoading && (
            <div className="flex gap-3 justify-start">
              <div className="bg-zinc-100 rounded-2xl px-4 py-3">
                <div className="flex items-center gap-2">
                  <Loader className="h-4 w-4" />
                  <span className="text-sm text-zinc-500">Thinking...</span>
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
              placeholder="Describe what you want to build..."
              className="min-h-[80px] resize-none border-0 focus-visible:ring-0 rounded-xl pr-4 pb-14"
              disabled={isLoading}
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
                  disabled={!input.trim()}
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
