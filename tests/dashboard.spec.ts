import { test, expect } from '@playwright/test';
import { loginViaApi } from './helpers/auth';

test.describe('Dashboard Page', () => {
  test.beforeEach(async ({ page }) => {
    await loginViaApi(page);
    await page.goto('/dashboard.html');
  });

  test('should show personalised welcome message', async ({ page }) => {
    const welcomeMsg = page.locator('#welcome-msg');
    await expect(welcomeMsg).toBeVisible();
    await expect(welcomeMsg).toContainText('Welcome, admin');
  });

  test('should display all four stat cards', async ({ page }) => {
    await expect(page.locator('#total-rooms')).toBeVisible();
    await expect(page.locator('#occupied-rooms')).toBeVisible();
    await expect(page.locator('#vacant-rooms')).toBeVisible();
    await expect(page.locator('#my-bookings')).toBeVisible();
  });

  test('should load real room stats from API', async ({ page }) => {
    // API returns 6 rooms (5 available, 1 occupied)
    await expect(page.locator('#total-rooms')).toContainText('6 Rooms');
    await expect(page.locator('#vacant-rooms')).toContainText('5 Vacant');
    await expect(page.locator('#occupied-rooms')).toContainText('1 Occupied');
  });

  test('should display navigation buttons', async ({ page }) => {
    await expect(page.locator('#manage-rooms-btn')).toBeVisible();
    await expect(page.locator('#booking-btn')).toBeVisible();
  });

  test('should navigate to rooms page when Manage Rooms is clicked', async ({ page }) => {
    await page.locator('#manage-rooms-btn').click();
    await expect(page).toHaveURL(/rooms\.html/);
  });

  test('should navigate to booking page when New Booking is clicked', async ({ page }) => {
    await page.locator('#booking-btn').click();
    await expect(page).toHaveURL(/booking\.html/);
  });

  test('should log out and redirect to login page', async ({ page }) => {
    await page.locator('#logout-btn').click();
    await expect(page).toHaveURL(/login\.html/);
  });

  test('should redirect unauthenticated users to login', async ({ page }) => {
    await page.evaluate(() => localStorage.clear());
    await page.goto('/dashboard.html');
    await expect(page).toHaveURL(/login\.html/);
  });
});
