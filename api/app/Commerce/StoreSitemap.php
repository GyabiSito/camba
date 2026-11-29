<?php

namespace App\Commerce;

use App\Models\Brand;
use App\Models\Category;
use App\Models\Product;
use Generator;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\File;
use Spatie\Sitemap\Sitemap;
use Spatie\Sitemap\SitemapIndex;
use Spatie\Sitemap\Tags\Url;

class StoreSitemap
{
    public const ROOT = 'sitemap.xml';

    private const URLS_PER_FILE = 2000;

    private const PAGES = [
        '/', '/tienda', '/envios', '/preguntas-frecuentes', '/contacto',
        '/terminos-y-condiciones', '/politica-de-privacidad', '/arrepentimiento',
    ];

    public function origin(): string
    {
        return rtrim((string) config('app.url'), '/');
    }

    public function path(string $name): string
    {
        return storage_path('app/private/seo/'.hash('sha256', $this->origin()).'/'.$name);
    }

    public function generate(bool $onlyIfMissing = false): bool
    {
        return Cache::lock('camba:store-sitemap', 600)->get(function () use ($onlyIfMissing): bool {
            $root = $this->path(self::ROOT);
            if ($onlyIfMissing && is_file($root)) {
                return true;
            }

            File::ensureDirectoryExists(dirname($root));
            $generation = bin2hex(random_bytes(8));
            $index = SitemapIndex::create();
            $batch = [];
            $part = 0;
            foreach ($this->urls() as $url) {
                $batch[] = $url;
                // Keeping one extra URL until a split is necessary preserves a regular urlset for small catalogs.
                if (count($batch) > self::URLS_PER_FILE) {
                    $next = array_pop($batch);
                    $this->writePart($index, $generation, ++$part, $batch);
                    $batch = [$next];
                }
            }

            if ($part > 0) {
                $this->writePart($index, $generation, ++$part, $batch);
            }
            File::replace($root, $part > 0 ? $index->render() : Sitemap::create()->add($batch)->render());

            // Keep previously advertised documents available beyond their HTTP cache lifetime.
            $expired = now()->subDays(2)->timestamp;
            foreach (File::glob(dirname($root).'/sitemap-*.xml') as $oldPath) {
                if (File::lastModified($oldPath) < $expired) {
                    File::delete($oldPath);
                }
            }

            return true;
        });
    }

    /** @return Generator<int, Url> */
    private function urls(): Generator
    {
        $origin = $this->origin();
        foreach (self::PAGES as $page) {
            yield Url::create($origin.$page);
        }

        foreach (['category' => Category::class, 'brand' => Brand::class] as $filter => $model) {
            $visible = $model::query()->where('active', true)->whereHas('products', fn ($query) => $query->published());
            foreach ($visible->select(['id', 'slug'])->lazyById(500) as $term) {
                yield Url::create($origin.'/tienda?'.$filter.'='.rawurlencode($term->slug));
            }
        }

        foreach (Product::query()->published()->select(['id', 'slug', 'updated_at'])->lazyById(500) as $product) {
            $url = Url::create($origin.'/producto/'.rawurlencode($product->slug));
            if ($product->updated_at !== null) {
                $url->setLastModificationDate($product->updated_at);
            }

            yield $url;
        }
    }

    /** @param list<Url> $batch */
    private function writePart(SitemapIndex $index, string $generation, int $part, array $batch): void
    {
        $name = "sitemap-$generation-$part.xml";
        File::replace($this->path($name), Sitemap::create()->add($batch)->render());
        $index->add($this->origin().'/'.$name);
    }
}
