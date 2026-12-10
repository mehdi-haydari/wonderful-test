import assert from "node:assert/strict";
import test from "node:test";
import { matchGarages } from "../dist/garage-matching.js";
import { recommendGarages } from "../dist/garage-recommendation.js";
import { initialCatalogue } from "../dist/initial-catalogue.js";
import extraction from "./fixtures/extraction.json" with { type: "json" };
import { mockCompletion, mockOpenRouter, respondingModel } from "./fixtures/openrouter.ts";

const input = { text: "A Volkswagen in Manchester has an engine warning light and loss of power." };

test("returns extracted information alongside the unchanged Phase 1 recommendations", async t => {
  mockOpenRouter(t);
  const result = await recommendGarages(input, initialCatalogue, { fetch: mockCompletion() });

  assert.equal(result.status, "matched");
  assert.deepEqual(result, {
    ...matchGarages(extraction, initialCatalogue), extraction, model: respondingModel,
  });
  assert.deepEqual(result.candidates.map(candidate => candidate?.garage_id), ["GAR-0010", "GAR-0001", "GAR-0006"]);
});

test("asks about each missing field, including symptoms when the service is ambiguous", async t => {
  mockOpenRouter(t);
  const examples = [
    ["brand", /make/i, "A customer in Manchester reports an engine warning light and loss of power."],
    ["city", /city/i, "The Volkswagen has an engine warning light and loss of power."],
    ["problem", /problem|symptoms/i, "The vehicle is a Volkswagen in Manchester."],
    ["service", /symptoms|warning/i, "A Volkswagen in Manchester is making an unfamiliar noise."],
  ] as const;

  for (const [field, topic, text] of examples) {
    let partial: Record<string, unknown> = field === "service"
      ? { ...extraction, problem: "Unfamiliar noise", service: null }
      : { ...extraction, [field]: null };
    if (field === "problem") delete partial.problem;
    const result = await recommendGarages({ text }, initialCatalogue, { fetch: mockCompletion(partial) });
    assert.equal(result.status, "needs_information");
    assert.deepEqual(result.extraction, partial);
    assert.deepEqual(result.candidates, []);
    assert.deepEqual(result.issues.map(issue => issue.field), [field]);
    assert.ok(result.issues[0].message.trim());
    assert.match(result.followUpQuestion, topic);
    assert.match(result.followUpQuestion, /\?$/);
  }
});

test("reports all missing fields and asks one question about the first", async t => {
  mockOpenRouter(t);
  const partial = { ...extraction, brand: null, city: null };
  const result = await recommendGarages({ text: "Engine warning light and loss of power." }, initialCatalogue, {
    fetch: mockCompletion(partial),
  });

  assert.equal(result.status, "needs_information");
  assert.deepEqual(result.issues.map(issue => issue.field), ["brand", "city"]);
  assert.match(result.followUpQuestion, /make/i);
  assert.equal(result.followUpQuestion.match(/\?/g)?.length, 1);
});

test("uses supplied conversation history and the operator's answer on the next request", async t => {
  mockOpenRouter(t);
  const text = "The Volkswagen has an engine warning light and loss of power.";
  const first = await recommendGarages({ text }, initialCatalogue, {
    fetch: mockCompletion({ ...extraction, city: null }),
  });
  assert.equal(first.status, "needs_information");

  const history = [
    { role: "user", content: text },
    { role: "assistant", content: first.followUpQuestion },
  ] as const;
  const answer = "Manchester";
  const fetch = t.mock.fn(mockCompletion());
  const next = await recommendGarages({ text: answer, history }, initialCatalogue, { fetch });

  assert.equal(fetch.mock.callCount(), 1);
  const body = fetch.mock.calls[0].arguments[1]?.body;
  assert.ok(typeof body === "string");
  const conversation = JSON.parse(JSON.parse(body).messages[1].content);
  assert.deepEqual(conversation.history, history);
  assert.equal(conversation.operatorText, answer);
  assert.equal(next.status, "matched");
  assert.equal(next.extraction.city, answer);
  assert.equal(next.candidates[0].city, answer);
});

test("preserves the no-match result for a complete extraction with an unknown brand", async t => {
  mockOpenRouter(t);
  const data = { ...extraction, brand: "Unknown make" };
  const result = await recommendGarages(input, initialCatalogue, { fetch: mockCompletion(data) });

  assert.equal(result.status, "no_match");
  assert.deepEqual(result, { ...matchGarages(data, initialCatalogue), extraction: data, model: respondingModel });
});

test("reports an unavailable catalogue before sending a request", async t => {
  mockOpenRouter(t);
  const fetch = t.mock.fn(mockCompletion());
  const catalogue = [{ name: "Incomplete garage" }];
  const result = await recommendGarages(input, catalogue, { fetch });

  assert.equal(result.status, "data_unavailable");
  assert.deepEqual(result, { ...matchGarages(extraction, catalogue), extraction: null });
  assert.equal(fetch.mock.callCount(), 0);
});

test("requires explicit catalogue or snapshot selection and preserves explicit null", async t => {
  mockOpenRouter(t);
  const fetch = t.mock.fn(mockCompletion());

  const unselected = await recommendGarages(input, undefined, { fetch });
  assert.equal(unselected.status, "data_unavailable");
  assert.equal(fetch.mock.callCount(), 0);

  const explicitlyNull = await recommendGarages(input, null, { fetch });
  assert.equal(explicitlyNull.status, "data_unavailable");
  assert.equal(fetch.mock.callCount(), 0);
});

test("keeps provider failures and invalid extraction distinct from requests for information", async t => {
  mockOpenRouter(t);
  const failures = [
    async () => Response.json({ error: { message: input.text } }, { status: 429 }),
    mockCompletion({ ...extraction, service: "not_in_catalogue" }),
  ];

  for (const fetch of failures) {
    const result = await recommendGarages(input, initialCatalogue, { fetch });
    assert.equal(result.status, "extraction_unavailable");
    assert.equal(result.extraction, null);
    assert.deepEqual(result.candidates, []);
    assert.equal(result.issues.length, 1);
    assert.ok(!result.issues[0].message.includes(input.text));
    assert.ok(!("followUpQuestion" in result));
  }
});

test("matches against the catalogue snapshot used to build the extraction request", async t => {
  mockOpenRouter(t);
  const catalogue = [{
    garage_id: "A", name: "Garage A", country: "UK", city: extraction.city,
    supported_brands: [extraction.brand], specialisms: [extraction.service],
  }];
  const fetch: typeof globalThis.fetch = async (...args) => {
    catalogue[0].supported_brands[0] = "Ford";
    catalogue[0].specialisms[0] = "brakes";
    return mockCompletion()(...args);
  };
  const result = await recommendGarages(input, catalogue, { fetch });

  assert.equal(result.status, "matched");
  assert.equal(result.candidates[0].garage_id, "A");
  assert.equal(result.candidates[0].matched_brand, extraction.brand);
  assert.equal(result.candidates[0].matched_service, extraction.service);
});

test("asks for unasked symptoms but stops symptom and service questions after explicit null", async t => {
  mockOpenRouter(t);
  const unasked = { brand: "Volkswagen", city: "London", service: null };
  const first = await recommendGarages({ text: "Volkswagen in London" }, initialCatalogue,
    { fetch: mockCompletion(unasked) });
  assert.equal(first.status, "needs_information");
  assert.equal(Object.hasOwn(first.extraction!, "problem"), false);
  if (first.status !== "needs_information") return;
  assert.match(first.followUpQuestion, /problem|symptoms/i);
  for (const text of ["I don't have any symptoms", "idk", "nothing else"]) {
    const history = [
      { role: "user" as const, content: "Volkswagen in London" },
      { role: "assistant" as const, content: first.followUpQuestion },
    ];
    const next = await recommendGarages({ text, history }, initialCatalogue,
      { fetch: mockCompletion({ ...unasked, problem: null, service: "electrical" }) });
    assert.equal(next.status, "insufficient_information");
    assert.deepEqual(next.candidates, []);
    assert.equal(next.extraction?.problem, null);
    assert.equal(next.extraction?.service, null);
    assert.equal(Object.hasOwn(next, "followUpQuestion"), false);
  }
});

test("does not reopen an unavailable symptom question but accepts newly supplied details", async t => {
  mockOpenRouter(t);
  const empty = { brand: "Volkswagen", city: "London", service: null, problem: null };
  const stopped = await recommendGarages({ text: "No symptoms available" }, initialCatalogue,
    { fetch: mockCompletion(empty) });
  const history = [
    { role: "user" as const, content: "No symptoms available" },
    { role: "assistant" as const, content: stopped.issues[0]!.message },
  ];
  const { problem, ...omitted } = empty;
  const stillStopped = await recommendGarages({ text: "OK", history }, initialCatalogue,
    { fetch: mockCompletion(omitted) });
  assert.equal(stillStopped.status, "insufficient_information");
  assert.equal(Object.hasOwn(stillStopped, "followUpQuestion"), false);
  const corrected = await recommendGarages({ text: "Actually the engine light is on and it loses power", history },
    initialCatalogue, { fetch: mockCompletion(extraction) });
  assert.equal(corrected.status, "matched");
});
