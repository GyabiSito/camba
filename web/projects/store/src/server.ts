import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express from 'express';
import compression from 'compression';
import { join } from 'node:path';
import { attachDemoShopper } from './attach-demo';
import { isPrivateStorePath } from './app/core/seo/store-paths';

const app = express();
const angular = new AngularNodeAppEngine();
app.disable('x-powered-by');
app.get('/healthz', (_request, response) => {
  response.set('Cache-Control', 'no-store').send('ok');
});
attachDemoShopper(app);
app.use(compression({
  filter: (request, response) => !request.headers.range && !response.hasHeader('Set-Cookie') &&
    compression.filter(request, response),
}));

app.get(/^\/(?:robots\.txt|sitemap(?:-[a-f0-9]{16}-[1-9][0-9]*)?\.xml)$/, async (request, response) => {
  const apiOrigin = process.env['CAMBA_SSR_API_ORIGIN'] ?? process.env['CAMBA_DEV_API_ORIGIN'] ?? 'http://127.0.0.1:8000';
  try {
    const upstream = await fetch(new URL('/api/v1/seo' + request.path, apiOrigin), {
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (upstream.ok) {
      response.set('Content-Type', upstream.headers.get('Content-Type') ?? 'text/plain');
      response.set('Cache-Control', upstream.headers.get('Cache-Control') ?? 'no-store');
      response.send(await upstream.text());
      return;
    }
    if (upstream.status === 404) {
      response.set('Cache-Control', 'no-store').sendStatus(404);
      return;
    }
  } catch {
    // Return a retryable status when the API cannot provide the sitemap.
  }
  response.set({ 'Cache-Control': 'no-store', 'Retry-After': '30' }).sendStatus(503);
});
app.use(express.static(join(import.meta.dirname, '../browser'), {
  maxAge: '1h',
  index: false,
  redirect: false,
}));
app.use((request, response, next) => {
  angular.handle(request)
    .then((result) => {
      if (!result) return next();
      if (!isPrivateStorePath(request.path)) return writeResponseToNodeResponse(result, response);
      const headers = new Headers(result.headers);
      headers.set('X-Robots-Tag', 'noindex');
      headers.set('Cache-Control', 'private, no-store');
      return writeResponseToNodeResponse(new Response(result.body, {
        status: result.status, statusText: result.statusText, headers,
      }), response);
    })
    .catch(next);
});

if (isMainModule(import.meta.url)) {
  app.listen(Number(process.env['PORT'] ?? 4000), process.env['HOST'] ?? '127.0.0.1');
}

export const reqHandler = createNodeRequestHandler(app);
