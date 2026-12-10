# Garage Matcher

A TypeScript component for a garage-service operator co-pilot. It takes structured
vehicle-fault information and finds suitable garages in the supplied catalogue.

The matcher, extraction client, recommendation flow, and catalogue refresh command
are implemented and covered by offline tests.

## What it does

- Validates the extracted brand, city, problem and service.
- Matches garages by supported brand and listed specialism.
- Prioritizes the customer's city, then considers garages in other cities.
- Returns up to three distinct garages with contact details and matching reasons.
- Reports missing information, no matches and unavailable catalogue data explicitly.

Matching uses the supplied `service` label. The Phase 1 examples and tests use
fixed JSON inputs and the 250-garage `sample.json` fixture.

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

The command builds TypeScript and runs the matching, extraction, and
recommendation suites. The extraction and recommendation tests use mocked
OpenRouter responses and require no API key or network access. They cover free
model routing configuration, response validation, timeouts, provider failures,
and follow-up questions with conversation history.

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
Warnings identify catalogue snapshots more than 24 hours past their successful
refresh time.

## Server-side extraction

`extractServiceRequest(input, catalogue, options)` in `src/openrouter-extraction.ts`
accepts operator `text` and optional `history` with `user` and `assistant`
messages. It returns validated extraction fields and the responding model ID, or
`extraction_unavailable`. Fields the model cannot determine are `null`.

Set `OPENROUTER_KEY` in the server environment. The optional `OPENROUTER_MODELS`
setting takes a JSON array of free model IDs in priority order. With the setting
unset, the client uses the order in `spec.md`. `options.timeoutMs` defaults to
10,000 milliseconds for the entire provider request. `options.fetch` lets callers
substitute a mock for offline verification.

`recommendGarages(input, catalogue, options)` in `src/garage-recommendation.ts`
runs extraction and matching together. Pass a catalogue explicitly for fixture or
development use, or pass a `CatalogueSnapshotStore` as the fourth argument to
load the latest persisted snapshot. With no selected catalogue or store, it returns
`data_unavailable`. The result includes the matching status, candidates,
issues, and warnings alongside `extraction` and the responding `model` when
available. A `needs_information` result also includes one `followUpQuestion`,
focused on the first missing or unclear field. To continue a conversation, pass
the earlier messages and question as `history` and the operator's answer as
`text` in a new call.

## Project files

- `src/service-request.ts` — request/result types, label normalization and input validation.
- `src/garage-matching.ts` — catalogue validation, matching and candidate ordering.
- `src/initial-catalogue.ts` — imports the initial JSON fixture.
- `src/catalogue-snapshot.ts` — validated versioned persistence and stale detection.
- `src/catalogue-refresh.ts` — bounded API refresh with atomic locking.
- `src/refresh-catalogue.ts` — one-shot refresh command.
- `test/catalogue-refresh.test.ts` — persistence, refresh and stale-data tests.
- `test/garage-matching.test.ts` — repeatable matching and failure tests.
- `test/openrouter-extraction.test.ts` — offline OpenRouter request and response tests.
- `test/garage-recommendation.test.ts` — offline extraction-to-matching and follow-up tests.
- `sample.json` — supplied garage catalogue.
- `spec.md` — behaviour, assumptions and implementation tasks.
- `models.py` and `decider.py` — earlier interview reference implementation.

## Current limits and next phase

Run `npm run refresh:catalogue` for a one-shot refresh. Configure
`CATALOGUE_SNAPSHOT_PATH` to a persistent writable path. For the explicit local
mock source, set `CATALOGUE_SOURCE=mock` and optionally
`CATALOGUE_MOCK_SEED=sample` or a JSON file path. This writes a mock snapshot and
does not contact the company API. For a configured company source, set
`CATALOGUE_SOURCE=company` and `CATALOGUE_API_URL`. Set `CATALOGUE_API_KEY` when
the company endpoint requires bearer authentication.

Schedule `npm run refresh:catalogue` once daily using the host's scheduler and
the same environment variables and persistent storage used by the application.
No system schedule is installed by this project.

Catalogue refresh locking uses `proper-lockfile` 4.1.2, verified on macOS with
Node.js 22.14.0. Locks update their heartbeat every second and expire after five
seconds without an update. Following a crash or `SIGKILL`, a later refresh can
acquire the lock after stale-lock expiry. Filesystem timestamp rounding can delay
that acquisition beyond five seconds. Normal completion releases the lock.
All refresh processes must share the same persistent filesystem and lock settings.
A process pause longer than the expiry interval can compromise its lock, which
the library reports as an error.

- City preference does not calculate distance or travel time. Cross-city results
  show their locations for the operator to assess.
- `serviceable_parts` describes capabilities. Matching currently uses brand and
  service; current parts stock and appointment availability remain unverified.
- Live LLM verification, urgency assessment and the operator interface are
  future work.
- The real company API URL and authentication method have not been supplied.
  Company refreshes require those settings. The bundled sample is available only
  through explicit mock configuration.
