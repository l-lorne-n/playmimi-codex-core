'use client';

import { useChat } from '@ai-sdk/react';
import { WorkflowChatTransport } from '@workflow/ai';
import { useEffect, useRef, useState, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Loader } from '@/components/ai-elements/loader';
import {
  motion,
  AnimatePresence,
  messageBubble,
  buttonPress,
  fadeInUp,
} from '@/components/ui/motion';
import { cn } from '@/lib/utils';
import { isStaticToolUIPart, getStaticToolName } from 'ai';

interface ChatWindowProps {
  projectId: string;
  initialMessages?: Array<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
  }>;
  onToolCall?: (toolName: string, args: unknown) => void;
  className?: string;
}

export function ChatWindow({
  projectId,
  initialMessages = [],
  onToolCall,
  className,
}: ChatWindowProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [isFocused, setIsFocused] = useState(false);
  const [input, setInput] = useState('');

  // 使用 WorkflowChatTransport 实现可恢复流
  // 当用户断线后重新连接，会自动恢复之前的流
  const transport = useMemo(() => new WorkflowChatTransport({
    api: '/api/chat',
  }), []);

  const { messages, sendMessage, status, error } = useChat({
    transport,
    // @ts-expect-error - body is passed through transport options
    body: { projectId },
  });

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

  // 自动滚动到底部（带平滑动画）
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: 'smooth',
      });
    }
  }, [messages]);

  // 处理键盘快捷键
  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (input.trim()) {
        sendMessage({ text: input });
        setInput('');
      }
    }
  }

  // 获取消息文本内容
  function getMessageText(message: typeof messages[0]): string {
    if (!message.parts) return '';
    return message.parts
      .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
      .map(part => part.text)
      .join('');
  }

  return (
    <div className={cn('flex flex-col h-full bg-zinc-900', className)}>
      {/* 消息列表 */}
      <ScrollArea className="flex-1 p-4" ref={scrollRef}>
        <div className="space-y-4">
          <AnimatePresence mode="popLayout">
            {messages.length === 0 && (
              <motion.div
                key="empty"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="text-center text-zinc-500 py-8"
              >
                开始描述你想要的游戏功能...
              </motion.div>
            )}

            {messages.map((message, index) => (
              <motion.div
                key={message.id}
                layout
                initial="initial"
                animate="animate"
                exit="exit"
                variants={messageBubble}
                className={cn(
                  'flex gap-3',
                  message.role === 'user' ? 'justify-end' : 'justify-start'
                )}
              >
                <motion.div
                  className={cn(
                    'max-w-[80%] rounded-2xl px-4 py-3 shadow-sm',
                    message.role === 'user'
                      ? 'bg-blue-600 text-white'
                      : 'bg-zinc-800 text-zinc-100'
                  )}
                  whileHover={{ scale: 1.01 }}
                  transition={{ type: 'spring' as const, stiffness: 400, damping: 25 }}
                >
                  <div className="whitespace-pre-wrap text-sm leading-relaxed">
                    {getMessageText(message)}
                  </div>
                </motion.div>
              </motion.div>
            ))}

            {isLoading && (
              <motion.div
                key="loading"
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                className="flex gap-3 justify-start"
              >
                <div className="bg-zinc-800 rounded-2xl px-4 py-3">
                  <div className="flex items-center gap-1">
                    <motion.span
                      className="w-2 h-2 bg-zinc-500 rounded-full"
                      animate={{ opacity: [0.4, 1, 0.4] }}
                      transition={{ duration: 1, repeat: Infinity, delay: 0 }}
                    />
                    <motion.span
                      className="w-2 h-2 bg-zinc-500 rounded-full"
                      animate={{ opacity: [0.4, 1, 0.4] }}
                      transition={{ duration: 1, repeat: Infinity, delay: 0.2 }}
                    />
                    <motion.span
                      className="w-2 h-2 bg-zinc-500 rounded-full"
                      animate={{ opacity: [0.4, 1, 0.4] }}
                      transition={{ duration: 1, repeat: Infinity, delay: 0.4 }}
                    />
                  </div>
                </div>
              </motion.div>
            )}

            {error && (
              <motion.div
                key="error"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex justify-center"
              >
                <div className="bg-red-500/10 text-red-400 text-sm py-2 px-4 rounded-lg border border-red-500/20">
                  发生错误：{error.message}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </ScrollArea>

      {/* 输入区域 */}
      <motion.div
        initial="initial"
        animate="animate"
        variants={fadeInUp}
        className="border-t border-zinc-800 p-4"
      >
        <form onSubmit={(e) => {
          e.preventDefault();
          if (input.trim()) {
            sendMessage({ text: input });
            setInput('');
          }
        }} className="flex gap-3">
          <motion.div
            className="flex-1"
            animate={{
              boxShadow: isFocused
                ? '0 0 0 2px rgba(59, 130, 246, 0.5)'
                : '0 0 0 0px rgba(59, 130, 246, 0)',
            }}
            style={{ borderRadius: '0.5rem' }}
          >
            <Textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              onFocus={() => setIsFocused(true)}
              onBlur={() => setIsFocused(false)}
              placeholder="描述你想要的游戏功能..."
              className="min-h-[80px] resize-none bg-zinc-800 border-zinc-700 text-zinc-100 placeholder:text-zinc-500 transition-colors"
              disabled={isLoading}
            />
          </motion.div>
          <motion.div {...buttonPress} className="self-end">
            <Button
              type="submit"
              disabled={isLoading || !input.trim()}
              className="h-10 px-6 transition-all duration-200"
            >
              {isLoading ? (
                <Loader className="h-4 w-4" />
              ) : (
                <motion.span
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  key={input.trim() ? 'send' : 'disabled'}
                >
                  发送
                </motion.span>
              )}
            </Button>
          </motion.div>
        </form>
      </motion.div>
    </div>
  );
}
