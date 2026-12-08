import { expect, test } from '@playwright/test';

test('asset graph exposes zoom, relationship navigation, and search', async ({ page }) => {
  const user = { id: 'u1', username: 'analyst', role: 'analyst', email: 'analyst@example.com' };
  await page.addInitScript((profile) => {
    sessionStorage.setItem('noovastack.token', 'graph-test-token');
    sessionStorage.setItem('noovastack.user', JSON.stringify(profile));
  }, user);
  await page.route('**/api/auth/me', route => route.fulfill({ json: user }));
  await page.route('**/api/projects', route => route.fulfill({ json: [{ id: 'p1', name: 'Portal' }] }));
  await page.route('**/api/projects/p1/asset-graph', route => route.fulfill({ json: {
    nodes: [
      { id: 'root', label: 'example.com', type: 'domain', scope_status: 'in_scope' },
      { id: 'child', label: 'portal.example.com', type: 'subdomain' },
    ],
    edges: [{ source: 'root', target: 'child', relationship: 'HAS_SUBDOMAIN' }],
  } }));
  await page.goto('/assets/graph');
  await expect(page.getByLabel('Asset topology')).toBeVisible();
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(page.getByText('120%', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Fit graph' }).click();
  await page.getByRole('button', { name: 'Edge labels' }).click();
  await expect(page.getByRole('button', { name: 'Edge labels' })).toHaveAttribute('aria-pressed', 'false');
  const inspector = page.getByRole('complementary', { name: 'Graph inspector' });
  await inspector.getByLabel('Inspect asset').selectOption('root');
  await expect(inspector.getByText('Relationships (1)')).toBeVisible();
  await inspector.getByRole('button', { name: /portal\.example\.com/ }).click();
  await expect(inspector.getByRole('link', { name: 'Open asset' })).toHaveAttribute('href', '/assets/child');
  await page.getByLabel('Search graph assets').fill('no matching host');
  await expect(page.getByText('No matching graph nodes')).toBeVisible();
});
