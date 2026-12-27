<?php

namespace Tests;

use Illuminate\Auth\SessionGuard;
use Illuminate\Contracts\Auth\Authenticatable;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Laravel\Fortify\Features;
use RuntimeException;

abstract class TestCase extends BaseTestCase
{
    /** Test authentication keeps the same session proof recorded by a real Login event. */
    public function be(Authenticatable $user, $guard = null): static
    {
        parent::be($user, $guard);
        $guardName = $guard ?? $this->app['auth']->getDefaultDriver();
        $sessionGuard = $this->app['auth']->guard($guardName);
        if ($sessionGuard instanceof SessionGuard) {
            $this->withSession(['password_hash_'.$guardName => $sessionGuard->hashPasswordForCookie($user->getAuthPassword())]);
        }

        return $this;
    }

    public function createApplication(): Application
    {
        $app = parent::createApplication();
        if (! $app->environment('testing') || $app['config']->get('database.default') !== 'sqlite' || $app['config']->get('database.connections.sqlite.database') !== ':memory:') {
            throw new RuntimeException('Tests require the isolated in-memory SQLite database.');
        }

        return $app;
    }

    protected function skipUnlessFortifyHas(string $feature, ?string $message = null): void
    {
        if (! Features::enabled($feature)) {
            $this->markTestSkipped($message ?? "Fortify feature [{$feature}] is not enabled.");
        }
    }
}
