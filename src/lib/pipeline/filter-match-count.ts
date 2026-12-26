/**
 * Keeps a saved filter's match count in step with its scan.
 *
 * Big sheets are filtered in slices, so the count is not known when the filter is
 * applied and is stored as 0. Once the scan finishes, the live total is written back
 * so the .cesvu export and the import summary report the real number.
 */

/**
 * Returns the filter with its count replaced by `total`, or null when nothing needs
 * writing: the scan is still running, or the stored count is already right.
 */
export function liveMatchCountUpdate<F extends { matchCount: number }>(
	filter: F,
	total: number,
	searching: boolean
): F | null {
	if (searching) return null;
	if (filter.matchCount === total) return null;
	return { ...filter, matchCount: total };
}
