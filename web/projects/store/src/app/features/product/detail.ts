import { useStoreMeta } from '../../core/seo/store-meta';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  computed,
  DOCUMENT,
  afterNextRender,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiClient, apiMessage, CART_CHANGED, formatMoney } from '@camba/shared';
import { catchError, firstValueFrom, map, of, startWith, switchMap } from 'rxjs';
import { CartApi, type Cart, type CartItem } from '../cart';
import { catalogParams, readCatalogQuery } from '../catalog';
import { ProductGrid } from '../catalog/product-grid';
import type { PageResult } from '../../shared/page-result';
import type { StoreProduct as Product } from '@camba/shared';
import { ProductPhoto } from '../../shared/product-photo';

interface CartFeedback {
  kind: 'idle' | 'working' | 'done' | 'error';
  message?: string;
}

type Confirmation = {
  updated: boolean;
  quantity: number;
  product: NonNullable<CartItem['product']>;
};

@Component({
  selector: 'store-product',
  imports: [RouterLink, ProductPhoto, ProductGrid],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './detail.html',
  styleUrls: ['./detail.css', './cart-dialog.css'],
})
export class StoreProduct {
  private readonly cartApi = inject(CartApi);
  private readonly view = inject(ChangeDetectorRef);
  private readonly document = inject(DOCUMENT);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly result = toSignal(
    this.route.data.pipe(map((data) => data['result'] as PageResult<Product>)),
    { requireSync: true },
  );
  protected readonly product = computed(() => {
    const result = this.result();
    return result.kind === 'ready' ? result.data : undefined;
  });
  protected readonly catalogQuery = toSignal(
    this.route.queryParamMap.pipe(map(readCatalogQuery)),
    { requireSync: true },
  );
  protected readonly backParams = computed(() => catalogParams(this.catalogQuery()));
  protected readonly relatedProducts = signal<Product[]>([]);
  protected readonly activePhoto = linkedSignal({ source: this.product, computation: () => 0 });
  protected readonly quantity = linkedSignal({
    source: this.product,
    computation: (): number | null => null,
  });
  protected readonly cart = linkedSignal({
    source: this.product,
    computation: (): CartFeedback => ({ kind: 'idle' }),
  });
  protected readonly confirmation = linkedSignal({
    source: this.product,
    computation: (): Confirmation | null => null,
  });
  protected readonly amount = formatMoney;
  protected readonly retryUrl = computed(() => {
    const segments = this.route.snapshot.url.map((segment) => segment.path);
    return this.router.serializeUrl(
      this.router.createUrlTree(['/', ...segments], {
        queryParams: this.backParams(),
      }),
    );
  });

  protected setQuantity(event: Event, stock: number): void {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) return;
    const requested = Number(input.value);
    const quantity = Number.isSafeInteger(requested) ? Math.min(Math.max(requested, 1), stock) : 1;
    this.quantity.set(quantity);
    input.value = String(quantity);
  }

  protected cycleCartFocus(event: KeyboardEvent, first: HTMLElement, last: HTMLElement): void {
    if (event.key !== 'Tab' || event.target !== (event.shiftKey ? first : last)) return;
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }

  constructor() {
    const api = inject(ApiClient);
    const slug = computed(() => this.product()?.slug);
    const related = toObservable(slug).pipe(
      switchMap((slug) => slug
        ? api.publicGet<{ data: Product[] }>(`/api/v1/products/${slug}/related`).pipe(
            map(({ data }) => data),
            catchError(() => of([])),
            startWith([]),
          )
        : of([])),
      takeUntilDestroyed(),
    );
    afterNextRender(() => related.subscribe((products) => this.relatedProducts.set(products)));

    useStoreMeta(() => {
      const product = this.product();
      if (product) {
        return {
          title: product.name,
          description:
            product.description?.trim().replace(/\s+/g, ' ').slice(0, 155) ||
            `Consultá el precio, las fotos y la disponibilidad de ${product.name} en Camba.`,
          canonical: `/producto/${product.slug}`,
          social: { image: product.images[0] },
        };
      }
      return this.result().kind === 'missing'
        ? {
            title: 'Producto no disponible',
            description: 'Explorá otros productos en la tienda Camba.',
            noindex: true,
          }
        : {
            title: 'Producto temporalmente no disponible',
            description: 'Volvé a intentar en unos instantes.',
            noindex: true,
          };
    });
  }

  protected async add(product: Product, dialog: HTMLDialogElement): Promise<void> {
    if (!product.in_stock || dialog.open || this.cart().kind === 'working') return;
    const quantity = this.quantity();
    this.cart.set({ kind: 'working' });
    try {
      const previous =
        quantity === null
          ? undefined
          : await firstValueFrom(
              this.cartApi
                .getCart()
                .pipe(
                  map(
                    ({ data }) =>
                      data.items.find((item) => item.product_id === product.id)?.quantity ?? 0,
                  ),
                ),
            ).catch((error) => {
              if (error instanceof HttpErrorResponse && error.status === 401) throw error;
              return undefined;
            });
      if (!dialog.isConnected || this.product()?.id !== product.id) return;
      const { data } = await firstValueFrom(
        quantity === null
          ? this.cartApi.addItem(product.id)
          : this.cartApi.updateItem(product.id, quantity),
      );
      this.document.defaultView?.dispatchEvent(new Event(CART_CHANGED));
      if (!dialog.isConnected || this.product()?.id !== product.id) return;
      const line = data.items.find((item) => item.product_id === product.id);
      if (!line?.product) {
        this.cart.set({
          kind: 'error',
          message: 'No pudimos confirmar el cambio. Revisá tu carrito.',
        });
        return;
      }
      if (previous === line.quantity) {
        this.cart.set({
          kind: 'done',
          message: 'Esa cantidad ya está en tu carrito.',
        });
        return;
      }
      this.confirmation.set({
        product: line.product,
        quantity: line.quantity,
        updated: quantity === null ? line.quantity > 1 : previous !== 0,
      });
      this.cart.set({ kind: 'idle' });
      this.view.detectChanges();
      dialog.showModal();
    } catch (error) {
      if (this.product()?.id !== product.id) return;
      if (error instanceof HttpErrorResponse && (error.status === 401 || error.status === 403)) {
        this.cart.set({ kind: 'idle' });
        await this.router.navigate(['/cuenta'], {
          queryParams: { volver: 'producto', producto: product.slug },
        });
        return;
      }
      let message =
        'No pudimos comprobar si se agregó. Revisá tu carrito antes de intentarlo de nuevo.';
      if (error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500) {
        message = apiMessage(error, 'No pudimos agregar el producto. Volvé a intentarlo.');
        if (error.status === 400)
          message = 'No pudimos acceder a tu carrito. Actualizá la página y volvé a intentar.';
        if (error.status === 404) message = 'El producto ya no está disponible.';
        if (error.status === 409)
          message = 'Tu sesión cambió. Actualizá la página antes de volver a intentar.';
        if (error.status === 422) {
          message =
            quantity === null
              ? 'No hay stock para agregar otra unidad. Revisá tu carrito.'
              : 'No hay stock para la cantidad elegida. Revisá tu carrito.';
          if (quantity === null && error.error?.errors?.quantity) {
            const atLimit = await firstValueFrom(
              this.cartApi
                .getCart()
                .pipe(
                  map(({ data }) =>
                    data.items.some(
                      (item) =>
                        item.product_id === product.id && item.quantity === item.product?.stock,
                    ),
                  ),
                ),
            ).catch(() => false);
            if (this.product() !== product) return;
            if (atLimit) {
              this.cart.set({
                kind: 'done',
                message: 'Ya tenés en el carrito todas las unidades disponibles.',
              });
              return;
            }
          }
        }
      }
      this.cart.set({ kind: 'error', message });
    }
  }
}
