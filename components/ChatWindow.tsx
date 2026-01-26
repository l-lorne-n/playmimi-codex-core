'use client';

import { useChat } from '@ai-sdk/react';
import { WorkflowChatTransport } from '@workflow/ai';
import { useEffect, useRef, useState, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Loader } from '@/components/ai-elements/loader';
import { cn } from '@/lib/utils';
import { isStaticToolUIPart, getStaticToolName, type UIMessage } from 'ai';
import { Send } from 'lucide-react';

interface ChatWindowProps {
  projectId: string;
  initialMessages?: Array<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
  }>;
  initialPrompt?: string | null;
  onToolCall?: (toolName: string, args: unknown) => void;
  className?: string;
}

export function ChatWindow({
  projectId,
  initialMessages = [],
  initialPrompt,
  onToolCall,
  className,
}: ChatWindowProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [input, setInput] = useState('');
  const [hasAutoSent, setHasAutoSent] = useState(false);

  // 使用 WorkflowChatTransport 实现可恢复流
  // Pass projectId as query parameter since body options have known issues
  const transport = useMemo(() => new WorkflowChatTransport({
    api: `/api/chat?projectId=${encodeURIComponent(projectId)}`,
  }), [projectId]);

  const { messages, sendMessage, setMessages, status, error } = useChat({
    transport,
  });

  // Load initial messages (workaround for known useChat issue)
  const [hasLoadedInitial, setHasLoadedInitial] = useState(false);
  useEffect(() => {
    if (initialMessages.length > 0 && !hasLoadedInitial) {
      setHasLoadedInitial(true);
      // Convert to UIMessage format
      const uiMessages: UIMessage[] = initialMessages.map((m) => ({
        id: m.id,
        role: m.role,
        parts: [{ type: 'text' as const, text: m.content }],
        createdAt: new Date(),
      }));
      setMessages(uiMessages);
    }
  }, [initialMessages, hasLoadedInitial, setMessages]);

  const isLoading = status === 'streaming' || status === 'submitted';

  // 监听工具调用
  useEffect(() => {
    const lastMessage = messages[messages.length - 1];
    if (lastMessage?.role === 'assistant' && lastMessage.parts) {
      for (const part of lastMessage.parts) {
        if (isStaticToolUIPart(part) && part.state === 'input-available') {
          onToolCall?.(getStaticToolName(part), part.input);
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
  useEffect(() => {
    if (initialPrompt && !hasAutoSent && messages.length === 0) {
      setHasAutoSent(true);
      sendMessage({ text: initialPrompt });
    }
  }, [initialPrompt, hasAutoSent, messages.length, sendMessage]);

  // 获取消息文本内容
  function getMessageText(message: typeof messages[0]): string {
    if (!message.parts) return '';
    return message.parts
      .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
      .map(part => part.text)
      .join('');
  }

  // 处理发送
  function handleSend() {
    if (input.trim() && !isLoading) {
      sendMessage({ text: input });
      setInput('');
    }
  }

  return (
    <div className={cn('flex flex-col h-full bg-white', className)}>
      {/* 消息列表 */}
      <ScrollArea className="flex-1 p-4" ref={scrollRef}>
        <div className="max-w-3xl mx-auto space-y-4">
          {messages.length === 0 && !initialPrompt && (
            <div className="text-center text-zinc-400 py-12">
              Start a conversation to create your game...
            </div>
          )}

          {messages.map((message) => (
            <div
              key={message.id}
              className={cn(
                'flex gap-3',
                message.role === 'user' ? 'justify-end' : 'justify-start'
              )}
            >
              <div
                className={cn(
                  'max-w-[85%] rounded-2xl px-4 py-3',
                  message.role === 'user'
                    ? 'bg-zinc-900 text-white'
                    : 'bg-zinc-100 text-zinc-900'
                )}
              >
                <div className="whitespace-pre-wrap text-sm leading-relaxed">
                  {getMessageText(message)}
                </div>
              </div>
            </div>
          ))}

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
          <div className="relative">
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
              className="min-h-[80px] resize-none pr-14 rounded-xl border-zinc-200 focus:border-zinc-400 focus:ring-zinc-400"
              disabled={isLoading}
            />
            <Button
              size="icon"
              onClick={handleSend}
              disabled={isLoading || !input.trim()}
              className="absolute bottom-3 right-3 h-8 w-8 rounded-lg"
            >
              {isLoading ? (
                <Loader className="h-4 w-4" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
