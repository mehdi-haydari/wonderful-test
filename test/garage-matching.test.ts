import assert from "node:assert/strict";
import test from "node:test";
import { matchGarages } from "../dist/garage-matching.js";
import { initialCatalogue } from "../dist/initial-catalogue.js";
import type { MatchResult, ServiceRequest } from "../dist/service-request.js";
import extraction from "./fixtures/extraction.json" with { type: "json" };

function garage(garageId: string, city = extraction.city) {
  return {
    garage_id: garageId,
    name: `Garage ${garageId}`,
    city,
    country: "UK",
    phone: "+44 20 7946 0001",
    supported_brands: [extraction.brand],
    specialisms: [extraction.service],
  };
}

function assertUnsuccessful(
  result: MatchResult,
  status: Exclude<MatchResult["status"], "matched">,
) {
  assert.equal(result.status, status);
  assert.deepEqual(result.candidates, []);
  assert.deepEqual(result.warnings, []);
  assert.ok(result.issues.length > 0);
  for (const issue of result.issues) {
    assert.ok(issue.message.trim().length > 0);
  }
}

test("matches the fixed extraction against sample.json and explains each eligible referral", () => {
  const result = matchGarages(extraction, initialCatalogue);

  assert.equal(result.status, "matched");
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.candidates.map(candidate => [candidate.garage_id, candidate.same_city]), [
    ["GAR-0010", true],
    ["GAR-0001", false],
    ["GAR-0006", false],
  ]);

  assert.ok(Array.isArray(initialCatalogue));
  for (const candidate of result.candidates) {
    const source = initialCatalogue.find(record => record.garage_id === candidate.garage_id);
    assert.ok(source);
    for (const field of ["name", "city", "country", "phone"] as const) {
      assert.equal(candidate[field], source[field]);
    }
    assert.equal(candidate.same_city, candidate.city === extraction.city);
    assert.equal(candidate.matched_brand, extraction.brand);
    assert.equal(candidate.matched_service, extraction.service);
    assert.ok(source.supported_brands.includes(candidate.matched_brand));
    assert.ok(source.specialisms.includes(candidate.matched_service));
    for (const detail of [candidate.matched_brand, candidate.matched_service, candidate.city]) {
      assert.ok(candidate.reasons.some(reason => reason.includes(detail)));
    }
    assert.doesNotMatch(
      candidate.reasons.join(" "),
      /\b(stock|inventory|appointments?|distance|travel time)\b/i,
    );
  }
});

test("uses source order within each group, deduplicates IDs and limits the result to three", () => {
  const catalogue = [
    garage("duplicate", "York"),
    garage("first-remote", "York"),
    garage("first-local"),
    garage("duplicate"),
    garage("first-local"),
    garage("second-remote", "London"),
  ];
  const result = matchGarages(extraction, catalogue);

  assert.equal(result.status, "matched");
  assert.deepEqual(result.candidates.map(candidate => [candidate.garage_id, candidate.same_city]), [
    ["first-local", true],
    ["duplicate", true],
    ["first-remote", false],
  ]);
  assert.deepEqual(matchGarages(extraction, catalogue), result);
});

test("returns cross-city candidates in source order when there is no local candidate", () => {
  const catalogue = [garage("first", "York"), garage("second", "London")];
  const result = matchGarages(extraction, catalogue);

  assert.equal(result.status, "matched");
  assert.deepEqual(
    result.candidates.map(candidate => [candidate.garage_id, candidate.city, candidate.same_city]),
    [["first", "York", false], ["second", "London", false]],
  );
});

test("folds and trims labels, keeps display values, and uses the extracted service", () => {
  const catalogue = [{
    ...garage("display", " Manchester "),
    supported_brands: [" Straße "],
    specialisms: [" Diagnostics "],
    serviceable_parts: [],
  }];
  const request = {
    brand: " STRASSE ",
    city: " mAnChEsTeR ",
    service: " DIAGNOSTICS ",
    problem: " Broken brake pedal ",
  };
  const result = matchGarages(request, catalogue);

  assert.equal(result.status, "matched");
  assert.deepEqual(result.candidates.map(candidate => [
    candidate.city, candidate.matched_brand, candidate.matched_service, candidate.same_city,
  ]), [[" Manchester ", " Straße ", " Diagnostics ", true]]);
});

test("reports malformed top-level requests and missing, wrong-type, or blank fields", () => {
  const catalogue = [garage("valid")];
  for (const input of [null, undefined, [], false, 1, JSON.stringify(extraction)]) {
    const result = matchGarages(input, catalogue);
    assertUnsuccessful(result, "needs_information");
    assert.deepEqual(result.issues.map(issue => issue.field), ["request"]);
  }

  const fields = ["brand", "city", "problem", "service"] as const;
  for (const field of fields) {
    const missing: Partial<ServiceRequest> = { ...extraction };
    delete missing[field];
    for (const input of [missing, { ...extraction, [field]: 7 }, { ...extraction, [field]: " \t" }]) {
      const result = matchGarages(input, catalogue);
      assertUnsuccessful(result, "needs_information");
      assert.deepEqual(result.issues.map(issue => issue.field), [field]);
    }
  }
  const result = matchGarages({}, catalogue);
  assertUnsuccessful(result, "needs_information");
  assert.deepEqual(new Set(result.issues.map(issue => issue.field)), new Set(fields));
});

test("distinguishes an unknown service from an unknown brand or unsupported combination", () => {
  const catalogue = [garage("valid"), {
    ...garage("other"), supported_brands: ["Ford"], specialisms: ["brakes"],
  }];
  const unknownService = matchGarages({ ...extraction, service: "unknown service" }, catalogue);
  assertUnsuccessful(unknownService, "needs_information");
  assert.deepEqual(unknownService.issues.map(issue => issue.field), ["service"]);
  assertUnsuccessful(matchGarages({ ...extraction, brand: "unknown brand" }, catalogue), "no_match");
  assertUnsuccessful(matchGarages({ ...extraction, service: "brakes" }, catalogue), "no_match");
});

test("skips every malformed required catalogue field and allows unavailable phones", () => {
  const invalidValues = {
    garage_id: "",
    name: 4,
    city: " ",
    country: null,
    supported_brands: [extraction.brand, false],
    specialisms: [extraction.service, " "],
  };
  const malformed = Object.entries(invalidValues).flatMap(([field, invalid]) => {
    const missing: Record<string, unknown> = garage(`missing-${field}`);
    delete missing[field];
    return [missing, { ...garage(`invalid-${field}`), [field]: invalid }];
  });
  const { phone, ...missingPhone } = garage("missing-phone");
  const invalidPhone = { ...garage("invalid-phone"), phone: 42 };
  const result = matchGarages(extraction, [null, [], ...malformed, missingPhone, invalidPhone]);

  assert.equal(result.status, "matched");
  assert.deepEqual(result.candidates.map(candidate => [candidate.garage_id, candidate.phone]), [
    ["missing-phone", null],
    ["invalid-phone", null],
  ]);
});

test("reports unavailable data for absent, malformed, empty or wholly invalid catalogues", () => {
  for (const catalogue of [undefined, null, {}, [], [null, { name: "Incomplete garage" }]]) {
    assertUnsuccessful(matchGarages(extraction, catalogue), "data_unavailable");
  }
});
