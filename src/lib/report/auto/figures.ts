/**
* src/lib/report/auto/figures.ts - the number type used by every automated report.
*
* A figure is either a value or a stated reason why there is no value. This is
* how the reports keep "unavailable" apart from zero: a Figure with value 0 is
* a real zero, a Figure with value null always carries the reason.
*/

export interface Figure {
	value: number | null;
	/** Why there is no value (null when there is one). */
	reason: string | null;
}

export const figure = (value: number): Figure => ({ value, reason: null });
export const unavailable = (reason: string): Figure => ({ value: null, reason });

/** Round to cents, so sums of decimals do not carry float noise into the report. */
export function roundMoney(n: number): number {
	return Math.round((n + Number.EPSILON * Math.sign(n)) * 100) / 100;
}

/** Differences up to one cent count as equal. */
export const MONEY_EPSILON = 0.005;

/** Round a sum of non-money numbers (hours, shares) so float noise such as 27.199999999999996 never reaches a report. */
export function roundNum(n: number): number {
	return Math.round(n * 1e6) / 1e6;
}

export const DAY_MS = 86_400_000;