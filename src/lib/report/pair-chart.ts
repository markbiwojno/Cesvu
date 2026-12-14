/**
 * src/lib/report/pair-chart.ts — builds the scatter-chart spec for one linked-column pair:
 * an even sample of the ordinary rows, the most unusual flagged rows, the fitted line and
 * the fence lines. The spec is drawn by pdf-writer.ts.
 */

import type { ScatterChartSpec } from './pdf-writer.js';
import { axisTicks, padRange } from './pair-axes.js';

/** Ordinary points drawn on the scatter chart (an evenly spaced sample). */
export const SCATTER_SAMPLE_POINTS = 2_500;
/** Flagged points drawn on the scatter chart (the most extreme). */
export const SCATTER_FLAGGED_POINTS = 250;

const FLAGGED_COLOR = '#c2410c';

export interface ScatterInput {
	xName: string;
	yName: string;
	/** Fitted-scale values (log10 already applied when `log`). */
	xs: Float64Array;
	ys: Float64Array;
	/** Indices into xs/ys of the flagged rows, most unusual first. */
	flagged: number[];
	intercept: number;
	slope: number;
	fenceLo: number;
	fenceHi: number;
	log: boolean;
}

export function buildScatter(s: ScatterInput): ScatterChartSpec {
	const n = s.xs.length;
	const isFlagged = new Uint8Array(n);
	for (const i of s.flagged) isFlagged[i] = 1;

	const points: ScatterChartSpec['points'] = [];
	const stride = Math.max(1, Math.ceil((n - s.flagged.length) / SCATTER_SAMPLE_POINTS));
	let seen = 0;
	for (let i = 0; i < n; i++) {
		if (isFlagged[i]) continue;
		if (seen++ % stride === 0) points.push({ x: s.xs[i], y: s.ys[i], flagged: false });
	}
	const shown = Math.min(s.flagged.length, SCATTER_FLAGGED_POINTS);
	for (const i of s.flagged.slice(0, shown)) points.push({ x: s.xs[i], y: s.ys[i], flagged: true });

	let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
	for (let i = 0; i < n; i++) {
		if (s.xs[i] < xMin) xMin = s.xs[i];
		if (s.xs[i] > xMax) xMax = s.xs[i];
		if (s.ys[i] < yMin) yMin = s.ys[i];
		if (s.ys[i] > yMax) yMax = s.ys[i];
	}
	const xRange = padRange(xMin, xMax);
	const yRange = padRange(yMin, yMax);
	const scale = s.log ? ', log scale' : '';
	const sampled = stride > 1 || s.flagged.length > shown;

	return {
		title: `${s.yName} vs ${s.xName}`,
		subtitle:
			`${n.toLocaleString()} rows tested; ${s.flagged.length.toLocaleString()} unusual relative to the rest of the file.` +
			(sampled ? ' The chart shows a sample of ordinary rows and the most unusual ones; the counts cover every row.' : ''),
		xLabel: `${s.xName}${scale}`,
		yLabel: `${s.yName}${scale}`,
		xRange,
		yRange,
		xTicks: axisTicks(xRange[0], xRange[1], s.log),
		yTicks: axisTicks(yRange[0], yRange[1], s.log),
		points,
		intercept: s.intercept,
		slope: s.slope,
		fenceLo: s.fenceLo,
		fenceHi: s.fenceHi,
		flaggedColor: FLAGGED_COLOR
	};
}
