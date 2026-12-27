<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Auth\SessionGuard;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;

class EnsureSessionPasswordIsCurrent
{
    /**
     * Handle an incoming request.
     *
     * @param  Closure(Request): (Response)  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        $revoked = false;
        foreach (['web', 'resident'] as $guardName) {
            $guard = Auth::guard($guardName);
            if (! $guard instanceof SessionGuard || ($user = $guard->user()) === null) {
                continue;
            }
            $proof = $request->session()->get('password_hash_'.$guardName);
            if (is_string($proof) && hash_equals($guard->hashPasswordForCookie($user->getAuthPassword()), $proof)) {
                continue;
            }

            $guard->logoutCurrentDevice();
            $request->session()->forget('password_hash_'.$guardName);
            if ($guardName === 'web') {
                $request->session()->forget(['auth.password_confirmed_at', RequirePrivilegedTwoFactor::PASSWORD_CONFIRMATION_KEY]);
            }
            DB::table('administrative_audits')->insert([
                'user_id' => $user->getAuthIdentifier(), 'actor' => $user->name,
                'action' => 'auth.session-revoked', 'type' => 'security', 'record' => $guardName,
                'created_at' => now(), 'updated_at' => now(),
            ]);
            $revoked = true;
        }
        if ($revoked) {
            $request->session()->regenerate(true);
            $request->session()->regenerateToken();
        }

        return $next($request);
    }
}
