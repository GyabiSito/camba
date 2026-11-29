<?php

use App\Enums\OrderStatus;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('orders', function (Blueprint $table): void {
            $table->timestamp('reservation_expires_at')->nullable()->change();
        });
    }

    public function down(): void
    {
        // Prepared orders never took stock. Close them before the old code can release it.
        DB::table('orders')->whereNull('reservation_expires_at')->update([
            'status' => OrderStatus::PaymentExpired->value,
            'stock_released_at' => now(),
            'reservation_expires_at' => DB::raw('created_at'),
        ]);
        Schema::table('orders', function (Blueprint $table): void {
            $table->timestamp('reservation_expires_at')->nullable(false)->change();
        });
    }
};
