import * as fs from 'fs';
import * as path from 'path';
import type { FailureInfo } from './types';

const PROMPTS_DIR = path.resolve('artifacts/prompts');

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Pull the 30 DOM chars around each occurrence of a needle for context. */
function domSnippetsAround(dom: string, needles: string[]): string {
  const snippets: string[] = [];
  for (const needle of needles) {
    const idx = dom.indexOf(needle);
    if (idx !== -1) {
      const start = Math.max(0, idx - 60);
      const end = Math.min(dom.length, idx + needle.length + 60);
      snippets.push(`…${dom.slice(start, end)}…`);
    }
  }
  return snippets.length ? snippets.join('\n') : '(not found in DOM)';
}

/** Extract the raw id name from a CSS selector like "#foo" or "foo". */
function rawId(selector: string | null | undefined): string {
  if (!selector) return '';
  return selector.replace(/^#/, '');
}

// ── Broken-selector prompt ────────────────────────────────────────────────────

function buildBrokenSelectorPrompt(f: FailureInfo): string {
  const dom = f.domSnapshot
    ? f.domSnapshot.slice(0, 4000)
    : '(DOM snapshot not available)';

  const brokenId = rawId(f.failingLocator);

  // Highlight DOM lines that contain id= attributes so Phi-3 focuses there
  const idLines = dom
    .split('\n')
    .filter(l => l.includes('id='))
    .slice(0, 40)
    .join('\n');

  return `You are a Playwright test-repair assistant. A Playwright test broke because a UI element was renamed in the HTML. Your job is to find the new element ID by reading the current page DOM.

## Broken test info
- Test file    : ${f.testFile}
- Suite        : ${f.suiteName}
- Test title   : ${f.testTitle}
- Failing line : ${f.failingLine}
- Broken selector : ${f.failingLocator ?? 'unknown'}
- Failure type : broken-selector (element not found in DOM)

## The failing Playwright code
\`\`\`typescript
${f.codeSnippet}
\`\`\`

## Playwright error message
${f.errorMessage.split('\n').slice(0, 6).join('\n')}

## Current page DOM (after the UI change)
\`\`\`html
${dom}
\`\`\`

## All id= attributes currently present in the DOM
\`\`\`
${idLines || '(no id= attributes found in DOM)'}
\`\`\`

## Step-by-step reasoning (follow these steps in order)

STEP 1 — Understand what the broken selector was looking for.
  The broken selector is "${f.failingLocator}".
  Strip the leading # to get the element id: "${brokenId}".
  Ask: what kind of UI element is this? (button, input, link, div?)
  Look at the code snippet to understand its purpose.

STEP 2 — Search the DOM for a renamed element with similar purpose.
  Scan the "All id= attributes" list above.
  Find an id that:
    (a) serves the SAME purpose as "${brokenId}", OR
    (b) contains the same core word(s) as "${brokenId}", OR
    (c) is on an element with the same tag and similar surrounding text.
  Example: if broken = "#manage-rooms-btn" and the DOM has id="nav-rooms-btn",
           then "#nav-rooms-btn" is almost certainly the renamed element.

STEP 3 — Confirm the match by checking element context in the DOM.
  Find the HTML line of your candidate id.
  Check: does its tag, text content, and surrounding structure match
  what the test is trying to interact with?

STEP 4 — Output your answer as valid JSON (nothing else outside the JSON block).

## Worked example (for reference only — do NOT copy these values)
Suppose the broken selector is "#signin-btn" and the DOM contains:
  <button id="login-button" onclick="login()">Login</button>
Correct output:
\`\`\`json
{
  "rootCause": "The login button id was renamed from signin-btn to login-button",
  "suggestedLocator": "#login-button",
  "strategy": "id",
  "confidence": 95,
  "reasoning": "The DOM contains <button id=\\"login-button\\"> which serves the same sign-in purpose as the broken #signin-btn selector. The text content and onclick handler confirm it is the login button."
}
\`\`\`

## Required output format
Respond with ONLY a valid JSON object inside a code block — no other text:
\`\`\`json
{
  "rootCause": "<one sentence: which id changed and why the test broke>",
  "suggestedLocator": "<CSS selector starting with # for id, or a valid CSS selector>",
  "strategy": "<one of: id | css-class | attribute | role | text | structural>",
  "confidence": <integer 0-100>,
  "reasoning": "<2-3 sentences: why this selector is correct, what you found in the DOM>"
}
\`\`\`

Rules:
- suggestedLocator MUST exist in the DOM above (verify before outputting)
- Prefer id selectors (#id) over class or text selectors
- If you cannot find a match with confidence >= 70, set confidence to 0 and explain in reasoning`;
}

// ── Timing prompt ─────────────────────────────────────────────────────────────

function buildTimingPrompt(f: FailureInfo): string {
  return `You are a Playwright test-repair assistant. A test timed out waiting for a UI element that exists in the DOM but was not ready in time.

## Failed test
- File  : ${f.testFile}
- Suite : ${f.suiteName}
- Test  : ${f.testTitle}
- Line  : ${f.failingLine}
- Locator used: ${f.failingLocator ?? 'unknown'}

## Failing code
\`\`\`typescript
${f.codeSnippet}
\`\`\`

## Playwright error
${f.errorMessage.split('\n').slice(0, 6).join('\n')}

## Step-by-step reasoning
STEP 1 — Identify whether the element loads asynchronously (after an API call or animation).
STEP 2 — Decide which wait strategy removes the race condition:
  - waitForSelector: element appears in DOM
  - waitForLoadState('networkidle'): all network requests complete
  - increased assertion timeout: element exists but is slow to become visible

## Output
\`\`\`json
{
  "rootCause": "<one sentence: why the timing fails>",
  "suggestedLocator": "${f.failingLocator ?? ''}",
  "suggestedWait": "<await page.waitForSelector('...') or await page.waitForLoadState('networkidle')>",
  "strategy": "id",
  "confidence": <integer 0-100>,
  "reasoning": "<why this wait condition resolves the timing issue>"
}
\`\`\``;
}

// ── Wrong-value prompt ────────────────────────────────────────────────────────

function buildWrongValuePrompt(f: FailureInfo): string {
  const dom = f.domSnapshot ? f.domSnapshot.slice(0, 2500) : '(not available)';

  return `You are a Playwright test-repair assistant. A test failed because the expected text or value does not match what is rendered on the page.

## Failed test
- File  : ${f.testFile}
- Suite : ${f.suiteName}
- Test  : ${f.testTitle}
- Line  : ${f.failingLine}
- Locator: ${f.failingLocator ?? 'unknown'}

## Failing code
\`\`\`typescript
${f.codeSnippet}
\`\`\`

## Playwright error
${f.errorMessage.split('\n').slice(0, 8).join('\n')}

## Current page DOM (check actual rendered values here)
\`\`\`html
${dom}
\`\`\`

## Step-by-step reasoning
STEP 1 — Find the element identified by "${f.failingLocator}" in the DOM above.
STEP 2 — Read its actual text content or value.
STEP 3 — Determine the correct expected value the test should assert.

## Output
\`\`\`json
{
  "rootCause": "<one sentence: what text/value changed in the app>",
  "suggestedLocator": "${f.failingLocator ?? ''}",
  "suggestedExpectedValue": "<the correct expected value from the DOM>",
  "strategy": "text",
  "confidence": <integer 0-100>,
  "reasoning": "<why this is the correct expected value>"
}
\`\`\``;
}

// ── Navigation prompt ─────────────────────────────────────────────────────────

function buildNavigationPrompt(f: FailureInfo): string {
  return `You are a Playwright test-repair assistant. A test failed because the page did not navigate to the expected URL.

## Failed test
- File  : ${f.testFile}
- Suite : ${f.suiteName}
- Test  : ${f.testTitle}
- Line  : ${f.failingLine}

## Failing code
\`\`\`typescript
${f.codeSnippet}
\`\`\`

## Playwright error
${f.errorMessage.split('\n').slice(0, 6).join('\n')}

## Step-by-step reasoning
STEP 1 — Identify what URL the test expected vs what the page navigated to.
STEP 2 — Determine whether the route changed or a redirect was introduced.
STEP 3 — Suggest the correct URL pattern.

## Output
\`\`\`json
{
  "rootCause": "<one sentence: why the navigation failed>",
  "suggestedLocator": "${f.failingLocator ?? ''}",
  "suggestedUrlPattern": "<correct URL pattern, e.g. /dashboard.html>",
  "strategy": "structural",
  "confidence": <integer 0-100>,
  "reasoning": "<explanation of the correct URL pattern>"
}
\`\`\``;
}

// ── Public API ────────────────────────────────────────────────────────────────

export function generatePrompt(failure: FailureInfo): string {
  let prompt: string;

  switch (failure.failureCategory) {
    case 'broken-selector':
      prompt = buildBrokenSelectorPrompt(failure);
      break;
    case 'timing':
      prompt = buildTimingPrompt(failure);
      break;
    case 'wrong-value':
      prompt = buildWrongValuePrompt(failure);
      break;
    case 'navigation':
      prompt = buildNavigationPrompt(failure);
      break;
    default:
      prompt = buildBrokenSelectorPrompt(failure);
  }

  savePrompt(failure.testId, prompt);
  return prompt;
}

function savePrompt(testId: string, prompt: string): void {
  fs.mkdirSync(PROMPTS_DIR, { recursive: true });
  const outPath = path.join(PROMPTS_DIR, `prompt-${testId}.txt`);
  fs.writeFileSync(outPath, prompt, 'utf-8');
  console.log(`[prompt-generator] Saved prompt → ${outPath}`);
}
