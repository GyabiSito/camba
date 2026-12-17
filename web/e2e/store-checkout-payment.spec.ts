import { expect, test, type Page } from '@playwright/test';

const sandbox = 'https://sandbox.mercadopago.com.uy/checkout/v1/redirect?pref_id=fixture';

async function checkout(page: Page, scenario: string, storeInfoStatus = 200) {
  await page.route('**/api/v1/store-info', route =>
    route.fulfill({ status: storeInfoStatus, json: { data: { checkout_pro_available: true } } }),
  );
  await page.goto('/carrito');
  await expect(page).toHaveURL(/\/cuenta\?volver=carrito$/);
  await page.getByLabel('Correo electrónico').fill(`buyer-payment-${scenario}@camba.test`);
  await page.getByLabel('Contraseña', { exact: true }).fill('Camba-test-only-2026');
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await expect(page).toHaveURL(/\/carrito$/, { timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'Tu carrito', exact: true })).toBeVisible();
  const item = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Remera lisa', exact: true }) });
  // A prior unfinished test order may have left the item in the shared test account.
  await item.or(page.getByRole('heading', { name: 'Tu carrito está vacío' })).first().waitFor();
  if (await item.count()) {
    await item.getByRole('button', { name: 'Quitar Remera lisa' }).click();
    await expect(item).toHaveCount(0);
  }
  await page.goto('/producto/remera-lisa');
  await page.getByRole('button', { name: 'Agregar al carrito' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Seguir comprando' }).click();
  await page.goto('/checkout');
  await choosePickup(page);
}

async function choosePickup(page: Page) {
  await page.getByLabel('Nombre completo').fill('Lucía de Prueba');
  await page.getByLabel('Correo electrónico').fill('checkout-qa@camba.test');
  await page.getByRole('radio', { name: /Retiro/ }).check();
}

const confirmOrder = (page: Page) => page.getByRole('button', { name: 'Confirmar pedido', exact: true }).click();
const openPayment = (page: Page) => page.getByRole('button', { name: 'Pagar con Mercado Pago', exact: true }).click();

test('a connection failure can retry opening the same order with the same key', async ({ page }) => {
  await checkout(page, 'retry', 503);
  let orders = 0;
  const attempts: { path: string; key: string; body: unknown }[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/orders') orders++;
  });
  await page.route('**/api/v1/orders/*/payments', route => {
    attempts.push({ path: new URL(route.request().url()).pathname, key: route.request().headers()['idempotency-key'], body: route.request().postDataJSON() });
    return attempts.length === 1
      ? route.fulfill({ status: 503, json: { message: 'No disponible' } })
      : route.fulfill({ status: 201, json: { data: { status: 'ready', checkout_url: sandbox } } });
  });
  await page.route(/\/api\/v1\/orders\/[^/?]+$/, async route => {
    const response = await route.fetch();
    const { data } = await response.json();
    await route.fulfill({ response, json: { data: { ...data, checkout_accepts_identification: true } } });
  });
  await page.route(sandbox, route => route.fulfill({ status: 200, body: 'Checkout Pro fixture' }));

  await confirmOrder(page);
  await expect(page).toHaveURL(/\/pedidos\//);
  expect(attempts).toHaveLength(0);
  const document = page.getByLabel(/Cédula uruguaya del pagador/);
  await document.fill('1.234.X67-8');
  await openPayment(page);
  await expect(page.getByRole('alert')).toContainText('Ingresá una cédula uruguaya de 7 u 8 dígitos');
  expect(attempts).toHaveLength(0);
  await document.fill('1.234.567-8');
  await openPayment(page);
  await expect(page.getByRole('alert')).toContainText('Podés volver a solicitar el enlace');
  await page.getByRole('button', { name: 'Reintentar apertura del pago' }).click();
  await expect(page).toHaveURL(sandbox);
  expect(orders).toBe(1);
  expect(attempts[0].body).toEqual({ payer_document: '12345678' });
  expect(attempts).toEqual([attempts[0], attempts[0]]);
});

test('a closed payment goes back to the cart for a new order', async ({ page }) => {
  await checkout(page, 'expired');
  const attempts: string[] = [];
  await page.route('**/api/v1/orders/*/payments', route => {
    attempts.push(new URL(route.request().url()).pathname);
    return attempts.length === 1
      ? route.fulfill({ status: 409, json: { data: { status: 'failed', checkout_url: null } } })
      : route.fulfill({ status: 201, json: { data: { status: 'ready', checkout_url: sandbox } } });
  });
  await page.route(/\/api\/v1\/orders\/[^/?]+$/, async route => {
    const response = await route.fetch();
    const { data } = await response.json();
    const closed = attempts[0]?.endsWith('/' + data.reference + '/payments');
    await route.fulfill({ response, json: { data: closed
      ? { ...data, status: 'payment_expired', payment_state: 'rejected', checkout_restartable: true }
      : { ...data, reservation_expires_at: null },
    } });
  });
  await page.route(sandbox, route => route.fulfill({ status: 200, body: 'Checkout Pro fixture' }));

  await confirmOrder(page);
  await expect(page.getByText('Los productos se reservan al abrir Mercado Pago.')).toBeVisible();
  await openPayment(page);
  await expect(page.getByRole('heading', { name: 'El pago no se completó' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Pagar con Mercado Pago|Reintentar pago/ })).toHaveCount(0);
  await page.getByRole('link', { name: 'Volver al carrito' }).click();
  await page.getByRole('link', { name: 'Continuar la compra' }).click();
  await choosePickup(page);
  await confirmOrder(page);
  await openPayment(page);
  await expect(page).toHaveURL(sandbox);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).not.toBe(attempts[0]);
});

test('Checkout Pro opens on explicit payment and the order waits for verified evidence', async ({
  page,
}, info) => {
  await checkout(page, 'approved');
  const origin = new URL(page.url()).origin;
  let reference = '';
  let orders = 0;
  let starts = 0;
  let refreshes = 0;
  let state: 'pending' | 'approved' | null = null;
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/orders') orders++;
  });

  await page.route('**/api/v1/orders/*/payments', async (route) => {
    starts++;
    reference = new URL(route.request().url()).pathname.split('/').at(-2)!;
    expect(route.request().headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    await route.fulfill({ status: 201, json: { data: { status: 'ready', checkout_url: sandbox } } });
  });
  await page.route('**/api/v1/orders/*/payments/refresh', async (route) => {
    refreshes++;
    expect(route.request().postData()).toBeNull();
    await route.fulfill({ status: 204 });
  });
  await page.route(/\/api\/v1\/orders\/[^/?]+$/, async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    const { data } = await response.json();
    await route.fulfill({
      response,
      json: {
        data: {
          ...data,
          status: state === 'approved' ? 'paid' : 'pending_payment',
          fulfilment_status: state === 'approved' ? 'preparing' : data.fulfilment_status,
          payment_state: state === 'approved' ? null : state,
          reservation_expires_at: starts ? data.reservation_expires_at : null,
          checkout_cancelable: starts > 0 && state !== 'approved',
        },
      },
    });
  });
  await page.route(sandbox, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<a href="${origin}/pedidos/${reference}?retorno=mercadopago&amp;status=approved">Volver a Camba</a>`,
    }),
  );

  await page.screenshot({ path: info.outputPath('checkout.png'), fullPage: true });
  await confirmOrder(page);
  await expect(page.getByText('Los productos se reservan al abrir Mercado Pago.')).toBeVisible();
  expect(starts).toBe(0);
  await openPayment(page);
  await expect(page).toHaveURL(sandbox);
  expect(starts).toBe(1);
  await page.getByRole('link', { name: 'Volver a Camba' }).click();
  await expect(page).toHaveURL(origin + '/pedidos/' + reference);
  await expect(page.getByRole('heading', { name: 'Estamos confirmando el pago' })).toBeVisible();
  await expect(page.getByText(/Si ya pagaste, esperá la confirmación/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pagar con Mercado Pago' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cancelar pago', exact: true })).toHaveCount(0);
  await expect(page.getByText('Pago confirmado', { exact: true })).toHaveCount(0);
  await expect.poll(() => refreshes).toBe(1);

  state = 'pending';
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText('Pago pendiente', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pagar con Mercado Pago' })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: info.outputPath('retorno-pendiente-390.png'), fullPage: true });

  state = 'approved';
  await expect(page.getByRole('heading', { name: 'Pedido confirmado' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Retiro' })).toContainText('En preparación');
  await expect(page.getByText('Pago confirmado', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Seguir comprando' })).toHaveAttribute('href', '/tienda');
  await page.screenshot({ path: info.outputPath('retorno-aprobado.png'), fullPage: true });
  expect(starts).toBe(1);
  expect(orders).toBe(1);

  // An older API response must not reintroduce the confirmation on the cart.
  await page.route('**/api/v1/cart', route => route.fulfill({ json: { data: {
    currency: 'UYU', items: [], checkout: { state: 'paid', reference },
  } } }));
  await page.goto('/carrito');
  await expect(page.getByRole('heading', { name: 'Tu carrito está vacío' })).toBeVisible();
  await expect(page.getByText(/Pedido confirmado|Tu pago fue aprobado/)).toHaveCount(0);
});

for (const back of [false, true]) {
  test(`leaving Mercado Pago ${back ? 'with browser Back' : 'with the return link'} closes the checkout automatically`, async ({ page }) => {
    await checkout(page, 'abandoned');
    const origin = new URL(page.url()).origin;
    let started = '';
    let closed = false;
    let finishVerification: () => void;
    const verification = new Promise<void>(resolve => { finishVerification = resolve; });
    await page.route('**/api/v1/orders/*/payments', async (route) => {
      started = new URL(route.request().url()).pathname.split('/').at(-2)!;
      await route.fulfill({ status: 201, json: { data: { status: 'ready', checkout_url: sandbox } } });
    });
    await page.route(/\/api\/v1\/orders\/[^/?]+$/, async route => {
      const response = await route.fetch();
      const { data } = await response.json();
      await route.fulfill({ response, json: { data: {
        ...data,
        status: closed ? 'payment_expired' : 'pending_payment',
        reservation_expires_at: started ? new Date(Date.now() + 600_000).toISOString() : null,
        checkout_cancelable: !!started && !closed,
        checkout_restartable: closed ? true : undefined,
      } } });
    });
    await page.route('**/api/v1/orders/*/payments/refresh', async route => {
      expect(route.request().postDataJSON()).toEqual({ left_checkout: true });
      await verification;
      closed = true;
      await route.fulfill({ status: 202 });
    });
    await page.route(sandbox, route => route.fulfill({
      contentType: 'text/html',
      body: `<a href="${origin}/pedidos/${started}?retorno=mercadopago">Volver sin pagar</a>`,
    }));

    await confirmOrder(page);
    await openPayment(page);
    await expect(page).toHaveURL(sandbox);
    if (back) {
      await page.goBack();
    } else {
      await page.getByRole('link', { name: 'Volver sin pagar' }).click();
    }
    await expect(page).toHaveURL(origin + '/pedidos/' + started);
    await expect(page.getByRole('heading', { name: 'Estamos confirmando el pago' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Pagar con Mercado Pago|Volver a Mercado Pago|Consultar estado del pago|Cancelar pago/ })).toHaveCount(0);
    finishVerification!();
    await expect(page).toHaveURL(/\/carrito$/);
    await expect(page.getByRole('link', { name: 'Remera lisa', exact: true })).toBeVisible();
    await expect(page.getByText('El pago no se completó. Tus productos siguen en el carrito.')).toBeVisible();
  });
}
