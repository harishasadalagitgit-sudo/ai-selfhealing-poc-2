import { Page } from '@playwright/test';

/**
 * Logs in via the REST API and injects the token into localStorage so subsequent
 * page navigations arrive already authenticated — faster than going through the UI.
 */
export async function loginViaApi(
  page: Page,
  username = 'admin',
  password = 'password123',
): Promise<string> {
  const response = await page.request.post('/api/auth/login', {
    data: { username, password },
  });
  const { token } = (await response.json()) as { token: string };

  // Must be on the origin before we can write localStorage
  await page.goto('/login.html');
  await page.evaluate(
    ({ t, u }) => {
      localStorage.setItem('token', t);
      localStorage.setItem('username', u);
    },
    { t: token, u: username },
  );
  return token;
}
