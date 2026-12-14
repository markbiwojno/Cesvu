/**
 * src/lib/report/pair-outliers.ts — "linked columns" outlier detection for the
 * Data Outlier Analysis report.
 *
 * The per-column IQR check (outlier-report.ts) cannot see a row whose two values
 * are each ordinary but odd TOGETHER (e.g. a small loan with a huge undisbursed
 * amount). For a chosen pair (X, Y) this fits the typical relationship
 * Y = a + b·X, then applies the same Tukey fence (k × IQR) to the RESIDUALS —
 * how far each row's Y sits from what its X predicts.
 *
 * Robustness: plain least squares is dragged by the very outliers we want to find, so the
 * line starts from a robust (median-of-slopes) estimate and is then refitted without the rows
 * that fall far outside it (see robustFit in pair-fit.ts). Residuals and fences are taken
 * against that final line.
 *
 * Log scale: money-like columns are heavily skewed, so by default the fit is done
 * on log10 values (rows with a zero, negative or blank value in either column
 * cannot be tested and are counted). The gap is then a ratio, not a difference.
 *
 * Wording: a flagged row is "unusual relative to the rest of the file", never an error.
 */

import type { ParsedRow } from './summary-report.js';
import type { ScatterChartSpec } from './pdf-writer.js';
import type { OutlierSensitivity } from './outlier-report.js';
import { fitLine, robustFit, residuals, residualFences } from './pair-fit.js';
import { buildScatter } from './pair-chart.js';

const SENSITIVITY_MULTIPLIER: Record<OutlierSensitivity, number> = { standard: 1.5, extreme: 3 };

/** Most pairs one report analyses (keeps the PDF readable). */
export const MAX_OUTLIER_PAIRS = 5;
/** Most detail rows listed per pair (most unusual first); counts are never capped. */
export const MAX_PAIR_DETAIL_ROWS = 2_000;

export interface ColumnPair {
	x: string;
	y: string;
}

export interface PairDetailRow {
	rowNumber: number;
	xDisplay: string;
	yDisplay: string;
	expected: string;
	gap: string;
}

export interface PairOutlierResult {
	x: string;
	y: string;
	log: boolean;
	/** Rows with usable values in both columns. */
	tested: number;
	/** Rows left out: a blank / non-numeric cell, or (log scale) a value <= 0. */
	notTestable: number;
	flaggedCount: number;
	/** Set when the pair could not be analysed (too few rows, or X never varies). */
	skippedReason?: string;
	slope: number;
	intercept: number;
	/** Share of Y's spread explained by X (0–1), on the fitted scale. */
	r2: number;
	details: PairDetailRow[];
	scatter?: ScatterChartSpec;
}

export interface PairOutlierAnalysis {
	pairs: PairOutlierResult[];
	totalFlagged: number;
}

function formatNum(n: number): string {
	return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

/**
 * Analyse each chosen pair over already re-parsed rows. Pure — no I/O, no PDF.
 * `useLog` applies to every pair; rows that cannot be logged are counted as not testable.
 */
export function findPairOutliers(
	rows: ParsedRow[],
	pairs: ColumnPair[],
	sensitivity: OutlierSensitivity,
	useLog: boolean
): PairOutlierAnalysis {
	const k = SENSITIVITY_MULTIPLIER[sensitivity];
	const f = useLog ? Math.log10 : (v: number) => v;
	const results: PairOutlierResult[] = [];
	let totalFlagged = 0;

	for (const pair of pairs.slice(0, MAX_OUTLIER_PAIRS)) {
		const rowIdx: number[] = [];
		const xsArr: number[] = [];
		const ysArr: number[] = [];
		for (let i = 0; i < rows.length; i++) {
			const cx = rows[i][pair.x];
			const cy = rows[i][pair.y];
			if (!cx || !cy || cx.isBlank || cy.isBlank || cx.isError || cy.isError) continue;
			if (cx.numeric === null || cy.numeric === null) continue;
			if (!Number.isFinite(cx.numeric) || !Number.isFinite(cy.numeric)) continue;
			if (useLog && (cx.numeric <= 0 || cy.numeric <= 0)) continue;
			rowIdx.push(i);
			xsArr.push(f(cx.numeric));
			ysArr.push(f(cy.numeric));
		}
		const xs = Float64Array.from(xsArr);
		const ys = Float64Array.from(ysArr);
		const n = xs.length;
		const base: PairOutlierResult = {
			x: pair.x,
			y: pair.y,
			log: useLog,
			tested: n,
			notTestable: rows.length - n,
			flaggedCount: 0,
			slope: 0,
			intercept: 0,
			r2: 0,
			details: []
		};

		const first = fitLine(xs, ys, null);
		if (!first) {
			const why = n < 3 ? 'Fewer than 3 rows have usable values in both columns.' : `${pair.x} has the same value in every tested row.`;
			results.push({ ...base, skippedReason: why });
			continue;
		}

		// The typical relationship, fitted without the unusual rows themselves.
		const fit = robustFit(xs, ys, k) ?? first;

		const r = residuals(xs, ys, fit.a, fit.b);
		const fc = residualFences(r, k);
		const flagged: number[] = [];
		for (let i = 0; i < n; i++) if (r[i] < fc.lo || r[i] > fc.hi) flagged.push(i);
		flagged.sort((p, q) => Math.abs(r[q]) - Math.abs(r[p]));

		const details: PairDetailRow[] = flagged.slice(0, MAX_PAIR_DETAIL_ROWS).map((i) => {
			const row = rows[rowIdx[i]];
			const predicted = fit.a + fit.b * xs[i];
			const expected = useLog ? 10 ** predicted : predicted;
			const actual = useLog ? 10 ** ys[i] : ys[i];
			const diff = actual - expected;
			const gap = useLog
				? `${formatNum(actual / expected)}× expected`
				: `${diff >= 0 ? '+' : '-'}${formatNum(Math.abs(diff))} vs expected`;
			return { rowNumber: rowIdx[i] + 1, xDisplay: row[pair.x].display, yDisplay: row[pair.y].display, expected: formatNum(expected), gap };
		});

		totalFlagged += flagged.length;
		results.push({
			...base,
			flaggedCount: flagged.length,
			slope: fit.b,
			intercept: fit.a,
			r2: fit.r2,
			details,
			scatter: buildScatter({
				xName: pair.x,
				yName: pair.y,
				xs,
				ys,
				flagged,
				intercept: fit.a,
				slope: fit.b,
				fenceLo: fc.lo,
				fenceHi: fc.hi,
				log: useLog
			})
		});
	}
	return { pairs: results, totalFlagged };
}
