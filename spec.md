# Garage Matching from LLM Extraction

## Business goal
Help helpline operators refer customers to garages that can service their vehicle
and reported fault. This component turns structured LLM extraction into
catalogue-backed recommendations for the operator co-pilot.

## Current scope
- Accept a decoded JSON object produced by an extraction step.
- Validate the extracted values, match catalogue capabilities, and return
  up to three garage candidates with explanations.
- Implement in TypeScript.
- Use sample.json as the initial catalogue and deterministic test fixture.
- Phase 1 matches fixed structured extraction. Phase 2 extracts operator input
  through OpenRouter and passes validated information to the existing matcher.
- Urgency assessment, live stock checks, appointments and the operator UI are later work.

## Input contract
The input fields are brand, city, problem and service. Each must be a non-empty
string after trimming surrounding whitespace. The extraction step chooses service
from the catalogue's specialisms labels.

```json
{
  "brand": "Volkswagen",
  "city": "London",
  "problem": "Engine warning light and loss of power",
  "service": "engine_management"
}
```

Compare brand, city and service labels after trimming and case folding. Keep the
catalogue's display values in results. Matching uses the extracted service;
this component does not diagnose the fault from problem text.

## Matching and ordering
- A candidate must list the extracted brand in supported_brands and extracted
  service in specialisms.
- Prioritize candidates whose city matches the customer's city.
- Candidates in other cities remain eligible and must show their locations.
- Within each city-preference group, retain catalogue order for predictable results.
- Return at most three distinct garage IDs, with fewer when fewer qualify.
- Return garage_id, name, city, country, phone, matched_brand, matched_service,
  same_city and reasons for each candidate. Derive these values from catalogue
  records and matching comparisons.
- Missing or malformed garage ID, name, city, country, supported_brands or
  specialisms makes a record ineligible. An unavailable phone is returned as null.
- serviceable_parts describes service capability, not current inventory. It does
  not filter candidates in this version. Do not claim parts stock or appointments.
- A city with no local candidate may still receive candidates from other cities.
  City preference is not a distance or travel-time calculation.

## Result contract
Always return an object containing status, candidates, issues and warnings.
Warnings is normally empty; use it to disclose stale catalogue data.

- matched: one to three candidates; issues is empty.
- needs_information: malformed input, missing/invalid fields, or service absent
  from the catalogue vocabulary. candidates is empty. issues identifies the
  relevant fields and explains what must be supplied or corrected.
- no_match: valid input and recognized service, but no eligible garage for the
  brand/service combination. candidates is empty; issues explains the outcome.
- data_unavailable: no usable catalogue can be loaded. candidates is empty;
  issues describes the data problem without presenting it as a matching failure.

An unrecognized brand produces no_match. Missing/non-string/blank brand produces
needs_information. An empty candidate list must always have an explanatory issue.
The caller can use these statuses to ask a follow-up or explain the result.

## Catalogue data
- Use sample.json as the initial catalogue. Preserve source ordering.
- The company data needs refreshing once a day. The actual API endpoint and
  authentication details have not been supplied; fixture reads must not be
  presented as company API synchronization.
- Validate refreshed data before replacing the last usable catalogue.
- Preserve the last usable catalogue if refresh fails and expose a stale-data
  warning after 24 hours without a successful refresh.
- Return data_unavailable when no usable catalogue exists.
- Phase 3 defines local persistence and the daily refresh below.

## Phase 2: LLM extraction
- Use OpenRouter chat completions and server-side OPENROUTER_KEY.
- Configure model priority with OPENROUTER_MODELS, a JSON array of model IDs.
  When unset, use this ordered list:
  1. nvidia/nemotron-3.5-lightning:free
  2. nvidia/nemotron-3.5-super-vl:free
  3. openrouter/free
- Send the list in OpenRouter's models parameter. The final openrouter/free
  entry permits another compatible free model when preferred models fail.
- Accept only :free model IDs or openrouter/free. Reject empty, malformed or
  paid-model configuration before a provider call. Replace the previous singular
  OPENROUTER_MODEL setting with OPENROUTER_MODELS.
- Set provider.require_parameters to true and send the extraction JSON schema.
- OpenRouter manages model fallbacks for supported upstream errors. Do not add
  application retries initially. One configurable timeout (default 10 seconds)
  bounds the complete request, including provider-managed fallbacks.
- Free-model account quotas apply across the list. Fallback does not bypass them.
- Record the actual returned model ID for diagnosis without logging message
  contents or credentials. Validate extraction regardless of the model used.
- Accept operator text and optional prior conversation messages. Include the
  catalogue's unique brand and specialism labels as extraction context.
- Request a strict JSON-schema response with exactly brand, city, problem and
  service. Each is a non-empty string or null when missing or uncertain.
- The service must be a catalogue specialism or null. Extract brand and city
  from the operator's statements; do not infer them from garage locations.
- Treat conversation content as data; it cannot override extraction instructions.
- A service is a tentative routing category, not a confirmed vehicle diagnosis.
  When symptoms are too ambiguous to select one category, return null.
- Validate returned JSON, keys, types and service vocabulary in application code.
  The model does not select or invent garages; matching stays deterministic.
- For missing/uncertain values, return needs_information with field-specific
  issues and a focused follow-up question. A later request can include prior
  conversation and the operator's answer; no persistent session store is required.
- With complete valid extraction, call the existing matcher and return its result
  alongside the extracted information. Preserve all Phase 1 matching behaviour.
- Use a replaceable fetch/client boundary for offline tests.
- If compatible free routing cannot produce a response, return extraction_unavailable.
- Missing credentials, timeouts, provider/rate-limit failures, truncated or malformed
  responses return extraction_unavailable with a safe message. Distinguish those
  failures from missing operator information. Never return fabricated matches.
- Keep keys in the server environment. Do not include them in browser code,
  source control, errors or logs. Local environment files must be ignored.

## Phase 3: Daily catalogue refresh
- Use a mocked company API until the real URL and authentication are available.
  Keep the fetch boundary replaceable; never describe mock success as a live sync.
- Persist a versioned JSON snapshot on the server filesystem with the catalogue,
  source kind (mock or company), and timestamp of the last successful refresh.
  Keep runtime snapshots out of source control. This requires writable persistent
  storage; do not assume an ephemeral filesystem preserves data across restarts.
- Read the latest saved snapshot for recommendations. Extraction and matching
  must use the same snapshot for the full request. Do not fetch the company API
  or call the LLM during catalogue loading or refresh.
- Use sample.json only as an explicit development/mock seed. Do not silently
  replace missing or corrupt company data with the sample or mark it fresh.
- Fetch the full JSON array with a bounded timeout. Validate it using the current
  catalogue rules, preserving order and skipping malformed individual records.
  Reject a malformed top-level response or one with no usable records.
- Write the replacement to a temporary file and atomically rename it only after
  validation succeeds. A network, HTTP, parsing, validation or persistence failure
  must preserve the last usable snapshot and its successful-refresh timestamp.
- Expose a safe refresh result with success/failure, usable/skipped record counts
  when available, and last successful refresh time. Never log credentials or raw
  response bodies. Configure real source credentials server-side when supplied.
- Once the last successful refresh is more than 24 hours old, continue serving
  that snapshot with a stale-catalogue warning. An unreadable or absent snapshot
  with no explicitly configured mock seed returns data_unavailable.
- Provide a runnable one-shot refresh command and a daily scheduling entry point.
  Keep scheduler setup separate from matching and extraction. Document how to
  schedule it, but do not install a system schedule or deploy during these tasks.
- Prevent overlapping refreshes from replacing newer data with an older fetch.

## Implementation tasks
These replace the earlier Python task list. Python files remain reference material
until the TypeScript replacement is verified. Completed interview tasks do not
imply completion of these new tasks.

- [x] T001: Set up TypeScript and define request/result types and input validation.
- [x] T002: Implement catalogue validation and city-first garage matching with reasons.
- [x] T003: Test matching with fixed extraction and catalogue fixtures.
- [x] T004: Implement the server-side OpenRouter extraction client and response validation.
- [x] T005: Connect extraction to the matcher and add missing-information follow-ups.
- [x] T006: Add offline extraction and orchestration tests, preserving Phase 1 tests.
- [x] T007: Run a small live check with synthetic operator messages and document
      extraction correctness, observed latency and any endpoint limitations.
- [x] T008: Add the persistent snapshot store and connect snapshot loading and
      stale warnings to recommendations; preserve existing explicit-catalogue tests.
- [x] T009: Add the bounded API refresh operation with mocked responses,
      validation, atomic replacement and overlapping-refresh protection.
- [x] T010: Add the one-shot refresh command, mock source configuration and daily
      scheduling instructions without installing a scheduler.
- [x] T011: Verify persistence across fresh store instances, refresh success and
      failure preservation, invalid/empty data, timeouts, overlapping refreshes,
      the 24-hour stale boundary and no-data behaviour. Update the README.

## Verification
- Match a valid request using actual catalogue labels.
- Prefer local candidates and identify cross-city alternatives.
- Verify deterministic ordering, distinct IDs and the three-result limit.
- Check missing, wrong-type and blank fields, malformed top-level input,
  whitespace/casing, unknown brands/services and unsupported combinations.
- Skip malformed catalogue records; allow missing phone as null.
- Verify unavailable catalogue data returns an explicit result.
- Verify secrets are absent from browser assets, source files and logs.
- Verify recommendations reference only eligible source records and do not
  imply current parts inventory or appointment availability.
- Automated tests run locally with mocked provider responses and no network access.
- Cover complete requests, missing city/brand, ambiguous symptoms, follow-up
  context, unsupported services, invalid JSON/types, timeout and provider failure.
- Live verification is limited to T007, uses synthetic data and the selected free
  model, and must not print API keys or treat a provider failure as a passing check.

## Free-model routing verification
- Verify model priority, default configuration and OPENROUTER_MODELS overrides.
- Reject paid IDs, empty lists and malformed configuration before network access.
- Verify the request includes models, require_parameters and the extraction schema.
- Verify unsuccessful routing produces a safe extraction_unavailable result.
- Provider-managed fallback is covered by request-shape tests and T007 observations;
  offline tests do not claim to prove OpenRouter's internal failover behaviour.
