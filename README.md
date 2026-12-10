# Garage Matcher

A TypeScript component for a garage-service operator co-pilot. It takes structured
vehicle-fault information and finds suitable garages in the supplied catalogue.

The matcher, extraction client, recommendation flow, catalogue refresh command,
and operator chat are implemented and covered by offline tests.

## What it does

- Validates the extracted brand, city, problem and service.
- Matches garages by supported brand and listed specialism.
- Prioritizes the customer's city, then considers garages in other cities.
- Returns up to three distinct garages with contact details and matching reasons.
- Reports missing information, no matches and unavailable catalogue data explicitly.
- Provides an English chat for follow-up questions, corrections and garage referrals.

Matching uses the supplied `service` label. The Phase 1 examples and tests use
fixed JSON inputs and the 250-garage `sample.json` fixture.

## Setup

Install Node.js 22.14.0 or newer and npm.
The test command requires a Node version supporting `--experimental-strip-types`
and JSON import attributes. The application commands load the project-root `.env`
with Node's `--env-file-if-exists` option.

```bash
npm ci
npm run build
```

## Run the tests

```bash
npm test
```

The command builds TypeScript and runs the matching, extraction, recommendation,
chat endpoint and chat interaction suites. Provider calls are mocked, so the
tests require no API key or network access. They cover free model routing,
response validation, timeouts, provider failures, follow-up history, corrections,
retry and new-conversation state.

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

Set `EXTRACTION_PROVIDER` to `openrouter` or `gemini`; it defaults to
`openrouter`. OpenRouter uses server-side `OPENROUTER_KEY`. Its optional
`OPENROUTER_MODELS` setting takes a JSON array of free model IDs in priority
order; when unset, the client uses the order in `spec.md`. Gemini uses
`GEMINI_API_KEY` and an explicit `GEMINI_MODEL`. Both providers use the same
10-second total request timeout by default. `options.fetch` lets callers
substitute a mock for offline verification.

For local configuration, copy `.env.example` to `.env` and replace the
credential placeholder with a key from the provider you selected. `.env` is
ignored by Git. Run `npm start` to build and start the chat server; the command
loads `.env` automatically. For the bundled local mock catalogue, run
`npm run refresh:catalogue` first; that command also loads `.env`.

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

## Chat API

Run the app with `npm start`. It builds the TypeScript, loads `.env` when present,
and starts the Node HTTP
server on port 3000; set `PORT` to select another port. Open `http://localhost:3000/`
for the chat UI. The server serves `POST /api/chat` and reads only the configured saved catalogue snapshot. Set
`CATALOGUE_SNAPSHOT_PATH` to the persistent snapshot path used by the refresh
command. The server does not select `sample.json` automatically. Set the
credential required by `EXTRACTION_PROVIDER` before making requests that have a
usable catalogue.

Send JSON shaped as `{"text":"...","history":[{"role":"user|assistant","content":"..."}]}`;
`history` is optional. The endpoint rejects malformed JSON, blank text, invalid
history, and over-limit input with HTTP 400 before provider calls. Limits are
64 KiB for the JSON body, 4,000 characters for current text, 20 history messages,
and 4,000 characters per history message. Domain outcomes, including
`needs_information`, `data_unavailable` and `extraction_unavailable`, return
HTTP 200 in the existing recommendation result shape. Unexpected server errors
return a safe HTTP 500 response. The catalogue store and provider fetch function
are injectable for offline tests.

## Project files

- `src/service-request.ts` — request/result types, label normalization and input validation.
- `src/garage-matching.ts` — catalogue validation, matching and candidate ordering.
- `src/initial-catalogue.ts` — imports the initial JSON fixture.
- `src/catalogue-snapshot.ts` — validated versioned persistence and stale detection.
- `src/catalogue-refresh.ts` — bounded API refresh with atomic locking.
- `src/refresh-catalogue.ts` — one-shot refresh command.
- `src/chat-server.ts` — `POST /api/chat` endpoint and local server command.
- `web/chat.ts` — chat state, request flow and DOM rendering.
- `public/` — chat page and Cherry Cola/Cream Vanilla styling.
- `test/catalogue-refresh.test.ts` — persistence, refresh and stale-data tests.
- `test/chat-server.test.ts` — offline endpoint validation and mocked provider tests.
- `test/chat-ui.test.ts` — offline history, retry and conversation state tests.
- `test/garage-matching.test.ts` — repeatable matching and failure tests.
- `test/openrouter-extraction.test.ts` — offline OpenRouter request and response tests.
- `test/garage-recommendation.test.ts` — offline extraction-to-matching and follow-up tests.
- `sample.json` — supplied garage catalogue.
- `spec.md` — behaviour, assumptions and implementation tasks.
- `models.py` and `decider.py` — earlier interview reference implementation.

## Current limits and next phase

### Gemini synthetic check

On 2026-12-10, a synthetic first turn was attempted with the project-root `.env`
and `GEMINI_MODEL=gemini-3.5-flash-lite`. The provider request failed before an
HTTP response was received. The adapter recorded the safe `provider_error`
category; a sanitized transport probe classified it as a network failure. The
first attempt took 34 ms. No extraction correctness or provider latency was
verified, and the correction follow-up turn did not run. Live Gemini verification
remains pending. No messages, credentials, URLs, or raw provider responses were
recorded.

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
- Urgency assessment, live stock and appointment checks, and the real company API
  configuration remain outside the verified demo.
- The real company API URL and authentication method have not been supplied.
  Company refreshes require those settings. The bundled sample is available only
  through explicit mock configuration.

## Unavailable symptom details

The model output uses `problem` for the reported symptoms. If symptoms have not
been asked about or supplied, this key is omitted. An explicit unavailable answer
(such as “I don't know” to a symptom question) is `problem: null`.

Omission can produce a follow-up. Explicit null produces `insufficient_information`
with no garage candidates or further symptom question, and suggests human review.
New symptom details can resume matching. The matcher never invents a service to
work around unavailable symptoms.
