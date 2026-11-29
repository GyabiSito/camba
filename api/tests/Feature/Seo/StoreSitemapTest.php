<?php

namespace Tests\Feature\Seo;

use App\Models\Brand;
use App\Models\Category;
use App\Models\Product;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Str;
use Tests\TestCase;

class StoreSitemapTest extends TestCase
{
    use RefreshDatabase;

    private const ORIGIN = 'https://camba.example.test';

    private const ROOT = '/api/v1/seo/sitemap.xml';

    private int $categoryId;

    protected function setUp(): void
    {
        parent::setUp();
        $storage = sys_get_temp_dir().'/camba-sitemap-'.Str::uuid();
        $this->beforeApplicationDestroyed(fn () => File::deleteDirectory($storage));
        $this->app->useStoragePath($storage);
        config(['app.url' => self::ORIGIN]);
        $this->categoryId = Category::create(['name' => 'Remeras', 'slug' => 'remeras', 'active' => true])->id;
    }

    public function test_sitemap_starts_on_first_request_and_refreshes_published_urls_at_the_next_run(): void
    {
        $brand = Brand::create(['name' => 'Taller', 'slug' => 'taller', 'active' => true]);
        $published = Product::forceCreate([
            ...$this->product('publicada', 'published'), 'brand_id' => $brand->id, 'updated_at' => '2026-11-28 13:00:00',
        ]);
        Product::forceCreate($this->product('borrador', 'draft'));
        Product::forceCreate($this->product('archivada', 'archived'));

        $xml = $this->xml(self::ROOT);
        $urls = $this->urls($xml);
        $this->assertContains(self::ORIGIN.'/', $urls);
        $this->assertContains(self::ORIGIN.'/terminos-y-condiciones', $urls);
        $this->assertContains(self::ORIGIN.'/politica-de-privacidad', $urls);
        $this->assertContains(self::ORIGIN.'/tienda?category=remeras', $urls);
        $this->assertContains(self::ORIGIN.'/tienda?brand=taller', $urls);
        $this->assertContains(self::ORIGIN.'/producto/publicada', $urls);
        $this->assertStringContainsString('<lastmod>2026-11-28T13:00:00+00:00</lastmod>', $xml);
        $this->assertNotContains(self::ORIGIN.'/producto/borrador', $urls);
        $this->assertNotContains(self::ORIGIN.'/producto/archivada', $urls);
        $this->assertNotContains(self::ORIGIN.'/checkout', $urls);
        $this->assertNotContains(self::ORIGIN.'/cuenta', $urls);

        $published->forceFill(['status' => 'archived'])->save();
        Product::forceCreate($this->product('nueva', 'published'));
        $this->assertSame($xml, $this->xml(self::ROOT));
        $this->artisan('camba:sitemap')->assertSuccessful();
        $urls = $this->urls($this->xml(self::ROOT));
        $this->assertContains(self::ORIGIN.'/producto/nueva', $urls);
        $this->assertNotContains(self::ORIGIN.'/producto/publicada', $urls);
        $this->assertNotContains(self::ORIGIN.'/tienda?brand=taller', $urls);

        $schedule = collect(app(Schedule::class)->events())->first(fn ($event) => str_contains($event->command, 'camba:sitemap'));
        $this->assertSame('0 3 * * *', $schedule->expression);
        $this->assertSame('America/Montevideo', $schedule->timezone);
        $this->assertSame('2026-11-29T06:00:00Z', $schedule->nextRunDate(Carbon::parse('2026-11-29T05:59:00Z'))->utc()->toIso8601ZuluString());
    }

    public function test_large_sitemaps_keep_every_product_and_old_parts_remain_readable(): void
    {
        foreach (array_chunk(range(1, 2001), 100) as $batch) {
            DB::table('products')->insert(array_map(fn ($id) => $this->product('remera-'.$id, 'published'), $batch));
        }
        $index = $this->xml(self::ROOT);
        $this->assertStringContainsString('<sitemapindex', $index);
        $parts = $this->urls($index);
        $this->assertCount(2, $parts);

        $urls = [];
        foreach ($parts as $part) {
            $urls = [...$urls, ...$this->urls($this->xml('/api/v1/seo/'.basename($part)))];
        }
        $this->assertCount(2001, array_filter($urls, fn ($url) => str_contains($url, '/producto/')));
        $this->assertCount(count($urls), array_unique($urls));
        $this->assertContains(self::ORIGIN.'/producto/remera-2001', $urls);
        $this->artisan('camba:sitemap')->assertSuccessful();
        $this->assertNotSame($index, $this->xml(self::ROOT));
        $this->get('/api/v1/seo/'.basename($parts[0]))->assertOk();
        $this->get('/api/v1/seo/sitemap-0000000000000000-999.xml')->assertNotFound();
    }

    public function test_robots_advertises_the_storefront_only_when_indexing_is_enabled(): void
    {
        config(['store.seo_indexable' => true]);
        $this->get('/api/v1/seo/robots.txt')->assertOk()->assertHeader('Content-Type', 'text/plain; charset=UTF-8')
            ->assertSeeText('Sitemap: '.self::ORIGIN.'/sitemap.xml');
        config(['store.seo_indexable' => false]);
        $this->get('/api/v1/seo/robots.txt')->assertOk()->assertSeeText('Disallow: /')->assertDontSeeText('Sitemap:');
    }

    private function xml(string $path): string
    {
        $response = $this->get($path)->assertOk()->assertHeader('Content-Type', 'application/xml; charset=UTF-8');

        return $response->baseResponse->getFile()->getContent();
    }

    /** @return list<string> */
    private function urls(string $xml): array
    {
        $document = simplexml_load_string($xml);
        $this->assertNotFalse($document);

        return array_map(strval(...), $document->xpath('//*[local-name()="loc"]'));
    }

    private function product(string $slug, string $status): array
    {
        return ['sku' => $slug, 'name' => $slug, 'slug' => $slug, 'status' => $status, 'stock' => 0,
            'price_cents' => 1000, 'category_id' => $this->categoryId];
    }
}
