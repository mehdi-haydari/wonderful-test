import { env } from "node:process";
import { validateCatalogue } from "./garage-matching.js";
import {
  buildExtractionSchema,
  extractionInstructions,
  parseExtractedServiceRequest,
  type ExtractionAdapterOptions,
  type ExtractionInput,
  type ExtractionOptions,
  type ExtractionResult,
} from "./extraction-contract.js";
import { selectExtractionProvider } from "./extraction-provider.js";
import { extractWithGemini } from "./gemini-extraction.js";

export type {
  ExtractedServiceRequest,
  ExtractionInput,
  ExtractionOptions,
  ExtractionResult,
} from "./extraction-contract.js";

const endpoint = "https://openrouter.ai/api/v1/chat/completions";
const defaultModels = [
  "nvidia/nemotron-3.5-lightning:free",
  "nvidia/nemotron-3.5-super-vl:free",
  "openrouter/free",
];
function readModels(configured: string | undefined): string[] | undefined {
  if (configured === undefined) {
    return defaultModels;
  }

  try {
    const models: unknown = JSON.parse(configured);
    if (Array.isArray(models) && models.length > 0 && models.every(model =>
      typeof model === "string" && (model === "openrouter/free" ||
        /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*:free$/.test(model)),
    )) {
      return models;
    }
  } catch {
    // Configuration text should never be included in a response or log.
  }
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

async function requestCompletion(
  body: object,
  key: string,
  fetcher: typeof globalThis.fetch,
  timeoutMs: number,
): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const deadline = new Promise<undefined>(resolve => {
    controller.signal.addEventListener("abort", () => resolve(undefined), { once: true });
  });

  try {
    const completion = (async (): Promise<unknown> => {
      const response = await fetcher(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
        redirect: "error",
      });
      if (!response.ok) {
        return undefined;
      }
      return response.json();
    })();
    return await Promise.race([completion, deadline]);
  } finally {
    clearTimeout(timeout);
  }
}

export async function extractWithOpenRouter(
  input: ExtractionInput,
  catalogue: unknown,
  { fetch: fetcher = globalThis.fetch, timeoutMs = 10_000 }: ExtractionAdapterOptions = {},
): Promise<ExtractionResult> {
  const key = env.OPENROUTER_KEY?.trim();
  const models = readModels(env.OPENROUTER_MODELS);
  if (!key || !models || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
    return { status: "extraction_unavailable", message: "OpenRouter extraction is not configured correctly." };
  }

  const unavailable: ExtractionResult = {
    status: "extraction_unavailable",
    message: "Vehicle information extraction is temporarily unavailable.",
  };
  const garages = validateCatalogue(catalogue);
  const brands = [...new Set(garages.flatMap(garage => garage.supported_brands.map(label => label.trim())))];
  const specialisms = [...new Set(garages.flatMap(garage => garage.specialisms.map(label => label.trim())))];
  try {
    const completion = asRecord(await requestCompletion({
      models,
      provider: { require_parameters: true },
      messages: [
        { role: "system", content: extractionInstructions },
        { role: "user", content: JSON.stringify({
          brands,
          specialisms,
          history: input.history,
          operatorText: input.text,
        }) },
      ],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "vehicle_service_extraction",
          strict: true,
          schema: buildExtractionSchema(specialisms),
        },
      },
    }, key, fetcher, timeoutMs));

    if (!completion) {
      return unavailable;
    }
    const model = completion.model;
    if (typeof model !== "string" || !/^[\w.-]+\/[\w.:@-]+$/.test(model) || model.includes(key)) {
      return unavailable;
    }
    console.info("OpenRouter extraction model", model);

    const choice = Array.isArray(completion.choices) ? asRecord(completion.choices[0]) : undefined;
    const message = asRecord(choice?.message);
    if (completion.error != null || choice?.error != null || choice?.finish_reason !== "stop" ||
      message?.refusal != null || typeof message?.content !== "string") {
      return unavailable;
    }

    const extraction = parseExtractedServiceRequest(message.content, specialisms);
    return extraction ? { status: "extracted", extraction, model } : unavailable;
  } catch {
    return unavailable;
  }
}

/** Backward-compatible entry point with explicit environment-based provider selection. */
export async function extractServiceRequest(
  input: ExtractionInput,
  catalogue: unknown,
  options: ExtractionOptions = {},
): Promise<ExtractionResult> {
  const selection = selectExtractionProvider(env.EXTRACTION_PROVIDER, {
    openrouter: extractWithOpenRouter,
    gemini: extractWithGemini,
    ...options.providers,
  });
  if (selection.status === "configuration_error") {
    return { status: "extraction_unavailable", message: selection.message };
  }

  const adapterOptions: ExtractionAdapterOptions = {};
  if (options.fetch !== undefined) adapterOptions.fetch = options.fetch;
  if (options.timeoutMs !== undefined) adapterOptions.timeoutMs = options.timeoutMs;
  return selection.adapter(input, catalogue, adapterOptions);
}
