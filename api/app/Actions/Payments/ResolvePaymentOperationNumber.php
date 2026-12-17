<?php

namespace App\Actions\Payments;

use App\Logging\PaymentLog;
use App\Models\Order;
use App\Models\Payment;
use App\Models\PaymentAttempt;
use App\Payments\CheckoutProClient;
use InvalidArgumentException;
use RuntimeException;

class ResolvePaymentOperationNumber
{
    public function __construct(private readonly CheckoutProClient $client) {}

    public function execute(Order $order): void
    {
        if ($order->paid_at === null || $order->currency !== 'UYU' || $order->hasPaymentEvidenceConflict()
            || ! $this->client->isConfigured()) {
            return;
        }

        $payment = $order->originalMercadoPagoPayment();
        if ($payment === null || $payment->operationNumber() !== null || $payment->payment_attempt_id === null
            || $payment->amount_cents !== $order->total_cents) {
            return;
        }
        $attempt = PaymentAttempt::query()->where('order_id', $order->id)->find($payment->payment_attempt_id);
        if (! $attempt?->usesOrders() || $attempt->provider_order_id === null) {
            return;
        }

        try {
            $number = $this->client->findOperationNumber($order->reference, $attempt->id, $payment->amount_cents);
        } catch (RuntimeException|InvalidArgumentException $error) {
            PaymentLog::failure('payment.operation.lookup', PaymentLog::order($order), $error, $order->id, 'provider_unavailable');

            return;
        }
        if ($number !== null) {
            Payment::query()->whereKey($payment->id)->whereNull('provider_operation_number')
                ->update(['provider_operation_number' => $number]);
        }
    }
}
