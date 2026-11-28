<?php

namespace App\Http\Controllers\Identity;

use App\Actions\Cart\MergeGuestCart;
use App\Actions\Identity\RegisterBuyerAction;
use App\Http\Requests\Identity\AccountEmailRequest;
use App\Http\Requests\Identity\LoginRequest;
use App\Http\Requests\Identity\RegisterBuyerRequest;
use App\Http\Resources\Identity\UserResource;
use App\Models\User;
use Illuminate\Auth\Events\Verified;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Timebox;
use Illuminate\Validation\ValidationException;
use Throwable;

class AuthController
{
    private const PUBLIC_EMAIL_MINIMUM_MICROSECONDS = 300_000;

    public function register(RegisterBuyerRequest $request, RegisterBuyerAction $register): Response
    {
        (new Timebox)->call(
            fn () => $register->execute($request->safe()->only(['name', 'email', 'password'])),
            self::PUBLIC_EMAIL_MINIMUM_MICROSECONDS,
        );

        return response()->noContent(202)->header('Cache-Control', 'no-store');
    }

    public function login(LoginRequest $request, MergeGuestCart $mergeCart): Response
    {
        $guard = Auth::guard('web');
        $guestSessionId = $guard->guest() ? $request->session()->getId() : null;

        // Laravel checks credentials before the callback and rotates the session afterwards.
        if (! $guard->attemptWhen($request->validated(), function (User $user) use ($mergeCart, $guestSessionId): bool {
            if ($user->requires_verified_email && ! $user->hasVerifiedEmail()) {
                return false;
            }
            if ($guestSessionId !== null) {
                $mergeCart->execute($guestSessionId, $user->id);
            }

            return true;
        })) {
            throw ValidationException::withMessages(['email' => 'El correo o la contraseña no son correctos.']);
        }

        $request->session()->regenerate();

        return response()->noContent();
    }

    public function me(Request $request): UserResource
    {
        return new UserResource($request->user());
    }

    public function logout(Request $request): Response
    {
        Auth::guard('web')->logout();
        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return response()->noContent();
    }

    public function resendVerification(Request $request): Response
    {
        $buyer = $request->user();

        if (! $buyer->hasVerifiedEmail()) {
            try {
                $buyer->sendEmailVerificationNotification();
            } catch (Throwable $exception) {
                report($exception);
                abort(503, 'No se pudo solicitar la verificación. Intenta de nuevo más tarde.');
            }
        }

        return response()->noContent();
    }

    public function requestVerification(AccountEmailRequest $request): Response
    {
        (new Timebox)->call(function () use ($request): void {
            $buyer = User::query()->buyers()->where('email', $request->validated('email'))
                ->whereNull('email_verified_at')->first();
            try {
                $buyer?->sendEmailVerificationNotification();
            } catch (Throwable $exception) {
                Log::warning('Email verification dispatch failed.', ['exception_type' => $exception::class]);
            }
        }, self::PUBLIC_EMAIL_MINIMUM_MICROSECONDS);

        return response()->noContent(202)->header('Cache-Control', 'no-store');
    }

    public function verify(string $id, string $hash): Response
    {
        $verified = DB::transaction(function () use ($id, $hash): ?User {
            $user = User::query()->lockForUpdate()->findOrFail($id);
            abort_unless(hash_equals(sha1($user->getEmailForVerification()), $hash), 403);
            if ($user->hasVerifiedEmail() || ! $user->markEmailAsVerified()) {
                return null;
            }

            return $user;
        }, 3);

        if ($verified) {
            event(new Verified($verified));
        }

        return response()->noContent();
    }
}
