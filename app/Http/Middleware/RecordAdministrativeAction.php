<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;

class RecordAdministrativeAction
{
    /**
     * Handle an incoming request.
     *
     * @param  Closure(Request): (Response)  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        if ($request->isMethodSafe()) {
            $response = $this->privateCaseResponse($request, $next($request));
            if ($request->isMethod('GET') && $response->isSuccessful() && $request->routeIs(
                'staff.residents.export', 'staff.voter-registrations.export', 'staff.request-records.export', 'admin.users.export',
            )) {
                DB::table('administrative_audits')->insert([
                    'user_id' => $request->user()->id,
                    'actor' => $request->user()->name,
                    'action' => preg_replace('/^staff\./', 'admin.', $request->route()->getName()),
                    'type' => 'security',
                    'record' => null,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            return $response;
        }

        return DB::transaction(function () use ($request, $next): Response {
            $response = $next($request);

            // Previewing a staff-only certificate is a POST only because of the form it carries: it saves and changes
            // nothing, so it is not an administrative action. Issuing, revoking and evidence changes stay audited.
            if ($request->routeIs('staff.additional-certificates.preview')) {
                return $response;
            }

            if ($response->getStatusCode() < 400 && ! $request->session()->has('errors')) {
                $name = preg_replace('/^staff\./', 'admin.', $request->route()->getName());
                if (str_starts_with($name, 'admin.resident-applications.') || str_starts_with($name, 'admin.incidents.') || str_starts_with($name, 'admin.protection-orders.') || str_starts_with($name, 'admin.request-restrictions.')) {
                    return $this->privateCaseResponse($request, $response);
                }
                if ($name === 'admin.residents.portal-account') {
                    $name .= $request->boolean('is_active') ? '.reactivated' : '.suspended';
                }
                if ($name === 'admin.cabinet-access.update') {
                    $name .= $request->boolean('is_active') ? '.enabled' : '.disabled';
                }
                if ($name === 'admin.cabinet-access.enroll') {
                    $name .= '.initiated';
                }
                $parameters = collect($request->route()->parameters())->map(
                    fn (mixed $value): string => (string) ($value instanceof Model ? $value->getKey() : $value),
                )->implode(', ');
                $type = match (true) {
                    str_contains($name, 'users'), str_contains($name, 'portal-account'), str_contains($name, 'portal-activation'), str_contains($name, 'cabinet-access') => 'security',
                    str_contains($name, 'certificate'), str_contains($name, 'document-request') => 'cert',
                    str_contains($name, 'incident') => 'incident',
                    default => 'record',
                };

                DB::table('administrative_audits')->insert([
                    'user_id' => $request->user()->id,
                    'actor' => $request->user()->name,
                    'action' => $name,
                    'type' => $type,
                    'record' => $parameters ?: null,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            return $response;
        });
    }

    private function privateCaseResponse(Request $request, Response $response): Response
    {
        if ($request->routeIs('staff.incidents.*', 'staff.protection-orders.*', 'admin.protection-orders.*', 'staff.request-restrictions.*')) {
            $response->headers->set('Cache-Control', 'no-store, private');
        }

        return $response;
    }
}
