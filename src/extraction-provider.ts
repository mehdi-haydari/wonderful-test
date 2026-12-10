import type {
  ExtractionProvider,
  ExtractionProviderName,
} from "./extraction-contract.js";

export type ExtractionProviderSelection =
  | { status: "selected"; name: ExtractionProviderName; adapter: ExtractionProvider }
  | { status: "configuration_error"; message: string };

/** Resolve explicit server configuration without falling back across providers. */
export function selectExtractionProvider(
  configured: string | undefined,
  adapters: Partial<Record<ExtractionProviderName, ExtractionProvider>>,
): ExtractionProviderSelection {
  const value = configured === undefined ? "openrouter" : configured.trim();
  if (value !== "openrouter" && value !== "gemini") {
    return { status: "configuration_error", message: "Extraction provider configuration is invalid." };
  }
  const adapter = adapters[value];
  if (!adapter) {
    return { status: "configuration_error", message: "The selected extraction provider is unavailable." };
  }
  return { status: "selected", name: value, adapter };
}
