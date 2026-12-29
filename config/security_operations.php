<?php

return [
    'alerts' => [
        'enabled' => env('SECURITY_ALERTS_ENABLED', false),
        'email_enabled' => env('SECURITY_ALERT_EMAIL_ENABLED', false),
        'recipients' => array_values(array_filter(array_map('trim', explode(',', (string) env('SECURITY_ALERT_RECIPIENTS', ''))))),
        'cooldown_minutes' => (int) env('SECURITY_ALERT_COOLDOWN_MINUTES', 60),
    ],
];
