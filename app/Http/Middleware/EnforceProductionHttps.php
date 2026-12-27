<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnforceProductionHttps
{
    /**
     * Handle an incoming request.
     *
     * @param  Closure(Request): (Response)  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        if (! app()->isProduction() || ($request->isMethodSafe() && $request->is('up'))) {
            return $next($request);
        }
        $origin = rtrim((string) config('app.url'), '/');
        if (filter_var($origin, FILTER_VALIDATE_URL) === false || parse_url($origin, PHP_URL_SCHEME) !== 'https') {
            return response()->json(['message' => 'The service is temporarily unavailable.'], 503);
        }
        if (! $request->isSecure()) {
            if (! $request->isMethodSafe()) {
                return response()->json(['message' => 'Use HTTPS to access this service.'], 400);
            }
            $destination = $origin.'/'.ltrim($request->getPathInfo(), '/');
            if (($query = $request->getQueryString()) !== null) {
                $destination .= '?'.$query;
            }

            return redirect()->away($destination, 308);
        }

        return $next($request);
    }
}
