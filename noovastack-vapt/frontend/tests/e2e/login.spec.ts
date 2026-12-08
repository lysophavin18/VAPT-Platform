import { expect, test } from '@playwright/test';

test('login page has accessible primary controls', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: /NoovaStack VAPT Platform/i })).toBeVisible();
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.locator('input[name="password"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign In' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Session help' })).toHaveCount(0);
});

test('desktop radar loops and can be paused and resumed', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The radar is desktop-only.');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/login');
  const sweep = page.locator('[class*="sweep"]');
  await expect(sweep).toHaveCSS('animation-iteration-count', 'infinite');
  await page.getByRole('button', { name: 'Pause radar animation' }).click();
  await expect(sweep).toHaveCSS('animation-play-state', 'paused');
  await page.getByRole('button', { name: 'Resume radar animation' }).click();
  await expect(sweep).toHaveCSS('animation-play-state', 'running');
});

test('login preserves validation and password visibility with reduced motion', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/login');
  const form = page.getByRole('region', { name: /Sign in to NoovaStack/i });
  await expect(form.getByRole('button', { name: 'Sign In' })).toBeVisible();
  const showcase = page.getByRole('region', { name: 'About NoovaStack' });
  if (isMobile) {
    await expect(showcase).toBeHidden();
  } else {
    await expect(showcase).toBeVisible();
    await expect(showcase.locator('[class*="sweep"]')).toHaveCSS('animation-name', 'none');
  }
  await form.getByRole('button', { name: 'Sign In' }).click();
  await expect(form.getByText('Enter a valid email address')).toBeVisible();
  const password = form.getByLabel('Password', { exact: true });
  await password.fill('TestPassword123');
  await form.getByRole('button', { name: 'Show password' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await form.getByRole('button', { name: 'Hide password' }).click();
  await expect(password).toHaveAttribute('type', 'password');
});
