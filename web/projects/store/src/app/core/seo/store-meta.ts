import { DOCUMENT, effect, inject, InjectionToken, makeStateKey, REQUEST, TransferState } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';

export const STORE_CANONICAL_ORIGIN = new InjectionToken<string>('Public storefront origin');
export const STORE_CANONICAL_ORIGIN_STATE = makeStateKey<string>('store-canonical-origin');

export function useStoreMeta(
  read: () => { title: string; description: string; canonical?: string; noindex?: boolean },
) {
  const title = inject(Title);
  const meta = inject(Meta);
  const document = inject(DOCUMENT);
  const request = inject(REQUEST, { optional: true });
  const origin =
    inject(STORE_CANONICAL_ORIGIN, { optional: true }) ||
    inject(TransferState).get(STORE_CANONICAL_ORIGIN_STATE, '') ||
    request?.url ||
    document.location?.origin;
  let canonical: HTMLLinkElement | null = null;
  effect((onCleanup) => {
    const state = read();
    title.setTitle(`${state.title} | Camba`);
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
    if (state.canonical) {
      canonical =
        document.head.querySelector('link[rel="canonical"]') ?? document.createElement('link');
      canonical.setAttribute('rel', 'canonical');
      canonical.setAttribute(
        'href',
        origin && /^https?:\/\//.test(origin)
          ? new URL(state.canonical, origin).href
          : state.canonical,
      );
      if (!canonical.parentNode) document.head.appendChild(canonical);
    }
    onCleanup(() => {
      if (canonical?.parentNode) canonical.parentNode.removeChild(canonical);
      meta.removeTag('name="description"');
      robots?.remove();
    });
  });
}
