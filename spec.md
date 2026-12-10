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
- Phase 5 adds direct Gemini extraction with explicit provider selection.
- Phase 4 adds an interactive text chat for the operator.
- Urgency assessment, live stock checks, appointments and voice interaction remain outside scope.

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
- Exercise the daily-refresh workflow using a mocked company API. There is no
  real company API for this demo; never present fixture refreshes as live synchronization.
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
- Request a JSON-schema response allowing only brand, city, problem and service.
  Brand, city and service are required, each a non-empty string or null. Problem
  follows the omitted-versus-null symptom contract below.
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
- Use a mocked company API for this demo; there is no real company endpoint.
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

## Phase 4: Interactive operator chat
- Provide an English text chat where an operator describes the vehicle, location
  and symptoms, answers follow-up questions, and can correct previous details.
- Add POST /api/chat. Accept JSON with text and optional history, using the existing
  extraction input shape. History contains only user/assistant messages with string
  content. Reject malformed JSON, blank text, invalid roles or invalid history with
  HTTP 400 before calling the LLM. Set and document finite request/history limits;
  reject over-limit input rather than silently discarding conversation context.
- Return the existing RecommendationResult as JSON with HTTP 200 for domain
  outcomes, including needs_information, no_match, data_unavailable and
  extraction_unavailable. Unexpected server errors return a safe HTTP 500 response.
- Use the configured saved mock catalogue through the existing recommendation
  flow. Keep catalogue loading replaceable and separate from HTTP handling.
  Missing/unusable data must not silently select sample.json or call the LLM.
- Keep API keys and provider calls on the backend. Do not log operator messages,
  conversation history or secrets. Do not make a second LLM call to write replies.
- The browser keeps conversation history in memory and sends earlier user and
  assistant messages with each new text. The current text appears once, not also
  in history. No accounts, persistent chat storage or streaming are required.
- Display needs_information.followUpQuestion as the assistant's next question.
  For matched results, show up to three garage cards with name, city/country,
  available phone and matching reasons. Explain no-match and unavailable results
  using the returned safe issues. Display stale-data warnings visibly.
- Derive assistant text for other outcomes from returned data in application code.
  Carry that displayed text forward in history so follow-up corrections have context.
  Render messages as text, never as executable HTML.
- Allow one request at a time and show a pending status. Disable duplicate sends.
  On network/server/provider failure, preserve the conversation and submitted text,
  offer Retry, and resend the same turn without duplicating messages in history.
- New conversation clears messages, inputs, errors and recommendations. Cancel or
  ignore in-flight responses so a late result cannot populate the new conversation.
- Use only Cherry Cola (#9A0002) and Cream Vanilla (#EFE6DE) for authored UI colors,
  including text, backgrounds, borders, focus, pending, error and disabled states.
  Do not add other color values, gradients, opacity-based color variants or shadows.
  Use layout, wording, borders and patterns to distinguish states, not extra colors.
- Use Cream Vanilla for the page and Cherry Cola for text and accents; primary
  buttons and operator bubbles may invert the two colors. Keep the interface simple.
- Support keyboard sending and visible focus, labelled inputs/buttons, announced
  pending/error states, readable wrapped messages and a layout without horizontal
  overflow at 320 px. Keep the composer usable on narrow screens.
- Deployment, hosting configuration and infrastructure changes are outside these tasks.

## Phase 5: Configurable Gemini extraction
- Add server-side EXTRACTION_PROVIDER with supported values openrouter and gemini.
  Keep openrouter as the default for backward compatibility. Select gemini explicitly
  for the next manual run. Reject unknown provider values with a safe configuration
  failure before any provider call; never silently switch providers.
- Keep OpenRouter's existing free-model priority configuration and tests intact.
  Do not add automatic cross-provider fallback or application retries.
- Use GEMINI_API_KEY and an explicitly configured GEMINI_MODEL for direct Gemini
  requests. Verify the model supports structured JSON output using current official
  documentation during implementation. Do not invent a model ID or assume that
  a Gemini app subscription includes API usage or that an available model is free.
- Share provider-neutral extraction input/result types, instructions, JSON schema
  and local validation. Keep transport and response-envelope parsing in adapters.
  Preserve the replaceable fetch boundary for offline tests.
- Allow only brand, city, problem and service. Require brand, city and service;
  problem follows the omitted-versus-null symptom contract below.
  Supply the same catalogue labels and prior conversation; latest operator corrections
  take precedence. Keep backend instructions separate from untrusted learner/operator
  text. Require service to be a catalogue specialism or null after local validation.
- Validate Gemini output locally even when structured output is enabled. Treat blocked,
  refused, missing, malformed or truncated output as extraction_unavailable. The model
  never invents or selects garages; the existing deterministic matcher does that.
- Preserve the configurable ten-second total provider deadline, covering response-body
  reading as well as network waiting. Abort outstanding work on timeout. Preserve
  the chat endpoint/result contract, history, retry and new-conversation behaviour.
- Emit safe backend diagnostics for provider, validated model ID, elapsed time and
  outcome category: success, configuration, timeout, rate_limit, provider_error,
  blocked_response or invalid_response. Never include keys, URLs containing keys,
  raw errors/responses, prompts, operator text or conversation history in logs.
  Keep user-facing unavailable messages generic; do not expose provider internals.
- Keep all credentials on the backend. Document ignored .env setup and a local run
  command that actually loads it. Provide placeholders only in example configuration;
  do not copy or print real keys. Do not alter hosting or deployment configuration.
- Automated tests use mocked Gemini and OpenRouter responses with no real API calls.
  Cover provider selection and isolation, shared validation, nullable fields, follow-up
  history/corrections, blocked/truncated/invalid output, HTTP 429 and other failures,
  body-read timeout, sanitized diagnostics and unchanged endpoint/UI contracts.
- After offline checks, run a separately authorized synthetic multi-turn Gemini check
  and record correctness and latency. A missing key or provider failure leaves live
  verification pending, not passing. Do not read another project's .env for credentials.

## Symptom availability
- The extraction key for symptoms is problem. Omit this key when symptoms have not
  been asked about or supplied; preserve supplied symptom descriptions as strings.
- Set problem to null when the caller explicitly cannot provide symptom details,
  including “I don't know” or “nothing else” in response to a symptom question.
  Null is an explicit unavailable answer, not a prompt to ask the same question again.
- When problem is omitted, ask the existing symptom question after any earlier
  missing required facts. When problem is null, return insufficient_information
  with no candidates or followUpQuestion, clear any unsupported service category,
  and explain that human review is needed. Do not guess a service to force a match.
- Preserve explicit unavailability in subsequent conversation context; newly supplied
  symptom details can replace it. New conversation resets the context normally.
- The JSON validator must preserve omission and null distinctly for both providers.
  The Phase 1 matcher input still requires a complete, non-empty problem string.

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
- [x] T012: Implement the chat backend endpoint and local run command, with request
      validation, injectable catalogue/provider boundaries and offline endpoint tests.
- [x] T013: Implement the interactive chat UI using only the two approved colors,
      with follow-ups, garage cards, history, retry and new-conversation controls.
- [x] T014: Verify multi-turn follow-ups and corrections, retry without duplication,
      reset during an in-flight request, unavailable/stale data, keyboard use and
      narrow-screen layout. Check frontend assets contain no keys and update README.
- [x] T015: Extract the shared extraction contract/validation and add explicit
      provider selection without changing existing OpenRouter behaviour; test it offline.
- [x] T016: Add the direct Gemini adapter, safe diagnostics and provider integration
      with mocked-response tests. Verify the configured model's documented API support.
- [ ] T017: Run provider, chat and UI regressions; document Gemini configuration and
      .env loading. Record a synthetic live check only when separately authorized;
      distinguish offline completion from pending live verification.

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
- Live verification is limited to separately authorized synthetic checks for T007
  or T017. Never print API keys or treat a provider failure as a passing check.

## Free-model routing verification
- Verify model priority, default configuration and OPENROUTER_MODELS overrides.
- Reject paid IDs, empty lists and malformed configuration before network access.
- Verify the request includes models, require_parameters and the extraction schema.
- Verify unsuccessful routing produces a safe extraction_unavailable result.
- Provider-managed fallback is covered by request-shape tests and T007 observations;
  offline tests do not claim to prove OpenRouter's internal failover behaviour.

## Additional requested work
- [x] T018: Preserve omitted versus explicitly unavailable symptoms in extraction,
      stop repeat symptom/service questions, and verify both providers and the UI.
