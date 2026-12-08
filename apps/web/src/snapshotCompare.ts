/**
 * Comparison rules for the operators' registry copies (Reģistra kopijas).
 * Pure functions, so they can be unit-tested without React.
 */
import { OPERATORS, type OperatorId, type PublicRegistration } from "./api.ts";

export type Cells = Record<OperatorId, PublicRegistration | null>;
type Aggregator = PublicRegistration["authorisedAggregators"][number];

function sortedAggregatorIds(cell: PublicRegistration): string[] {
  return cell.authorisedAggregators.map((aggregator) => aggregator.id).sort();
}

/**
 * Everything an operator copy says about one name: status, expiry and the
 * authorised aggregators (sorted, so their order cannot make copies differ).
 */
export function registrationSignature(cell: PublicRegistration | null): string {
  return cell
    ? JSON.stringify([cell.status, cell.validUntilEpochSeconds, sortedAggregatorIds(cell)])
    : "missing";
}

export function copiesDiffer(cells: Cells): boolean {
  return new Set(OPERATORS.map((operator) => registrationSignature(cells[operator]))).size > 1;
}

/**
 * The aggregator column. When every copy that has the name lists the same
 * aggregators, one list is shown. Otherwise each operator's own list is shown,
 * so it is visible which copy has not caught up yet.
 */
export type AggregatorView =
  | { kind: "same"; aggregators: Aggregator[] }
  | { kind: "per-operator"; byOperator: Record<OperatorId, Aggregator[] | null> };

export function aggregatorView(cells: Cells): AggregatorView {
  const present = OPERATORS.map((operator) => cells[operator]).filter((cell): cell is PublicRegistration => cell !== null);
  const lists = new Set(present.map((cell) => JSON.stringify(sortedAggregatorIds(cell))));
  if (lists.size <= 1) {
    return { kind: "same", aggregators: present[0]?.authorisedAggregators ?? [] };
  }
  const byOperator = Object.fromEntries(OPERATORS.map((operator) => [
    operator,
    cells[operator]?.authorisedAggregators ?? null,
  ])) as Record<OperatorId, Aggregator[] | null>;
  return { kind: "per-operator", byOperator };
}
