<?php

use App\Http\Controllers\Seo\StoreSeoController;
use App\Http\Controllers\Settings\StoreContactController;
use App\Http\Controllers\Settings\StoreSettingsController;
use Illuminate\Support\Facades\Route;

Route::get('v1/store-info', [StoreSettingsController::class, 'publicInfo']);
Route::get('v1/seo/robots.txt', [StoreSeoController::class, 'robots']);
Route::get('v1/seo/{name}', [StoreSeoController::class, 'sitemap'])
    ->where('name', 'sitemap(?:-[a-f0-9]{16}-[1-9][0-9]*)?\.xml');
Route::post('v1/contact', StoreContactController::class)->middleware('throttle:store-contact');
