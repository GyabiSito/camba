<?php

use Illuminate\Support\Facades\Schedule;

Schedule::command('camba:reconcile-payments')->everyMinute()->withoutOverlapping(10);
Schedule::command('camba:notices')->everyMinute()->withoutOverlapping(10);

Schedule::command('camba:sitemap')->dailyAt('03:00')->timezone('America/Montevideo')->withoutOverlapping(10);
