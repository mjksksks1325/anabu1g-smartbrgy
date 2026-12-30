<div class="form-group" data-certificate-detail="residency_started_on" hidden>
  <label class="form-label" for="{{ $prefix }}-residency-started-on">{{ __('Actual residency start date') }}</label>
  <input type="date" class="form-input" id="{{ $prefix }}-residency-started-on" max="{{ today()->toDateString() }}" aria-describedby="{{ $prefix }}-jobseeker-note">
  <p class="form-note" id="{{ $prefix }}-jobseeker-note">{{ __('Use the verified date the resident actually started living in Anabu I-G, not the record creation date. At least six months is required. Years and months are calculated automatically on the certificate preview.') }}</p>
</div>
@foreach (['residency_verified', 'first_time_jobseeker_confirmed', 'oath_of_undertaking_confirmed'] as $detail)
  <div class="form-group" data-certificate-detail="{{ $detail }}" hidden>
    <label for="{{ $prefix }}-{{ $detail }}"><input type="checkbox" id="{{ $prefix }}-{{ $detail }}" value="1"> {{ __(App\CertificateType::detailLabel($detail)) }}</label>
  </div>
@endforeach
