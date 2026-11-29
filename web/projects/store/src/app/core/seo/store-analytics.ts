import { afterNextRender, computed, DOCUMENT, effect, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationCancel, NavigationEnd, NavigationError, NavigationStart, Router } from '@angular/router';
import { demoMode } from '@camba/shared';
import { readPublicStoreInfo } from '../../shared/data-access/public-store-info';
import { analyticsPath } from './store-paths';

type AnalyticsChoice = 'accepted' | 'declined';
const preferenceKey = 'camba:analytics-preference';

type GoogleWindow = Window & {
  dataLayer?: IArguments[];
  gtag?: (...args: unknown[]) => void;
  [key: `ga-disable-${string}`]: boolean | undefined;
};

@Injectable({ providedIn: 'root' })
export class StoreAnalytics {
  private readonly document = inject(DOCUMENT);
  private readonly router = inject(Router);
  private readonly browser = this.document.defaultView as GoogleWindow | null;
  private readonly storeInfo = readPublicStoreInfo();
  private readonly id = signal<string | null>(null);
  private readonly path = signal<string | null>(null);
  private readonly choice = signal<AnalyticsChoice | null>(null);
  private readonly choosing = signal(false);
  private lastPage: string | null = null;
  private initialized = false;

  readonly controlsAvailable = computed(() => !!this.id() && !!this.path());
  readonly showChoices = computed(() => this.controlsAvailable() && (this.choosing() || !this.choice()));

  constructor() {
    const info = this.storeInfo.pipe(takeUntilDestroyed());
    afterNextRender(() => {
      const browser = this.browser;
      if (!browser || demoMode) return;
      try {
        const saved = browser.localStorage.getItem(preferenceKey);
        if (saved === 'accepted' || saved === 'declined') this.choice.set(saved);
      } catch {
        // A browser that blocks storage can still make a choice for the current visit.
      }

      this.path.set(analyticsPath(this.router.url));
      info.subscribe((store) => {
        const id = store?.google_analytics_id;
        if (id && /^G-[A-Z0-9]{4,20}$/.test(id)) this.id.set(id);
      });
    });

    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationStart && !analyticsPath(event.url)) {
        this.disableTag(true);
        this.path.set(null);
      } else if (event instanceof NavigationEnd) {
        this.path.set(analyticsPath(event.urlAfterRedirects));
      } else if (event instanceof NavigationCancel || event instanceof NavigationError) {
        this.path.set(analyticsPath(this.router.url));
      }
    });

    effect(() => {
      const id = this.id();
      const path = this.path();
      const choice = this.choice();
      if (id && this.browser && path && choice === 'accepted') {
        this.track(id, path, this.browser);
      } else {
        this.disableTag(true);
        this.lastPage = null;
      }
    });
  }

  openPreferences(): void {
    this.choosing.set(true);
  }

  choose(choice: AnalyticsChoice): void {
    this.choice.set(choice);
    this.choosing.set(false);
    if (choice === 'declined') this.disableTag(true);
    try {
      this.browser?.localStorage.setItem(preferenceKey, choice);
    } catch {
      // The choice still applies to the current visit.
    }
  }

  private disableTag(disabled: boolean): void {
    const id = this.id();
    if (id && this.browser) this.browser[`ga-disable-${id}`] = disabled;
  }

  private track(id: string, path: string, browser: GoogleWindow): void {
    const page = browser.location.origin + path;
    const referrer = URL.parse(this.document.referrer);
    const initialReferrer = referrer && /^https?:$/.test(referrer.protocol) ? referrer.origin : '';
    this.disableTag(false);
    if (!this.initialized) {
      this.initialized = true;
      const dataLayer = browser.dataLayer ??= [];
      browser.gtag = function () { dataLayer.push(arguments); };
      browser.gtag('consent', 'default', {
        analytics_storage: 'granted',
        ad_storage: 'denied',
        ad_user_data: 'denied',
        ad_personalization: 'denied',
      });
      browser.gtag('js', new Date());
      browser.gtag('config', id, {
        send_page_view: false,
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
        page_location: page,
        page_referrer: initialReferrer,
      });

      const script = this.document.createElement('script');
      script.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(id);
      script.async = true;
      script.referrerPolicy = 'no-referrer';
      this.document.head.appendChild(script);
    }

    if (page !== this.lastPage) {
      browser.gtag?.('event', 'page_view', {
        page_location: page,
        page_referrer: this.lastPage ?? initialReferrer,
      });
      this.lastPage = page;
    }
  }
}
