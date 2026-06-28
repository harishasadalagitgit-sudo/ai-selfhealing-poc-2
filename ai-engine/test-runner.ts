import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const RESULTS_PATH = path.resolve('artifacts/failures/test-results.json');

export interface RawRunOutput {
  exitCode: number;
  stdout: string;
  stderr: string;
  resultsPath: string;
}

/**
 * Runs the full Playwright test suite and returns the exit code plus raw I/O.
 * The JSON reporter always writes to RESULTS_PATH via playwright.config.ts.
 */
export function runPlaywrightTests(grepPattern?: string): RawRunOutput {
  const args = ['playwright', 'test'];
  if (grepPattern) args.push('--grep', grepPattern);

  console.log(`[test-runner] Running: npx ${args.join(' ')}`);

  const result = spawnSync('npx', args, {
    encoding: 'utf-8',
    cwd: process.cwd(),
    env: { ...process.env, FORCE_COLOR: '0' }, // disable colour for clean parsing
    timeout: 150000, // 2.5 minutes max — suite globalTimeout is 2 min + buffer
  });

  const exitCode = result.status ?? 1;
  console.log(`[test-runner] Exit code: ${exitCode}`);

  return {
    exitCode,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    resultsPath: RESULTS_PATH,
  };
}

/**
 * Returns true if the JSON results file from the last run exists.
 */
export function resultsExist(): boolean {
  return fs.existsSync(RESULTS_PATH);
}

/**
 * Reads and parses the Playwright JSON results file.
 * Returns null if the file does not exist or cannot be parsed.
 */
export function readResultsJson(): Record<string, unknown> | null {
  if (!fs.existsSync(RESULTS_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(RESULTS_PATH, 'utf-8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}
