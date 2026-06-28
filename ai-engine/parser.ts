import type { FailureInfo, Patch, LocatorStrategy } from './types';

// ── JSON extraction strategies ────────────────────────────────────────────────

/**
 * Sanitise a JSON string that Phi-3 may have mangled:
 *   - Strip trailing commas before } and ]
 *   - Remove // line comments
 *   - Remove /* block comments *\/
 */
function sanitiseJson(raw: string): string {
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, '')          // block comments
    .replace(/\/\/[^\n]*/g, '')                 // line comments
    .replace(/,\s*([}\]])/g, '$1');             // trailing commas
}

/**
 * Extract a JSON object from Phi-3's raw text.
 * Tries four strategies in order of specificity:
 *  1. Markdown ```json ... ``` code block
 *  2. Any ``` ... ``` code block
 *  3. First balanced { ... } brace group
 *  4. The whole trimmed response
 */
function extractJson(response: string): Record<string, unknown> | null {
  // Strategy 1: ```json block
  const jsonBlock = response.match(/```json\s*([\s\S]*?)\s*```/);
  if (jsonBlock) {
    try { return JSON.parse(sanitiseJson(jsonBlock[1])); } catch { /* fall through */ }
  }

  // Strategy 2: any ``` block
  const anyBlock = response.match(/```\s*([\s\S]*?)\s*```/);
  if (anyBlock) {
    const inner = anyBlock[1].replace(/^json\s*/i, '');
    try { return JSON.parse(sanitiseJson(inner)); } catch { /* fall through */ }
  }

  // Strategy 3: first { ... } balanced group
  const start = response.indexOf('{');
  if (start !== -1) {
    let depth = 0;
    let end = -1;
    for (let i = start; i < response.length; i++) {
      if (response[i] === '{') depth++;
      else if (response[i] === '}') {
        depth--;
        if (depth === 0) { end = i; break; }
      }
    }
    if (end !== -1) {
      const candidate = response.slice(start, end + 1);
      try { return JSON.parse(sanitiseJson(candidate)); } catch { /* fall through */ }
    }
  }

  // Strategy 4: full response
  try { return JSON.parse(sanitiseJson(response.trim())); } catch { /* fall through */ }

  return null;
}

// ── Field coercion ────────────────────────────────────────────────────────────

const VALID_STRATEGIES: LocatorStrategy[] = [
  'id', 'css-class', 'attribute', 'role', 'text', 'structural', 'unknown',
];

function toStrategy(raw: unknown): LocatorStrategy {
  if (typeof raw === 'string' && VALID_STRATEGIES.includes(raw as LocatorStrategy)) {
    return raw as LocatorStrategy;
  }
  return 'unknown';
}

function toConfidence(raw: unknown): number {
  const n = Number(raw);
  if (Number.isFinite(n)) return Math.max(0, Math.min(100, Math.round(n)));
  return 0;
}

/**
 * Normalise a selector: ensure id selectors start with #.
 * If Phi-3 returned "login-button" instead of "#login-button" we still accept it.
 */
function normaliseSelector(raw: string, strategy: LocatorStrategy): string {
  if (!raw) return raw;
  if (strategy === 'id' && !raw.startsWith('#') && !raw.startsWith('[') && !raw.startsWith('.')) {
    return `#${raw}`;
  }
  return raw;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Parses Phi-3's raw text response into a structured Patch.
 * Returns null if no JSON can be extracted or suggestedLocator is missing.
 */
export function parsePhiResponse(rawResponse: string, failure: FailureInfo): Patch | null {
  const parsed = extractJson(rawResponse);

  if (!parsed) {
    console.warn('[parser] Could not extract JSON from Phi-3 response');
    console.warn('[parser] Raw (first 400 chars):', rawResponse.slice(0, 400));
    return null;
  }

  const strategy = toStrategy(parsed.strategy);

  const rawLocator =
    typeof parsed.suggestedLocator === 'string' ? parsed.suggestedLocator.trim() : '';

  if (!rawLocator) {
    console.warn('[parser] Missing required field: suggestedLocator');
    console.warn('[parser] Parsed object:', JSON.stringify(parsed).slice(0, 300));
    return null;
  }

  const suggestedLocator = normaliseSelector(rawLocator, strategy);
  const confidence = toConfidence(parsed.confidence);

  const reasoning =
    typeof parsed.reasoning === 'string' && parsed.reasoning.trim()
      ? parsed.reasoning.trim()
      : typeof parsed.rootCause === 'string' && parsed.rootCause.trim()
        ? parsed.rootCause.trim()
        : 'No reasoning provided';

  const patch: Patch = {
    testFile: failure.testFile,
    testTitle: failure.testTitle,
    originalLocator: failure.failingLocator ?? '',
    suggestedLocator,
    strategy,
    lineNumber: failure.failingLine,
    confidence,
    reasoning,
    rawResponse,
  };

  console.log('[parser] Patch extracted:');
  console.log(`  Original  : ${patch.originalLocator}`);
  console.log(`  Suggested : ${patch.suggestedLocator}`);
  console.log(`  Strategy  : ${patch.strategy}`);
  console.log(`  Confidence: ${patch.confidence}%`);
  console.log(`  Reasoning : ${patch.reasoning.slice(0, 120)}`);

  return patch;
}
