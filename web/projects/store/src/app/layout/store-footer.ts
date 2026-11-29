import { Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { environment } from '../../environments/environment';
import { StoreAnalytics } from '../core/seo/store-analytics';
import { productSorts } from '../features/catalog/application/catalog-query';

@Component({
  imports: [RouterLink],
  selector: 'store-footer',
  styleUrl: './store-footer.css',
  templateUrl: './store-footer.html',
})
export class StoreFooter {
  protected readonly analytics = inject(StoreAnalytics);
  protected readonly business = environment.business;
  readonly topHref = input.required<string>();
  protected readonly exploreSorts = (['best_sellers', 'price_asc', 'price_desc'] as const).map(
    sort => ({ sort, label: productSorts[sort] }),
  );
}
