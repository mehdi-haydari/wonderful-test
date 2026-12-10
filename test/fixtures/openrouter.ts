import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import extraction from "./extraction.json" with { type: "json" };

export const mockCredential = "offline-test-placeholder";
export const respondingModel = "test-provider/responding-model:free";

export function mockOpenRouter(t: TestContext) {
  const variables = ["OPENROUTER_KEY", "OPENROUTER_MODELS", "OPENROUTER_MODEL"] as const;
  const previous = variables.map(name => [name, process.env[name]] as const);
  process.env.OPENROUTER_KEY = mockCredential;
  delete process.env.OPENROUTER_MODELS;
  delete process.env.OPENROUTER_MODEL;

  const logs = t.mock.method(console, "info", () => {});
  const unexpectedFetch = t.mock.method(globalThis, "fetch", () => {
    throw new Error("Unexpected network request in an offline test");
  });
  t.after(() => {
    for (const [name, value] of previous) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
    assert.equal(unexpectedFetch.mock.callCount(), 0);
  });
  return logs;
}

export function completion(content = JSON.stringify(extraction), finishReason = "stop") {
  return {
    model: respondingModel,
    choices: [{ finish_reason: finishReason, message: { content } }],
  };
}

export function mockCompletion(data: unknown = extraction): typeof fetch {
  return async () => Response.json(completion(JSON.stringify(data)));
}
