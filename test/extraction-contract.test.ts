import assert from "node:assert/strict";
import test from "node:test";
import {
  buildExtractionSchema,
  parseExtractedServiceRequest,
  validateExtractedServiceRequest,
} from "../dist/extraction-contract.js";
import { extractServiceRequest } from "../dist/openrouter-extraction.js";
import type { ExtractionProvider, ExtractionResult } from "../dist/extraction-contract.js";

const input = { text: "A Volkswagen with an engine warning light." };
const catalogue = [{
  garage_id: "GAR-1", name: "Mock Garage", city: "London", country: "UK",
  supported_brands: ["Volkswagen"], specialisms: ["Engine Management"],
}];
const extracted: ExtractionResult = {
  status: "extracted",
  extraction: { brand: "Volkswagen", city: "London", problem: "Engine warning", service: "Engine Management" },
  model: "mock/model",
};

function restoreProviderSetting(t: Parameters<Parameters<typeof test>[1]>[0]) {
  const previous = process.env.EXTRACTION_PROVIDER;
  t.after(() => {
    if (previous === undefined) delete process.env.EXTRACTION_PROVIDER;
    else process.env.EXTRACTION_PROVIDER = previous;
  });
}

test("shared contract accepts nullable fields and trims values while validating service labels", () => {
  const value = { brand: "  Volkswagen ", city: null, problem: " engine noise ", service: " engine MANAGEMENT " };
  assert.deepEqual(validateExtractedServiceRequest(value, ["Engine Management"]), {
    brand: "Volkswagen", city: null, problem: "engine noise", service: "engine MANAGEMENT",
  });
  assert.deepEqual(parseExtractedServiceRequest(JSON.stringify(value), ["Engine Management"]), {
    brand: "Volkswagen", city: null, problem: "engine noise", service: "engine MANAGEMENT",
  });
  assert.equal(validateExtractedServiceRequest({ ...value, problem: " " }, ["Engine Management"]), undefined);
  assert.equal(validateExtractedServiceRequest({ ...value, extra: "unexpected" }, ["Engine Management"]), undefined);
  assert.equal(validateExtractedServiceRequest({ ...value, service: "invented_service" }, ["Engine Management"]), undefined);
  assert.equal(parseExtractedServiceRequest("{truncated", ["Engine Management"]), undefined);
});

test("shared schema requires exactly the four nullable extraction fields and catalogue services", () => {
  const schema = buildExtractionSchema(["engine_management"]);
  assert.deepEqual(schema.required, ["brand", "city", "service"]);
  assert.equal(schema.additionalProperties, false);
  const properties = schema.properties as Record<string, { type: string[]; enum?: (string | null)[] }>;
  for (const field of ["brand", "city", "problem", "service"]) {
    assert.deepEqual(properties[field].type, ["string", "null"]);
  }
  assert.deepEqual(properties.service.enum, ["engine_management", null]);
});

test("provider selection defaults to OpenRouter and routes explicitly without cross-provider fallback", async t => {
  restoreProviderSetting(t);
  const calls: string[] = [];
  const openrouter: ExtractionProvider = async () => { calls.push("openrouter"); return extracted; };
  const gemini: ExtractionProvider = async () => { calls.push("gemini"); return extracted; };

  delete process.env.EXTRACTION_PROVIDER;
  assert.deepEqual(await extractServiceRequest(input, catalogue, {
    providers: { openrouter, gemini },
  }), extracted);
  assert.deepEqual(calls, ["openrouter"]);

  process.env.EXTRACTION_PROVIDER = "gemini";
  assert.deepEqual(await extractServiceRequest(input, catalogue, {
    providers: { openrouter, gemini },
  }), extracted);
  assert.deepEqual(calls, ["openrouter", "gemini"]);
});

test("unknown provider selection fails before any provider call", async t => {
  restoreProviderSetting(t);
  let calls = 0;
  const openrouter: ExtractionProvider = async () => { calls += 1; return extracted; };
  const fetch = t.mock.fn(async () => Response.json({}));

  process.env.EXTRACTION_PROVIDER = "other-provider";
  const unknown = await extractServiceRequest(input, catalogue, { providers: { openrouter }, fetch });
  assert.deepEqual(unknown, {
    status: "extraction_unavailable", message: "Extraction provider configuration is invalid.",
  });

  assert.equal(calls, 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test("omitted symptoms remain omitted while explicitly unavailable symptoms remain null", () => {
  const unasked = { brand: "Volkswagen", city: "London", service: null };
  const result = validateExtractedServiceRequest(unasked, ["engine_management"]);
  assert.deepEqual(result, unasked);
  assert.equal(Object.hasOwn(result!, "problem"), false);
  const unavailable = { ...unasked, problem: null };
  assert.deepEqual(validateExtractedServiceRequest(unavailable, ["engine_management"]), unavailable);
  assert.equal(validateExtractedServiceRequest({ city: "London", service: null }, []), undefined);
  assert.equal(validateExtractedServiceRequest({ ...unasked, problem: 42 }, []), undefined);
});
