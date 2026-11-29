<?php

namespace App\Http\Requests\Identity;

use App\Rules\PasswordRules;

class RegisterBuyerRequest extends LoginRequest
{
    public function rules(): array
    {
        $rules = parent::rules();

        return [
            ...$rules,
            'name' => ['required', 'string', 'max:120'],
            'password' => [...PasswordRules::replacement(), 'confirmed'],
            'role' => ['missing'],
        ];
    }
}
