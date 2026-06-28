/**
 * main.ts — Self-healing engine entry point
 *
 * Usage:
 *   npm run heal           → interactive mode (human approval required per patch)
 *   npm run heal -- --auto → CI mode (auto-apply if confidence ≥ 95, no prompts)
 *
 * The --auto flag is intended for Phase 6 CI/CD pipeline integration.
 * In --auto mode no human approval is requested; patches meeting the 95%
 * confidence threshold are applied immediately.
 */

import { runSelfHealer } from './self-healer';

const AUTO_MODE = process.argv.includes('--auto');

async function main(): Promise<void> {
  if (AUTO_MODE) {
    console.log('\n[main] Running in AUTO mode (CI) — patches will be applied without prompts');
    // Monkey-patch readline to always answer 'y' in auto mode
    // self-healer.ts calls promptUser() which creates a readline interface.
    // In auto mode we override it via the environment variable below.
    process.env.HEAL_AUTO_APPROVE = '1';
  } else {
    console.log('\n[main] Running in INTERACTIVE mode — you will be prompted before each patch');
  }

  try {
    const report = await runSelfHealer();
    process.exit(report.reRunPassed === false ? 1 : 0);
  } catch (err) {
    console.error('\n[main] Fatal error:', (err as Error).message);
    process.exit(1);
  }
}

main();
