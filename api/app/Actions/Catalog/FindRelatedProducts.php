<?php

namespace App\Actions\Catalog;

use App\Models\Product;
use Illuminate\Database\Eloquent\Collection;

class FindRelatedProducts
{
    private const LIMIT = 4;

    /** @return Collection<int, Product> */
    public function execute(string $slug): Collection
    {
        $product = Product::query()->published()->where('slug', $slug)
            ->firstOrFail(['id', 'category_id', 'brand_id']);

        $groups = [['category_id' => $product->category_id]];
        if ($product->brand_id !== null) {
            $groups[] = ['brand_id' => $product->brand_id];
        }
        $groups[] = [];

        $related = new Collection;
        foreach ($groups as $conditions) {
            $matches = Product::query()->published()
                ->where($conditions)
                ->whereKeyNot([$product->id, ...$related->modelKeys()])
                ->inRandomOrder()
                ->limit(self::LIMIT - $related->count())
                ->get();
            $related->push(...$matches);

            if ($related->count() === self::LIMIT) {
                break;
            }
        }

        return $related;
    }
}
