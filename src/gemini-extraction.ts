import { env } from "node:process";
import { validateCatalogue } from "./garage-matching.js";
import {
  buildExtractionSchema,
  extractionInstructions,
  parseExtractedServiceRequest,
  type ExtractionAdapterOptions,
  type ExtractionInput,
  type ExtractionResult,
} from "./extraction-contract.js";
import { isSafeModelId, logExtractionDiagnostic, type ExtractionOutcomeCategory } from "./extraction-diagnostics.js";

const endpoint = "https://generativelanguage.googleapis.com/v1beta/interactions";
const unavailable: ExtractionResult = {
  status: "extraction_unavailable",
  message: "Vehicle information extraction is temporarily unavailable.",
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function outputText(interaction: Record<string, unknown>): { text: string | undefined; blocked: boolean } {
  let blocked = interaction.status === "blocked" || interaction.status === "safety_blocked";
  if (interaction.refusal != null || interaction.blockReason != null || interaction.block_reason != null) {
    blocked = true;
  }
  if (typeof interaction.output_text === "string") return { text: interaction.output_text, blocked };

  const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
  const chunks: string[] = [];
  for (const rawStep of steps) {
    const step = asRecord(rawStep);
    if (!step) continue;
    if (step.type === "refusal" || step.refusal != null) blocked = true;
    if (step.type !== "model_output" || !Array.isArray(step.content)) continue;
    for (const rawBlock of step.content) {
      const block = asRecord(rawBlock);
      if (!block) continue;
      if (block.type === "refusal" || block.refusal != null) blocked = true;
      if (block.type === "text" && typeof block.text === "string") chunks.push(block.text);
    }
  }
  return { text: chunks.length > 0 ? chunks.join("") : undefined, blocked };
}

export async function extractWithGemini(
  input: ExtractionInput,
  catalogue: unknown,
  { fetch: fetcher = globalThis.fetch, timeoutMs = 10_000 }: ExtractionAdapterOptions = {},
): Promise<ExtractionResult> {
  const startedAt = Date.now();
  const key = env.GEMINI_API_KEY?.trim();
  const configuredModel = env.GEMINI_MODEL?.trim();
  const model = isSafeModelId(configuredModel) && key && !configuredModel.includes(key) ? configuredModel : undefined;
  if (!key || !model || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
    logExtractionDiagnostic("gemini", model, startedAt, "configuration");
    return unavailable;
  }

  let outcome: ExtractionOutcomeCategory = "provider_error";
  const controller = new AbortController();
  let timeoutExpired = false;
  const timeout = setTimeout(() => {
    timeoutExpired = true;
    controller.abort();
  }, timeoutMs);
  const deadline = new Promise<undefined>(resolve => {
    controller.signal.addEventListener("abort", () => resolve(undefined), { once: true });
  });

  try {
    const garages = validateCatalogue(catalogue);
    const brands = [...new Set(garages.flatMap(garage => garage.supported_brands.map(label => label.trim())))];
    const specialisms = [...new Set(garages.flatMap(garage => garage.specialisms.map(label => label.trim())))];
    const body = {
      model,
      system_instruction: extractionInstructions,
      input: JSON.stringify({ brands, specialisms, history: input.history, operatorText: input.text }),
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: buildExtractionSchema(specialisms),
      },
    };

    const request = (async (): Promise<{ response: Response; payload?: unknown } | undefined> => {
      const response = await fetcher(endpoint, {
        method: "POST",
        headers: { "x-goog-api-key": key, "Content-Type": "application/json", "Api-Revision": "2026-05-20" },
        body: JSON.stringify(body),
        signal: controller.signal,
        redirect: "error",
      });
      if (!response.ok) return { response };
      try {
        return { response, payload: await response.json() };
      } catch {
        return { response };
      }
    })();
    const result = await Promise.race([request, deadline]);
    if (!result) {
      outcome = timeoutExpired ? "timeout" : "provider_error";
      return unavailable;
    }
    if (result.response.status === 429) {
      outcome = "rate_limit";
      return unavailable;
    }
    if (!result.response.ok) {
      outcome = "provider_error";
      return unavailable;
    }
    const envelope = asRecord(result.payload);
    const interaction = asRecord(envelope?.interaction) ?? envelope;
    if (!interaction) {
      outcome = "invalid_response";
      return unavailable;
    }
    if (interaction.status === "failed" || interaction.error != null) {
      outcome = "provider_error";
      return unavailable;
    }
    if (interaction.status !== undefined && interaction.status !== "completed") {
      outcome = interaction.status === "blocked" || interaction.status === "safety_blocked"
        ? "blocked_response"
        : "invalid_response";
      return unavailable;
    }
    const extractedText = outputText(interaction);
    if (extractedText.blocked) {
      outcome = "blocked_response";
      return unavailable;
    }
    if (!extractedText.text) {
      outcome = "invalid_response";
      return unavailable;
    }
    const extraction = parseExtractedServiceRequest(extractedText.text, specialisms);
    if (!extraction) {
      outcome = "invalid_response";
      return unavailable;
    }
    const respondingModel = interaction.model === undefined ? model : interaction.model;
    if (!isSafeModelId(respondingModel)) {
      outcome = "invalid_response";
      return unavailable;
    }
    outcome = "success";
    return { status: "extracted", extraction, model: respondingModel };
  } catch {
    outcome = timeoutExpired ? "timeout" : "provider_error";
    return unavailable;
  } finally {
    clearTimeout(timeout);
    logExtractionDiagnostic("gemini", model, startedAt, outcome);
  }
}
