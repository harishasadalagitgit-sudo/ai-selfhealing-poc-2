import { chromium } from '@playwright/test';

const BASE_URL = process.env.APP_URL ?? 'http://localhost:3000';
const LOGIN_ENDPOINT = `${BASE_URL}/api/auth/login`;
const ADMIN_USER = { username: 'admin', password: 'password123' };

/** Maps a spec filename to its live URL. */
export function inferPageUrl(specFile: string): string | null {
  const file = specFile.toLowerCase();
  if (file.includes('login')) return `${BASE_URL}/login.html`;
  if (file.includes('dashboard')) return `${BASE_URL}/dashboard.html`;
  if (file.includes('rooms')) return `${BASE_URL}/rooms.html`;
  if (file.includes('booking')) return `${BASE_URL}/booking.html`;
  return null;
}

/**
 * Navigates to `url` in a headless browser, authenticates if required,
 * and returns a sanitised HTML snapshot of the page body.
 *
 * Returns null if the server is not reachable or navigation fails.
 */
export async function extractDom(url: string): Promise<string | null> {
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();

    // Authenticate: set the token in localStorage before hitting a protected page
    await page.goto(`${BASE_URL}/login.html`, { waitUntil: 'domcontentloaded', timeout: 8000 });

    const tokenRes = await page.request.post(LOGIN_ENDPOINT, {
      data: ADMIN_USER,
      headers: { 'Content-Type': 'application/json' },
    });

    if (tokenRes.ok()) {
      const { token, username } = (await tokenRes.json()) as { token: string; username: string };
      await page.evaluate(
        ({ t, u }) => {
          localStorage.setItem('token', t);
          localStorage.setItem('username', u);
        },
        { t: token, u: username },
      );
    }

    // Navigate to the target page
    await page.goto(url, { waitUntil: 'networkidle', timeout: 10000 });

    // Give dynamic content (API calls) a moment to resolve
    await page.waitForTimeout(500);

    const bodyHtml: string = await page.evaluate(() => document.body.innerHTML);
    return sanitiseDom(bodyHtml);
  } catch (err) {
    console.warn(`[dom-extractor] Could not extract DOM from ${url}:`, (err as Error).message);
    return null;
  } finally {
    await browser?.close();
  }
}

/**
 * Strips script/style tags, ANSI codes, and excess whitespace.
 * Caps output at 8 000 characters so the Phi-3 prompt stays manageable.
 */
function sanitiseDom(html: string): string {
  const cleaned = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    // Strip ANSI escape codes
    .replace(/\x1b\[[0-9;]*m/g, '')
    // Collapse whitespace
    .replace(/\s{2,}/g, ' ')
    .trim();

  return cleaned.length > 8000 ? cleaned.slice(0, 8000) + '…[truncated]' : cleaned;
}
