/**
 * src/lib/report/chart-rows.ts - shared by the Key Facts and Playbook Search charts: pick the pages
 * with the most hits for a "by page" bar chart, keeping page order so the chart reads like the document.
 */

/** Most pages shown in a "by page" chart; the rest are summarised in the subtitle. */
export const MAX_CHART_PAGES = 20;

export interface PageCount<K extends string = string> {
	page: number;
	count: number;
	/** Optional split of the count, carried through untouched for a stacked bar. */
	byKind?: Partial<Record<K, number>>;
}

export interface PageChartRows<K extends string = string> {
	rows: Array<{ label: string; value: number; byKind?: Partial<Record<K, number>> }>;
	/** Pages that had hits but are not drawn. */
	notShown: number;
}

/**
 * The (up to) MAX_CHART_PAGES pages with the most hits, drawn in page order. Ties keep the earlier
 * page. Pages with no hits are never in the input, so they are never drawn.
 */
export function pageChartRows<K extends string = string>(counts: PageCount<K>[]): PageChartRows<K> {
	const withHits = counts.filter((c) => c.count > 0);
	const top = [...withHits].sort((a, b) => b.count - a.count || a.page - b.page).slice(0, MAX_CHART_PAGES);
	const shown = top.sort((a, b) => a.page - b.page);
	return {
		rows: shown.map((c) => (c.byKind ? { label: 'Page ' + c.page, value: c.count, byKind: c.byKind } : { label: 'Page ' + c.page, value: c.count })),
		notShown: withHits.length - shown.length
	};
}

/** "Pages with the most facts, in page order." plus a note when some pages are left out. */
export function pageChartSubtitle(what: string, notShown: number): string {
	const base = `Pages with the most ${what}, in page order.`;
	return notShown > 0 ? `${base} ${notShown.toLocaleString()} more page${notShown === 1 ? '' : 's'} with ${what} not shown.` : base;
}
