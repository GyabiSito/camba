import { createServer } from 'node:http';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const category = { id: 1, name: 'Remeras', slug: 'remeras' };
const description = 'Una prenda liviana para todos los días.';
const storeInfo = { business_name: 'Camba', fiscalName: 'Camba' };
const terms = { version: '2026-11-20', withdrawal: 'Podés solicitar el retracto.', sections: [] };
export const products = [
  ['foto-https', 'Remera solar', 'https://media.example.test/fotos/solar.webp', 'Remera solar de frente'],
  ['foto-relativa', 'Remera lunar', '/storage/products/lunar.webp', ''],
  ['sin-foto', 'Remera básica'],
  ['foto-insegura', 'Remera azul', 'http://media.example.test/azul.webp'],
  ['foto-invalida', 'Remera verde', 'https://[invalid/foto.webp'],
  ['foto-sin-protocolo', 'Remera roja', '//media.example.test/roja.webp'],
  ['foto-backslash', 'Remera gris', '/\\media.example.test/gris.webp'],
].map(([slug, name, url, alt], index) => ({
  id: index + 1, slug, name, description, sku: `SOCIAL-${index + 1}`,
  price_cents: 109000, currency: 'UYU', stock: 4, in_stock: true, category, brand: null,
  images: url ? [
    { id: index + 1, url, thumbnail_url: url, alt: alt ?? name },
    { id: index + 100, url: '/storage/products/second.webp', thumbnail_url: '/storage/products/second-thumb.webp', alt: 'Segunda foto' },
  ] : [],
}));

export async function startSocialApi({ host = '127.0.0.1', port = 0 } = {}) {
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://127.0.0.1').pathname;
    const product = products.find(({ slug }) => path === `/api/v1/products/${slug}`);
    const data = product ?? (path === '/api/v1/categories' ? [category]
      : path === '/api/v1/products' ? products
        : path === '/api/v1/store-info' ? storeInfo
          : path === '/api/v1/purchase-terms' ? terms
            : path === '/api/v1/brands' || /^\/api\/v1\/products\/[^/]+\/related$/.test(path) ? [] : null);
    const meta = path === '/api/v1/products' ? { current_page: 1, last_page: 1, total: products.length } : undefined;
    const found = request.method === 'GET' && data !== null;
    response.writeHead(found ? 200 : 404, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(found ? { data, meta } : { message: 'Not found' }));
  });
  server.listen(port, host);
  await once(server, 'listening');
  return { server, origin: `http://${host}:${server.address().port}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { origin } = await startSocialApi({
    host: process.argv[2],
    port: process.argv[3] === undefined ? 0 : Number(process.argv[3]),
  });
  console.log(`Social API fixture listening on ${origin}`);
}
