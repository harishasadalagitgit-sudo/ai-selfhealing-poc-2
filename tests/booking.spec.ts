import { test, expect } from '@playwright/test';
import { loginViaApi } from './helpers/auth';

test.describe('Booking Page', () => {
  test.beforeEach(async ({ page }) => {
    await loginViaApi(page);
    await page.goto('/booking.html');
  });

  test('should display booking form elements', async ({ page }) => {
    await expect(page.locator('#guest-name')).toBeVisible();
    await expect(page.locator('#room-select')).toBeVisible();
    await expect(page.locator('#check-in')).toBeVisible();
    await expect(page.locator('#check-out')).toBeVisible();
    await expect(page.locator('#booking-submit')).toBeVisible();
  });

  test('should populate room dropdown from API', async ({ page }) => {
    const select = page.locator('#room-select');
    // 1 placeholder + 5 available rooms (Room 202 is occupied/unavailable)
    await expect(select.locator('option')).toHaveCount(6);
  });

  test('should pre-select room when roomId is in query string', async ({ page }) => {
    await page.goto('/booking.html?roomId=1');
    await expect(page.locator('#room-select')).toHaveValue('1');
  });

  test('should show validation error when form is submitted empty', async ({ page }) => {
    await page.locator('#booking-submit').click();
    const errorEl = page.locator('#booking-error');
    await expect(errorEl).toBeVisible();
    await expect(errorEl).toContainText('All fields are required');
  });

  test('should create a booking successfully', async ({ page }) => {
    await page.locator('#guest-name').fill('John Doe');
    await page.locator('#room-select').selectOption('1');
    await page.locator('#check-in').fill('2026-08-01');
    await page.locator('#check-out').fill('2026-08-05');
    await page.locator('#booking-submit').click();

    const successMsg = page.locator('#success-msg');
    await expect(successMsg).toBeVisible();
    await expect(successMsg).toContainText('Booking confirmed!');
  });

  test('should clear form fields after successful booking', async ({ page }) => {
    await page.locator('#guest-name').fill('Jane Smith');
    await page.locator('#room-select').selectOption('2');
    await page.locator('#check-in').fill('2026-09-01');
    await page.locator('#check-out').fill('2026-09-03');
    await page.locator('#booking-submit').click();

    await expect(page.locator('#success-msg')).toBeVisible();
    await expect(page.locator('#guest-name')).toHaveValue('');
  });

  test('should display created booking in My Bookings list', async ({ page }) => {
    await page.locator('#guest-name').fill('Alice Brown');
    await page.locator('#room-select').selectOption('3');
    await page.locator('#check-in').fill('2026-10-10');
    await page.locator('#check-out').fill('2026-10-15');
    await page.locator('#booking-submit').click();

    await expect(page.locator('#success-msg')).toBeVisible();

    // Assert the booking list contains Alice Brown (server may reuse state between runs)
    await expect(page.locator('#bookings-list')).toContainText('Alice Brown');
  });

  test('should cancel a booking', async ({ page }) => {
    // Create a booking first
    await page.locator('#guest-name').fill('Bob Cancel');
    await page.locator('#room-select').selectOption('5');
    await page.locator('#check-in').fill('2026-11-01');
    await page.locator('#check-out').fill('2026-11-03');
    await page.locator('#booking-submit').click();
    await expect(page.locator('#success-msg')).toBeVisible();

    // Cancel the first confirmed booking
    const cancelBtn = page.locator('.cancel-booking-btn').first();
    await expect(cancelBtn).toBeVisible();
    await cancelBtn.click();

    // Status should change to cancelled
    const firstStatus = page.locator('.booking-status').first();
    await expect(firstStatus).toContainText('cancelled');
  });

  test('should show My Bookings section heading', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'My Bookings' })).toBeVisible();
  });

  test('should navigate back to dashboard', async ({ page }) => {
    await page.locator('#back-btn').click();
    await expect(page).toHaveURL(/dashboard\.html/);
  });

  test('should redirect unauthenticated users to login', async ({ page }) => {
    await page.evaluate(() => localStorage.clear());
    await page.goto('/booking.html');
    await expect(page).toHaveURL(/login\.html/);
  });
});
