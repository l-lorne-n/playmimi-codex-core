import { generateText, type ModelMessage } from 'ai';
import { db, messages, projects, type ToolCall } from '@/lib/db';
import { and, eq, gt, sql } from 'drizzle-orm';
import { getUtilityModel } from '@/lib/models/providers';

export interface ContextLimits {
  contextLength: number;
  maxOutputTokens: number;
}

export interface ChatHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
  rawMessages?: unknown;
  toolCalls?: ToolCall[];
  createdAt: Date;
}

export const PRE_SEND_COMPACTION_THRESHOLD = 0.85;

function estimateTextTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function estimateUnknownTokens(value: unknown): number {
  if (typeof value === 'string') return estimateTextTokens(value);
  return estimateTextTokens(JSON.stringify(value));
}

function estimateModelMessageTokens(message: ModelMessage): number {
  let total = estimateTextTokens(message.role);
  total += estimateUnknownTokens(message.content);
  return total;
}

function usableBudget(limits: ContextLimits): number {
  const contextLength = Math.max(1, limits.contextLength);
  const reserve = Math.max(1, limits.maxOutputTokens);
  return Math.max(1, contextLength - reserve);
}

export function estimateConversationInputTokens(systemPrompt: string, coreMessages: ModelMessage[]): number {
  let total = estimateTextTokens(systemPrompt);
  for (const message of coreMessages) {
    total += estimateModelMessageTokens(message);
  }
  return total;
}

export function shouldCompactByEstimate(input: {
  systemPrompt: string;
  coreMessages: ModelMessage[];
  limits: ContextLimits;
  threshold?: number;
}): boolean {
  const threshold = input.threshold ?? PRE_SEND_COMPACTION_THRESHOLD;
  const estimatedInput = estimateConversationInputTokens(input.systemPrompt, input.coreMessages);
  return estimatedInput > Math.floor(usableBudget(input.limits) * threshold);
}

export function shouldCompactByUsage(input: {
  promptTokens: number;
  completionTokens: number;
  limits: ContextLimits;
  cacheReadTokens?: number;
}): boolean {
  const count = input.promptTokens + (input.cacheReadTokens ?? 0) + input.completionTokens;
  return count > usableBudget(input.limits);
}

export function buildCoreMessagesFromHistory(input: {
  historyMessages: ChatHistoryMessage[];
  contextSummary?: string | null;
  contextSummaryCutoffAt?: Date | null;
  includeUserMessage?: string;
}): ModelMessage[] {
  const coreMessages: ModelMessage[] = [];

  if (input.contextSummary && input.contextSummary.trim()) {
    coreMessages.push({ role: 'user', content: 'What did we do so far?' });
    coreMessages.push({ role: 'assistant', content: input.contextSummary.trim() });
  }

  for (const m of input.historyMessages) {
    if (input.contextSummaryCutoffAt && m.createdAt <= input.contextSummaryCutoffAt) {
      continue;
    }

    if (m.role === 'user') {
      coreMessages.push({ role: 'user', content: m.content });
      continue;
    }

    if (m.rawMessages && Array.isArray(m.rawMessages) && m.rawMessages.length > 0) {
      for (const rawMsg of m.rawMessages) {
        coreMessages.push(rawMsg as ModelMessage);
      }
    } else if (m.content && m.content.trim().length > 0) {
      coreMessages.push({ role: 'assistant', content: m.content });
    }
  }

  if (input.includeUserMessage) {
    coreMessages.push({ role: 'user', content: input.includeUserMessage });
  }

  return coreMessages;
}

function stringifyToolCalls(toolCalls?: ToolCall[]): string {
  if (!toolCalls || toolCalls.length === 0) return '';
  const lines: string[] = [];
  for (const toolCall of toolCalls.slice(0, 10)) {
    lines.push(`tool=${toolCall.toolName} input=${JSON.stringify(toolCall.input).slice(0, 800)}`);
  }
  return lines.join('\n');
}

function buildCompactionTranscript(messagesForCompaction: ChatHistoryMessage[]): string {
  const lines: string[] = [];

  for (const msg of messagesForCompaction) {
    const role = msg.role.toUpperCase();
    const content = (msg.content || '').trim();
    const clippedContent = content.length > 3000 ? `${content.slice(0, 3000)}\n...[truncated]` : content;
    lines.push(`[${role}] ${clippedContent}`);

    if (msg.role === 'assistant') {
      const toolText = stringifyToolCalls(msg.toolCalls);
      if (toolText) {
        lines.push(`[ASSISTANT_TOOLS]\n${toolText}`);
      }
    }
  }

  return lines.join('\n\n');
}

export async function compactProjectContext(input: {
  projectId: string;
  existingSummary?: string | null;
  existingCutoffAt?: Date | null;
}): Promise<{ updated: boolean; summary?: string; cutoffAt?: Date }> {
  const compactFrom = input.existingCutoffAt ?? null;

  const rows = await db.query.messages.findMany({
    where: compactFrom
      ? and(eq(messages.projectId, input.projectId), gt(messages.createdAt, compactFrom))
      : eq(messages.projectId, input.projectId),
    orderBy: (m, { asc }) => [asc(m.createdAt)],
  });

  if (rows.length === 0) {
    return { updated: false };
  }

  const transcript = buildCompactionTranscript(
    rows.map((row) => ({
      role: row.role,
      content: row.content,
      createdAt: row.createdAt,
      toolCalls: row.toolCalls ?? undefined,
    }))
  );

  if (!transcript.trim()) {
    return { updated: false };
  }

  const prompt = [
    'You are creating a rolling conversation memory for a coding assistant.',
    'Return a concise but complete summary that can be used to continue work in a new context window.',
    'Include: current goal, decisions made, file changes, pending tasks, known constraints, and unresolved user asks.',
    'Do not include filler text. Keep it implementation-focused.',
    input.existingSummary?.trim() ? `Existing summary:\n${input.existingSummary.trim()}` : '',
    `New conversation chunk:\n${transcript}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const result = await generateText({
    model: getUtilityModel(),
    prompt,
  });

  const summary = result.text.trim();
  if (!summary) {
    return { updated: false };
  }

  const cutoffAt = rows[rows.length - 1].createdAt;

  await db
    .update(projects)
    .set({
      contextSummary: summary,
      contextSummaryCutoffAt: cutoffAt,
      contextSummaryUpdatedAt: new Date(),
      contextCompactionCount: sql`${projects.contextCompactionCount} + 1`,
    })
    .where(eq(projects.id, input.projectId));

  return { updated: true, summary, cutoffAt };
}
