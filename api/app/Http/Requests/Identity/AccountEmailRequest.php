<?php

namespace App\Http\Requests\Identity;

class AccountEmailRequest extends LoginRequest
{
    public function rules(): array
    {
        return ['email' => parent::rules()['email']];
    }
}
