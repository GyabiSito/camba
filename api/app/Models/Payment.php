<?php

namespace App\Models;

use App\Enums\PaymentStatus;
use Illuminate\Database\Eloquent\Model;

class Payment extends Model
{
    protected $casts = ['status' => PaymentStatus::class, 'amount_cents' => 'integer'];

    public function operationNumber(): ?string
    {
        return $this->provider_operation_number
            ?? (ctype_digit($this->provider_payment_id) ? $this->provider_payment_id : null);
    }

    public function mercadoPagoMailDetails(): array
    {
        $number = $this->operationNumber();

        return $number === null
            ? ['ID del pago de Mercado Pago' => $this->provider_payment_id]
            : ['N.º de operación de Mercado Pago' => $number];
    }
}
