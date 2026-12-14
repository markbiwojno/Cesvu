/**
 * src/lib/report/pair-fit.ts — the small numeric kernel behind linked-column outliers:
 * a least-squares line, its residuals, and Tukey fences on those residuals.
 */

import { quantile } from 'simple-statistics';

export interface LineFit {
	/** Intercept. */
	a: number;
	/** Slope. */
	b: number;
	/** Share of Y's spread explained by X (0–1). */
	r2: number;
}

/**
 * Ordinary least squares of ys on xs, over the entries where `use[i]` is set (all when null).
 * Returns null with fewer than 3 usable points or when X never varies.
 */
export function fitLine(xs: Float64Array, ys: Float64Array, use: Uint8Array | null): LineFit | null {
	let n = 0;
	let sx = 0;
	let sy = 0;
	for (let i = 0; i < xs.length; i++) {
		if (use && !use[i]) continue;
		n++;
		sx += xs[i];
		sy += ys[i];
	}
	if (n < 3) return null;
	const mx = sx / n;
	const my = sy / n;
	let sxx = 0;
	let sxy = 0;
	let syy = 0;
	for (let i = 0; i < xs.length; i++) {
		if (use && !use[i]) continue;
		const dx = xs[i] - mx;
		const dy = ys[i] - my;
		sxx += dx * dx;
		sxy += dx * dy;
		syy += dy * dy;
	}
	if (sxx <= 0) return null;
	const b = sxy / sxx;
	return { a: my - b * mx, b, r2: syy > 0 ? Math.min(1, (sxy * sxy) / (sxx * syy)) : 1 };
}

/** Most points used to find the starting line (all pairs of them are compared). */
const ROBUST_START_POINTS = 600;
/** Most refit rounds after the starting line. */
const MAX_TRIM_ROUNDS = 6;

function median(v: number[]): number {
	const s = v.slice().sort((p, q) => p - q);
	const m = s.length >> 1;
	return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * A starting line that a few wild rows cannot drag: Theil–Sen (the median of the slopes between
 * pairs of points) over an evenly spaced sample, with the intercept the median of y - slope·x.
 */
function robustStart(xs: Float64Array, ys: Float64Array): { a: number; b: number } | null {
	const n = xs.length;
	const step = Math.max(1, Math.ceil(n / ROBUST_START_POINTS));
	const idx: number[] = [];
	for (let i = 0; i < n; i += step) idx.push(i);
	const slopes: number[] = [];
	for (let p = 0; p < idx.length; p++) {
		for (let q = p + 1; q < idx.length; q++) {
			const dx = xs[idx[q]] - xs[idx[p]];
			if (dx !== 0) slopes.push((ys[idx[q]] - ys[idx[p]]) / dx);
		}
	}
	if (slopes.length === 0) return null;
	const b = median(slopes);
	const a = median(idx.map((i) => ys[i] - b * xs[i]));
	return { a, b };
}

/**
 * The typical relationship, found without the unusual rows themselves: start from a robust line, then
 * repeatedly leave out the rows beyond the fence (never narrower than 3 × IQR, so ordinary scatter is
 * kept) and refit by least squares until the set of left-out rows stops changing.
 */
export function robustFit(xs: Float64Array, ys: Float64Array, k: number): LineFit | null {
	const start = robustStart(xs, ys);
	if (!start) return null;
	const trimK = Math.max(k, 3);
	let line: LineFit = { a: start.a, b: start.b, r2: 0 };
	let prev: Uint8Array | null = null;
	for (let round = 0; round < MAX_TRIM_ROUNDS; round++) {
		const fc = residualFences(residuals(xs, ys, line.a, line.b), trimK);
		const r = residuals(xs, ys, line.a, line.b);
		const keep = new Uint8Array(xs.length);
		for (let i = 0; i < xs.length; i++) keep[i] = r[i] >= fc.lo && r[i] <= fc.hi ? 1 : 0;
		const next = fitLine(xs, ys, keep);
		if (!next) break;
		line = next;
		if (prev && prev.every((v, i) => v === keep[i])) break;
		prev = keep;
	}
	// Final line is always an OLS fit on the kept rows; fall back to plain OLS if that never happened.
	return line.r2 === 0 && line.b === start.b ? fitLine(xs, ys, null) : line;
}

/** How far each Y sits from the line's prediction (positive = above). */
export function residuals(xs: Float64Array, ys: Float64Array, a: number, b: number): Float64Array {
	const r = new Float64Array(xs.length);
	for (let i = 0; i < xs.length; i++) r[i] = ys[i] - (a + b * xs[i]);
	return r;
}

/**
 * Tukey fences on the residuals: [Q1 - k·IQR, Q3 + k·IQR], with a hair of slack
 * so rounding noise on a near-perfect fit is not flagged.
 */
export function residualFences(r: Float64Array, k: number): { lo: number; hi: number } {
	const values = Array.from(r);
	// One call per quartile, as the per-column check does (the multi-quantile form gave wrong quartiles on this unsorted data).
	const q1 = quantile(values, 0.25);
	const q3 = quantile(values, 0.75);
	const iqr = q3 - q1;
	const tol = 1e-9 * Math.max(1, Math.abs(q1), Math.abs(q3));
	return { lo: q1 - k * iqr - tol, hi: q3 + k * iqr + tol };
}
