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
- LLM calls, conversation management, urgency assessment, live stock checks,
  appointments and the operator UI are later work.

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
- Storage and refresh implementation will be specified in a later task.

## LLM integration and secrets
- First test matching with fixed extracted JSON. Live LLM integration and
  provider/model selection will be specified separately.
- Keep LLM API keys server-side and outside source control, browser code and logs.
- Keep local secrets in an ignored environment file; examples contain placeholders.

## Implementation tasks
These replace the earlier Python task list. Python files remain reference material
until the TypeScript replacement is verified. Completed interview tasks do not
imply completion of these new tasks.

- [x] T001: Set up TypeScript and define request/result types and input validation.
- [x] T002: Implement catalogue validation and city-first garage matching with reasons.
- [x] T003: Test matching with fixed extraction and catalogue fixtures.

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
- Run tests locally without real LLM calls or network access.
