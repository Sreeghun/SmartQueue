import { expect, test } from '@playwright/test';

test('keyboard users can skip to the queue workspace', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Staff workspace' })).toBeVisible();

  await page.keyboard.press('Tab');
  const skipLink = page.getByRole('link', { name: 'Skip to main content' });
  await expect(skipLink).toBeFocused();
  await expect(skipLink).toBeInViewport();
  await page.keyboard.press('Enter');

  await expect(page.getByRole('main')).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Live queue' })).toBeVisible();
});

test('queue search and unauthorized mock state are reachable', async ({ page }) => {
  await page.goto('/');
  const queue = page.getByRole('table', { name: 'Synthetic queue tokens' });
  await expect(queue.getByRole('rowheader', { name: 'A038' })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Find token' }).fill('A039');
  const waitingToken = queue.getByRole('row').filter({ hasText: 'A039' });
  await expect(waitingToken).toContainText('5–10 min');
  await expect(queue.getByRole('rowheader', { name: 'A038' })).toHaveCount(0);

  await page.getByRole('combobox', { name: 'Mock state' }).selectOption('unauthorized');
  await expect(page.getByRole('status')).toContainText('access to this queue');
  await expect(queue).toHaveCount(0);
});

test.describe('narrow viewport with reduced motion', () => {
  test.use({ viewport: { width: 375, height: 812 }, reducedMotion: 'reduce' });

  test('theme controls remain usable and the page fits the viewport', async ({ page }) => {
    await page.goto('/');
    const themeButton = page.getByRole('button', { name: 'Light mode' });
    await expect(themeButton).toBeInViewport();
    await expect(themeButton).toHaveCSS('color-scheme', 'dark');
    await themeButton.click();
    const switchedButton = page.getByRole('button', { name: 'Dark mode' });
    await expect(switchedButton).toHaveCSS('color-scheme', 'light');

    const layout = await switchedButton.evaluate((button) => ({
      overflows: document.documentElement.scrollWidth > window.innerWidth,
      duration: getComputedStyle(button).transitionDuration,
    }));
    expect(layout.overflows).toBe(false);
    const durationMs = Number.parseFloat(layout.duration)
      * (layout.duration.endsWith('ms') ? 1 : 1000);
    expect(durationMs).toBeLessThanOrEqual(0.02);
  });
});
