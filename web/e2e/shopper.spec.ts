import { expect, test, type Page, type Request } from '@playwright/test';
import { fixtureCatalog } from './fixtures/store-products';
import type { Order, Quote } from '../projects/store/src/app/features/orders/data-access/order.models';

async function captureJson<T>(page: Page, url: string) {
  let result: { status: number; data: T; request: Request } | undefined;
  await page.route(url, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    result = { status: response.status(), data: body.data, request: route.request() };
    await route.fulfill({ response, json: body });
  }, { times: 1 });
  return async () => {
    await expect.poll(() => result).toBeDefined();
    return result!;
  };
}

async function openProduct(page: Page, slug: string) {
  const hydrated = page.waitForResponse(
    (response) => response.url().endsWith('/api/v1/cart') && response.request().method() === 'GET',
    { timeout: 20_000 },
  );
  await page.goto(`/producto/${slug}`);
  expect((await hydrated).status()).toBe(200);
}

async function addToCart(page: Page, slug: string) {
  await openProduct(page, slug);
  const added = page.waitForResponse(
    (response) =>
      response.url().includes('/api/v1/cart/items/') &&
      response.request().method() === 'POST',
    { timeout: 20_000 },
  );
  await page.getByRole('button', { name: /agregar al carrito/i }).click();
  expect((await added).status()).toBe(200);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Seguir comprando' }).click();
}

async function signInBuyer(page: Page, scenario: string) {
  await page.goto('/cuenta');
  await page.getByLabel('Correo electrónico').fill(`buyer-${scenario}@camba.test`);
  await page.getByLabel('Contraseña', { exact: true }).fill('Camba-test-only-2026');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible();
}

test('a guest can register from a product and a verified buyer returns to place an order', async ({ page }, info) => {
  // Simulate previously available configuration so the actual 503 tests recovery on the same order.
  await page.route('**/api/v1/store-info', route =>
    route.fulfill({ json: { data: { checkout_pro_available: true } } }),
  );
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/producto/remera-lisa');
  await page.getByRole('button', { name: 'Agregar al carrito' }).click();
  await expect(page).toHaveURL(/\/cuenta\?volver=producto&producto=remera-lisa$/);
  await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeVisible();
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await page.getByLabel('Nombre completo').fill('Persona de Prueba');
  await page.getByLabel('Correo electrónico').fill(`checkout-${Date.now()}@camba.test`);
  await page.getByLabel('Contraseña', { exact: true }).fill('Camba-test-only-2026');
  await page.getByLabel('Confirmá la contraseña').fill('Camba-test-only-2026');
  await page.getByRole('button', { name: 'Registrarme' }).click();
  await expect(page.getByRole('status')).toContainText('Solicitud recibida.');
  await expect(page).toHaveURL(/\/cuenta\?volver=producto&producto=remera-lisa$/);
  await page.getByLabel('Correo electrónico').fill('buyer-product-checkout@camba.test');
  await page.getByLabel('Contraseña', { exact: true }).fill('Camba-test-only-2026');
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await expect(page).toHaveURL(/\/producto\/remera-lisa$/, { timeout: 15_000 });
  await addToCart(page, 'remera-lisa');
  await page.goto('/carrito');
  await expect(page.getByRole('spinbutton', { name: 'Cantidad de Remera lisa' })).toHaveValue('1');
  await page.getByRole('spinbutton', { name: 'Cantidad de Remera lisa' }).fill('2');
  await page.getByRole('button', { name: 'Actualizar' }).click();
  await expect(page.getByRole('status', { name: 'Carrito actualizado' })).toBeVisible();
  await page.getByRole('link', { name: 'Continuar la compra' }).click();
  await expect(page.getByRole('heading', { name: 'Resumen de la compra' })).toBeVisible();
  await page.getByLabel('Nombre completo').fill('Persona de Prueba');
  await page.getByLabel('Correo electrónico').fill('invitada@camba.test');
  await page.getByRole('radio', { name: /Retiro/ }).check();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.screenshot({ path: info.outputPath('checkout-320.png'), fullPage: true });
  let firstKey: string | undefined;
  let firstReference: string | undefined;
  await page.route('**/api/v1/orders', async (route) => {
    if (route.request().method() !== 'POST' || firstKey) return route.continue();
    firstKey = route.request().headers()['idempotency-key'];
    const committed = await route.fetch();
    expect(committed.ok()).toBeTruthy();
    firstReference = (await committed.json()).data.reference;
    await route.abort();
  });
  await page.getByRole('button', { name: 'Confirmar pedido' }).click();
  await expect(page.getByRole('alert')).toContainText('No pudimos comprobar si el pedido se creó');
  const placed = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/v1/orders') && response.request().method() === 'POST',
  ).then(async response => ({
    ok: response.ok(),
    request: response.request(),
    data: (await response.json()).data,
  }));
  await page.getByRole('button', { name: 'Reintentar el mismo pedido' }).click();
  const response = await placed;
  expect(response.ok).toBeTruthy();
  expect(response.request.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
  expect(response.request.headers()['idempotency-key']).toBe(firstKey);
  expect(response.data.reference).toBe(firstReference);
  expect(response.request.postDataJSON()).toMatchObject({
    items: [{ quantity: 2 }],
    shipping_method: 'pickup',
  });
  await expect(page.getByRole('heading', { name: 'Tu pedido' })).toBeVisible();
  await expect(page.getByText('Pendiente de pago', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pagar con Mercado Pago' })).toBeEnabled();

  const attempt = async () => {
    const requested = page.waitForResponse(
      (response) => response.url().endsWith('/payments') && response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Pagar con Mercado Pago|Reintentar apertura/ }).click();
    const response = await requested;
    expect(response.status()).toBe(503); // Provider credentials are disabled in the isolated fixture.
    await expect(page.getByRole('alert')).toContainText('Podés volver a solicitar el enlace');
    return response.request().headers()['idempotency-key'];
  };
  const paymentKey = await attempt();
  expect(paymentKey).toMatch(/^[0-9a-f-]{36}$/);
  expect(await attempt()).toBe(paymentKey);

  const orderPath = new URL(page.url()).pathname;
  const refresh = page.waitForRequest(
    (request) => request.url().endsWith('/payments/refresh') && request.method() === 'POST',
  );
  await page.goto(orderPath + '?status=approved&payment_id=1000');
  expect((await refresh).postData()).toBeNull();
  await expect(page.getByText('Confirmación pendiente', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(orderPath + '$'));
  await page.getByRole('link', { name: 'Ver compras' }).click();
  await expect(page.getByRole('link', { name: /Ver pedido/ })).toBeVisible();
});

test('opening the cart without a session offers access and returns a buyer to the cart', async ({ page }) => {
  await page.goto('/cuenta');
  await expect(page.getByRole('button', { name: 'Ingresar' })).toBeVisible();
  await page.locator('header a[href="/carrito"]').click();
  await expect(page).toHaveURL(/\/cuenta\?volver=carrito$/);
  await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeVisible();
  await page.goto('/carrito');
  await expect(page).toHaveURL(/\/cuenta\?volver=carrito$/);
  await expect(page.getByRole('button', { name: 'Crear cuenta' })).toBeVisible();
  await page.getByLabel('Correo electrónico').fill('buyer-cart@camba.test');
  await page.getByLabel('Contraseña', { exact: true }).fill('Camba-test-only-2026');
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await expect(page).toHaveURL(/\/carrito$/, { timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'Tu carrito', exact: true })).toBeVisible();
});

test('two tabs each add a unit of the same product without losing an increment', async ({
  context,
  page,
}) => {
  await signInBuyer(page, 'tabs');
  await addToCart(page, 'remera-lisa');
  const other = await context.newPage();
  await openProduct(other, 'remera-lisa');

  let writes = 0;
  let release!: () => void;
  const together = new Promise<void>((resolve) => {
    release = resolve;
  });
  await context.route('**/api/v1/cart/items/*', async (route) => {
    if (!['POST', 'PUT'].includes(route.request().method())) return route.continue();
    if (++writes === 2) release();
    await together;
    return route.continue();
  });
  try {
    await Promise.all(
      [page, other].map(async (tab) => {
        const saved = tab.waitForResponse(
          (response) =>
            response.url().includes('/api/v1/cart/items/') &&
            ['POST', 'PUT'].includes(response.request().method()),
          { timeout: 20_000 },
        );
        await tab.getByRole('button', { name: /agregar al carrito/i }).click();
        expect((await saved).status()).toBe(200);
        await expect(tab.getByRole('dialog').getByRole('heading', { name: 'Carrito actualizado' })).toBeVisible();
      }),
    );
  } finally {
    release();
    await context.unroute('**/api/v1/cart/items/*');
  }
  expect(writes).toBe(2);
  await page.goto('/carrito');
  await expect(page.getByRole('spinbutton', { name: 'Cantidad de Remera lisa' })).toHaveValue('3', {
    timeout: 15_000,
  });
  await page.getByRole('button', { name: 'Quitar Remera lisa' }).click();
  await expect(page.getByRole('spinbutton', { name: 'Cantidad de Remera lisa' })).toHaveCount(0);
});

test('product detail explains all available units are already in the cart', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await signInBuyer(page, 'stock');
  await addToCart(page, 'remera-lisa');
  await page.goto('/carrito');
  const quantity = page.getByRole('spinbutton', { name: 'Cantidad de Remera lisa' });
  await expect(quantity).toBeVisible();
  const stock = Number(await quantity.getAttribute('max'));
  expect(stock).toBeGreaterThan(1);
  await quantity.fill(String(stock));
  await page.getByRole('button', { name: 'Actualizar' }).click();
  await expect(page.getByRole('status', { name: 'Carrito actualizado' })).toBeVisible();

  await openProduct(page, 'remera-lisa');
  const rejected = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && response.url().includes('/api/v1/cart/items/'),
  );
  await page.getByRole('button', { name: 'Agregar al carrito' }).press('Enter');
  const response = await rejected;
  expect(response.status()).toBe(422);
  expect((await response.json()).errors.quantity).toBeDefined();
  const notice = page.getByRole('status').filter({
    hasText: 'Ya tenés en el carrito todas las unidades disponibles.',
  });
  await expect(notice.getByRole('link', { name: 'Ver carrito' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await notice.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('cart-stock-limit-320.png') });
  await notice.getByRole('link', { name: 'Ver carrito' }).click();
  await expect(quantity).toHaveValue(String(stock));
  await page.getByRole('button', { name: 'Quitar Remera lisa' }).click();
  await expect(quantity).toHaveCount(0);
});

test('a buyer edits profile and saves reminder preferences after signing in', async ({
  page,
}, info) => {
  await signInBuyer(page, 'profile');
  const name = page.getByLabel('Nombre completo');
  await expect(name).toBeVisible();
  const originalName = await name.inputValue();
  await name.fill('Nombre de prueba actualizado');
  await page.getByRole('button', { name: 'Guardar nombre' }).click();
  await expect(page.getByText('Tus datos se guardaron.')).toBeVisible();
  await page.getByRole('button', { name: 'Agregar dirección' }).click();
  await page.getByLabel('Nombre de quien recibe').fill('Persona de Prueba');
  await page.getByRole('combobox', { name: 'Departamento', exact: true }).fill('Montevideo');
  await page.getByRole('option', { name: 'Montevideo', exact: true }).click();
  await page.getByRole('combobox', { name: 'Localidad', exact: true }).fill('Montevideo');
  await page.getByRole('option', { name: 'Montevideo', exact: true }).click();
  await page.getByLabel('Calle').fill('Calle de prueba');
  await page.getByLabel('Número de puerta').fill('10');
  await page.getByRole('button', { name: 'Guardar dirección' }).click();
  await expect(page.getByText('Dirección guardada.')).toBeVisible();
  await page.getByRole('button', { name: 'Editar Calle de prueba 10' }).click();
  await page.getByLabel('Número de puerta').fill('12');
  await page.getByRole('button', { name: 'Guardar dirección' }).click();
  await expect(page.getByText('Calle de prueba 12', { exact: true })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Pagos pendientes' })).toHaveCount(0);
  const reminders = page.getByRole('checkbox', { name: 'Productos que quedaron en el carrito' });
  const wasChecked = await reminders.isChecked();
  const save = page.getByRole('button', { name: 'Guardar preferencias' });
  await reminders.setChecked(!wasChecked);
  await save.click();
  await expect(page.getByText('Preferencias guardadas.')).toBeVisible();
  await page.screenshot({ path: info.outputPath('account-desktop.png'), fullPage: true });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Tu cuenta' })).toBeVisible();
  await expect(name).toHaveValue('Nombre de prueba actualizado');
  await name.fill(originalName);
  await page.getByRole('button', { name: 'Guardar nombre' }).click();
  await expect(page.getByText('Tus datos se guardaron.')).toBeVisible();
  await expect(reminders).toBeVisible();
  expect(await reminders.isChecked()).toBe(!wasChecked);
  await reminders.setChecked(wasChecked);
  await save.click();
  await expect(page.getByText('Preferencias guardadas.')).toBeVisible();
  await page.getByRole('button', { name: 'Eliminar Calle de prueba 12' }).click();
  await page.getByRole('button', { name: 'Eliminar dirección' }).click();
  await expect(page.getByText('Dirección eliminada.')).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(page.getByRole('button', { name: 'Ingresar' })).toBeVisible();
});

test('two buyer tabs persist valid quantities at current server prices', async ({
  baseURL,
  browser,
  context,
  page,
}) => {
  test.slow(); // Multiple isolated browser sessions and real catalog setup.
  const settled = expect.configure({ timeout: 15_000 }); // Requests may queue in the Windows fixture.
  const fixture = await fixtureCatalog(browser, baseURL!);
  const quantity = (tab: Page, name: string) =>
    tab.getByRole('spinbutton', { name: `Cantidad de ${name}`, exact: true });
  const update = async (tab: Page, product: { id: number; name: string }, value: number) => {
    const input = quantity(tab, product.name);
    await input.fill(String(value));
    const saving = tab.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/v1/cart/items/${product.id}`) &&
        response.request().method() === 'PUT',
      { timeout: 20_000 },
    );
    const line = tab.getByRole('listitem').filter({ has: input });
    await line.getByRole('button', { name: 'Actualizar' }).click();
    return saving;
  };
  try {
    const category_id = await fixture.classification('categories', 'remeras');
    const common = await fixture.publish({
      name: 'Prenda E2E común',
      category_id,
      price_cents: 12345,
      stock: 5,
    });
    const separate = await fixture.publish({
      name: 'Prenda E2E secundaria',
      category_id,
      price_cents: 23456,
      stock: 7,
    });

    await signInBuyer(page, 'sync');
    await addToCart(page, common.slug);
    await addToCart(page, separate.slug);
    await page.goto('/carrito');
    await settled(quantity(page, common.name)).toHaveValue('1');
    expect((await update(page, common, 5)).status()).toBe(200);
    await expect(quantity(page, separate.name)).toHaveValue('1');

    const other = await context.newPage();
    await other.goto('/carrito');
    await settled(quantity(other, common.name)).toHaveValue('5');
    await expect(quantity(other, separate.name)).toHaveValue('1');
    const saves = await Promise.all([update(page, common, 4), update(other, separate, 2)]);
    expect(saves.map((response) => response.status())).toEqual([200, 200]);
    expect(saves.map((response) => response.request().postDataJSON())).toEqual([
      { quantity: 4 },
      { quantity: 2 },
    ]);
    await Promise.all([page.reload(), other.reload()]);
    for (const tab of [page, other]) {
      await settled(quantity(tab, common.name)).toHaveValue('4');
      await expect(quantity(tab, separate.name)).toHaveValue('2');
    }

    await fixture.adjust(common.id, { stock: 3, price_cents: 13567 });
    // The tab still displays stock 5, so only the server sees that this edit is invalid.
    const rejected = await update(other, common, 5);
    expect(rejected.status()).toBe(422);
    expect((await rejected.json()).errors.quantity).toBeDefined();
    await expect(other.getByRole('alert')).toBeVisible();
    await other.reload();
    await settled(quantity(other, common.name)).toHaveValue('4');
    await expect(quantity(other, common.name)).toHaveAttribute('max', '3');
    await expect(other.getByText(/UYU\s+542,68/)).toBeVisible();
    await expect(other.getByRole('link', { name: 'Continuar la compra' })).toHaveCount(0);
    expect((await update(other, common, 3)).status()).toBe(200);
    await expect(other.getByRole('link', { name: 'Continuar la compra' })).toBeVisible();
    await page.reload();
    await settled(quantity(page, common.name)).toHaveValue('3');
    await expect(quantity(page, separate.name)).toHaveValue('2');
    await expect(page.getByText(/UYU\s+407,01/)).toBeVisible();
    await page.getByRole('button', { name: `Quitar ${common.name}` }).click();
    await expect(quantity(page, common.name)).toHaveCount(0);
    await page.getByRole('button', { name: `Quitar ${separate.name}` }).click();
    await expect(page.getByRole('heading', { name: 'Tu carrito está vacío' })).toBeVisible();
  } finally {
    await fixture.close();
  }
});

test('a buyer sees the API delivery rate and confirms a persisted delivery order at 320 px', async ({
  page,
}, info) => {
  info.setTimeout(75_000);
  await page.setViewportSize({ width: 320, height: 800 });
  await signInBuyer(page, 'delivery');
  await addToCart(page, 'remera-lisa');
  await page.goto('/carrito');
  const quoting = await captureJson<Quote>(page, '**/api/v1/checkout/quote');
  await page.getByRole('link', { name: 'Continuar la compra' }).click();
  const { status: quoteStatus, data } = await quoting();
  expect(quoteStatus).toBe(200);
  expect(data).toMatchObject({ currency: 'UYU', subtotal_cents: 89000 });
  const delivery = data.shipping_options.find(
    ({ method }: { method: string }) => method === 'delivery',
  );
  expect(delivery).toMatchObject({
    shipping_cents: 18500,
    total_cents: 107500,
    pickup_address: null,
  });

  await page.getByLabel('Nombre completo').fill('Cliente de entrega E2E');
  await page.getByLabel('Correo electrónico').fill('entrega@camba.test');
  await page.getByRole('radio', { name: /Entrega a domicilio.*185/ }).check();
  const address = {
    recipient: 'Destinataria de prueba',
    department: 'Canelones',
    locality: 'Las Piedras',
    street: 'Calle de prueba',
    number: '78',
    details: 'Apartamento 2',
  };
  const fields = page.getByRole('group', { name: 'Dirección de entrega' });
  await fields.getByLabel('Nombre de quien recibe').fill(address.recipient);
  await fields.getByRole('combobox', { name: 'Departamento', exact: true }).fill(address.department);
  await fields.getByRole('option', { name: address.department, exact: true }).click();
  await fields.getByRole('combobox', { name: 'Localidad', exact: true }).fill(address.locality);
  await fields.getByRole('option', { name: address.locality, exact: true }).click();
  await fields.getByLabel('Calle').fill(address.street);
  await fields.getByLabel('Número de puerta').fill(address.number);
  await fields.getByLabel('Apartamento o indicaciones (opcional)').fill(address.details);
  const totals = page.getByRole('complementary', { name: 'Resumen de la compra' });
  const amount = (summary: typeof totals, label: string) =>
    summary.getByText(label, { exact: true }).locator('..').getByRole('definition');
  const information = page.getByRole('region', { name: 'Información de la compra' });
  const confirmation = page.getByRole('region', { name: 'Confirmación del pedido' });
  const confirm = confirmation.getByRole('button', { name: 'Confirmar pedido' });
  await expect(totals).toContainText(/1 × Remera lisa/);
  await expect(amount(totals, 'Subtotal')).toHaveText('UYU 890');
  await expect(amount(totals, 'Entrega')).toHaveText('UYU 185');
  await expect(amount(totals, 'Total en UYU')).toHaveText('UYU 1.075');
  await expect(totals).not.toContainText(/Vendido por|Retracto:|Mercado Pago/);
  await expect(information).toContainText(/Vendido por Camba · RUT/);
  const terms = information.getByRole('link', { name: /condiciones de compra/ });
  await expect(terms).toHaveAttribute('href', '/terminos-y-condiciones?version=2026-11-27-v2');
  await expect(terms).toHaveAttribute('target', '_blank');
  await expect(information).toContainText(/Retracto:.*10 días corridos/);
  await expect(information.getByRole('alert')).toHaveCount(0);
  await expect(confirm).toHaveAccessibleDescription(/Mercado Pago/);
  const [deliveryBox, informationBox, summaryBox, confirmationBox] = await Promise.all(
    [fields, information, totals, confirmation].map(section => section.boundingBox()),
  );
  expect(deliveryBox!.y + deliveryBox!.height).toBeLessThan(informationBox!.y);
  expect(informationBox!.y + informationBox!.height).toBeLessThan(summaryBox!.y);
  expect(summaryBox!.y + summaryBox!.height).toBeLessThan(confirmationBox!.y);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.screenshot({ path: info.outputPath('checkout-delivery-320.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  expect((await information.boundingBox())!.x).toBeLessThan((await totals.boundingBox())!.x);
  await page.screenshot({ path: info.outputPath('checkout-delivery-1440.png'), fullPage: true });
  await page.setViewportSize({ width: 320, height: 800 });

  const ordering = await captureJson<Order>(page, '**/api/v1/orders');
  await confirm.click();
  const order = await ordering();
  expect(order.status).toBe(201);
  const submitted = order.request.postDataJSON();
  expect(submitted).toMatchObject({
    shipping_method: 'delivery',
    address: {
      recipient: address.recipient, street: address.street, number: address.number, details: address.details,
      department_id: 2, locality_id: expect.any(Number),
    },
    quote_token: delivery.quote_token,
    terms_version: '2026-11-27-v2',
  });
  expect(submitted.address).not.toHaveProperty('department');
  expect(submitted.address).not.toHaveProperty('locality');
  const { data: placed } = order;
  expect(placed).toMatchObject({
    shipping_method: 'delivery',
    address,
    pickup_address: null,
    status: 'pending_payment',
    subtotal_cents: 89000,
    shipping_cents: 18500,
    total_cents: 107500,
  });
  await expect(page).toHaveURL(`/pedidos/${placed.reference}`);
  const status = page.getByText('Pendiente de pago', { exact: true });
  await expect(status).toBeVisible({ timeout: 15_000 });
  const reading = await captureJson<Order>(page, `**/api/v1/orders/${placed.reference}`);
  await page.reload();
  const persisted = await reading();
  expect(persisted.status).toBe(200);
  expect(persisted.data.terms_version).toBe('2026-11-27-v2');
  const shipment = page.getByRole('region', { name: 'Entrega a domicilio' });
  await expect(shipment).toContainText(address.recipient);
  await expect(shipment).toContainText('Calle de prueba 78 · Apartamento 2');
  await expect(shipment).toContainText('Las Piedras, Canelones');
  await expect(
    amount(page.getByRole('complementary', { name: 'Resumen del pedido' }), 'Total'),
  ).toHaveText('UYU 1.075');
  await expect(status).toBeVisible();

  await page.route(`**/api/v1/orders/${placed.reference}`, async route => {
    const response = await route.fetch();
    const body = await response.json();
    return route.fulfill({ response, json: { ...body, data: { ...body.data, status: 'payment_review' } } });
  });
  await page.reload();
  await expect(page.getByText('Pago en revisión', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Consultar estado del pago' })).toBeVisible();
});
