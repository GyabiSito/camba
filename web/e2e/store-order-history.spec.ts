import { expect, test } from '@playwright/test';
import type { Order } from '../projects/store/src/app/features/orders/data-access/order.models';

test('purchase history shows payment and the right fulfillment status on mobile and desktop', async ({ page }) => {
  const purchase = (id: number, method: Order['shipping_method'], fulfilment: string, status = 'paid'): Order => ({
    reference: `0000000${id}-1111-4111-8111-111111111111`,
    status, fulfilment_status: fulfilment, shipping_method: method,
    subtotal_cents: 128000, shipping_cents: 0, total_cents: 128000,
    created_at: '2026-11-30T01:00:00Z', reservation_expires_at: null,
  });
  await page.route('**/api/v1/orders?*', route => route.fulfill({
    json: {
      data: [
        purchase(1, 'delivery', 'shipped'),
        purchase(2, 'delivery', 'completed'),
        purchase(3, 'pickup', 'ready_for_pickup'),
        purchase(4, 'pickup', 'completed'),
        purchase(5, 'pickup', 'preparing', 'refunded'),
      ],
      meta: { current_page: 1, last_page: 1 },
    },
  }));
  await page.goto('/pedidos');
  await expect(page.getByRole('heading', { name: 'Tus compras' })).toBeVisible();
  const cards = page.locator('.order-cards').getByRole('listitem');
  await expect(cards).toHaveCount(5);
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 800 });
    for (const [index, status] of ['En camino', 'Entregado', 'Listo para retirar', 'Retirado'].entries()) {
      await expect(cards.nth(index)).toContainText(status);
      await expect(cards.nth(index)).toContainText('Pago confirmado');
    }
    await expect(cards.nth(4)).toContainText('Pago reembolsado');
    await expect(cards.nth(4)).not.toContainText('En preparación');
    await expect(cards.first().getByRole('link', { name: 'Ver pedido 00000001' }))
      .toHaveAttribute('href', '/pedidos/00000001-1111-4111-8111-111111111111');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
});
