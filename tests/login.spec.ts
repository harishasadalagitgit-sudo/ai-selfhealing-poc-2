import { test, expect } from '@playwright/test';

test.describe('Login Page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login.html');
  });

  test('should display all login form elements', async ({ page }) => {
    await expect(page.locator('#username')).toBeVisible();
    await expect(page.locator('#password')).toBeVisible();
    await expect(page.locator('#login-button')).toBeVisible();
    await expect(page.locator('#login-button')).toHaveText('Login');
  });

  test('should show page title and navbar', async ({ page }) => {
    await expect(page).toHaveTitle('Mi Space Login');
    await expect(page.locator('.navbar')).toContainText('Mi Space Premium PG');
  });

  test('should login successfully with valid credentials', async ({ page }) => {
    await page.locator('#username').fill('admin');
    await page.locator('#password').fill('password123');
    await page.locator('#login-button').click();

    await expect(page).toHaveURL(/dashboard\.html/);
  });

  test('should login successfully as testuser', async ({ page }) => {
    await page.locator('#username').fill('testuser');
    await page.locator('#password').fill('test123');
    await page.locator('#login-button').click();

    await expect(page).toHaveURL(/dashboard\.html/);
  });

  test('should show error for invalid password', async ({ page }) => {
    await page.locator('#username').fill('admin');
    await page.locator('#password').fill('wrongpassword');
    await page.locator('#login-button').click();

    const errorMsg = page.locator('#error-msg');
    await expect(errorMsg).toBeVisible();
    await expect(errorMsg).toContainText('Invalid credentials');
  });

  test('should show error for unknown username', async ({ page }) => {
    await page.locator('#username').fill('nobody');
    await page.locator('#password').fill('password123');
    await page.locator('#login-button').click();

    const errorMsg = page.locator('#error-msg');
    await expect(errorMsg).toBeVisible();
  });

  test('should show validation error when fields are empty', async ({ page }) => {
    await page.locator('#login-button').click();

    const errorMsg = page.locator('#error-msg');
    await expect(errorMsg).toBeVisible();
    await expect(errorMsg).toContainText('Please enter username and password');
  });

  test('should show error when only username is filled', async ({ page }) => {
    await page.locator('#username').fill('admin');
    await page.locator('#login-button').click();

    await expect(page.locator('#error-msg')).toBeVisible();
  });
});
