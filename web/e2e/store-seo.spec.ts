import { expect, test, type Page } from '@playwright/test';

test('sitemap and robots are served by the storefront and private routes opt out of indexing', async ({ page }) => {
  const sitemap = await page.request.get('/sitemap.xml');
  expect(sitemap.status()).toBe(200);
  expect(sitemap.headers()['content-type']).toContain('application/xml');
  const xml = await sitemap.text();
  expect(xml).toContain('/producto/remera-lisa</loc>');
  expect(xml).toContain('/terminos-y-condiciones</loc>');
  expect(xml).not.toContain('/producto/pantalon-recto</loc>');
  expect(xml).not.toContain('/checkout</loc>');
  const robots = await page.request.get('/robots.txt');
  expect(robots.status()).toBe(200);
  expect(await robots.text()).toContain('Disallow: /'); // Loopback preview.

  for (const path of ['/cuenta', '/cuenta/restablecer', '/carrito', '/checkout', '/pedidos', '/arrepentimiento/confirmar/registro']) {
    const response = await page.request.get(path, { maxRedirects: 0 });
    expect(response.headers()['x-robots-tag'], path).toBe('noindex');
    expect(response.headers()['cache-control'], path).toBe('private, no-store');
  }

  await page.goto('/tienda');
  await expect(page.locator('meta[name="robots"][content="noindex"]')).toHaveCount(0);
  await page.getByRole('banner').getByRole('link', { name: 'Mi cuenta' }).click();
  await expect(page.locator('meta[name="robots"][content="noindex"]')).toHaveCount(1);
  await page.getByRole('banner').getByRole('link', { name: 'Tienda', exact: true }).click();
  await expect(page.locator('meta[name="robots"][content="noindex"]')).toHaveCount(0);

  const missing = await page.goto('/producto/no-existe');
  expect(missing?.status()).toBe(404);
  await expect(page.locator('meta[name="robots"][content="noindex"]')).toHaveCount(1);
  await page.getByRole('banner').getByRole('link', { name: 'Tienda', exact: true }).click();
  await expect(page.locator('meta[name="robots"][content="noindex"]')).toHaveCount(0);
});

const measurementId = 'G-TEST123456';

async function analytics(page: Page) {
  const requests: string[] = [];
  await page.route('**/api/v1/store-info', async (route) => {
    const response = await route.fetch();
    const { data } = await response.json();
    await route.fulfill({ response, json: { data: { ...data, google_analytics_id: measurementId } } });
  });
  await page.route('https://www.googletagmanager.com/**', (route) => {
    requests.push(route.request().url());
    return route.fulfill({ contentType: 'application/javascript', body: '' });
  });
  const events = () => page.evaluate(() => {
    const browser = window as Window & { dataLayer?: IArguments[] };
    return (browser.dataLayer ?? []).map(entry => Array.from(entry)).filter(entry => entry[1] === 'page_view');
  });
  return { requests, events };
}

test('analytics waits for permission, reports public page paths once and can be disabled', async ({ page }) => {
  const ga = await analytics(page);
  await page.goto('/?debug=excluded-value#ignored');
  const consent = page.getByRole('complementary', { name: 'Cookies de medición' });
  await expect(consent).toBeVisible();
  expect(ga.requests).toHaveLength(0);
  await consent.getByRole('button', { name: 'Aceptar', exact: true }).click();
  await expect.poll(ga.events).toHaveLength(1);
  await expect.poll(() => ga.requests.length).toBe(1);
  const origin = new URL(page.url()).origin;
  expect(await ga.events()).toMatchObject([['event', 'page_view', { page_location: origin + '/' }]]);
  expect(JSON.stringify(await ga.events())).not.toContain('excluded-value');

  const header = page.getByRole('banner');
  await header.getByRole('link', { name: 'Tienda', exact: true }).click();
  await expect.poll(ga.events).toHaveLength(2);
  expect(await ga.events()).toMatchObject([
    ['event', 'page_view', { page_location: origin + '/' }],
    ['event', 'page_view', { page_location: origin + '/tienda' }],
  ]);
  await header.getByRole('link', { name: 'Mi cuenta' }).click();
  await expect(page).toHaveURL(/\/cuenta$/);
  expect(await ga.events()).toHaveLength(2);
  expect(await page.evaluate(id => Reflect.get(window, 'ga-disable-' + id), measurementId)).toBe(true);

  await header.getByRole('link', { name: 'Tienda', exact: true }).click();
  await expect.poll(ga.events).toHaveLength(3);
  const footer = page.getByRole('contentinfo');
  const preferences = footer.getByRole('button', { name: 'Preferencias de cookies' });
  const privacy = footer.getByRole('link', { name: 'Política de privacidad' });
  for (const property of ['color', 'font-size', 'font-weight', 'min-block-size', 'text-decoration-line']) {
    const expected = await privacy.evaluate((link, property) => getComputedStyle(link).getPropertyValue(property), property);
    await expect(preferences).toHaveCSS(property, expected);
  }
  await preferences.click();
  await consent.getByRole('button', { name: 'Rechazar', exact: true }).click();
  await header.getByRole('link', { name: 'Inicio', exact: true }).click();
  await expect(page).toHaveURL(origin + '/');
  expect(await ga.events()).toHaveLength(3);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Preferencias de cookies' })).toBeVisible();
  await expect(consent).toHaveCount(0);
  expect(ga.requests).toHaveLength(1);
});
