import { test, expect } from '@playwright/test';
import { loginViaApi } from './helpers/auth';

test.describe('Rooms Page', () => {
  test.beforeEach(async ({ page }) => {
    await loginViaApi(page);
    await page.goto('/rooms.html');
  });

  test('should display the rooms page with heading', async ({ page }) => {
    await expect(page.locator('h1')).toContainText('Rooms');
    await expect(page.locator('.navbar')).toContainText('Room Management');
  });

  test('should render rooms table with correct headers', async ({ page }) => {
    const table = page.locator('#rooms-table');
    await expect(table).toBeVisible();
    await expect(table.locator('th').nth(0)).toContainText('Room');
    await expect(table.locator('th').nth(1)).toContainText('Type');
    await expect(table.locator('th').nth(2)).toContainText('Price');
    await expect(table.locator('th').nth(4)).toContainText('Status');
  });

  test('should load all 6 rooms from API', async ({ page }) => {
    const rows = page.locator('#rooms-body .room-row');
    await expect(rows).toHaveCount(6);
  });

  test('should show correct room names', async ({ page }) => {
    const firstRoomName = page.locator('#rooms-body .room-row').first().locator('td').first();
    await expect(firstRoomName).toContainText('Room 101');
  });

  test('should filter rooms by Single type', async ({ page }) => {
    await page.locator('#type-filter').selectOption('Single');
    const rows = page.locator('#rooms-body .room-row');
    await expect(rows).toHaveCount(2);
    const types = page.locator('.room-type');
    await expect(types.first()).toContainText('Single');
  });

  test('should filter rooms by Suite type', async ({ page }) => {
    await page.locator('#type-filter').selectOption('Suite');
    const rows = page.locator('#rooms-body .room-row');
    await expect(rows).toHaveCount(2);
  });

  test('should show Available/Occupied status correctly', async ({ page }) => {
    // Room 4 (id=4) is the only Occupied room
    await expect(page.locator('#status-4')).toContainText('Occupied');
    await expect(page.locator('#status-1')).toContainText('Available');
  });

  test('should disable Book button for occupied rooms', async ({ page }) => {
    // Room 4 is occupied — its Book button should be disabled
    const occupiedRow = page.locator('.room-row[data-room-id="4"]');
    const bookBtn = occupiedRow.locator('.book-room-btn');
    await expect(bookBtn).toBeDisabled();
  });

  test('should navigate to booking page when Book is clicked', async ({ page }) => {
    const availableRow = page.locator('.room-row[data-room-id="1"]');
    await availableRow.locator('.book-room-btn').click();
    await expect(page).toHaveURL(/booking\.html\?roomId=1/);
  });

  test('should display Add Room button', async ({ page }) => {
    await expect(page.locator('#add-room-btn')).toBeVisible();
    await expect(page.locator('#add-room-btn')).toHaveText('Add Room');
  });

  test('should navigate back to dashboard', async ({ page }) => {
    await page.locator('#back-btn').click();
    await expect(page).toHaveURL(/dashboard\.html/);
  });

  test('should redirect unauthenticated users to login', async ({ page }) => {
    await page.evaluate(() => localStorage.clear());
    await page.goto('/rooms.html');
    await expect(page).toHaveURL(/login\.html/);
  });
});
