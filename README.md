# Garage Matcher

A TypeScript component for a garage-service operator co-pilot. It takes structured
vehicle-fault information and finds suitable garages in the supplied catalogue.

**Phase 1 — Garage Matcher is complete.** The build and eight automated tests pass.

## What it does

- Validates the extracted brand, city, problem and service.
- Matches garages by supported brand and listed specialism.
- Prioritizes the customer's city, then considers garages in other cities.
- Returns up to three distinct garages with contact details and matching reasons.
- Reports missing information, no matches and unavailable catalogue data explicitly.

Matching uses the supplied `service` label. A later LLM extraction step will derive
that label from the operator's conversation. The current component runs with fixed
JSON inputs and the 250-garage `sample.json` fixture.

## Setup

Install Node.js and npm. This project has been verified with Node.js 23.9.0.
The test command requires a Node version supporting `--experimental-strip-types`
and JSON import attributes.

```bash
npm ci
npm run build
```

## Run the tests

```bash
npm test
```

The command builds TypeScript and runs the eight Node test-runner tests. Coverage
includes source-backed matching, city preference, ordering, deduplication, result
limits, Unicode case folding, malformed input and unavailable data.

## Try a request

After building, run this from the project directory. No API key is needed for Phase 1.

```bash
node --input-type=module <<'JS'
import { matchGarages } from './dist/garage-matching.js';
import { initialCatalogue } from './dist/initial-catalogue.js';

const result = matchGarages({
  brand: 'Volkswagen',
  city: 'London',
  problem: 'Engine warning light and loss of power',
  service: 'engine_management'
}, initialCatalogue);

console.log(JSON.stringify(result, null, 2));
JS
```

All four request fields must be non-empty strings. Service must match a catalogue
specialism. Matching trims surrounding whitespace and folds case while preserving
catalogue display values. Within each city-preference group, results follow source
order. Modify the example to explore other outcomes.

## Results

Every result contains `status`, `candidates`, `issues` and `warnings`.

| Status | Meaning |
| --- | --- |
| `matched` | One to three eligible garages, with reasons. |
| `needs_information` | Invalid or missing request fields, or an unrecognized service. |
| `no_match` | The request is valid, but its brand/service combination has no eligible garage. |
| `data_unavailable` | The catalogue contains no usable garage records. |

Each candidate includes `garage_id`, `name`, `city`, `country`, `phone`,
`matched_brand`, `matched_service`, `same_city` and `reasons`. Missing phone numbers
are returned as `null`. Empty candidate lists include an explanatory issue.
Warnings are currently empty; later refresh work can report stale data there.

## Project files

- `src/service-request.ts` — request/result types, label normalization and input validation.
- `src/garage-matching.ts` — catalogue validation, matching and candidate ordering.
- `src/initial-catalogue.ts` — imports the initial JSON fixture.
- `test/garage-matching.test.ts` — repeatable matching and failure tests.
- `sample.json` — supplied garage catalogue.
- `spec.md` — behaviour, assumptions and implementation tasks.
- `models.py` and `decider.py` — earlier interview reference implementation.

## Current limits and next phase

- City preference does not calculate distance or travel time. Cross-city results
  show their locations for the operator to assess.
- `serviceable_parts` describes capabilities. Matching currently uses brand and
  service; current parts stock and appointment availability remain unverified.
- Live LLM extraction, conversation handling, urgency assessment and the operator
  interface are future work.
- Catalogue storage and daily refresh are future work. The current fixture is
  bundled at build time and has no automatic synchronization.

The next phase will connect operator input to structured LLM extraction and feed
validated results into this matcher. Provider API keys will stay server-side.
