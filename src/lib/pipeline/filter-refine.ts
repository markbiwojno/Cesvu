/**
 * Narrowing a filter that is already applied. When the new filter is the old one AND some extra
 * conditions, every new match was already an old match, so only the old result has to be scanned.
 */
import type { Filter } from './filter.js';

/** The conditions that must ALL hold: the items of a top-level AND, or the filter itself. */
export function conjuncts(tree: Filter): Filter[] {
	return 'and' in tree ? tree.and : [tree];
}

/** Compare by value, so a tree rebuilt from the same conditions counts as the same. */
export function conjunctKeys(tree: Filter): string[] {
	return conjuncts(tree).map((f) => JSON.stringify(f));
}

/**
 * The extra conditions of `next` when `prevKeys` (from `conjunctKeys`) are exactly its first
 * conditions, in order; null when anything was edited, removed or reordered. An empty list means
 * the filter did not change.
 */
export function extraConditions(prevKeys: readonly string[], next: Filter): Filter[] | null {
	const nextList = conjuncts(next);
	if (nextList.length < prevKeys.length) return null;
	for (let i = 0; i < prevKeys.length; i++) {
		if (JSON.stringify(nextList[i]) !== prevKeys[i]) return null;
	}
	return nextList.slice(prevKeys.length);
}
