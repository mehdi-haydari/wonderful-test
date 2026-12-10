import { matchGarages, unavailableCatalogue, validateCatalogue } from "./garage-matching.js";
import { CatalogueSnapshotStore } from "./catalogue-snapshot.js";
import {
  extractServiceRequest,
  type ExtractedServiceRequest,
  type ExtractionInput,
  type ExtractionOptions,
} from "./openrouter-extraction.js";
import {
  validateServiceRequest,
  type MatchIssue,
  type MatchResult,
  type ServiceRequest,
} from "./service-request.js";

const followUps: Record<keyof ServiceRequest, { message: string; question: string }> = {
  brand: {
    message: "The vehicle make is missing or unclear.",
    question: "What is the make of the vehicle?",
  },
  city: {
    message: "The customer's city is missing or unclear.",
    question: "Which city is the customer in?",
  },
  problem: {
    message: "The reported problem is missing or unclear.",
    question: "What problem or symptoms did the customer report?",
  },
  service: {
    message: "The reported information does not identify a catalogue service.",
    question: "What other symptoms or warning messages has the customer noticed?",
  },
};

type ExtractionDetails = { extraction: ExtractedServiceRequest; model: string };
type NeedsInformation = Extract<MatchResult, { status: "needs_information" }>;
type DataUnavailable = Extract<MatchResult, { status: "data_unavailable" }>;

const unavailableSymptomsMessage = "There are no further symptom details available, so I cannot reliably select a garage service. Please arrange a human review.";

export type RecommendationResult =
  | { status: "insufficient_information"; candidates: []; issues: [MatchIssue]; warnings: string[]; extraction: ExtractedServiceRequest; model: string }
  | (Exclude<MatchResult, NeedsInformation> & ExtractionDetails)
  | (NeedsInformation & ExtractionDetails & { followUpQuestion: string })
  | (DataUnavailable & { extraction: null })
  | {
      status: "extraction_unavailable";
      candidates: [];
      issues: [MatchIssue];
      warnings: string[];
      extraction: null;
    };

function followUpFor(field: MatchIssue["field"]) {
  return field && field !== "request" ? followUps[field] : undefined;
}

function describeIssue(issue: MatchIssue): MatchIssue {
  return { ...issue, message: followUpFor(issue.field)?.message ?? issue.message };
}

export async function recommendGarages(
  input: ExtractionInput,
  catalogue?: unknown,
  options?: ExtractionOptions,
  store?: Pick<CatalogueSnapshotStore, "load">,
): Promise<RecommendationResult> {
  const snapshot = catalogue === undefined && store ? await store.load() : undefined;
  const sourceCatalogue = catalogue !== undefined
    ? catalogue
    : snapshot?.catalogue;
  const garages = structuredClone(validateCatalogue(sourceCatalogue));
  if (garages.length === 0) {
    return { ...unavailableCatalogue(), extraction: null };
  }

  const warnings = snapshot?.stale
    ? ["The garage catalogue snapshot is more than 24 hours old."]
    : [];
  const outcome = await extractServiceRequest(input, garages, options);
  if (outcome.status === "extraction_unavailable") {
    return {
      status: outcome.status,
      candidates: [],
      issues: [{ message: outcome.message }],
      warnings,
      extraction: null,
    };
  }

  const { extraction, model } = outcome;
  // Explicitly unavailable symptoms are different from an unanswered question.
  // Preserve that state across turns if the model subsequently omits the field.
  const alreadyUnavailable = input.history?.some(message =>
    message.role === "assistant" && message.content === unavailableSymptomsMessage);
  if (extraction.problem === null || (extraction.problem === undefined && alreadyUnavailable)) {
    return {
      status: "insufficient_information", candidates: [],
      issues: [{ field: "problem", message: unavailableSymptomsMessage }], warnings,
      extraction: { ...extraction, problem: null, service: null }, model,
    };
  }
  const validation = validateServiceRequest(extraction, garages.flatMap(garage => garage.specialisms));
  const result = validation.status === "valid" ? matchGarages(validation.request, garages) : validation;
  if (result.status !== "needs_information") {
    return { ...result, extraction, model, warnings };
  }

  const [firstIssue, ...otherIssues] = result.issues;
  return {
    ...result,
    warnings,
    extraction,
    model,
    issues: [describeIssue(firstIssue), ...otherIssues.map(describeIssue)],
    followUpQuestion: followUpFor(firstIssue.field)?.question
      ?? "What details did the customer give about the vehicle and fault?",
  };
}
