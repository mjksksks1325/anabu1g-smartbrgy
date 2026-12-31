@if ($requestHolds->isNotEmpty())
    <section class="alert alert-yellow request-holds" role="status" aria-labelledby="request-holds-title">
      <h2 id="request-holds-title"><span data-portal-i18n="Some requests are on hold">{{ __('Some requests are on hold') }}</span></h2>
      <p><span data-portal-i18n="Please contact the Barangay Hall about the affected document requests.">{{ __('Please contact the Barangay Hall about the affected document requests.') }}</span></p>
      <ul>
        @foreach ($requestHolds as $hold)
          <li>
            <strong>@if ($hold['documents'])<span data-portal-i18n="{{ $hold['documents'] }}">{{ __($hold['documents']) }}</span>@else<span data-portal-i18n="All document requests">{{ __('All document requests') }}</span>@endif</strong>
            @if ($hold['message'])<p><span data-portal-i18n="Message from the barangay:">{{ __('Message from the barangay:') }}</span> {{ $hold['message'] }}</p>@endif
            @if ($hold['ends_at'])<p><span data-portal-i18n="Hold ends:">{{ __('Hold ends:') }}</span> <time datetime="{{ $hold['ends_at']->toIso8601String() }}">{{ $hold['ends_at']->format('F j, Y g:i A') }}</time></p>@endif
            @if ($hold['next_review_at'])<p><span data-portal-i18n="Next review by barangay staff:">{{ __('Next review by barangay staff:') }}</span> <time datetime="{{ $hold['next_review_at']->toIso8601String() }}">{{ $hold['next_review_at']->format('F j, Y g:i A') }}</time></p>@endif
            @if (! $hold['ends_at'] && ! $hold['next_review_at'])<p><span data-portal-i18n="No end date has been set. Barangay staff will review it; ask at the Barangay Hall for help.">{{ __('No end date has been set. Barangay staff will review it; ask at the Barangay Hall for help.') }}</span></p>@endif
          </li>
        @endforeach
      </ul>
    </section>
@endif
