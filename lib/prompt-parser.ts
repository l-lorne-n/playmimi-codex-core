/**
 * Parse a prompt .js file into structured metadata + content.
 *
 * Expected file format (convention):
 * ```js
 * /**
 *  * @prompt Friendly Name
 *  * @description One-line purpose
 *  *​/
 * const PROMPT_FOO = `...prompt text...`;
 * ```
 */

export interface ParsedPrompt {
  /** Friendly display name from @prompt tag */
  name: string;
  /** One-line description from @description tag */
  description: string;
  /** The constant name, e.g. PROMPT_NPC_WIZARD */
  constName: string;
  /** Whether the constant uses `export` (ESM) */
  isExport: boolean;
  /** The prompt text content (unescaped for display) */
  content: string;
}

function unescapeTemplateLiteral(raw: string): string {
  return raw.replace(/\\([`$\\])/g, '$1');
}

function unescapeQuotedString(raw: string): string {
  return raw.replace(/\\(['"\\])/g, '$1');
}

function escapeForTemplateLiteral(content: string): string {
  return content
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/\$\{/g, '\\${');
}

/**
 * Parse a prompt .js file source into structured data.
 * Returns null if the file doesn't match the expected convention format.
 */
export function parsePromptFile(source: string): ParsedPrompt | null {
  // Extract JSDoc block
  const jsdocMatch = source.match(/\/\*\*[\s\S]*?\*\//);
  if (!jsdocMatch) return null;

  const jsdoc = jsdocMatch[0];
  const nameMatch = jsdoc.match(/@prompt\s+(.+?)(?:\s*\*|\s*$)/m);
  const descMatch = jsdoc.match(/@description\s+(.+?)(?:\s*\*|\s*$)/m);

  const name = nameMatch?.[1]?.trim() || '';
  const description = descMatch?.[1]?.trim() || '';

  // Match: [export] const PROMPT_XXX = `...`; (escape-aware)
  const constMatch = source.match(
    /(export\s+)?const\s+(PROMPT_\w+)\s*=\s*`((?:[^`\\]|\\[\s\S])*)`;/
  );
  // Also try regular quotes as fallback (single or double, escape-aware)
  const constMatchQuotes = !constMatch
    ? source.match(/(export\s+)?const\s+(PROMPT_\w+)\s*=\s*(['"])((?:[^'"\\]|\\[\s\S])*)\3;/)
    : null;

  if (!constMatch && !constMatchQuotes) return null;

  if (constMatch) {
    return {
      name,
      description,
      constName: constMatch[2],
      isExport: !!constMatch[1],
      content: unescapeTemplateLiteral(constMatch[3]),
    };
  }

  // Quote-based match
  return {
    name,
    description,
    constName: constMatchQuotes![2],
    isExport: !!constMatchQuotes![1],
    content: unescapeQuotedString(constMatchQuotes![4]),
  };
}

/**
 * Reconstruct a prompt .js file from structured data.
 * Produces a clean file matching the convention format.
 */
export function buildPromptFile(prompt: ParsedPrompt): string {
  const exportPrefix = prompt.isExport ? 'export ' : '';
  return `/**
 * @prompt ${prompt.name}
 * @description ${prompt.description}
 */
${exportPrefix}const ${prompt.constName} = \`${escapeForTemplateLiteral(prompt.content)}\`;
`;
}
