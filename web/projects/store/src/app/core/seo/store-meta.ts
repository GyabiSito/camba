import { DOCUMENT, effect, inject, InjectionToken, makeStateKey, REQUEST, TransferState } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';

export const STORE_CANONICAL_ORIGIN = new InjectionToken<string>('Public storefront origin');
export const STORE_CANONICAL_ORIGIN_STATE = makeStateKey<string>('store-canonical-origin');

type StorePageMeta = {
  title: string;
  description: string;
  canonical?: string;
  noindex?: boolean;
  documentTitle?: string;
  social?: { title?: string; description?: string; image?: { url: string; alt?: string | null } };
};

const defaultSocialImage = '/images/og/og-camba.jpg';
const defaultSocialAlt = 'Camba — Tienda online de ropa y accesorios.';

function socialImageUrl(value: string | undefined, origin: string): string | undefined {
  if (!value || /[\s\\\u0000-\u001f\u007f]|%(?![\da-f]{2})/i.test(value)) return undefined;
  if (!/^\/(?!\/)|^https:\/\/[^/?#]+/i.test(value)) return undefined;
  const url = URL.parse(value, origin);
  return url?.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
}

export function useStoreMeta(read: () => StorePageMeta) {
  const title = inject(Title);
  const meta = inject(Meta);
  const document = inject(DOCUMENT);
  const request = inject(REQUEST, { optional: true });
  const origin =
    inject(STORE_CANONICAL_ORIGIN, { optional: true }) ||
    inject(TransferState).get(STORE_CANONICAL_ORIGIN_STATE, '') ||
    request?.url ||
    document.location?.origin;
  effect((onCleanup) => {
    const state = read();
    const pageTitle = `${state.title} | Camba`;
    title.setTitle(state.documentTitle ?? pageTitle);
    meta.updateTag({ name: 'description', content: state.description });
    const robots = state.noindex
      ? document.head.querySelector<HTMLMetaElement>('meta[data-store-page-robots]') ?? document.createElement('meta')
      : null;
    if (robots) {
      robots.name = 'robots';
      robots.content = 'noindex';
      robots.setAttribute('data-store-page-robots', request ? 'ssr' : '');
      if (!robots.parentNode) document.head.appendChild(robots);
    }
    let canonical: HTMLLinkElement | undefined;
    const socialTags: (HTMLMetaElement | null)[] = [];
    if (state.canonical) {
      const url = origin && /^https?:\/\//.test(origin) ? new URL(state.canonical, origin).href : state.canonical;
      canonical =
        document.head.querySelector('link[rel="canonical"]') ?? document.createElement('link');
      canonical.rel = 'canonical';
      canonical.setAttribute('href', url);
      if (!canonical.parentNode) document.head.appendChild(canonical);
    }

    // Local HTTP previews keep their existing canonical without advertising insecure social URLs.
    const socialCanonical = URL.parse(canonical?.getAttribute('href') ?? '');
    if (socialCanonical?.protocol === 'https:') {
      const socialTitle = state.social?.title ?? pageTitle;
      const description = state.social?.description ?? state.description;
      const productImage = socialImageUrl(state.social?.image?.url, socialCanonical.origin);
      const image = productImage ?? new URL(defaultSocialImage, socialCanonical).href;
      const alt = productImage ? state.social?.image?.alt?.trim() || state.title : defaultSocialAlt;
      const og = {
        type: 'website', site_name: 'Camba', title: socialTitle, description, url: socialCanonical.href,
        image, 'image:secure_url': image, 'image:alt': alt, locale: 'es_UY',
        ...(!productImage && { 'image:width': '1200', 'image:height': '630', 'image:type': 'image/jpeg' }),
      };
      const twitter = { card: 'summary_large_image', title: socialTitle, description, image, 'image:alt': alt };
      for (const [key, content] of Object.entries(og)) {
        socialTags.push(meta.updateTag({ property: `og:${key}`, content }));
      }
      for (const [key, content] of Object.entries(twitter)) {
        socialTags.push(meta.updateTag({ name: `twitter:${key}`, content }));
      }
    }
    onCleanup(() => {
      canonical?.remove();
      for (const tag of socialTags) tag?.remove();
      meta.removeTag('name="description"');
      robots?.remove();
    });
  });
}
