<?php

namespace App\Actions;

class AssessMysqlGrants
{
    /**
     * @param  list<string>  $grants
     * @return array{schema_isolated: bool, runtime_dml_only: bool}
     */
    public function handle(array $grants, string $database): array
    {
        $isolated = $grants !== [] && $database !== '';
        $runtime = $isolated;
        $scope = '`'.str_replace(['\\', '`', '_', '%'], ['\\\\', '``', '\\_', '\\%'], $database).'`.*';
        foreach ($grants as $grant) {
            if (preg_match('/^GRANT (.+) ON (.+) TO /i', $grant, $match) !== 1 || stripos($grant, 'WITH GRANT OPTION') !== false) {
                $isolated = $runtime = false;

                continue;
            }
            $privileges = array_map('trim', explode(',', strtoupper($match[1])));
            if ($match[2] === '*.*' && $privileges === ['USAGE']) {
                continue;
            }
            if ($match[2] !== $scope) {
                $isolated = $runtime = false;

                continue;
            }
            if (array_diff($privileges, ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) !== []) {
                $runtime = false;
            }
        }

        return ['schema_isolated' => $isolated, 'runtime_dml_only' => $runtime];
    }
}
