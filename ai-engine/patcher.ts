import * as fs from 'fs';
import * as path from 'path';
import type { Patch } from './types';

const PATCHES_DIR = path.resolve('artifacts/patches');

// ── File path resolution ──────────────────────────────────────────────────────

/**
 * Resolves the patch testFile (e.g. "login.spec.ts") to an absolute path.
 * Tries tests/login.spec.ts first, then the value as-is.
 */
function resolveTestFile(testFile: string): string {
  const candidates = [
    path.resolve('tests', testFile),
    path.resolve(testFile),
    path.resolve('tests', path.basename(testFile)),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`Cannot locate test file: ${testFile}. Tried:\n${candidates.join('\n')}`);
}

// ── Backup ────────────────────────────────────────────────────────────────────

function backupFile(filePath: string): string {
  const backupPath = `${filePath}.bak`;
  fs.copyFileSync(filePath, backupPath);
  console.log(`[patcher] Backup created → ${backupPath}`);
  return backupPath;
}

// ── Patch application ─────────────────────────────────────────────────────────

/**
 * Replaces all occurrences of the original locator string with the suggested
 * locator in the test file. Handles both single and double quote styles.
 *
 * Returns the number of replacements made.
 */
function applyLocatorReplacement(
  content: string,
  original: string,
  suggested: string,
): { patched: string; count: number } {
  let count = 0;

  // Escape for use inside a string literal — not a regex pattern
  const escapeStringChars = (s: string) => s.replace(/[\\]/g, '\\\\');
  const orig = escapeStringChars(original);
  const sugg = escapeStringChars(suggested);

  // Replace inside single-quoted locator calls
  const singleRe = new RegExp(`'${orig.replace(/[.*+?^${}()|[\]]/g, '\\$&')}'`, 'g');
  const afterSingle = content.replace(singleRe, () => { count++; return `'${sugg}'`; });

  // Replace inside double-quoted locator calls
  const doubleRe = new RegExp(`"${orig.replace(/[.*+?^${}()|[\]]/g, '\\$&')}"`, 'g');
  const afterDouble = afterSingle.replace(doubleRe, () => { count++; return `"${sugg}"`; });

  return { patched: afterDouble, count };
}

// ── Public API ────────────────────────────────────────────────────────────────

export interface PatchResult {
  success: boolean;
  filePath: string;
  backupPath: string;
  replacements: number;
  error?: string;
}

/**
 * Applies a validated patch to the test file.
 * Always creates a backup (.bak) before modifying.
 */
export function applyPatch(patch: Patch): PatchResult {
  let filePath = '';
  let backupPath = '';

  try {
    filePath = resolveTestFile(patch.testFile);
    backupPath = backupFile(filePath);

    const original = fs.readFileSync(filePath, 'utf-8');
    const { patched, count } = applyLocatorReplacement(
      original,
      patch.originalLocator,
      patch.suggestedLocator,
    );

    if (count === 0) {
      return {
        success: false,
        filePath,
        backupPath,
        replacements: 0,
        error: `Locator "${patch.originalLocator}" not found in ${filePath}`,
      };
    }

    fs.writeFileSync(filePath, patched, 'utf-8');
    console.log(`[patcher] Applied ${count} replacement(s) in ${filePath}`);

    savePatchRecord(patch, filePath, count);

    return { success: true, filePath, backupPath, replacements: count };
  } catch (err) {
    return {
      success: false,
      filePath,
      backupPath,
      replacements: 0,
      error: (err as Error).message,
    };
  }
}

/** Restores a file from its .bak backup (used if re-run fails after patching). */
export function rollbackPatch(filePath: string): void {
  const backupPath = `${filePath}.bak`;
  if (fs.existsSync(backupPath)) {
    fs.copyFileSync(backupPath, filePath);
    fs.unlinkSync(backupPath);
    console.log(`[patcher] Rolled back ${filePath} from backup`);
  } else {
    console.warn(`[patcher] No backup found for ${filePath}`);
  }
}

function savePatchRecord(patch: Patch, resolvedPath: string, count: number): void {
  fs.mkdirSync(PATCHES_DIR, { recursive: true });
  const record = { ...patch, resolvedPath, replacements: count, appliedAt: new Date().toISOString() };
  const outPath = path.join(PATCHES_DIR, `patch-${Date.now()}-${patch.strategy}.json`);
  fs.writeFileSync(outPath, JSON.stringify(record, null, 2), 'utf-8');
  console.log(`[patcher] Patch record saved → ${outPath}`);
}
