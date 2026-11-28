<?php

namespace App\Actions\Identity;

use App\Models\CommerceNotice;
use App\Models\User;
use Illuminate\Auth\Events\Registered;
use Illuminate\Support\Facades\DB;
use Throwable;

class RegisterBuyerAction
{
    /**
     * @param  array{name: string, email: string, password: string}  $data
     */
    public function execute(array $data): void
    {
        $user = DB::transaction(function () use ($data): ?User {
            $user = User::query()->createOrFirst(['email' => $data['email']], [
                'name' => $data['name'],
                'password' => $data['password'],
            ]);
            if (! $user->wasRecentlyCreated) {
                return null;
            }
            $user->forceFill(['requires_verified_email' => true])->save();

            // The existing scheduler queues the welcome only after this transaction commits.
            CommerceNotice::query()->createOrFirst(['dedup_key' => 'mail:buyer_welcome:user:'.$user->id], [
                'channel' => 'mail',
                'kind' => CommerceNotice::BUYER_WELCOME,
                'subject_type' => 'user',
                'subject_id' => $user->id,
                'source_hash' => hash('sha256', $user->getEmailForVerification()),
                'state' => 'pending',
                'available_at' => now(),
            ]);

            return $user;
        }, 3);

        if ($user !== null) {
            try {
                event(new Registered($user));
            } catch (Throwable $exception) {
                report($exception);
            }
        }
    }
}
