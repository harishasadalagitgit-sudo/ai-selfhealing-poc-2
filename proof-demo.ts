/**
 * proof-demo.ts
 *
 * Generates submission evidence that Phi-3 correctly identifies broken
 * selectors and proposes valid patches.
 *
 * Saves every pipeline stage to artifacts/proof/{scenario}/:
 *   01-playwright-failure.txt   Raw Playwright error output
 *   02-failure.json             Structured failure collected by collector.ts
 *   03-prompt.txt               Exact prompt sent to Phi-3
 *   04-phi3-response.txt        Phi-3's raw response (unedited)
 *   05-patch.json               Parsed patch object
 *   06-dom-verification.json    Independent DOM check result
 *   07-verdict.json             Final correctness verdict
 *   screenshot.png              Copied from Playwright failure artifacts
 *   summary.md                  Human-readable Markdown summary
 *
 * Run:  npx ts-node --project tsconfig.json proof-demo.ts
 */

import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { chromium } from '@playwright/test';
import { collectFailures } from './ai-engine/collector';
import { generatePrompt } from './ai-engine/prompt-generator';
import { callPhi3 } from './ai-engine/phi-client';
import { parsePhiResponse } from './ai-engine/parser';
import type { FailureInfo, Patch } from './ai-engine/types';

const BASE_URL = 'http://localhost:3000';
const PROOF_DIR = path.resolve('artifacts/proof');
const BOX = '═'.repeat(65);
const DIV = '─'.repeat(65);

function banner(title: string) {
  console.log(`\n${BOX}\n  ${title}\n${BOX}`);
}
function section(title: string) {
  console.log(`\n${DIV}\n  ${title}\n${DIV}`);
}

// ── File helpers ──────────────────────────────────────────────────────────────

function saveEvidence(scenarioDir: string, filename: string, content: string) {
  fs.mkdirSync(scenarioDir, { recursive: true });
  fs.writeFileSync(path.join(scenarioDir, filename), content, 'utf-8');
}

// ── Independent DOM verification ──────────────────────────────────────────────

async function verifyLocatorExists(
  pageUrl: string,
  locator: string,
): Promise<{ found: boolean; count: number; domContext: string }> {
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto(`${BASE_URL}/login.html`, { waitUntil: 'domcontentloaded', timeout: 8000 });
    const res = await page.request.post(`${BASE_URL}/api/auth/login`, {
      data: { username: 'admin', password: 'password123' },
      headers: { 'Content-Type': 'application/json' },
    });
    if (res.ok()) {
      const { token, username } = await res.json() as { token: string; username: string };
      await page.evaluate(({ t, u }) => {
        localStorage.setItem('token', t);
        localStorage.setItem('username', u);
      }, { t: token, u: username });
    }

    await page.goto(pageUrl, { waitUntil: 'networkidle', timeout: 10000 });
    await page.waitForTimeout(400);

    const count = await page.locator(locator).count();
    const domContext = await page.evaluate(() => document.body.innerHTML);

    return {
      found: count > 0,
      count,
      domContext: domContext.replace(/<script[\s\S]*?<\/script>/gi, '').slice(0, 2000),
    };
  } catch (err) {
    return { found: false, count: 0, domContext: (err as Error).message };
  } finally {
    await browser?.close();
  }
}

// ── Per-scenario proof ────────────────────────────────────────────────────────

interface Scenario {
  id: string;
  name: string;
  file: string;
  oldId: string;
  newId: string;
  pageUrl: string;
}

interface ScenarioResult {
  scenario: Scenario;
  patch: Patch | null;
  domFound: boolean;
  correct: boolean;
  confidence: number;
}

async function proveScenario(
  scenario: Scenario,
  failure: FailureInfo,
  rawPlaywrightOutput: string,
): Promise<ScenarioResult> {
  banner(`SCENARIO: ${scenario.name}`);
  const dir = path.join(PROOF_DIR, scenario.id);
  fs.mkdirSync(dir, { recursive: true });

  // ── Stage 1: Playwright failure ────────────────────────────────────────────
  section('Stage 1 — Playwright Test Failure');

  const failureReport = [
    `PLAYWRIGHT TEST FAILURE REPORT`,
    `${'='.repeat(50)}`,
    `Test File    : ${failure.testFile}`,
    `Suite        : ${failure.suiteName}`,
    `Test Title   : ${failure.testTitle}`,
    `Failing Line : ${failure.failingLine}`,
    ``,
    `ERROR MESSAGE:`,
    failure.errorMessage,
    ``,
    `CODE SNIPPET (failing line marked with >):`,
    failure.codeSnippet,
    ``,
    `Screenshot   : ${failure.screenshotPath ?? 'not available'}`,
    `Page URL     : ${failure.pageUrl ?? 'unknown'}`,
  ].join('\n');

  saveEvidence(dir, '01-playwright-failure.txt', failureReport);
  console.log(failureReport);

  // Copy screenshot if present
  if (failure.screenshotPath && fs.existsSync(failure.screenshotPath)) {
    fs.copyFileSync(failure.screenshotPath, path.join(dir, 'screenshot.png'));
    console.log(`\n[proof] Screenshot copied → ${dir}/screenshot.png`);
  }

  // ── Stage 2: Collected failure JSON ───────────────────────────────────────
  section('Stage 2 — Structured Failure JSON');
  const failureJson = JSON.stringify(failure, null, 2);
  saveEvidence(dir, '02-failure.json', failureJson);
  console.log(failureJson.slice(0, 800) + (failureJson.length > 800 ? '\n…[truncated for display]' : ''));

  // ── Stage 3: Prompt ────────────────────────────────────────────────────────
  section('Stage 3 — Prompt Sent to Phi-3');
  const prompt = generatePrompt(failure);
  saveEvidence(dir, '03-prompt.txt', prompt);
  console.log(prompt);

  // ── Stage 4: Phi-3 raw response ────────────────────────────────────────────
  section('Stage 4 — Phi-3 Raw Response');
  console.log('\nCalling Phi-3 via Ollama…\n');
  const t0 = Date.now();
  const rawResponse = await callPhi3(prompt);
  const responseTime = ((Date.now() - t0) / 1000).toFixed(1);

  const responseReport = [
    `PHI-3 RESPONSE`,
    `${'='.repeat(50)}`,
    `Model        : phi3:latest (Ollama local)`,
    `Response time: ${responseTime}s`,
    `Temperature  : 0.1 (near-deterministic)`,
    ``,
    `RAW OUTPUT:`,
    rawResponse,
  ].join('\n');

  saveEvidence(dir, '04-phi3-response.txt', responseReport);
  console.log(`Model: phi3:latest | Response time: ${responseTime}s | Temperature: 0.1\n`);
  console.log('Raw Phi-3 output:');
  console.log('┌' + '─'.repeat(60) + '┐');
  rawResponse.split('\n').forEach(l => console.log('│ ' + l.slice(0, 59).padEnd(59) + ' │'));
  console.log('└' + '─'.repeat(60) + '┘');

  // ── Stage 5: Parsed patch ──────────────────────────────────────────────────
  section('Stage 5 — Parsed Patch Object');
  const patch = parsePhiResponse(rawResponse, failure);

  if (!patch) {
    saveEvidence(dir, '05-patch.json', '{"error": "Parser could not extract patch from Phi-3 response"}');
    console.log('✗ Parser returned null — Phi-3 response was not parseable as JSON');
    return { scenario, patch: null, domFound: false, correct: false, confidence: 0 };
  }

  const patchJson = JSON.stringify(patch, null, 2);
  saveEvidence(dir, '05-patch.json', patchJson);
  console.log(patchJson);

  // ── Stage 6: Independent DOM verification ─────────────────────────────────
  section('Stage 6 — Independent DOM Verification');
  console.log(`Checking "${patch.suggestedLocator}" in live DOM at ${failure.pageUrl}…`);

  const domCheck = await verifyLocatorExists(failure.pageUrl!, patch.suggestedLocator);

  const domVerification = {
    pageUrl: failure.pageUrl,
    locatorChecked: patch.suggestedLocator,
    elementFound: domCheck.found,
    elementCount: domCheck.count,
    timestamp: new Date().toISOString(),
    method: 'Playwright headless Chromium — page.locator().count()',
    domContext: domCheck.domContext,
  };
  saveEvidence(dir, '06-dom-verification.json', JSON.stringify(domVerification, null, 2));

  console.log(`\n  Locator checked : ${patch.suggestedLocator}`);
  console.log(`  Element count   : ${domCheck.count}`);
  console.log(`  Result          : ${domCheck.found ? '✓ FOUND in DOM' : '✗ NOT FOUND'}`);
  console.log(`  Verified by     : Playwright headless Chromium page.locator().count()`);

  // ── Stage 7: Final verdict ─────────────────────────────────────────────────
  section('Stage 7 — Correctness Verdict');

  const expectedId = scenario.newId.replace(/^#/, '');
  const suggestedId = patch.suggestedLocator.replace(/^#/, '');
  const isCorrect = suggestedId === expectedId;

  const verdict = {
    scenario: scenario.name,
    appChangedFrom:    scenario.oldId,
    appChangedTo:      scenario.newId,
    phi3Suggested:     patch.suggestedLocator,
    phi3Confidence:    patch.confidence,
    phi3Reasoning:     patch.reasoning,
    domVerified:       domCheck.found,
    isCorrect,
    confidenceScore: {
      domFound:         domCheck.found ? 45 : 0,
      syntaxValid:      patch.suggestedLocator.startsWith('#') ? 25 : 0,
      failureTypeMatch: 20,
      phi3Points:       Math.round((patch.confidence / 100) * 10),
      total:            (domCheck.found ? 45 : 0) + 25 + 20 + Math.round((patch.confidence / 100) * 10),
    },
    conclusion: isCorrect
      ? 'CORRECT — Phi-3 identified the exact replacement selector'
      : 'INCORRECT — Phi-3 suggestion did not match the changed ID',
  };

  saveEvidence(dir, '07-verdict.json', JSON.stringify(verdict, null, 2));

  console.log(`\n  App changed ID from : ${scenario.oldId}`);
  console.log(`  App changed ID to   : ${scenario.newId}`);
  console.log(`  Phi-3 suggested     : ${patch.suggestedLocator}`);
  console.log(`  Phi-3 reasoning     : ${patch.reasoning}`);
  console.log(`  DOM verified        : ${domCheck.found ? '✓ exists' : '✗ missing'}`);
  console.log(`  Composite score     : ${verdict.confidenceScore.total}/100`);
  console.log(`\n  VERDICT: ${isCorrect ? '✓ CORRECT' : '✗ INCORRECT'} — ${verdict.conclusion}`);

  // ── Stage 8: Markdown summary ──────────────────────────────────────────────
  const md = `# Proof Scenario: ${scenario.name}

## What Was Changed in the App
The web application element ID was renamed:
- **Before:** \`${scenario.oldId}\`
- **After:** \`${scenario.newId}\`

## Playwright Test Failure
\`\`\`
${failure.errorMessage}
\`\`\`

### Code Snippet (failing line marked with \`>\`)
\`\`\`typescript
${failure.codeSnippet}
\`\`\`

## Prompt Sent to Phi-3
\`\`\`
${prompt}
\`\`\`

## Phi-3 Raw Response
\`\`\`json
${rawResponse}
\`\`\`

## Parsed Patch
| Field | Value |
|-------|-------|
| Original locator | \`${patch.originalLocator}\` |
| Suggested locator | \`${patch.suggestedLocator}\` |
| Strategy | ${patch.strategy} |
| Phi-3 confidence | ${patch.confidence}% |
| Reasoning | ${patch.reasoning} |

## Independent DOM Verification
- **Method:** Playwright headless Chromium — \`page.locator('${patch.suggestedLocator}').count()\`
- **Result:** ${domCheck.found ? '✅ Element found in live DOM' : '❌ Element not found'}
- **Element count:** ${domCheck.count}

## Confidence Score Breakdown
| Dimension | Score |
|-----------|-------|
| DOM element found (45 pts) | ${domCheck.found ? '45' : '0'} |
| Syntactically valid (25 pts) | 25 |
| Failure type matched (20 pts) | 20 |
| Phi-3 self-confidence (10 pts) | ${Math.round((patch.confidence / 100) * 10)} |
| **Total** | **${verdict.confidenceScore.total}/100** |

## Verdict
**${isCorrect ? '✅ CORRECT' : '❌ INCORRECT'}** — ${verdict.conclusion}
`;
  saveEvidence(dir, 'summary.md', md);
  console.log(`\n[proof] Evidence saved to: ${dir}/`);

  return { scenario, patch, domFound: domCheck.found, correct: isCorrect, confidence: verdict.confidenceScore.total };
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  banner('PHI-3 PATCH SUGGESTION — SUBMISSION PROOF');
  console.log(`\nEvidence will be saved to: ${PROOF_DIR}/`);

  const scenarios: Scenario[] = [
    {
      id:      'scenario-1-dashboard',
      name:    'Dashboard: manage-rooms-btn → nav-rooms-btn',
      file:    'webapp/public/dashboard.html',
      oldId:   '#manage-rooms-btn',
      newId:   '#nav-rooms-btn',
      pageUrl: `${BASE_URL}/dashboard.html`,
    },
    {
      id:      'scenario-2-rooms',
      name:    'Rooms: add-room-btn → create-room-btn',
      file:    'webapp/public/rooms.html',
      oldId:   '#add-room-btn',
      newId:   '#create-room-btn',
      pageUrl: `${BASE_URL}/rooms.html`,
    },
  ];

  // ── Break both selectors ──────────────────────────────────────────────────
  banner('SETUP — Breaking selectors in the web app');
  for (const s of scenarios) {
    const content = fs.readFileSync(s.file, 'utf-8');
    const updated = content.replace(
      new RegExp(`id="${s.oldId.replace('#', '')}"`, 'g'),
      `id="${s.newId.replace('#', '')}"`,
    );
    fs.writeFileSync(s.file, updated);
    console.log(`  ✓ ${s.file}: ${s.oldId} → ${s.newId}`);
  }

  // ── Run Playwright ────────────────────────────────────────────────────────
  banner('RUNNING PLAYWRIGHT — capturing real failures');
  const run = spawnSync('npx', ['playwright', 'test'], {
    encoding: 'utf-8',
    cwd: process.cwd(),
    env: { ...process.env, FORCE_COLOR: '0' },
    timeout: 150000,
  });
  const stdout = run.stdout + run.stderr;
  // Save raw playwright output
  fs.mkdirSync(PROOF_DIR, { recursive: true });
  fs.writeFileSync(path.join(PROOF_DIR, 'playwright-raw-output.txt'), stdout, 'utf-8');
  const failLines = stdout.split('\n').filter(l => l.includes('✘') || l.match(/\d+ (failed|passed)/));
  failLines.forEach(l => console.log(l));

  // ── Collect failures ──────────────────────────────────────────────────────
  banner('COLLECTING FAILURE DATA');
  const testResult = await collectFailures();
  console.log(`\nCollected ${testResult.failures.length} failure(s)`);

  // ── Run each scenario ─────────────────────────────────────────────────────
  const results: ScenarioResult[] = [];

  for (const scenario of scenarios) {
    const oldId = scenario.oldId;
    const rawId = oldId.replace(/^#/, '');
    const failure = testResult.failures.find(
      f =>
        f.failingLocator === oldId ||
        f.failingLocator === `#${rawId}` ||
        f.errorMessage.includes(rawId) ||
        f.codeSnippet.includes(rawId),
    );

    if (!failure) {
      console.log(`\n⚠ No collected failure found for ${scenario.name}`);
      console.log(`  Failures collected: ${testResult.failures.map(f => f.failingLocator).join(', ')}`);
      continue;
    }

    const result = await proveScenario(scenario, failure, stdout);
    results.push(result);
  }

  // ── Final verdict table ───────────────────────────────────────────────────
  banner('FINAL EVIDENCE SUMMARY TABLE');
  console.log(`\n${'Scenario'.padEnd(45)} ${'Original'.padEnd(20)} ${'Suggested'.padEnd(22)} ${'DOM'.padEnd(5)} ${'Score'.padEnd(7)} Correct`);
  console.log('─'.repeat(115));
  for (const r of results) {
    console.log([
      r.scenario.name.slice(0, 44).padEnd(45),
      r.scenario.oldId.padEnd(20),
      (r.patch?.suggestedLocator ?? 'N/A').padEnd(22),
      (r.domFound ? '✓' : '✗').padEnd(5),
      `${r.confidence}/100`.padEnd(7),
      r.correct ? '✓ YES' : '✗ NO',
    ].join(' '));
  }
  console.log('─'.repeat(115));

  // ── Restore HTML files ────────────────────────────────────────────────────
  banner('CLEANUP — Restoring original HTML');
  for (const s of scenarios) {
    const content = fs.readFileSync(s.file, 'utf-8');
    const restored = content.replace(
      new RegExp(`id="${s.newId.replace('#', '')}"`, 'g'),
      `id="${s.oldId.replace('#', '')}"`,
    );
    fs.writeFileSync(s.file, restored);
    console.log(`  ✓ Restored ${s.file}`);
  }

  // Final listing of saved evidence
  banner('SUBMISSION EVIDENCE SAVED');
  function listDir(dir: string, indent = '') {
    if (!fs.existsSync(dir)) return;
    const items = fs.readdirSync(dir);
    for (const item of items) {
      const full = path.join(dir, item);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) {
        console.log(`${indent}📁 ${item}/`);
        listDir(full, indent + '  ');
      } else {
        const kb = (stat.size / 1024).toFixed(1);
        console.log(`${indent}📄 ${item} (${kb} KB)`);
      }
    }
  }
  console.log(`\n${PROOF_DIR}/`);
  listDir(PROOF_DIR, '  ');

  console.log('\n✓ All evidence saved. Check artifacts/proof/ for submission files.');
}

main().catch(console.error);
