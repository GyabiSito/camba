// Local: node web/e2e/store-social-ssr.mjs --server web/dist/store/server/server.mjs
// Canonical fallback: repeat the local command with --http-preview.
// External: node web/e2e/fixtures/store-social-api.mjs 0.0.0.0 43119
// Point the SSR container's CAMBA_SSR_API_ORIGIN at that fixture (e.g. http://host.docker.internal:43119).
// Then: node web/e2e/store-social-ssr.mjs --origin http://127.0.0.1:4000 --canonical https://www.camba.com.uy
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { test, after } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { startSocialApi } from './fixtures/store-social-api.mjs';

const { values: options } = parseArgs({ options: {
  server: { type: 'string' }, origin: { type: 'string' }, canonical: { type: 'string' },
  'http-preview': { type: 'boolean' },
} });
assert.ok(Boolean(options.server) !== Boolean(options.origin), 'Supply exactly one of --server or --origin');
const canonical = new URL(options.canonical ?? 'https://shop.example.test').origin;
assert.equal(new URL(canonical).protocol, 'https:', '--canonical must use HTTPS');
const asset = '/images/og/og-camba.jpg';
const defaultAlt = 'Camba — Tienda online de ropa y accesorios.';
const crawlers = ['Googlebot', 'facebookexternalhit/1.1', 'LinkedInBot/1.0', 'WhatsApp/2.24', 'Twitterbot/1.0'];

let origin = options.origin;
let api;
let child;
let childClosed;
after(async () => {
  if (child) {
    child.kill();
    await childClosed;
  }
  if (api) await new Promise((resolve, reject) => api.server.close(error => error ? reject(error) : resolve()));
});

async function startLocalStore() {
  const socket = createServer();
  await once(socket.listen(0, '127.0.0.1'), 'listening');
  const port = socket.address().port;
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  origin = `http://127.0.0.1:${port}`;
  api = await startSocialApi();
  child = spawn(process.execPath, [options.server], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), NG_ALLOWED_HOSTS: '127.0.0.1,localhost',
      CAMBA_PUBLIC_STORE_ORIGIN: options['http-preview'] ? '' : canonical, CAMBA_SSR_API_ORIGIN: api.origin },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  childClosed = once(child, 'close');
  for (let attempt = 0; attempt < 100 && child.exitCode === null; attempt++) {
    if (await fetch(`${origin}/healthz`, { signal: AbortSignal.timeout(500) }).then(r => r.ok, () => false)) return;
    await delay(100);
  }
  assert.fail(`SSR server did not become ready at ${origin}`);
}

// Read only the raw head; these requests never parse or execute the storefront's scripts.
const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: '\u00a0' };
function attributes(tag) {
  return Object.fromEntries(Array.from(tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g),
    ([, key, double, single, bare]) => [key.toLowerCase(), (double ?? single ?? bare).replace(
      /&(#x[\da-f]+|#\d+|\w+);/gi, (match, entity) => entity.startsWith('#')
        ? String.fromCodePoint(entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1)))
        : entities[entity] ?? match,
    )]));
}
const tags = (head, tag) => Array.from(head.matchAll(new RegExp(`<${tag}\\b(?:"[^"]*"|'[^']*'|[^'">])*>`, 'gi')), ([raw]) => attributes(raw));

async function page(path, { status = 200, crawler = crawlers[0], noindex = false, privatePage = false } = {}) {
  const response = await fetch(new URL(path, origin), {
    headers: { 'user-agent': crawler }, redirect: 'manual', signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.status, status, path);
  assert.match(response.headers.get('content-type') ?? '', /^text\/html\b/, path);
  if (privatePage) {
    assert.equal(response.headers.get('x-robots-tag'), 'noindex', path);
    assert.equal(response.headers.get('cache-control'), 'private, no-store', path);
  } else {
    assert.equal(response.headers.get('x-robots-tag'), null, path);
  }
  const html = await response.text();
  const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1];
  assert.ok(head, `${path}: missing HTML head`);
  const meta = tags(head, 'meta');
  const hasNoindex = meta.some(({ name, content }) => name === 'robots' && /\bnoindex\b/i.test(content ?? ''));
  assert.equal(hasNoindex, noindex, `${path}: meta robots`);
  // The baseline SSR head has no JSON-LD; OG must not introduce or replace structured data.
  assert.deepEqual(tags(head, 'script').filter(({ type }) => type === 'application/ld+json'), [], `${path}: JSON-LD`);
  const links = tags(head, 'link').filter(({ rel }) => rel === 'canonical').map(({ href }) => href);
  const social = meta.flatMap(tag => ['property', 'name'].flatMap(attr =>
    /^(og|twitter):/i.test(tag[attr] ?? '') ? [[attr, tag[attr], tag.content]] : []));
  return { meta, links, social, documentTitle: head.match(/<title>([^<]*)<\/title>/i)?.[1] };
}

async function preview(path, expected, options = {}) {
  const { meta, links, social, documentTitle } = await page(path, options);
  if (options.documentTitle) assert.equal(documentTitle, options.documentTitle, `${path}: document title`);
  const url = canonical + (expected.path ?? path);
  const image = expected.image ?? canonical + asset;
  const alt = expected.alt ?? defaultAlt;
  assert.deepEqual(links, [url], `${path}: canonical`);
  assert.deepEqual(meta.filter(({ name }) => name === 'description').map(({ content }) => content),
    [expected.seoDescription ?? expected.description], `${path}: existing description`);
  const og = {
    type: 'website', site_name: 'Camba', title: expected.title, description: expected.description, url,
    image, 'image:secure_url': image, 'image:alt': alt, locale: 'es_UY',
    ...(!expected.image && { 'image:width': '1200', 'image:height': '630', 'image:type': 'image/jpeg' }),
  };
  const twitter = { card: 'summary_large_image', title: expected.title, description: expected.description, image, 'image:alt': alt };
  const pairs = (attr, prefix, values) => Object.entries(values).map(([key, value]) => [attr, `${prefix}:${key}`, value]);
  assert.deepEqual(social.sort(), [...pairs('property', 'og', og), ...pairs('name', 'twitter', twitter)].sort(),
    `${path}: exact, unique social tags`);
}

// Read the JPEG SOF dimensions rather than trusting the advertised OG values.
function jpegSize(bytes) {
  assert.equal(bytes.readUInt16BE(0), 0xffd8, 'JPEG start marker');
  for (let offset = 2; offset + 8 < bytes.length;) {
    assert.equal(bytes[offset++], 0xff, 'JPEG marker prefix');
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9) break;
    const length = bytes.readUInt16BE(offset);
    assert.ok(length >= 2 && offset + length <= bytes.length, 'JPEG segment length');
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      assert.ok(length >= 8, 'JPEG frame header');
      return [bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3)];
    }
    offset += length;
  }
  assert.fail('JPEG is missing a start-of-frame header');
}

if (options.server) await startLocalStore();

if (options['http-preview']) {
  test('plain HTTP preview keeps its request-origin canonical without advertising social tags', async () => {
    const { links, social, documentTitle } = await page('/producto/foto-https?q=remera');
    assert.deepEqual(links, [new URL('/producto/foto-https', origin).href]);
    assert.deepEqual(social, []);
    assert.equal(documentTitle, 'Remera solar | Camba');
  });
} else {
  registerSocialTests();
}

function registerSocialTests() {
  const home = {
    title: 'Camba | Vestite distinto.',
    description: 'Descubrí ropa, accesorios y perfumes para combinar a tu manera. Comprá online en Camba.',
    seoDescription: 'Ropa y accesorios para armar tu estilo. Explorá el catálogo de Camba.',
  };
  for (const crawler of crawlers) test(`home SSR: ${crawler}`, () => preview('/', home, { crawler }));

  const shop = ['Tienda', 'Buscá por nombre, categoría o marca. Consultá los precios y el stock disponible en Camba.'];
  const publicPages = [
    ['/tienda', ...shop],
    ['/tienda?q=prueba', ...shop, { path: '/tienda', noindex: true }],
    ['/contacto', 'Contactanos', 'Escribinos si tenés una consulta sobre un producto, un pedido o tu cuenta.'],
    ['/terminos-y-condiciones', 'Términos y condiciones', 'Condiciones de compra, entrega y atención de Camba.'],
    ['/politica-de-privacidad', 'Política de privacidad', 'Qué datos usa Camba y para qué los necesita.'],
    ['/arrepentimiento', 'Botón de arrepentimiento', 'Solicitá dejar sin efecto una compra en línea. No precisás iniciar sesión ni indicar un motivo.',
      { documentTitle: 'Botón de arrepentimiento · Camba' }],
  ];
  for (const [path, title, description, settings = {}] of publicPages) {
    test(`${path} SSR`, () => preview(path, { title: `${title} | Camba`, description, path: settings.path }, settings));
  }

  const productCases = [
    ['foto-https', 'Remera solar', 'https://media.example.test/fotos/solar.webp', 'Remera solar de frente'],
    ['foto-relativa', 'Remera lunar', canonical + '/storage/products/lunar.webp', 'Remera lunar'],
    ['sin-foto', 'Remera básica'],
    ['foto-insegura', 'Remera azul'],
    ['foto-invalida', 'Remera verde'],
    ['foto-sin-protocolo', 'Remera roja'],
    ['foto-backslash', 'Remera gris'],
  ];
  for (const [slug, title, image, alt] of productCases) {
    test(`product SSR: ${slug}`, () => preview(`/producto/${slug}?q=remera`, {
      title: `${title} | Camba`, description: 'Una prenda liviana para todos los días.',
      path: `/producto/${slug}`, image, alt,
    }));
  }

  for (const [path, options] of [
    ['/cuenta', { privatePage: true }],
    ['/cuenta/restablecer', { privatePage: true }],
    ['/carrito', { privatePage: true }],
    ['/checkout', { privatePage: true }],
    ['/pedidos', { privatePage: true }],
    ['/arrepentimiento/confirmar/registro', { privatePage: true, noindex: true }],
    ['/producto/no-existe', { status: 404, noindex: true }],
    ['/no-existe', { status: 404, noindex: true }],
  ]) {
    test(`${path}: no social preview or canonical`, async () => {
      const { links, social } = await page(path, options);
      assert.deepEqual(links, [], `${path}: canonical`);
      assert.deepEqual(social, [], `${path}: social tags`);
    });
  }

  test('default JPEG is public, correctly typed and 1200×630', async () => {
    // Fetch the tested deployment, not the production canonical hostname or the product media CDN.
    const response = await fetch(new URL(asset, origin), { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^image\/jpeg(?:;|$)/i);
    assert.deepEqual(jpegSize(Buffer.from(await response.arrayBuffer())), [1200, 630]);
  });
}
