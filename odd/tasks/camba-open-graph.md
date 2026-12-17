# Camba — Open Graph previews
Local implementation and verification only. No publishing or deployment.

## Specs
- S1 — «Revisar la implementación actual de SEO, Open Graph y Twitter Cards.» «Identificar cómo se generan las etiquetas meta mediante Angular SSR.» «Comprobar cómo se sirven los recursos estáticos en producción.» «Reutilizar los servicios SEO existentes, evitando duplicar lógica.» «Si se dispone de acceso a los repositorios de Komorebi y Metalúrgica Fabál, revisar sus implementaciones como referencia.»
- S2 — «Utilizar la imagen adjunta como imagen Open Graph predeterminada.» «Adaptarla a una resolución de 1200 × 630 píxeles sin deformarla.» «Optimizar su peso sin degradar significativamente su calidad.» «Mantener un fondo completamente opaco.» «Guardarla en una ubicación coherente con la estructura actual del frontend, preferentemente `public/images/og/og-camba.png`.» «Garantizar que esté incluida en el build y sea accesible públicamente mediante HTTPS, sin autenticación.»
- S3 — «`og:type`: website.» «`og:site_name`: Camba.» «`og:title`: Camba | Vestite distinto.» «`og:description`: Descubrí ropa, accesorios y perfumes para combinar a tu manera. Comprá online en Camba.» «`og:url`: URL canónica correspondiente.» «`og:image`: URL absoluta HTTPS de la imagen.» «`og:image:secure_url`: URL absoluta HTTPS de la imagen.» «`og:image:width`: 1200.» «`og:image:height`: 630.» «`og:image:type`: image/png, si se utiliza PNG.» «`og:image:alt`: Camba — Tienda online de ropa y accesorios.» «`og:locale`: es_UY.» «`twitter:card`: summary_large_image.» «`twitter:title`.» «`twitter:description`.» «`twitter:image`.» «`twitter:image:alt`.» «Las etiquetas deberán estar presentes en el HTML inicial generado por SSR, sin depender de la ejecución de JavaScript en el navegador.» «Evitar etiquetas duplicadas o contradictorias.»
- S4 — «**Inicio:** utilizar la nueva imagen Open Graph.» «**Tienda:** utilizar la imagen Open Graph predeterminada.» «**Productos:** conservar el SEO dinámico, utilizando el nombre, descripción, imagen principal y URL canónica del producto.» «**Productos sin imagen válida:** utilizar la imagen Open Graph predeterminada.» «**Otras páginas públicas:** utilizar la imagen predeterminada cuando no exista una específica.» «No modificar innecesariamente las políticas de indexación de páginas privadas.»
- S5 — «Garantizar la compatibilidad con los sistemas de previsualización de:» «WhatsApp.» «Instagram.» «Facebook y Messenger.» «LinkedIn.» «Telegram.» «X (Twitter).» «Discord.» «Revisar la configuración de caché de Cloudflare y Nginx únicamente si resulta necesario.» «Considerar que las plataformas externas pueden almacenar las previsualizaciones anteriores en caché. Documentar cómo solicitar su actualización y utilizar una URL versionada para la imagen si corresponde.»
- S6 — «Presencia de las etiquetas Open Graph en el HTML SSR.» «Existencia de una única etiqueta por propiedad cuando corresponda.» «URLs absolutas HTTPS.» «Accesibilidad de la imagen.» «Content-Type correcto.» «Dimensiones reales de 1200 × 630 píxeles.» «Metadata dinámica de los productos.» «Fallback cuando un producto no tiene una imagen válida.» «Ausencia de regresiones en SEO, SSR y navegación.» «Validar también mediante solicitudes HTTP directas, simulando crawlers que no ejecutan JavaScript.» «Ejecutar las pruebas relevantes del frontend y verificar que el build de producción incluya correctamente la imagen.»
- S7 — «No modificar el diseño actual de Camba.» «No modificar funcionalidades comerciales.» «No modificar el backend si no resulta necesario.» «No introducir dependencias innecesarias.» «Mantener la arquitectura actual.» «Respetar el pipeline CI/CD existente y su estrategia de despliegue selectivo.» «No realizar push, merge a main ni despliegue en producción sin mi autorización.» «No dar por verificadas funcionalidades que no hayan sido probadas realmente.»
- S8 — «Causa del problema original.» «Archivos creados y modificados.» «Ubicación y peso final de la imagen.» «Etiquetas Open Graph resultantes.» «Evidencia del HTML generado mediante SSR.» «Resultados de las pruebas automatizadas.» «Comandos para verificar la implementación después del despliegue.» «Instrucciones para actualizar las previsualizaciones almacenadas en caché.» «Limitaciones o verificaciones pendientes en producción.»

- S9 — «Mantener las dimensiones exactas de 1200 × 630 px, sin deformaciones ni pérdida de contenido.» «Mantener el fondo completamente opaco.» «Reducir el peso actual de 752.571 bytes, intentando alcanzar menos de 300 KB sin pérdida visual significativa.» «Evaluar PNG optimizado y JPEG de alta calidad, priorizando la compatibilidad con las previsualizaciones de redes sociales.» «Actualizar la extensión y los metadatos correspondientes si cambia el formato.» «Comparar visualmente el resultado con el original.»
- S10 — «Verificar todas las etiquetas en el HTML inicial generado mediante Angular SSR, sin ejecutar JavaScript.» «Simular solicitudes de Googlebot, facebookexternalhit, LinkedInBot, WhatsApp y Twitterbot.»
- S11 — «Conservar la generación dinámica del sitemap mediante Laravel y Spatie.» «Verificar que el sitemap incluya los productos publicados y excluya borradores y archivados.» «Comprobar que no existan regresiones en las URLs canónicas, los datos estructurados y las políticas de indexación.» «Mantener el comportamiento noindex de las páginas privadas.»
- S12 — «Compilar el frontend en modo producción.» «Validar la solución utilizando el build SSR real, preferentemente dentro de Docker.» «Verificar que el CI/CD selectivo identifique correctamente los componentes afectados.» «No modificar el backend ni la infraestructura si no resulta necesario.»

## Tasks
- T1 — S1–S12 | one storefront behavior unit (SEO, asset, tests and verification runbook) | implementation and parent/independent checks passed; native review stopped before START | commit: 257bf0a

## Log
L1 — Original request:

# Camba — Corregir previsualización de enlaces mediante Open Graph

La nueva versión de Camba ya se encuentra publicada y funcional en producción en https://www.camba.com.uy/.

Actualmente, al compartir el enlace mediante WhatsApp, Instagram, Messenger u otras plataformas, la previsualización muestra el logo de Camba con fondo transparente, lo que genera problemas de contraste, especialmente en modo oscuro.

Quiero implementar una solución similar a la utilizada en Komorebi y Metalúrgica Fabál, utilizando una imagen Open Graph dedicada.

Adjunto la imagen promocional que deberá utilizarse.

## 1. Auditoría inicial

- Revisar la implementación actual de SEO, Open Graph y Twitter Cards.
- Identificar cómo se generan las etiquetas meta mediante Angular SSR.
- Comprobar cómo se sirven los recursos estáticos en producción.
- Reutilizar los servicios SEO existentes, evitando duplicar lógica.
- Si se dispone de acceso a los repositorios de Komorebi y Metalúrgica Fabál, revisar sus implementaciones como referencia.

## 2. Incorporación de la imagen

- Utilizar la imagen adjunta como imagen Open Graph predeterminada.
- Adaptarla a una resolución de 1200 × 630 píxeles sin deformarla.
- Optimizar su peso sin degradar significativamente su calidad.
- Mantener un fondo completamente opaco.
- Guardarla en una ubicación coherente con la estructura actual del frontend, preferentemente `public/images/og/og-camba.png`.
- Garantizar que esté incluida en el build y sea accesible públicamente mediante HTTPS, sin autenticación.

## 3. Open Graph y Twitter Cards

Configurar las siguientes propiedades mediante el servicio SEO existente:

- `og:type`: website.
- `og:site_name`: Camba.
- `og:title`: Camba | Vestite distinto.
- `og:description`: Descubrí ropa, accesorios y perfumes para combinar a tu manera. Comprá online en Camba.
- `og:url`: URL canónica correspondiente.
- `og:image`: URL absoluta HTTPS de la imagen.
- `og:image:secure_url`: URL absoluta HTTPS de la imagen.
- `og:image:width`: 1200.
- `og:image:height`: 630.
- `og:image:type`: image/png, si se utiliza PNG.
- `og:image:alt`: Camba — Tienda online de ropa y accesorios.
- `og:locale`: es_UY.
- `twitter:card`: summary_large_image.
- `twitter:title`.
- `twitter:description`.
- `twitter:image`.
- `twitter:image:alt`.

Las etiquetas deberán estar presentes en el HTML inicial generado por SSR, sin depender de la ejecución de JavaScript en el navegador.

Evitar etiquetas duplicadas o contradictorias.

## 4. Comportamiento según la página

- **Inicio:** utilizar la nueva imagen Open Graph.
- **Tienda:** utilizar la imagen Open Graph predeterminada.
- **Productos:** conservar el SEO dinámico, utilizando el nombre, descripción, imagen principal y URL canónica del producto.
- **Productos sin imagen válida:** utilizar la imagen Open Graph predeterminada.
- **Otras páginas públicas:** utilizar la imagen predeterminada cuando no exista una específica.

No modificar innecesariamente las políticas de indexación de páginas privadas.

## 5. Compatibilidad y caché

Garantizar la compatibilidad con los sistemas de previsualización de:

- WhatsApp.
- Instagram.
- Facebook y Messenger.
- LinkedIn.
- Telegram.
- X (Twitter).
- Discord.

Revisar la configuración de caché de Cloudflare y Nginx únicamente si resulta necesario.

Considerar que las plataformas externas pueden almacenar las previsualizaciones anteriores en caché. Documentar cómo solicitar su actualización y utilizar una URL versionada para la imagen si corresponde.

## 6. Pruebas y validaciones

Implementar pruebas automatizadas que comprueben:

- Presencia de las etiquetas Open Graph en el HTML SSR.
- Existencia de una única etiqueta por propiedad cuando corresponda.
- URLs absolutas HTTPS.
- Accesibilidad de la imagen.
- Content-Type correcto.
- Dimensiones reales de 1200 × 630 píxeles.
- Metadata dinámica de los productos.
- Fallback cuando un producto no tiene una imagen válida.
- Ausencia de regresiones en SEO, SSR y navegación.

Validar también mediante solicitudes HTTP directas, simulando crawlers que no ejecutan JavaScript.

Ejecutar las pruebas relevantes del frontend y verificar que el build de producción incluya correctamente la imagen.

## 7. Restricciones

- No modificar el diseño actual de Camba.
- No modificar funcionalidades comerciales.
- No modificar el backend si no resulta necesario.
- No introducir dependencias innecesarias.
- Mantener la arquitectura actual.
- Respetar el pipeline CI/CD existente y su estrategia de despliegue selectivo.
- No realizar push, merge a main ni despliegue en producción sin mi autorización.
- No dar por verificadas funcionalidades que no hayan sido probadas realmente.

## 8. Entrega

Implementar completamente la solución, no limitarse a generar un plan.

Al finalizar, proporcionar:

- Causa del problema original.
- Archivos creados y modificados.
- Ubicación y peso final de la imagen.
- Etiquetas Open Graph resultantes.
- Evidencia del HTML generado mediante SSR.
- Resultados de las pruebas automatizadas.
- Comandos para verificar la implementación después del despliegue.
- Instrucciones para actualizar las previsualizaciones almacenadas en caché.
- Limitaciones o verificaciones pendientes en producción.

Continuar autónomamente hasta finalizar todas las tareas que puedan realizarse en el entorno disponible.

L2 — La imagen la tenes en Descargas\9b092174-ef5d-422d-9bb1-9569e386a10f.png


L3 — Follow-up request:

Antes de subir los cambios de Open Graph de Camba a producción, completá las siguientes comprobaciones y optimizaciones.

### 1. Optimización de la imagen

- Mantener las dimensiones exactas de 1200 × 630 px, sin deformaciones ni pérdida de contenido.
- Mantener el fondo completamente opaco.
- Reducir el peso actual de 752.571 bytes, intentando alcanzar menos de 300 KB sin pérdida visual significativa.
- Evaluar PNG optimizado y JPEG de alta calidad, priorizando la compatibilidad con las previsualizaciones de redes sociales.
- Actualizar la extensión y los metadatos correspondientes si cambia el formato.
- Comparar visualmente el resultado con el original.

### 2. Validación de Open Graph y Twitter Cards

- Verificar todas las etiquetas en el HTML inicial generado mediante Angular SSR, sin ejecutar JavaScript.
- Comprobar que no existan etiquetas duplicadas.
- Verificar que las URLs sean absolutas, HTTPS y del dominio canónico.
- Comprobar que la imagen sea accesible sin autenticación, con HTTP 200 y Content-Type correcto.
- Verificar los metadatos dinámicos de productos y el fallback a la imagen predeterminada.
- Simular solicitudes de Googlebot, facebookexternalhit, LinkedInBot, WhatsApp y Twitterbot.

### 3. Validación SEO existente

- Comprobar que robots.txt y sitemap.xml continúen funcionando correctamente.
- Conservar la generación dinámica del sitemap mediante Laravel y Spatie.
- Verificar que el sitemap incluya los productos publicados y excluya borradores y archivados.
- Comprobar que no existan regresiones en las URLs canónicas, los datos estructurados y las políticas de indexación.
- Mantener el comportamiento noindex de las páginas privadas.
- No duplicar ni reemplazar innecesariamente la implementación SEO existente.

### 4. Pruebas y despliegue

- Ejecutar las pruebas automatizadas correspondientes.
- Compilar el frontend en modo producción.
- Validar la solución utilizando el build SSR real, preferentemente dentro de Docker.
- Verificar que el CI/CD selectivo identifique correctamente los componentes afectados.
- No modificar el backend ni la infraestructura si no resulta necesario.

### 5. Entrega final

Informar:

- Peso original y optimizado de la imagen, con porcentaje de reducción.
- Formato y dimensiones finales.
- Archivos modificados.
- Resultados de las pruebas.
- Evidencia HTTP y del HTML SSR generado.
- Posibles regresiones o riesgos pendientes.
- Componentes que necesitarán desplegarse.

Realizá todas las correcciones necesarias hasta que las pruebas sean satisfactorias. No te limites a elaborar un informe.

No hagas push, merge a main ni despliegue en producción hasta que te autorice expresamente. Dejá todos los cambios preparados para su revisión.

L4 — Local work-unit evidence: base `7ea6960`, candidate `257bf0a`, 417 authored changed lines across 8 paths kept in one storefront slice. Docker image `sha256:04299b2cae7aaafc8c80b932fd82a87ed72fd349d52c6b54593011ea0b76c148`, 27 SSR checks passed. HTTP preview preservation passed; differential 13 paths in both HTTP-preview and configured HTTPS modes, and Chromium navigation passed. Playwright existing suite passed 6 both before and after; Laravel sitemap/robots passed 3 tests / 61 assertions with isolated locked dependencies and SQLite. CI selected `api=false web=true store=true admin=false infra=false` on the committed range; 60 required-gate combinations passed. Docs record raw SSR/HTTP evidence. Native assess high (Risk item 3, shared metadata hook); independent verification dispatched. No push, merge or production deployment.

L5 — Native review stopped before START (`managed_assets_outdated`). The provider offers only `sync --agent pi`; read-only dry run reports managed `engram` and `persona` components and four apply steps without exact destination paths. No global harness changes or review authority were created.

L6 — Independent verification passed both standalone SSR probes (27 HTTPS-origin cases and 1 HTTP-preview case) against a storefront snapshot whose `web/` tree was identical to `257bf0a`. No concrete storefront regression found. Product image availability beyond URL validation, actual third-party rendering/cache and post-deployment edge HTTPS remain unverified.
