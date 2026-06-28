import { chromium } from '@playwright/test';
import type { Patch, FailureInfo, ValidationResult } from './types';

const BASE_URL = process.env.APP_URL ?? 'http://localhost:3000';
const CONFIDENCE_THRESHOLD = 95;

// ── Scoring weights (total = 100) ─────────────────────────────────────────────
const WEIGHTS = {
  domElementFound:   45,   // Suggested locator resolves to ≥1 element in live DOM
  syntaxValid:       25,   // Locator string is structurally valid
  failureTypeMatch:  20,   // Patch strategy aligns with the failure category
  phiConfidence:     10,   // Phi-3's own self-reported certainty (scaled 0–10)
};

// ── Syntactic validation ──────────────────────────────────────────────────────

function isSyntacticallyValid(locator: string): boolean {
  if (!locator || locator.trim().length === 0) return false;

  // Known Playwright locator prefixes
  const validPrefixes = ['#', '.', '[', 'role:', 'text:', 'xpath='];
  if (validPrefixes.some((p) => locator.startsWith(p))) return true;

  // HTML tag names (structural selectors)
  if (/^[a-zA-Z][a-zA-Z0-9-]*(\s|>|\.|#|\[|$)/.test(locator)) return true;

  return false;
}

// ── Failure-type / strategy alignment ────────────────────────────────────────

function checkFailureTypeAlignment(patch: Patch, failure: FailureInfo): boolean {
  switch (failure.failureCategory) {
    case 'broken-selector':
      // Patch must actually change the locator
      return patch.suggestedLocator !== patch.originalLocator;
    case 'timing':
      // Patch should reference a wait strategy (accept any locator change for timing)
      return true;
    case 'wrong-value':
    case 'navigation':
      return true;
    default:
      return false;
  }
}

// ── DOM presence check ────────────────────────────────────────────────────────

async function verifyLocatorInDom(pageUrl: string, locator: string): Promise<boolean> {
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();

    // Authenticate
    await page.goto(`${BASE_URL}/login.html`, { waitUntil: 'domcontentloaded', timeout: 8000 });
    const tokenRes = await page.request.post(`${BASE_URL}/api/auth/login`, {
      data: { username: 'admin', password: 'password123' },
      headers: { 'Content-Type': 'application/json' },
    });
    if (tokenRes.ok()) {
      const { token, username } = (await tokenRes.json()) as { token: string; username: string };
      await page.evaluate(
        ({ t, u }) => { localStorage.setItem('token', t); localStorage.setItem('username', u); },
        { t: token, u: username },
      );
    }

    await page.goto(pageUrl, { waitUntil: 'networkidle', timeout: 10000 });
    await page.waitForTimeout(400);

    // Strip Playwright-specific prefixes to get a CSS selector
    const cssLocator = locator.startsWith('role:')
      ? null  // role-based: skip direct DOM query, accept as valid
      : locator.startsWith('text:')
        ? null
        : locator;

    if (!cssLocator) return true;  // non-CSS locators are assumed valid if syntactically correct

    const count = await page.locator(cssLocator).count();
    return count > 0;
  } catch (err) {
    console.warn(`[validator] DOM check failed: ${(err as Error).message}`);
    return false;
  } finally {
    await browser?.close();
  }
}

// ── Public API ────────────────────────────────────────────────────────────────

export const APPLY_THRESHOLD = CONFIDENCE_THRESHOLD;

/**
 * Scores a patch against 4 dimensions and returns a ValidationResult.
 * A patch is considered valid (and safe to apply) when confidenceScore >= 95.
 */
export async function validatePatch(
  patch: Patch,
  failure: FailureInfo,
): Promise<ValidationResult> {
  const errors: string[] = [];
  let score = 0;

  // 1. Syntactic validity
  const syntaxValid = isSyntacticallyValid(patch.suggestedLocator);
  if (syntaxValid) {
    score += WEIGHTS.syntaxValid;
  } else {
    errors.push(`Invalid locator syntax: "${patch.suggestedLocator}"`);
  }

  // 2. DOM presence (only if syntax is valid and we have a page URL)
  let locatorResolvable = false;
  if (syntaxValid && failure.pageUrl) {
    console.log(`[validator] Checking DOM presence of "${patch.suggestedLocator}" at ${failure.pageUrl}…`);
    locatorResolvable = await verifyLocatorInDom(failure.pageUrl, patch.suggestedLocator);
    if (locatorResolvable) {
      score += WEIGHTS.domElementFound;
    } else {
      errors.push(`Locator "${patch.suggestedLocator}" not found in live DOM at ${failure.pageUrl}`);
    }
  }

  // 3. Failure-type / strategy alignment
  const failureTypeMatch = checkFailureTypeAlignment(patch, failure);
  if (failureTypeMatch) {
    score += WEIGHTS.failureTypeMatch;
  } else {
    errors.push(`Patch strategy "${patch.strategy}" does not address failure category "${failure.failureCategory}"`);
  }

  // 4. Phi-3 self-reported confidence (0–100 → 0–10 points)
  const phiPts = Math.round((patch.confidence / 100) * WEIGHTS.phiConfidence);
  score += phiPts;

  const result: ValidationResult = {
    patch,
    isValid: score >= CONFIDENCE_THRESHOLD,
    confidenceScore: score,
    syntaxValid,
    locatorResolvable,
    failureTypeMatch,
    phiConfidence: patch.confidence,
    errors,
  };

  console.log(`[validator] Score: ${score}/100 (threshold: ${CONFIDENCE_THRESHOLD}) → ${result.isValid ? 'ACCEPT' : 'REJECT'}`);
  if (errors.length) console.log(`[validator] Errors: ${errors.join(', ')}`);

  return result;
}
