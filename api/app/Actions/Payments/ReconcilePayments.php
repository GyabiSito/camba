<?php

namespace App\Actions\Payments;

use App\Enums\OrderStatus;
use App\Enums\PaymentAttemptStatus;
use App\Logging\PaymentLog;
use App\Models\Order;
use App\Models\Payment;
use App\Models\PaymentAttempt;
use App\Models\PaymentWebhookEvent;
use App\Payments\CheckoutProClient;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use InvalidArgumentException;
use Monolog\Level;
use RuntimeException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Throwable;

class ReconcilePayments
{
    public function __construct(
        private readonly CheckoutProClient $client,
        private readonly ApplyPaymentEvidence $sync,
        private readonly ResolvePaymentOperationNumber $operationNumber,
    ) {}

    public function execute(): void
    {
        $budget = hrtime(true) + 45_000_000_000;
        $correlation = PaymentLog::attempt();
        $orderId = null;
        try {
            $events = PaymentWebhookEvent::query()->whereNull('processed_at')->where('next_attempt_at', '<=', now())
                ->orderBy('next_attempt_at')->orderBy('id')->limit(5)->pluck('id');
            foreach ($events as $id) {
                $correlation = hash('sha256', 'webhook:'.$id);
                $this->processEvent($id, $correlation);
                if (hrtime(true) >= $budget) {
                    return;
                }
            }

            $correlation = PaymentLog::attempt();
            $orders = $this->dueOrders()->orderByRaw('COALESCE(payment_reconcile_at, reservation_expires_at)')->orderBy('id')->limit(3)->pluck('id');
            foreach ($orders as $id) {
                $orderId = $id;
                $correlation = PaymentLog::attempt();
                $this->reconcileOrder($id, $correlation);
                if (hrtime(true) >= $budget) {
                    return;
                }
            }
        } catch (Throwable $error) {
            PaymentLog::failure('payment.reconcile', $correlation, $error, $orderId);

            throw $error;
        }
    }

    private function processEvent(int $id, string $correlation): void
    {
        $token = (string) Str::uuid();
        $claimed = PaymentWebhookEvent::query()->whereKey($id)->whereNull('processed_at')
            ->where('next_attempt_at', '<=', now())->update([
                'lease_token' => $token,
                'next_attempt_at' => now()->addMinutes(5),
                'attempts' => DB::raw('attempts + 1'),
            ]);
        if ($claimed !== 1) {
            return;
        }

        $event = PaymentWebhookEvent::query()->findOrFail($id);
        $lease = PaymentWebhookEvent::query()->whereKey($id)->where('lease_token', $token);
        try {
            $snapshot = $event->provider_order_id === null ? null : $this->client->order($event->provider_order_id);
            $payment = $snapshot === null ? $this->client->payment($event->provider_payment_id) : null;
        } catch (RuntimeException|InvalidArgumentException $error) {
            PaymentLog::failure('payment.webhook.lookup', $correlation, $error, reason: 'provider_unavailable');
            $lease->update([
                'lease_token' => null,
                'result' => 'provider_unavailable',
                'next_attempt_at' => now()->addMinutes(min(60, 2 ** min(6, $event->attempts))),
            ]);

            return;
        }

        $result = match (true) {
            $snapshot !== null => $this->applyOrder($snapshot),
            isset($payment['attempt_id']) && PaymentAttempt::query()->whereKey($payment['attempt_id'])
                ->where('checkout_protocol', 'orders')->exists() => 'orders_payment_requires_order',
            default => $this->sync->execute($payment['reference'], [$payment]),
        };
        $lease->update(['lease_token' => null, 'result' => $result, 'processed_at' => now()]);
    }

    private function applyOrder(array $snapshot): string
    {
        return $this->sync->execute($snapshot['order_reference'], [], providerOrders: [$snapshot]);
    }

    public function confirmOnBuyerRefresh(Order $order, bool $closeUnpaid = false): void
    {
        if (! in_array($order->status, [OrderStatus::PendingPayment, OrderStatus::PaymentReview], true)
            || $order->reservation_expires_at === null || ! $this->client->isConfigured()
            || ($order->payment_reconcile_failures > 0 && $order->payment_reconcile_at?->isFuture())) {
            return;
        }

        $attempt = PaymentAttempt::query()->where('order_id', $order->id)->latest('id')->first();
        if (! $attempt?->usesOrders() || $attempt->provider_order_id === null
            || ! Cache::add('checkout-buyer-refresh:'.$order->id, true, 15)) {
            return;
        }

        try {
            $snapshot = $this->client->order($attempt->provider_order_id);
        } catch (RuntimeException|InvalidArgumentException $error) {
            PaymentLog::failure('payment.refresh.lookup', PaymentLog::order($order), $error, $order->id,
                'provider_unavailable', $order->reference, $attempt->id);

            return;
        }

        if ($snapshot['order_reference'] !== $order->reference || $snapshot['attempt_id'] !== $attempt->id
            || $snapshot['amount_cents'] !== $order->total_cents || $order->currency !== 'UYU') {
            return;
        }
        if ($closeUnpaid && $snapshot['unpaid_checkout'] && ! $attempt->status->closed()
            && $order->status === OrderStatus::PendingPayment && ! $order->hasBlockingCheckoutPayment()
            && ! $order->hasPaymentEvidenceConflict()
            && ($attempt->provider_order_updated_at === null || strcmp($snapshot['updated_at'], $attempt->provider_order_updated_at) >= 0)) {
            try {
                $snapshot = $this->cancelAndRead($order, $attempt);
            } catch (RuntimeException|InvalidArgumentException $error) {
                PaymentLog::failure('payment.order.cancel_lookup', PaymentLog::order($order), $error, $order->id,
                    'provider_unavailable', $order->reference, $attempt->id);

                return;
            }
        }
        $this->applyOrder($snapshot);
    }

    public function cancel(Order $order): void
    {
        $attempt = PaymentAttempt::where('order_id', $order->id)->latest('id')->first();
        abort_unless($attempt?->usesOrders() && $attempt->provider_order_id !== null, 409, 'Este pago no se puede cancelar desde Camba.');
        if ($order->status !== OrderStatus::PendingPayment || $attempt->status->closed()) {
            return;
        }
        try {
            $snapshot = $this->client->order($attempt->provider_order_id);
            abort_unless($snapshot['order_reference'] === $order->reference && $snapshot['attempt_id'] === $attempt->id
                && $snapshot['amount_cents'] === $order->total_cents && $order->currency === 'UYU', 409, 'La orden de Mercado Pago no coincide.');
            if (in_array($snapshot['state'], ['created', 'action_required'], true)) {
                $snapshot = $this->cancelAndRead($order, $attempt);
            }
            $this->applyOrder($snapshot);
        } catch (RuntimeException|InvalidArgumentException $error) {
            if ($error instanceof HttpExceptionInterface) {
                throw $error;
            }
            PaymentLog::failure('payment.order.cancel_lookup', PaymentLog::order($order), $error, $order->id,
                'provider_unavailable', $order->reference, $attempt->id);
        }
    }

    private function cancelAndRead(Order $order, PaymentAttempt $attempt): array
    {
        try {
            $this->client->cancelOrder($attempt->provider_order_id, $attempt->provider_create_key);
        } catch (RuntimeException|InvalidArgumentException $error) {
            PaymentLog::failure('payment.order.cancel', PaymentLog::order($order), $error, $order->id,
                'cancel_result_unknown', $order->reference, $attempt->id);
        }

        // Only the authoritative GET can release stock, including when the cancellation response was lost.
        return $this->client->order($attempt->provider_order_id);
    }

    private function reconcileOrder(int $id, string &$correlation): void
    {
        $order = DB::transaction(function () use ($id, &$correlation): ?Order {
            $order = $this->dueOrders()->whereKey($id)->lockForUpdate()->first();
            if ($order === null) {
                return null;
            }
            $correlation = PaymentLog::order($order);
            $order->forceFill([
                'payment_reconcile_token' => (string) Str::uuid(),
                'payment_reconcile_at' => now()->addMinutes(5),
            ])->save();
            // StartPayment holds this order lock before persisting an attempt or calling the provider.
            if (! $this->client->isConfigured()
                && ! PaymentAttempt::query()->where('order_id', $id)->exists()
                && ! Payment::query()->where('order_id', $id)->exists()) {
                $this->sync->execute($order->reference, [], $order->payment_reconcile_token, now(), complete: true);

                return null;
            }
            // A worker can die after the provider accepted a POST. Never replay that POST.
            $interrupted = PaymentAttempt::query()->where('order_id', $id)->where('status', PaymentAttemptStatus::Initiating->value)
                ->where('updated_at', '<', now()->subSeconds(30))->first();
            if ($interrupted !== null) {
                $interrupted->forceFill(['status' => PaymentAttemptStatus::Uncertain])->save();
                PaymentLog::transition('payment.attempt.changed', $order, PaymentAttemptStatus::Initiating->value,
                    PaymentAttemptStatus::Uncertain->value, Level::Warning, 'interrupted_attempt', $interrupted->id,
                );
            }

            return $order;
        }, 3);
        if ($order === null) {
            return;
        }

        $checkedAt = now();
        $ids = Payment::query()->where('order_id', $id)->pluck('provider_payment_id')
            ->filter(CheckoutProClient::isNumericId(...))->values()->all();
        [$ordersAttempts, $preferences] = PaymentAttempt::query()->where('order_id', $id)->get()
            ->partition(fn (PaymentAttempt $attempt) => $attempt->usesOrders());
        $complete = true;
        $snapshots = [];
        foreach ($ordersAttempts as $attempt) {
            if ($attempt->status === PaymentAttemptStatus::Failed && $attempt->provider_order_id === null) {
                continue;
            }
            try {
                $providerId = $attempt->provider_order_id ?? $this->client->searchOrderId(
                    CheckoutProClient::attemptReference($order->reference, $attempt->id), $attempt->created_at,
                );
                if ($providerId !== null) {
                    $snapshots[] = $this->client->order($providerId);
                } elseif ($attempt->status === PaymentAttemptStatus::Initiating || $attempt->expires_at->copy()->addMinute()->gt($checkedAt)) {
                    $complete = false;
                }
            } catch (RuntimeException|InvalidArgumentException $error) {
                PaymentLog::failure('payment.order.lookup', $correlation, $error, $id, 'provider_unavailable', $order->reference, $attempt->id);
                $complete = false;
            }
        }
        try {
            $references = $order->checkout_managed
                ? $preferences->map(fn (PaymentAttempt $attempt) => CheckoutProClient::attemptReference($order->reference, $attempt->id))->all()
                : [$order->reference];
            foreach ($references as $reference) {
                $ids = array_values(array_unique([...$ids, ...$this->client->searchIds($reference)]));
                if (count($ids) > 12) {
                    break;
                }
            }
        } catch (RuntimeException|InvalidArgumentException $error) {
            PaymentLog::failure('payment.reconcile.lookup', $correlation, $error, $id, 'provider_unavailable');
            $complete = false;
        }
        // ponytail: A payment with more than 12 candidate IDs needs operator review; never release on incomplete evidence.
        if (count($ids) > 12) {
            PaymentLog::write(Level::Warning, 'payment.reconcile.rejected', $correlation, $id, 'provider_candidate_limit');
            $this->sync->execute($order->reference, [], $order->payment_reconcile_token, $checkedAt,
                incompleteReason: 'provider_candidate_limit', providerOrders: $snapshots);

            return;
        }
        sort($ids, SORT_STRING);
        $evidence = [];
        foreach ($ids as $paymentId) {
            try {
                $evidence[] = $this->client->payment($paymentId);
            } catch (RuntimeException|InvalidArgumentException $error) {
                if ($complete) {
                    PaymentLog::failure('payment.reconcile.lookup', $correlation, $error, $id, 'provider_unavailable');
                }
                $complete = false;
            }
        }
        $result = $this->sync->execute($order->reference, $evidence, $order->payment_reconcile_token, $checkedAt, $complete,
            providerOrders: $snapshots);
        if ($result === 'verified' && $order->paid_at !== null) {
            $this->operationNumber->execute($order->refresh());
        }
    }

    /** @return Builder<Order> */
    private function dueOrders(): Builder
    {
        return Order::query()->where(function (Builder $due): void {
            $due->where('payment_reconcile_at', '<=', now())->orWhere(function (Builder $expired): void {
                $expired->whereNull('payment_reconcile_at')->where('status', OrderStatus::PendingPayment->value)
                    ->where('reservation_expires_at', '<=', now()->subMinute());
            });
        });
    }
}
