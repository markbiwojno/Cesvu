/**
 * src/lib/report/pair-axes.ts — axis ticks and padding for the linked-column scatter chart.
 * Pure helpers; the chart itself is drawn by pdf-writer.ts.
 */

const COMPACT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });

export interface AxisTick {
	/** Position in plot space (already log10-ed on a log axis). */
	pos: number;
	label: string;
}

/** Evenly spaced "nice" values (1, 2, 5 × a power of ten) covering [lo, hi]. */
export function niceTicks(lo: number, hi: number, target = 5): number[] {
	const span = hi - lo;
	if (!(span > 0)) return [lo];
	const raw = span / target;
	const mag = 10 ** Math.floor(Math.log10(raw));
	const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? raw;
	const out: number[] = [];
	for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) {
		out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
	}
	return out;
}

/** Ticks for an axis. A log axis puts them on powers of ten, labelled with the real value. */
export function axisTicks(lo: number, hi: number, log: boolean): AxisTick[] {
	if (!log) return niceTicks(lo, hi).map((v) => ({ pos: v, label: COMPACT.format(v) }));
	const kLo = Math.ceil(lo - 1e-9);
	const kHi = Math.floor(hi + 1e-9);
	if (kHi < kLo) return niceTicks(lo, hi, 4).map((v) => ({ pos: v, label: COMPACT.format(10 ** v) }));
	const step = Math.max(1, Math.ceil((kHi - kLo + 1) / 7));
	const out: AxisTick[] = [];
	for (let k = kLo; k <= kHi; k += step) out.push({ pos: k, label: COMPACT.format(10 ** k) });
	return out;
}

/** Widen a range by 3% each side so points on the edge are not clipped. */
export function padRange(lo: number, hi: number): [number, number] {
	const span = hi - lo || Math.abs(hi) || 1;
	return [lo - span * 0.03, hi + span * 0.03];
}
