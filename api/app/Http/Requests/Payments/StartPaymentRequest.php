<?php

namespace App\Http\Requests\Payments;

use App\Http\Requests\Orders\OrderSessionRequest;
use App\Logging\PaymentLog;
use Illuminate\Contracts\Validation\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class StartPaymentRequest extends OrderSessionRequest
{
    protected function failedValidation(Validator $validator)
    {
        try {
            parent::failedValidation($validator);
        } catch (ValidationException $error) {
            PaymentLog::failure('payment.start', PaymentLog::attempt(), $error);

            throw $error;
        }
    }

    protected function prepareForValidation(): void
    {
        parent::prepareForValidation();
        $this->merge(['idempotency_key' => Str::lower($this->header('Idempotency-Key', ''))]);
        $document = $this->input('payer_document');
        if (is_string($document)) {
            $document = str_replace(['.', '-', ' '], '', $document);
            $this->merge(['payer_document' => $document === '' ? null : $document]);
        }
    }

    /** @return array<string, list<string>> */
    public function rules(): array
    {
        return [
            'idempotency_key' => ['required', 'uuid'],
            'payer_document' => ['nullable', 'string', 'regex:/\A[0-9]{7,8}\z/'],
            'amount_cents' => ['missing'],
            'total_cents' => ['missing'],
            'payment_id' => ['missing'],
            'provider_payment_id' => ['missing'],
            'currency' => ['missing'],
            'status' => ['missing'],
            'user_id' => ['missing'],
        ];
    }
}
