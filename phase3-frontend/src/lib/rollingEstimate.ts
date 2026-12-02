// Pure maths for the rolling annual estimate. Kept free of React so it can be
// unit-tested and mirrored 1:1 by zimra_qpd.rolling_estimate (Phase 1 engine).

/** Months "in play" by each QPD's due date. The LAST month of the window is
 *  always the estimate (the month is still open when you file); every month
 *  before it is an actual. QPD4 (20 Dec) covers all 12 months. */
export const MONTHS_ELAPSED_BY_QUARTER: Record<number, number> = { 1: 3, 2: 6, 3: 9, 4: 12 };

export interface RollingInputs {
  months: number[]; // length = monthsElapsed, last index is the estimate
  oneOff: number;
  bufferPct: number;
}

export interface RollingResult {
  sum: number;
  base: number;
  adjusted: number;
  buffered: number;
}

/** (sum of window / months in window) x 12, plus one-off, plus buffer %. */
export function computeAnnual(row: RollingInputs, monthsElapsed: number): RollingResult {
  const sum = row.months.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
  const avg = monthsElapsed > 0 ? sum / monthsElapsed : 0;
  const base = avg * 12;
  const oneOff = Number.isFinite(row.oneOff) ? row.oneOff : 0;
  const bufferPct = Number.isFinite(row.bufferPct) ? row.bufferPct : 0;
  const adjusted = base + oneOff;
  const buffered = adjusted * (1 + bufferPct / 100);
  return { sum, base, adjusted, buffered };
}

/** Rounds to the cent, halves UP - matching the engine's Decimal ROUND_HALF_UP. */
export function roundToCents(x: number): number {
  if (!Number.isFinite(x)) return 0;
  const sign = x < 0 ? -1 : 1;
  const abs = Math.abs(x);
  const trimmed = Number(abs.toPrecision(15));
  const str = String(trimmed);
  if (str.includes("e") || str.includes("E")) return sign * (Math.round(abs * 100) / 100);
  return sign * Number(Math.floor(Number(str + "e2") + 0.5) + "e-2");
}
