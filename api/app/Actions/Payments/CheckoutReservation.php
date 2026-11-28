<?php

namespace App\Actions\Payments;

use App\Actions\Orders\QuoteCheckout;
use App\Enums\OrderStatus;
use App\Enums\ProductStatus;
use App\Logging\PaymentLog;
use App\Models\Order;
use App\Models\PaymentAttempt;
use App\Models\Product;
use Illuminate\Validation\ValidationException;
use Monolog\Level;

class CheckoutReservation
{
    public function __construct(private readonly QuoteCheckout $quote) {}

    /** Reserve an unpaid draft after rechecking the order snapshot under product locks. */
    public function reserve(Order $order): void
    {
        $lines = $order->items()->get(['product_id', 'quantity', 'unit_price_cents'])->toArray();
        try {
            [$quote, $products] = $this->quote->execute($lines, lock: true, deliveryAddressValidated: $order->address !== null);
        } catch (ValidationException) {
            abort(409, 'Cambió el stock disponible. Volvé al carrito para revisar tu compra.');
        }
        $shipping = collect($quote['shipping_options'])->firstWhere('method', $order->shipping_method);
        abort_if($shipping === null || $shipping['total_cents'] !== $order->total_cents
            || $shipping['shipping_cents'] !== $order->shipping_cents || $shipping['pickup_address'] !== $order->pickup_address
            || array_column($quote['items'], 'unit_price_cents') !== array_column($lines, 'unit_price_cents'),
            409, 'Cambiaron los precios o la entrega. Volvé al carrito para confirmar una compra nueva.');

        foreach ($products as $index => $product) {
            $product->decrement('stock', $lines[$index]['quantity']);
        }
        $order->reservation_expires_at = now()->addMinutes(config('checkout.checkout_pro_reservation_minutes'));
    }

    /** The caller holds the order lock and one transaction for both products and order. */
    public function adjust(Order $order, bool $restoring): bool
    {
        $lines = $order->items()->get()->keyBy('product_id');
        $products = Product::query()->whereKey($lines->keys()->all())->orderBy('id')->lockForUpdate()->get();
        if ($lines->isEmpty() || $products->count() !== $lines->count()) {
            return false;
        }
        foreach ($products as $product) {
            $quantity = $lines[$product->id]->quantity;
            if ($restoring ? $product->stock > 2147483647 - $quantity
                : ($product->stock < $quantity || $product->status !== ProductStatus::Published)) {
                return false;
            }
        }
        foreach ($products as $product) {
            $restoring ? $product->increment('stock', $lines[$product->id]->quantity)
                : $product->decrement('stock', $lines[$product->id]->quantity);
        }

        return true;
    }

    public function release(Order $order, string $reason, ?PaymentAttempt $attempt): void
    {
        if ($order->status !== OrderStatus::PendingPayment || $order->stock_released_at !== null
            || $order->reservation_expires_at === null || $order->paid_provider_payment_id !== null) {
            return;
        }
        if ($this->adjust($order, restoring: true)) {
            $order->stock_released_at = now();
            $order->status = OrderStatus::PaymentExpired;
            PaymentLog::transition('checkout.stock_released', $order, null, 'released', Level::Info, $reason, $attempt?->id);
        } else {
            $order->status = OrderStatus::PaymentReview;
            $order->payment_issues = array_values(array_unique([...($order->payment_issues ?? []), 'stock_release_conflict']));
            PaymentLog::transition('payment.evidence.flagged', $order, null, 'payment_review', Level::Warning, 'stock_release_conflict', $attempt?->id);
        }
    }
}
