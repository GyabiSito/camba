<?php

namespace App\Http\Controllers\Seo;

use App\Commerce\StoreSitemap;
use Illuminate\Http\Response;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

class StoreSeoController
{
    public function robots(StoreSitemap $sitemap): Response
    {
        $rules = config('store.seo_indexable') && str_starts_with($sitemap->origin(), 'https://')
            ? "Allow: /\n\nSitemap: ".$sitemap->origin().'/'.StoreSitemap::ROOT."\n"
            : "Disallow: /\n";

        return response("User-agent: *\n".$rules, 200, [
            'Content-Type' => 'text/plain; charset=UTF-8',
            'Cache-Control' => 'public, max-age=600',
        ]);
    }

    public function sitemap(StoreSitemap $sitemap, string $name): BinaryFileResponse
    {
        $path = $sitemap->path($name);
        $isRoot = $name === StoreSitemap::ROOT;
        if ($isRoot && ! is_file($path)) {
            abort_unless($sitemap->generate(onlyIfMissing: true), 503, '', ['Retry-After' => '30']);
        }
        abort_unless(is_file($path), 404);

        return response()->file($path, [
            'Content-Type' => 'application/xml; charset=UTF-8',
            'Cache-Control' => $isRoot ? 'public, max-age=600' : 'public, max-age=86400',
        ]);
    }
}
