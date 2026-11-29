<?php

return [
    'fiscal_name' => env('CAMBA_FISCAL_NAME'),
    'seo_indexable' => env('CAMBA_SEO_INDEXABLE', false),
    'google_analytics_id' => env('CAMBA_GA_MEASUREMENT_ID'),
    'timezone' => env('CAMBA_STORE_TIMEZONE', 'America/Montevideo'),
    'public_contact' => [
        'email' => env('CAMBA_PUBLIC_CONTACT_EMAIL'),
        'phone' => env('CAMBA_PUBLIC_CONTACT_PHONE'),
    ],
];
