import * as fs from 'fs';
import * as path from 'path';
import { readResultsJson } from './test-runner';
import { extractDom, inferPageUrl } from './dom-extractor';
import type {
  FailureInfo,
  FailureCategory,
  LocatorStrategy,
  TestRunResult,
} from './types';

const ARTIFACTS_DIR = path.resolve('artifacts/failures');

// ── ANSI stripping ────────────────────────────────────────────────────────────

function stripAnsi(str: string): string {
  return str.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
}

// ── Locator extraction ────────────────────────────────────────────────────────

/**
 * Extracts the raw CSS/role/text locator string from a Playwright error message.
 *
 * Playwright error format examples:
 *   Locator: locator('#signin-btn')
 *   Locator: locator('.booking-card').filter({ hasText: 'Alice' })
 *   Locator: getByRole('heading', { name: 'My Bookings' })
 *   Locator: getByText('Cancel')
 */
function extractLocator(message: string): string | null {
  const clean = stripAnsi(message);

  // CSS/attribute locator inside locator('...')
  const cssMatch = clean.match(/Locator:\s+locator\(['"]([^'"]+)['"]\)/);
  if (cssMatch) return cssMatch[1];

  // Role locator
  const roleMatch = clean.match(/Locator:\s+getByRole\(['"]([^'"]+)['"]/);
  if (roleMatch) return `role:${roleMatch[1]}`;

  // Text locator
  const textMatch = clean.match(/Locator:\s+getByText\(['"]([^'"]+)['"]/);
  if (textMatch) return `text:${textMatch[1]}`;

  return null;
}

function classifyLocatorStrategy(locator: string | null): LocatorStrategy {
  if (!locator) return 'unknown';
  if (locator.startsWith('role:')) return 'role';
  if (locator.startsWith('text:')) return 'text';
  if (locator.startsWith('#')) return 'id';
  if (locator.startsWith('.')) return 'css-class';
  if (locator.startsWith('[')) return 'attribute';
  if (/^(table|th|td|tr|h[1-6]|button|input|select)/.test(locator)) return 'structural';
  return 'unknown';
}

function classifyFailure(message: string): FailureCategory {
  const clean = stripAnsi(message).toLowerCase();
  if (clean.includes('element(s) not found') || clean.includes('not found')) return 'broken-selector';
  if (clean.includes('timeout') || clean.includes('timed out')) return 'timing';
  if (clean.includes('tohaveurl') || clean.includes('url')) return 'navigation';
  if (clean.includes('tocontaintext') || clean.includes('tohavetext') || clean.includes('tohavevalue')) return 'wrong-value';
  return 'unknown';
}

// ── Playwright JSON walker ────────────────────────────────────────────────────

interface RawSpec {
  title: string;
  ok: boolean;
  file: string;
  line: number;
  tests: Array<{
    results: Array<{
      status: string;
      duration: number;
      error?: {
        message: string;
        snippet?: string;
        location?: { file: string; line: number; column: number };
      };
      errors?: Array<{ message: string }>;
      attachments?: Array<{ name: string; contentType: string; path: string }>;
    }>;
  }>;
}

interface RawSuite {
  title: string;
  file: string;
  specs: RawSpec[];
  suites: RawSuite[];
}

interface PlaywrightResults {
  stats?: {
    startTime: string;
    duration: number;
    expected: number;
    unexpected: number;
    skipped: number;
  };
  suites: RawSuite[];
}

/** Recursively collect all failed specs from nested suites. */
function collectFailedSpecs(
  suite: RawSuite,
  suiteName: string,
  specFile: string,
): Array<{ spec: RawSpec; suiteName: string; specFile: string }> {
  const results: Array<{ spec: RawSpec; suiteName: string; specFile: string }> = [];

  // Direct specs (tests not inside a describe block)
  for (const spec of suite.specs ?? []) {
    if (!spec.ok) results.push({ spec, suiteName, specFile: spec.file || specFile });
  }

  // Nested suites (describe blocks)
  for (const child of suite.suites ?? []) {
    const childSuiteName = child.title;
    const childFile = child.file || specFile;
    results.push(...collectFailedSpecs(child, childSuiteName, childFile));
  }

  return results;
}

// ── Slugify ───────────────────────────────────────────────────────────────────

function slugify(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Reads the Playwright JSON results file, extracts all failed tests,
 * fetches DOM snapshots for each failure, and saves structured FailureInfo
 * objects to `artifacts/failures/failure-{id}.json`.
 *
 * Returns a TestRunResult summary.
 */
export async function collectFailures(): Promise<TestRunResult> {
  const raw = readResultsJson() as PlaywrightResults | null;
  if (!raw) {
    throw new Error('No test-results.json found. Run `npm test` first.');
  }

  const stats = raw.stats;
  const allFailed: Array<{ spec: RawSpec; suiteName: string; specFile: string }> = [];

  for (const topSuite of raw.suites) {
    allFailed.push(...collectFailedSpecs(topSuite, topSuite.title, topSuite.file));
  }

  console.log(`[collector] Found ${allFailed.length} failed test(s)`);

  const failures: FailureInfo[] = [];

  for (const { spec, suiteName, specFile } of allFailed) {
    const result = spec.tests[0]?.results[0];
    if (!result || result.status !== 'failed') continue;

    const rawMessage = result.error?.message ?? result.errors?.[0]?.message ?? '';
    const errorMessage = stripAnsi(rawMessage);
    const codeSnippet = result.error?.snippet ?? '';
    const failingLine = result.error?.location?.line ?? 0;

    const failingLocator = extractLocator(rawMessage);
    const locatorStrategy = classifyLocatorStrategy(failingLocator);
    const failureCategory = classifyFailure(rawMessage);

    const screenshotAttachment = result.attachments?.find(
      (a) => a.name === 'screenshot' && a.contentType === 'image/png',
    );
    const screenshotPath = screenshotAttachment?.path ?? null;

    const pageUrl = inferPageUrl(specFile);
    const testId = slugify(`${suiteName}-${spec.title}`);

    // Fetch live DOM snapshot (best-effort — may be null if server is down)
    let domSnapshot: string | null = null;
    if (pageUrl) {
      console.log(`[collector] Extracting DOM from ${pageUrl} for "${spec.title}"…`);
      domSnapshot = await extractDom(pageUrl);
    }

    const failure: FailureInfo = {
      testId,
      testFile: specFile,
      suiteName,
      testTitle: spec.title,
      errorMessage,
      codeSnippet,
      failingLine,
      failingLocator,
      locatorStrategy,
      failureCategory,
      pageUrl,
      screenshotPath,
      domSnapshot,
      timestamp: new Date().toISOString(),
    };

    failures.push(failure);
    saveFailure(failure);
  }

  return {
    exitCode: allFailed.length > 0 ? 1 : 0,
    totalTests: (stats?.expected ?? 0) + (stats?.unexpected ?? 0) + (stats?.skipped ?? 0),
    passed: stats?.expected ?? 0,
    failed: stats?.unexpected ?? 0,
    skipped: stats?.skipped ?? 0,
    durationMs: stats?.duration ?? 0,
    failures,
  };
}

function saveFailure(failure: FailureInfo): void {
  const outPath = path.join(ARTIFACTS_DIR, `failure-${failure.testId}.json`);
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(failure, null, 2), 'utf-8');
  console.log(`[collector] Saved → ${outPath}`);
}
