import { caseFold } from "unicode-case-folding";

const requestFields = ["brand", "city", "problem", "service"] as const;

type RequestField = (typeof requestFields)[number];

export type ServiceRequest = Record<RequestField, string>;

export interface GarageCandidate {
  garage_id: string;
  name: string;
  city: string;
  country: string;
  phone: string | null;
  matched_brand: string;
  matched_service: string;
  same_city: boolean;
  reasons: string[];
}

export interface MatchIssue {
  field?: RequestField | "request";
  message: string;
}

type UnsuccessfulResult<Status> = {
  status: Status;
  candidates: [];
  issues: [MatchIssue, ...MatchIssue[]];
  warnings: string[];
};

type NeedsInformation = UnsuccessfulResult<"needs_information">;

export type MatchResult =
  | {
      status: "matched";
      candidates: [GarageCandidate, GarageCandidate?, GarageCandidate?];
      issues: [];
      warnings: string[];
    }
  | NeedsInformation
  | UnsuccessfulResult<"no_match">
  | UnsuccessfulResult<"data_unavailable">;

export type RequestValidationResult =
  | { status: "valid"; request: ServiceRequest }
  | NeedsInformation;

export function normalizeLabel(label: string): string {
  return caseFold(label.trim());
}

function needsInformation(
  firstIssue: MatchIssue,
  ...otherIssues: MatchIssue[]
): NeedsInformation {
  return {
    status: "needs_information",
    candidates: [],
    issues: [firstIssue, ...otherIssues],
    warnings: [],
  };
}

/** Validate decoded extraction output using the specialisms from a usable catalogue. */
export function validateServiceRequest(
  input: unknown,
  specialisms: Iterable<string>,
): RequestValidationResult {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return needsInformation({
      field: "request",
      message: "Supply an object with brand, city, problem and service.",
    });
  }

  const values = input as Record<string, unknown>;
  const request: ServiceRequest = { brand: "", city: "", problem: "", service: "" };
  const issues: MatchIssue[] = [];
  for (const field of requestFields) {
    const value = Object.hasOwn(values, field) ? values[field] : undefined;
    const trimmed = typeof value === "string" ? value.trim() : "";
    if (trimmed === "") {
      issues.push({ field, message: `Supply ${field} as a non-empty string.` });
      continue;
    }
    request[field] = trimmed;
  }

  const [firstIssue, ...otherIssues] = issues;
  if (firstIssue) {
    return needsInformation(firstIssue, ...otherIssues);
  }

  const service = normalizeLabel(request.service);
  for (const specialism of specialisms) {
    if (normalizeLabel(specialism) === service) {
      return { status: "valid", request };
    }
  }

  return needsInformation({
    field: "service",
    message: "Supply a service from the catalogue specialisms.",
  });
}
