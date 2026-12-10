import {
  normalizeLabel,
  validateServiceRequest,
  type GarageCandidate,
  type MatchResult,
} from "./service-request.js";

interface CatalogueGarage {
  garage_id: string;
  name: string;
  city: string;
  country: string;
  phone: string | null;
  supported_brands: string[];
  specialisms: string[];
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isLabelList(value: unknown): value is string[] {
  if (!Array.isArray(value)) {
    return false;
  }
  for (const label of value) {
    if (!isNonBlankString(label)) {
      return false;
    }
  }
  return true;
}

export function validateCatalogue(input: unknown): CatalogueGarage[] {
  if (!Array.isArray(input)) {
    return [];
  }

  const garages: CatalogueGarage[] = [];
  for (const record of input) {
    if (typeof record !== "object" || record === null || Array.isArray(record)) {
      continue;
    }
    const { garage_id, name, city, country, phone, supported_brands, specialisms } =
      record as Record<string, unknown>;
    if (
      !isNonBlankString(garage_id) ||
      !isNonBlankString(name) ||
      !isNonBlankString(city) ||
      !isNonBlankString(country) ||
      !isLabelList(supported_brands) ||
      !isLabelList(specialisms)
    ) {
      continue;
    }
    garages.push({
      garage_id,
      name,
      city,
      country,
      phone: isNonBlankString(phone) ? phone : null,
      supported_brands,
      specialisms,
    });
  }
  return garages;
}

export function unavailableCatalogue(): Extract<MatchResult, { status: "data_unavailable" }> {
  return {
    status: "data_unavailable",
    candidates: [],
    issues: [{ message: "The garage catalogue is unavailable or has no usable records." }],
    warnings: [],
  };
}

export function matchGarages(input: unknown, catalogue: unknown): MatchResult {
  const garages = validateCatalogue(catalogue);
  if (garages.length === 0) {
    return unavailableCatalogue();
  }

  const validation = validateServiceRequest(input, garages.flatMap(garage => garage.specialisms));
  if (validation.status === "needs_information") {
    return validation;
  }

  const brand = normalizeLabel(validation.request.brand);
  const city = normalizeLabel(validation.request.city);
  const service = normalizeLabel(validation.request.service);
  const local: GarageCandidate[] = [];
  const elsewhere: GarageCandidate[] = [];

  for (const garage of garages) {
    const matchedBrand = garage.supported_brands.find(label => normalizeLabel(label) === brand);
    const matchedService = garage.specialisms.find(label => normalizeLabel(label) === service);
    if (matchedBrand === undefined || matchedService === undefined) {
      continue;
    }

    const sameCity = normalizeLabel(garage.city) === city;
    const group = sameCity ? local : elsewhere;
    group.push({
      garage_id: garage.garage_id,
      name: garage.name,
      city: garage.city,
      country: garage.country,
      phone: garage.phone,
      matched_brand: matchedBrand,
      matched_service: matchedService,
      same_city: sameCity,
      reasons: [
        `Supports ${matchedBrand}.`,
        `Lists ${matchedService} as a specialism.`,
        sameCity
          ? `In the requested city, ${garage.city}.`
          : `Located in ${garage.city}, ${garage.country}.`,
      ],
    });
  }

  const selected = new Map<string, GarageCandidate>();
  for (const candidate of local.concat(elsewhere)) {
    if (!selected.has(candidate.garage_id)) {
      selected.set(candidate.garage_id, candidate);
    }
    if (selected.size === 3) {
      break;
    }
  }

  const [first, second, third] = selected.values();
  if (first === undefined) {
    return {
      status: "no_match",
      candidates: [],
      issues: [{ message: "No eligible garage supports the requested brand and service." }],
      warnings: [],
    };
  }

  const candidates: [GarageCandidate, GarageCandidate?, GarageCandidate?] = [first];
  if (second !== undefined) {
    candidates.push(second);
  }
  if (third !== undefined) {
    candidates.push(third);
  }
  return { status: "matched", candidates, issues: [], warnings: [] };
}
