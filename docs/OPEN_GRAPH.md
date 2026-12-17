# Previsualizaciones de enlaces de la tienda

La tienda entrega Open Graph y Twitter Cards en el HTML inicial generado por Angular SSR. La portada, el catálogo y las demás páginas públicas sin imagen propia comparten una imagen opaca de 1200 × 630. Las fichas usan la foto principal del producto cuando su URL es válida. Esto no modifica el sitemap dinámico ni la política de indexación de las rutas privadas. En un entorno de prueba HTTP, configurá `CAMBA_PUBLIC_STORE_ORIGIN` con el origen público HTTPS para reproducir los metadatos de producción; la conexión de prueba puede seguir siendo por loopback.

## Imagen publicada por la tienda

| Variante | Tamaño | Observación |
| --- | ---: | --- |
| PNG de referencia indicado en el encargo | 752.571 B | Referencia de tamaño; no estaba disponible en el checkout. |
| PNG adjunto, 1734 × 907 | 1.677.082 B | Original utilizado para la comparación visual. |
| PNG RGB sin pérdida, optimizado, 1200 × 630 | 767.690 B | Mantiene todos los colores. |
| PNG indexado, 256 colores, 1200 × 630 | 384.181 B | Supera el objetivo y se ve pérdida de gradaciones. |
| **JPEG RGB calidad 97, 4:4:4, 1200 × 630** | **289.262 B** | Conserva la legibilidad del texto y los tonos frente al PNG RGB; es 61,56 % más liviano que la referencia indicada y 82,75 % más liviano que el adjunto. |

El encuadre se redujo proporcionalmente a 1200 × 628 y se extendieron las filas de los bordes un píxel arriba y abajo. No se recortó ni estiró el contenido. El JPEG no tiene canal alfa. Ruta: `/images/og/og-camba.jpg` (`image/jpeg`).

## Verificación local antes del despliegue

Desde la raíz del repositorio, compilá el storefront en modo producción y corré el verificador HTTP. Arranca un servidor SSR y un fixture de catálogo en loopback; no consulta producción ni ejecuta JavaScript del storefront.

```sh
npm --prefix web run build -- store --configuration production
node web/e2e/store-social-ssr.mjs --server web/dist/store/server/server.mjs --canonical https://www.camba.com.uy
node web/e2e/store-social-ssr.mjs --server web/dist/store/server/server.mjs --http-preview
```

Para probar la imagen Docker de `store` sin exponer puertos (ejemplo para Bash en Linux):

```sh
docker build --target store -t camba-store:og-local-review -f web/Dockerfile web
docker run --rm --network none \
  --mount "type=bind,source=$PWD/web/e2e,target=/tests,readonly" \
  --entrypoint node camba-store:og-local-review \
  /tests/store-social-ssr.mjs --server /app/server/server.mjs --canonical https://www.camba.com.uy
```

### Evidencia del build Docker local

Solicitud sin cookies con `User-Agent: facebookexternalhit/1.1`, usando el binario SSR de producción y un catálogo simulado, sin acceso a red externa:

```text
GET / → 200 text/html;charset=UTF-8
<link rel="canonical" href="https://www.camba.com.uy/">
<meta property="og:title" content="Camba | Vestite distinto.">
<meta property="og:image" content="https://www.camba.com.uy/images/og/og-camba.jpg">
<meta property="og:image:type" content="image/jpeg">
<meta name="twitter:card" content="summary_large_image">
GET /images/og/og-camba.jpg → 200 image/jpeg; Content-Length: 289262
GET /checkout → 200; X-Robots-Tag: noindex; Cache-Control: private, no-store
```

En ese mismo build, `/producto/foto-relativa` usó `https://www.camba.com.uy/storage/products/lunar.webp` y `/producto/sin-foto` volvió al JPEG predeterminado. No se solicitaron fotos ni páginas al dominio real durante la prueba.

## Verificación después de un despliegue autorizado

Consultá el HTML y la imagen sin sesión ni JavaScript:

```sh
origin=https://www.camba.com.uy
for agent in Googlebot facebookexternalhit LinkedInBot WhatsApp Twitterbot; do
  curl -fsS -A "$agent" "$origin/" |
    grep -oE '<(meta|link)[^>]*(og:|twitter:|rel="canonical")[^>]*>'
done
curl -fsSI "$origin/images/og/og-camba.jpg"
curl -fsS "$origin/robots.txt"
curl -fsS "$origin/sitemap.xml"
curl -fsSI "$origin/checkout"
```

Cada etiqueta social debe aparecer una sola vez; `og:url` y `canonical` deben coincidir. La imagen debe responder `200` con `Content-Type: image/jpeg` y sin redirección a login. Repetí el GET del HTML en `/tienda`, en un producto publicado con foto y en otro sin foto: la ficha debe conservar su título, descripción y URL, con foto principal HTTPS o el JPEG predeterminado. Este cambio no agrega ni reemplaza datos estructurados. En `/checkout`, esperá `X-Robots-Tag: noindex` y `Cache-Control: private, no-store`.

La selección de CI activa los checks web y la imagen `store`; no requiere desplegar API ni admin por este cambio. No reemplaces el sitemap de Laravel/Spatie por uno estático.

## Renovar previsualizaciones cacheadas

Una vez confirmada la respuesta pública, solicitá un nuevo rastreo de la **URL de la página** en Meta Sharing Debugger y LinkedIn Post Inspector. Para WhatsApp y otras plataformas que no ofrecen un mecanismo público de purga, probá en una conversación nueva y tené en cuenta que el caché anterior puede seguir vigente. No se puede asegurar una actualización inmediata. Si se vuelve a cambiar el arte y una plataforma conserva el archivo anterior, usá una ruta de imagen versionada y actualizá juntos `og:image`, `og:image:secure_url` y `twitter:image`. Conservá la URL canónica de la página.
