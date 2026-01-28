import { generateObject } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { z } from 'zod';

// Using Gemini 2.5 Flash Lite for content moderation
const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_AI_API_KEY,
});

/**
 * Content moderation result
 */
export interface ModerationResult {
  shouldFlag: boolean;
  manualExaminationRequired: boolean;
  reason: string | null;
}

/**
 * Moderate game content (title + cover image)
 * Uses multimodal input to check for violations
 *
 * @param title Game title
 * @param coverImageUrl Cover image URL (optional)
 * @returns Moderation result
 */
export async function moderateGameContent(
  title: string,
  coverImageUrl?: string | null
): Promise<ModerationResult> {
  console.log(`[moderation] Moderating game: "${title}"${coverImageUrl ? ' with cover' : ''}`);

  const moderationModel = process.env.DEFAULT_AI_PROVIDER === "GATEWAY"
    ? "google/gemini-2.5-flash-lite"
    : google('gemini-2.5-flash-lite');

  // Build the message content
  const content: Array<{ type: 'text'; text: string } | { type: 'image'; image: string }> = [
    {
      type: 'text',
      text: `You are a content moderator for a game platform. Analyze the following game title${coverImageUrl ? ' and cover image' : ''} for content violations.

Game Title: "${title}"

Rules:
1. shouldFlag = true ONLY for clearly explicit content:
   - Pornographic or sexually explicit content
   - Nazi/fascist symbols or propaganda
   - Extreme violence or gore
   - Terrorism-related content
   - Child exploitation

2. manualExaminationRequired = true for suspicious but unclear content:
   - Potentially offensive but ambiguous content
   - Content that might be satirical but could be misinterpreted
   - Borderline violent or suggestive themes
   - Political content that needs human judgment

3. For normal, harmless game content, both should be false.

Analyze the content and provide your judgment.`,
    },
  ];

  // Add cover image if available
  if (coverImageUrl) {
    content.push({
      type: 'image',
      image: coverImageUrl,
    });
  }

  try {
    const result = await generateObject({
      model: moderationModel,
      schema: z.object({
        shouldFlag: z.boolean().describe('True if content clearly violates rules (explicit porn, fascism, extreme violence)'),
        manualExaminationRequired: z.boolean().describe('True if content is suspicious and needs human review'),
        reason: z.string().nullable().describe('Brief explanation if flagged or needs review, null if clean'),
      }),
      messages: [
        {
          role: 'user',
          content,
        },
      ],
    });

    console.log(`[moderation] Result for "${title}": shouldFlag=${result.object.shouldFlag}, manual=${result.object.manualExaminationRequired}`);

    return {
      shouldFlag: result.object.shouldFlag,
      manualExaminationRequired: result.object.manualExaminationRequired,
      reason: result.object.reason,
    };
  } catch (error) {
    console.error('[moderation] Error during moderation:', error);
    // On error, mark for manual examination to be safe
    return {
      shouldFlag: false,
      manualExaminationRequired: true,
      reason: 'Automated moderation failed, requires manual review',
    };
  }
}
