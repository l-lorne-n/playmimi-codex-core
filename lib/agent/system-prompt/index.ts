/**
 * Mimo Agent System Prompt - i18n Entry
 * Selects system prompt based on locale
 */

import { getLocale } from 'next-intl/server';
import { buildSystemPromptEN } from './en';
import { buildSystemPromptZhCN } from './zh-CN';

/**
 * Build System Prompt based on current locale
 */
export async function buildSystemPrompt(context: {
  gameId: string;
  currentVersion: number;
  fileList: string[];
  conventionVer?: number;
}): Promise<string> {
  const locale = await getLocale();

  if (locale === 'zh-CN') {
    return buildSystemPromptZhCN(context);
  }
  return buildSystemPromptEN(context);
}
