<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\RateLimiter;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

class RecordSuspiciousActivity
{
    /**
     * Handle an incoming request.
     *
     * @param  Closure(Request): (Response)  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        $response = $next($request);
        $status = $response->getStatusCode();
        $action = match (true) {
            $status === 429 => 'request.throttled',
            $status === 419 => 'csrf.rejected',
            in_array($status, [401, 403], true) => 'access.denied',
            $request->isMethod('POST') && $request->routeIs('login.store', 'portal.login.store')
                && ($status === 422 || ($response->isRedirection() && $request->hasSession() && $request->session()->has('errors'))) => 'auth.failed',
            $status === 404 && $request->is('.env', '.env.*', '.git/*', 'composer.json', 'composer.lock', 'phpunit.xml') => 'files.probed',
            default => null,
        };
        if ($action === null) {
            return $response;
        }
        $client = hash_hmac('sha256', (string) $request->ip(), (string) config('app.key'));
        $route = $request->route()?->getName() ?? 'unmatched';
        try {
            RateLimiter::attempt('security-audit:'.$client.':'.$route.':'.$action, 1, function () use ($action, $route, $status, $client): void {
                Log::channel('security')->warning('Suspicious request', compact('action', 'route', 'status', 'client'));
            }, 60);
        } catch (Throwable) {
            error_log('Security audit logging failed; check log storage permissions.');
        }

        return $response;
    }
}
