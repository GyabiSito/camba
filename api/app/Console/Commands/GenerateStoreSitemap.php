<?php

namespace App\Console\Commands;

use App\Commerce\StoreSitemap;
use Illuminate\Console\Command;

class GenerateStoreSitemap extends Command
{
    protected $signature = 'camba:sitemap';

    protected $description = 'Refresh the public storefront sitemap';

    public function handle(StoreSitemap $sitemap): int
    {
        if (! $sitemap->generate()) {
            $this->line('El sitemap ya se está generando.');

            return self::SUCCESS;
        }

        $this->info('Sitemap de Camba actualizado.');

        return self::SUCCESS;
    }
}
