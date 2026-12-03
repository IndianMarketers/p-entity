/**
 * Deterministic P-Entity weighting calculations.
 *
 * Rules (METHODOLOGY.md, Module 4):
 *  - Binary applicability per variable: yes | no | unreviewed
 *  - Variable Count            = number of variables marked yes
 *  - Variable Coverage %       = Variable Count / N * 100   (N = number of variables in the framework)
 *  - Weighted Decision Coverage = sum of fixed weights of variables marked yes
 *  - NO normalisation to 100%, NO division by sum of applicable weights,
 *    NO multiplication of count by coverage, NO influence from prompt frequency.
 *  - Unreviewed values are never treated as "no": results are flagged incomplete/preliminary.
 *
 * All arithmetic is done in integer hundredths to avoid floating point drift.
 */

export type MappingValue = "yes" | "no" | "unreviewed";

export interface VariableDef {
  id: string;
  code: string;
  weight: number | string; // percentage, e.g. 16 or "16.00"
}

export interface WeightResult {
  variableCount: number;
  reviewedCount: number;
  unreviewedCount: number;
  totalVariables: number;
  variableCoverage: number; // 0-100, 2dp
  weightedCoverage: number; // 0-100, 2dp
  isComplete: boolean;
  applicableVariableIds: string[];
  applicableVariableCodes: string[];
}

const toHundredths = (v: number | string) => Math.round(Number(v) * 100);
const fromHundredths = (h: number) => h / 100;
const round2 = (v: number) => Math.round(v * 100) / 100;

export function sumWeights(variables: Pick<VariableDef, "weight">[]): number {
  return fromHundredths(variables.reduce((acc, v) => acc + toHundredths(v.weight), 0));
}

export interface WeightValidation {
  ok: boolean;
  total: number;
  errors: string[];
}

/** A framework is approvable only when weights total exactly 100.00 and each weight is in (0, 100]. */
export function validateFrameworkWeights(variables: Array<Pick<VariableDef, "weight" | "code">>): WeightValidation {
  const errors: string[] = [];
  if (variables.length === 0) errors.push("The framework has no decision variables.");
  const codes = new Set<string>();
  for (const v of variables) {
    const n = Number(v.weight);
    if (!Number.isFinite(n)) errors.push(`${v.code}: weight is not a number.`);
    else if (n <= 0) errors.push(`${v.code}: weight must be greater than 0%.`);
    else if (n > 100) errors.push(`${v.code}: weight cannot exceed 100%.`);
    else if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-6)
      errors.push(`${v.code}: weight supports at most 2 decimal places.`);
    if (codes.has(v.code)) errors.push(`Duplicate variable code ${v.code}.`);
    codes.add(v.code);
  }
  const totalH = variables.reduce((acc, v) => acc + toHundredths(v.weight), 0);
  if (totalH !== 10000) errors.push(`Weights total ${fromHundredths(totalH)}%, they must total exactly 100%.`);
  return { ok: errors.length === 0, total: fromHundredths(totalH), errors };
}

/**
 * Calculate an entity's scores against a framework.
 * `mappings` maps variableId -> value. Missing entries count as unreviewed.
 */
export function calculateEntityWeight(variables: VariableDef[], mappings: Record<string, MappingValue | undefined>): WeightResult {
  const n = variables.length;
  let count = 0;
  let reviewed = 0;
  let weightedH = 0;
  const ids: string[] = [];
  const codes: string[] = [];
  for (const v of variables) {
    const value = mappings[v.id] ?? "unreviewed";
    if (value === "yes") {
      count += 1;
      reviewed += 1;
      weightedH += toHundredths(v.weight);
      ids.push(v.id);
      codes.push(v.code);
    } else if (value === "no") {
      reviewed += 1;
    }
  }
  return {
    variableCount: count,
    reviewedCount: reviewed,
    unreviewedCount: n - reviewed,
    totalVariables: n,
    variableCoverage: n === 0 ? 0 : round2((count / n) * 100),
    weightedCoverage: fromHundredths(weightedH),
    isComplete: n > 0 && reviewed === n,
    applicableVariableIds: ids,
    applicableVariableCodes: codes,
  };
}

/**
 * Proportional normalisation - ONLY invoked when the user explicitly clicks "Normalise to 100%".
 * Uses the largest-remainder method so the result totals exactly 100.00.
 */
export function normaliseWeights<T extends { weight: number | string }>(variables: T[]): Array<T & { weight: number }> {
  const raw = variables.map((v) => Math.max(0, Number(v.weight) || 0));
  const total = raw.reduce((a, b) => a + b, 0);
  if (total === 0) {
    const even = Math.floor(10000 / variables.length);
    let rem = 10000 - even * variables.length;
    return variables.map((v) => ({ ...v, weight: fromHundredths(even + (rem-- > 0 ? 1 : 0)) }));
  }
  const exact = raw.map((r) => (r / total) * 10000);
  const floors = exact.map(Math.floor);
  let remainder = 10000 - floors.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, frac: e - Math.floor(e) })).sort((a, b) => b.frac - a.frac);
  for (const o of order) {
    if (remainder <= 0) break;
    floors[o.i] += 1;
    remainder -= 1;
  }
  return variables.map((v, i) => ({ ...v, weight: fromHundredths(floors[i]) }));
}

export interface PriorityBand {
  label: string;
  minPct: number;
}

/** Bands are user-configured thresholds; they control research attention only (never article counts). */
export function assignPriorityBand(weightedCoverage: number, bands: PriorityBand[], isComplete: boolean): string {
  if (!isComplete) return "Unassigned (mapping incomplete)";
  if (bands.length === 0) return "No bands configured";
  const sorted = [...bands].sort((a, b) => b.minPct - a.minPct);
  for (const b of sorted) if (weightedCoverage >= b.minPct) return b.label;
  return sorted[sorted.length - 1].label;
}

/** Histogram of weighted coverage for configuring bands from the actual distribution. */
export function coverageDistribution(values: number[], bucketSize = 10): Array<{ bucket: string; from: number; to: number; count: number }> {
  const buckets: Array<{ bucket: string; from: number; to: number; count: number }> = [];
  for (let from = 0; from < 100; from += bucketSize) {
    const to = Math.min(100, from + bucketSize);
    buckets.push({ bucket: `${from}-${to}%`, from, to, count: 0 });
  }
  for (const v of values) {
    const idx = Math.min(buckets.length - 1, Math.floor(v / bucketSize));
    buckets[Math.max(0, idx)].count += 1;
  }
  return buckets;
}

/** Unique entity count for a topic: primary + supporting, de-duplicated. Never sums weights. */
export function topicEntityCount(primaryId: string, supportingIds: string[]): number {
  return new Set([primaryId, ...supportingIds].filter(Boolean)).size;
}
