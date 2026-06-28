import * as readline from 'readline';
import * as fs from 'fs';
import * as path from 'path';
import { runPlaywrightTests, readResultsJson } from './test-runner';
import { collectFailures } from './collector';
import { generatePrompt } from './prompt-generator';
import { callPhi3, checkOllamaHealth } from './phi-client';
import { parsePhiResponse } from './parser';
import { validatePatch, APPLY_THRESHOLD } from './validator';
import { applyPatch, rollbackPatch } from './patcher';
import type { FailureInfo, Patch, ValidationResult } from './types';

// ── Console helpers ───────────────────────────────────────────────────────────

const DIVIDER = '─'.repeat(60);

function log(msg: string) { console.log(msg); }
function section(title: string) { log(`\n${DIVIDER}\n  ${title}\n${DIVIDER}`); }

async function promptUser(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => { rl.close(); resolve(answer.trim().toLowerCase()); });
  });
}

// ── Per-failure healing ───────────────────────────────────────────────────────

async function healFailure(failure: FailureInfo): Promise<{
  patch: Patch | null;
  validation: ValidationResult | null;
  applied: boolean;
}> {
  log(`\n[heal] Test  : "${failure.testTitle}"`);
  log(`[heal] File  : ${failure.testFile}:${failure.failingLine}`);
  log(`[heal] Broken: ${failure.failingLocator ?? 'unknown'}`);
  log(`[heal] Cause : ${failure.failureCategory}`);

  // ── Step 1: Generate prompt ─────────────────────────────────────────────
  log(`\n[heal] Generating prompt…`);
  const prompt = generatePrompt(failure);
  log(`[heal] Prompt: ${prompt.length} chars`);

  // ── Step 2: Call Phi-3 ──────────────────────────────────────────────────
  log(`[heal] Calling Phi-3 (this may take 10–30s)…`);
  let rawResponse: string;
  try {
    rawResponse = await callPhi3(prompt);
  } catch (err) {
    log(`[heal] ERROR calling Phi-3: ${(err as Error).message}`);
    return { patch: null, validation: null, applied: false };
  }
  log(`[heal] Phi-3 responded.`);

  // ── Step 3: Parse response ──────────────────────────────────────────────
  const patch = parsePhiResponse(rawResponse, failure);
  if (!patch) {
    log(`[heal] Could not parse a patch from Phi-3 response. Skipping.`);
    return { patch: null, validation: null, applied: false };
  }

  // ── Step 4: Validate patch ──────────────────────────────────────────────
  log(`\n[heal] Validating patch…`);
  const validation = await validatePatch(patch, failure);

  // ── Step 5: Present to user ─────────────────────────────────────────────
  section('PROPOSED PATCH');
  log(`  Test file  : ${patch.testFile}`);
  log(`  Test title : ${patch.testTitle}`);
  log(`  Line       : ${patch.lineNumber}`);
  log(`  Original   : ${patch.originalLocator}`);
  log(`  Suggested  : ${patch.suggestedLocator}`);
  log(`  Strategy   : ${patch.strategy}`);
  log(`\n  Confidence score breakdown:`);
  log(`    DOM element found      : ${validation.locatorResolvable ? '✓ (+45)' : '✗ (+0)'}`);
  log(`    Syntactically valid    : ${validation.syntaxValid ? '✓ (+25)' : '✗ (+0)'}`);
  log(`    Failure type matched   : ${validation.failureTypeMatch ? '✓ (+20)' : '✗ (+0)'}`);
  log(`    Phi-3 self-confidence  : ${patch.confidence}% → +${Math.round((patch.confidence / 100) * 10)} pts`);
  log(`\n  ► Total confidence: ${validation.confidenceScore}/100  (threshold: ${APPLY_THRESHOLD})`);

  if (!validation.isValid) {
    log(`\n  ✗ Confidence below threshold. Patch REJECTED.`);
    if (validation.errors.length) log(`  Reasons: ${validation.errors.join('; ')}`);
    return { patch, validation, applied: false };
  }

  log(`\n  ✓ Confidence meets threshold. Patch approved for review.`);
  log(`\n  Reasoning: ${patch.reasoning}`);

  // ── Step 6: Human approval gate (skipped in CI/auto mode) ──────────────
  const autoMode = process.env.HEAL_AUTO_APPROVE === '1';
  let approved: boolean;

  if (autoMode) {
    log(`[heal] AUTO mode — patch automatically approved (confidence ${validation.confidenceScore}/100 ≥ ${APPLY_THRESHOLD})`);
    approved = true;
  } else {
    const answer = await promptUser(`\nApply this patch? [y/N] `);
    approved = answer === 'y' || answer === 'yes';
    if (!approved) {
      log(`[heal] Patch declined by user.`);
      return { patch, validation, applied: false };
    }
  }

  // ── Step 7: Apply patch ──────────────────────────────────────────────────
  log(`[heal] Applying patch…`);
  const result = applyPatch(patch);

  if (!result.success) {
    log(`[heal] ERROR applying patch: ${result.error}`);
    return { patch, validation, applied: false };
  }

  log(`[heal] ✓ Patch applied (${result.replacements} replacement(s) in ${result.filePath})`);
  return { patch, validation, applied: true };
}

// ── Main healing run ──────────────────────────────────────────────────────────

export interface HealingReport {
  totalFailures: number;
  patchesProposed: number;
  patchesAccepted: number;   // passed validation
  patchesApplied: number;    // user approved + applied
  reRunPassed: boolean | null;
  appliedPatches: Array<{ patch: Patch; validation: ValidationResult }>;
}

export async function runSelfHealer(): Promise<HealingReport> {
  section('AI SELF-HEALING ENGINE');

  // ── Verify Ollama ─────────────────────────────────────────────────────────
  log('\n[healer] Checking Ollama…');
  const health = await checkOllamaHealth();
  if (!health.ok) {
    throw new Error(`Ollama not available: ${health.error}\nStart Ollama with: ollama serve`);
  }
  log(`[healer] Ollama OK — model: ${health.model}`);

  // ── Step 1: Run tests ─────────────────────────────────────────────────────
  section('STEP 1 — Run Tests');
  const run = runPlaywrightTests();

  if (run.exitCode === 0) {
    log('\n✓ All tests pass. Nothing to heal.');
    return {
      totalFailures: 0,
      patchesProposed: 0,
      patchesAccepted: 0,
      patchesApplied: 0,
      reRunPassed: true,
      appliedPatches: [],
    };
  }

  log(`\nTests finished with exit code ${run.exitCode} — collecting failure data…`);

  // ── Step 2: Collect failures ──────────────────────────────────────────────
  section('STEP 2 — Collect Failures');
  const testResult = await collectFailures();
  log(`\nCollected ${testResult.failures.length} failure(s)`);

  // ── Step 3: Heal each failure ─────────────────────────────────────────────
  section('STEP 3 — Analyse & Propose Patches');

  const report: HealingReport = {
    totalFailures: testResult.failures.length,
    patchesProposed: 0,
    patchesAccepted: 0,
    patchesApplied: 0,
    reRunPassed: null,
    appliedPatches: [],
  };

  const appliedFilePaths: string[] = [];

  for (const failure of testResult.failures) {
    const { patch, validation, applied } = await healFailure(failure);

    if (patch) report.patchesProposed++;
    if (validation?.isValid) report.patchesAccepted++;
    if (applied && patch && validation) {
      report.patchesApplied++;
      report.appliedPatches.push({ patch, validation });
      if (patch.testFile) {
        const filePath = path.resolve('tests', patch.testFile);
        if (!appliedFilePaths.includes(filePath)) appliedFilePaths.push(filePath);
      }
    }
  }

  if (report.patchesApplied === 0) {
    log('\n[healer] No patches were applied. Exiting.');
    return report;
  }

  // ── Step 4: Re-run full test suite ────────────────────────────────────────
  section('STEP 4 — Re-run Full Test Suite');
  log('\n[healer] Running all tests to verify patches and check for regressions…');
  const reRun = runPlaywrightTests();
  report.reRunPassed = reRun.exitCode === 0;

  if (report.reRunPassed) {
    log('\n✓ All tests pass after healing. Patches are valid.');
    // Clean up .bak files on success
    for (const filePath of appliedFilePaths) {
      const bak = `${filePath}.bak`;
      if (fs.existsSync(bak)) { fs.unlinkSync(bak); log(`[healer] Removed backup: ${bak}`); }
    }
  } else {
    log('\n✗ Tests still failing after patch. Rolling back applied patches…');
    for (const filePath of appliedFilePaths) {
      rollbackPatch(filePath);
    }
    log('[healer] Rollback complete. Original test files restored.');
  }

  // ── Step 5: Summary ──────────────────────────────────────────────────────
  section('HEALING SUMMARY');
  log(`  Total failures detected : ${report.totalFailures}`);
  log(`  Patches proposed        : ${report.patchesProposed}`);
  log(`  Patches accepted (≥95%) : ${report.patchesAccepted}`);
  log(`  Patches applied by user : ${report.patchesApplied}`);
  log(`  Re-run passed           : ${report.reRunPassed ? '✓ Yes' : '✗ No'}`);

  saveReport(report);
  return report;
}

function saveReport(report: HealingReport): void {
  const dir = path.resolve('artifacts');
  fs.mkdirSync(dir, { recursive: true });
  const outPath = path.join(dir, `healing-report-${Date.now()}.json`);
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf-8');
  log(`\n[healer] Report saved → ${outPath}`);
}
