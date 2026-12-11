/**
 * src/lib/report/key-facts-visuals.ts - the charts of the "Key Facts" PDF:
 *   Facts by kind  one bar per kind (dates, money, percentages, durations) with its count
 *   Facts by page  the pages with the most facts, in page order (skipped for a one-page document
 *                  or a document without pages, where it would say nothing)
 * Counts are the true totals, not the 500-row listing cap, so the bars match the table headings.
 * Nothing is drawn when nothing was found. Pure data prep; pdf-writer.ts draws the bars.
 */

import type { BarChartSpec, ReportVisuals } from './pdf-writer.js';
import { FACT_LABELS, type FactKind, type KeyFactsResult } from './key-facts.js';
import { pageChartRows, pageChartSubtitle } from './chart-rows.js';

/** One colour per kind, readable in print and for most colour-blind readers. */
export const FACT_COLORS: Record<FactKind, string> = {
	date: '#c2410c',
	money: '#2563eb',
	percent: '#059669',
	duration: '#7c3aed'
};

export function buildKeyFactsVisuals(r: KeyFactsResult): ReportVisuals | undefined {
	const total = r.kinds.reduce((sum, k) => sum + k.total, 0);
	if (total === 0) return undefined;

	const bars: BarChartSpec[] = [
		{
			title: 'Facts by kind',
			subtitle: 'How many of each kind of fact were found.',
			rows: r.kinds.map((k) => ({ label: FACT_LABELS[k.kind], value: k.total, color: FACT_COLORS[k.kind] }))
		}
	];

	const pages = pageChartRows<FactKind>(r.pageCounts);
	if (pages.rows.length >= 2) {
		// Each bar is split by kind, in the same order and colours as "Facts by kind". The legend
		// lists only kinds that appear on the pages drawn, so it never names a colour you can't see.
		const order = r.kinds.map((k) => k.kind);
		const drawn = order.filter((kind) => pages.rows.some((p) => (p.byKind?.[kind] ?? 0) > 0));
		bars.push({
			title: 'Facts by page',
			subtitle: pageChartSubtitle('facts', pages.notShown),
			legend: drawn.map((kind) => ({ label: FACT_LABELS[kind], color: FACT_COLORS[kind] })),
			rows: pages.rows.map(({ label, value, byKind }) => ({
				label,
				value,
				color: '#c2410c',
				segments: order.map((kind) => ({ value: byKind?.[kind] ?? 0, color: FACT_COLORS[kind] })).filter((sg) => sg.value > 0)
			}))
		});
	}
	return { bars };
}
