<?php

use App\Models\User;

test('private search is limited per staff account while other staff retain their own quota', function () {
    $first = User::factory()->assignedOperations()->create();
    $second = User::factory()->assignedOperations()->create();
    $this->actingAs($first);

    foreach (range(1, 60) as $attempt) {
        $this->getJson(route('staff.households.index', ['search' => 'private']))->assertOk();
    }

    $this->getJson(route('staff.households.index', ['search' => 'private']))->assertStatus(429);
    $this->actingAs($second)->getJson(route('staff.households.index', ['search' => 'private']))->assertOk();
});

test('record export throttling prevents repeated bulk downloads', function () {
    $this->actingAs(User::factory()->assignedOperations()->create());

    foreach (range(1, 10) as $attempt) {
        $response = $this->get(route('staff.residents.export'))->assertOk()->assertDownload();
        unlink($response->baseResponse->getFile()->getPathname());
    }

    $this->getJson(route('staff.residents.export'))->assertStatus(429);
});
