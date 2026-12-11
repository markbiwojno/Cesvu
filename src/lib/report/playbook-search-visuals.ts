/**
 * src/lib/report/playbook-search-visuals.ts - the charts of the "Playbook Search" PDF:
 *   Results           how many phrases fell in each outcome (found, not present, flagged, clean)
 *   Flagged hits by page   the pages with the most flagged hits, in page order (skipped when the
 *                     flagged hits sit on fewer than two pages, or the document has no pages)
 * Each phrase is counted once in Results; the by-page chart counts every hit, before the
 * per-phrase listing cap. Nothing is drawn when no phrases were searched. Pure data prep.
 */

import type { BarChartSpec, ReportVisuals } from './pdf-writer.js';
import type { PlaybookSearchResult } from './playbook-phrases.js';
import { pageChartRows, pageChartSubtitle } from './chart-rows.js';

export const OUTCOME_COLORS = {
	good: '#059669',
	alert: '#b91c1c',
	weak: '#b45309'
} as const;

const count = (n: number) => n;

export function buildPlaybookVisuals(r: PlaybookSearchResult): ReportVisuals | undefined {
	if (r.notPresent.length + r.present.length === 0) return undefined;

	const rows: BarChartSpec['rows'] = [];
	if (r.notPresent.length > 0) {
		const found = r.notPresent.filter((p) => p.status === 'present').length;
		const weak = r.notPresent.filter((p) => p.status === 'possible').length;
		const absent = r.notPresent.filter((p) => p.status === 'absent').length;
		rows.push({ label: 'Expected phrases found', value: count(found), color: OUTCOME_COLORS.good });
		rows.push({ label: 'Expected phrases not present', value: count(absent), color: OUTCOME_COLORS.alert });
		if (weak > 0) rows.push({ label: 'Expected, possible match only', value: count(weak), color: OUTCOME_COLORS.weak });
	}
	if (r.present.length > 0) {
		const hit = r.present.filter((p) => p.status !== 'absent').length;
		rows.push({ label: 'Flagged phrases present', value: count(hit), color: OUTCOME_COLORS.alert });
		rows.push({ label: 'Flagged phrases, none found', value: count(r.present.length - hit), color: OUTCOME_COLORS.good });
	}

	const bars: BarChartSpec[] = [
		{ title: 'Results', subtitle: 'Each phrase is counted once, in the outcome it fell into.', rows }
	];

	const perPage = new Map<number, number>();
	for (const p of r.present) for (const page of p.hitPages) perPage.set(page, (perPage.get(page) ?? 0) + 1);
	const pages = pageChartRows([...perPage.entries()].map(([page, n]) => ({ page, count: n })));
	if (pages.rows.length >= 2) {
		bars.push({
			title: 'Flagged hits by page',
			subtitle: pageChartSubtitle('flagged hits', pages.notShown),
			rows: pages.rows.map((p) => ({ ...p, color: OUTCOME_COLORS.alert }))
		});
	}
	return { bars };
}
