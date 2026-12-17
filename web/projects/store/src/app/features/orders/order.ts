import { DOCUMENT, isPlatformBrowser, Location } from '@angular/common';
import { Component, computed, DestroyRef, inject, PLATFORM_ID, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { apiMessage, CART_CHANGED, formatDate, formatMoney } from '@camba/shared';
import { firstValueFrom, timer } from 'rxjs';
import { httpStatus } from '../../shared/data-access/api-contracts';
import { fulfilmentStatus, Order, orderStatus } from './data-access/order.models';
import { OrdersApi } from './data-access/orders.api';
import { checkoutProAvailability, paymentsEnabled } from '../../shared/payment-availability';

@Component({
  imports: [RouterLink],
  templateUrl: './order.html',
  styleUrls: ['../../shared/shopper.css', '../../shared/members-design.css'],
  host: { '(window:pageshow)': 'restoreFromCheckout($event)' },
})
export class OrderPage {
  protected readonly checkoutAvailable = checkoutProAvailability();
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly client = inject(OrdersApi);
  private readonly destroyRef = inject(DestroyRef);
  private readonly browser = inject(DOCUMENT).defaultView;
  private readonly inBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly reference = this.route.snapshot.paramMap.get('reference') ?? '';
  private readonly uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  private readonly rejectionAtDeparture = signal<string | undefined>(undefined);
  protected readonly returnMentionsPayment: boolean;
  private paymentKey?: string;
  private paidCartRefreshed = false;

  protected readonly order = signal<Order | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly paying = signal(false);
  protected readonly cancelling = signal(false);
  protected readonly confirmCancellation = signal(false);
  protected readonly notFound = signal(false);
  protected readonly error = signal('');
  protected readonly paymentError = signal('');
  protected readonly payerDocument = signal('');
  protected readonly message = signal('');
  protected readonly uncertain = signal(false);
  protected readonly returned = signal(false);
  protected readonly rejectionConfirmed = computed(() => {
    const order = this.order();
    const previous = this.rejectionAtDeparture();
    return order?.payment_state === 'rejected' && (!this.returned()
      || (previous !== undefined && !!order.payment_rejection && order.payment_rejection !== previous));
  });
  protected readonly canAttemptPayment = computed(() => this.checkoutAvailable() === true || this.checkoutAvailable() === null);
  protected readonly mayOpenPayment = computed(() => {
    const order = this.order();
    return this.canAttemptPayment() && order?.status === 'pending_payment' && !order.guest_access_expires_at
      && !order.checkout_cancelable && !order.payment_state && !this.returned();
  });
  protected readonly money = formatMoney;
  protected readonly date = formatDate;
  protected readonly states = orderStatus;
  protected readonly fulfilment = fulfilmentStatus;

  constructor() {
    // A browser hint can only keep reopening unavailable; it never confirms a payment.
    const query = this.route.snapshot.queryParamMap;
    const location = inject(Location);
    const state = location.getState() as { mpReturn?: 'check' | 'resume' } | null;
    const returned = !!state?.mpReturn || query.get('retorno') === 'mercadopago' ||
      (this.inBrowser && this.client.rejectionAtDeparture(this.reference, this.browser) !== undefined) || [
      'payment_id',
      'collection_id',
      'status',
      'collection_status',
      'external_reference',
      'preference_id',
      'order_id',
      'merchant_order_id',
      'payment_type',
      'processing_mode',
      'merchant_account_id',
      'site_id',
    ].some((parameter) => query.has(parameter));
    this.returnMentionsPayment = state?.mpReturn === 'check'
      || ['payment_id', 'collection_id'].some((key) => /^(\d+|PAY[A-Z0-9]+)$/.test(query.get(key) ?? ''))
      || ['status', 'collection_status'].some((key) => /^(approved|authorized|pending|in_process|in_mediation|rejected|cancelled|refunded|charged_back|processing|processed|action_required|failed|canceled|expired)$/i.test(query.get(key) ?? ''));
    this.returned.set(returned);
    if (returned) {
      location.replaceState('/pedidos/' + encodeURIComponent(this.reference), '', {
        ...state, mpReturn: this.returnMentionsPayment ? 'check' : 'resume',
      });
    }
    void this.initialize();
  }

  protected restoreFromCheckout(event: PageTransitionEvent) {
    if (!event.persisted || this.client.rejectionAtDeparture(this.reference, this.browser) === undefined) return;
    this.returned.set(true);
    this.paying.set(false);
    void this.initialize();
  }

  protected async initialize() {
    this.loading.set(true);
    await this.load();
    if (this.returned()) {
      this.rejectionAtDeparture.set(this.client.rejectionAtDeparture(this.reference, this.browser)
        ?? this.order()?.payment_rejection ?? '');
    }
    this.loading.set(false);
    const status = this.order()?.status;
    if (!this.inBrowser || !this.returned() || this.destroyRef.destroyed || await this.returnToCart()) return;
    if (this.order()?.reservation_expires_at && (status === 'pending_payment' || status === 'payment_review')) {
      await this.refreshPayment();
    }
  }

  private async load() {
    this.error.set('');
    if (!this.uuid.test(this.reference)) {
      this.notFound.set(true);
      return false;
    }
    try {
      const { data } = await firstValueFrom(this.client.get(this.reference));
      this.order.set(data);
      if (data.status === 'paid' && !this.paidCartRefreshed && this.inBrowser && !this.destroyRef.destroyed) {
        this.paidCartRefreshed = true;
        this.browser?.dispatchEvent(new Event(CART_CHANGED));
      }
      this.notFound.set(false);
      return true;
    } catch (error) {
      const status = httpStatus(error);
      if (status === 404 || status === 401 || status === 403) {
        this.order.set(null);
        this.notFound.set(true);
      } else {
        this.error.set(apiMessage(error, 'No pudimos cargar el pedido. Probá de nuevo.'));
      }
      return false;
    }
  }

  protected async refreshPayment() {
    if (this.busy() || this.paying() || this.cancelling()) return;
    this.busy.set(true);
    this.paymentError.set('');
    this.message.set(this.returned() ? '' : 'Estamos consultando el estado del pedido.');
    try {
      if (paymentsEnabled)
        await firstValueFrom(this.client.refreshPayment(this.reference, this.returned() && !this.returnMentionsPayment));
      if (!(await this.load())) {
        this.message.set('');
        return;
      }
      for (let attempt = 0; attempt < 10; attempt++) {
        if (await this.returnToCart()) return;
        if (!paymentsEnabled || !this.awaitingPayment() || this.destroyRef.destroyed) break;
        await firstValueFrom(timer(2500));
        if (this.destroyRef.destroyed) return;
        if (!(await this.load())) {
          this.message.set('');
          return;
        }
      }
      if (await this.returnToCart()) return;
      this.message.set(
        this.awaitingPayment() && this.order()?.payment_state !== 'pending'
          ? this.returned()
            ? 'Mercado Pago todavía no confirmó el resultado. Podés volver a este pedido en unos minutos.'
            : 'La confirmación puede demorar. Podés volver a consultar desde Tus compras.'
          : '',
      );
    } catch {
      await this.load();
      if (await this.returnToCart()) return;
      if (this.awaitingPayment()) {
        this.paymentError.set('Todavía no pudimos verificar el pago. Podés volver a este pedido en unos minutos.');
      }
      this.message.set('');
    } finally {
      this.busy.set(false);
    }
  }

  private async returnToCart() {
    if (this.destroyRef.destroyed || !this.returned() || !this.order()?.checkout_restartable) return false;
    return this.router.navigate(['/carrito'], { replaceUrl: true, state: { checkoutClosed: true } });
  }

  private awaitingPayment() {
    const order = this.order();
    return order?.status === 'payment_review'
      || (order?.status === 'pending_payment' && !this.rejectionConfirmed());
  }

  protected async cancelPayment() {
    if (!this.order()?.checkout_cancelable || this.busy() || this.paying() || this.cancelling()) return;
    this.cancelling.set(true);
    this.paymentError.set('');
    this.message.set('');
    try {
      const { data } = await firstValueFrom(this.client.cancelPayment(this.reference));
      this.confirmCancellation.set(false);
      await this.load();
      if (data.status === 'payment_expired' && this.order()?.checkout_restartable) {
        await this.router.navigate(['/carrito']);
      } else if (data.status !== 'paid') {
        this.message.set('Todavía no pudimos confirmar la cancelación. Consultá el estado antes de volver a pagar.');
      }
    } catch {
      this.paymentError.set('No pudimos confirmar la cancelación. Consultá el estado del pago.');
    } finally {
      this.cancelling.set(false);
    }
  }

  protected async openPayment() {
    if (
      !this.mayOpenPayment() ||
      this.paying() ||
      this.busy() ||
      this.cancelling() ||
      !this.browser
    )
      return;
    const payerDocument = this.order()?.checkout_accepts_identification
      ? this.payerDocument().replace(/[. -]/g, '')
      : '';
    if (payerDocument && !/^[0-9]{7,8}$/.test(payerDocument)) {
      this.paymentError.set('Ingresá una cédula uruguaya de 7 u 8 dígitos o dejá el campo vacío.');
      return;
    }
    this.paying.set(true);
    this.paymentError.set('');
    this.message.set('');
    try {
      this.paymentKey ??= this.browser.crypto.randomUUID();
      if (await this.client.redirectToPayment(
        this.reference, this.paymentKey, this.browser, this.order()?.payment_rejection, payerDocument,
      )) return;
      this.message.set(
        'Estamos preparando el enlace de pago. Probá abrirlo de nuevo en un momento.',
      );
      this.uncertain.set(true);
    } catch (error) {
      const status = httpStatus(error);
      if (status === 403) {
        await this.router.navigate(['/cuenta']);
      } else if (status === 409) {
        await this.load();
        this.uncertain.set(!!this.order()?.reservation_expires_at && this.order()?.status === 'pending_payment');
        if (!this.order()?.checkout_restartable) {
          this.paymentError.set(apiMessage(error, 'No pudimos abrir Mercado Pago. Revisá el estado del pedido.'));
        }
      } else {
        this.uncertain.set(true);
        this.paymentError.set(
          'No pudimos abrir Mercado Pago. Podés volver a solicitar el enlace.',
        );
      }
    } finally {
      this.paying.set(false);
    }
  }
}
