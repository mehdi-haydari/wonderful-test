import type { ExtractionProviderName } from "./extraction-contract.js";

export type ExtractionOutcomeCategory =
  | "success"
  | "configuration"
  | "timeout"
  | "rate_limit"
  | "provider_error"
  | "blocked_response"
  | "invalid_response";

const safeModelId = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** Log only allowlisted extraction metadata; never pass provider payloads here. */
export function logExtractionDiagnostic(
  provider: ExtractionProviderName,
  model: string | undefined,
  startedAt: number,
  outcome: ExtractionOutcomeCategory,
): void {
  const entry: {
    provider: ExtractionProviderName;
    model?: string;
    elapsedMs: number;
    outcome: ExtractionOutcomeCategory;
  } = {
    provider,
    elapsedMs: Math.max(0, Math.round(Date.now() - startedAt)),
    outcome,
  };
  if (model !== undefined && safeModelId.test(model)) entry.model = model;
  console.info("Extraction diagnostic", entry);
}

export function isSafeModelId(value: unknown): value is string {
  return typeof value === "string" && safeModelId.test(value);
}
