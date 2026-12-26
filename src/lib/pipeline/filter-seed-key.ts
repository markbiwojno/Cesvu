/**
 * Decides whether the filter bar should rebuild its rows from the store.
 *
 * The bar's rows are the source of truth while the user edits them. A row with no value yet
 * has no leaf in the saved tree, so rebuilding from the tree drops it. Rebuilding is only right
 * when the stored filter's editable content changed from outside, not when the store changed
 * for a reason that leaves the content alone (such as a match-count write-back after a scan).
 */

/** The fields a filter bar reads to build its rows. `matchCount` is accepted but never part of the key. */
export interface SeedableFilter {
	matchCount?: number;
	pattern?: string;
	column?: string;
	valueOp?: string;
	dateFilter?: unknown;
	filterTree?: unknown;
}

/**
 * A stable string for the editable content of a filter, or '' when there is no filter.
 * Two filters with the same key seed the same rows.
 */
export function filterSeedKey(f: SeedableFilter | null | undefined): string {
	if (!f) return '';
	return JSON.stringify({
		pattern: f.pattern ?? null,
		column: f.column ?? null,
		valueOp: f.valueOp ?? null,
		dateFilter: f.dateFilter ?? null,
		filterTree: f.filterTree ?? null
	});
}

/**
 * True when the bar should reseed from `next`. `lastKey` is the key of the filter the bar last
 * seeded or published. A match-count write-back keeps the key, so it returns false.
 */
export function shouldReseed(lastKey: string, next: SeedableFilter | null | undefined): boolean {
	return filterSeedKey(next) !== lastKey;
}
