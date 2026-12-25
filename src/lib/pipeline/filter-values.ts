/**
 * Text "contains" conditions can hold several values. They combine with OR: a row matches when it
 * contains any one of them. Each value becomes an ordinary contains leaf, so the matcher, the
 * compiled filter and saved filters need no change. Several values under NOT mean "contains none".
 */
import type { Filter, FilterLeaf, FilterOp } from './filter.js';

/** The operators that take a list of values (chips). Equals takes a single value. */
export function isContainsOp(op: string): boolean {
	return op === 'contains' || op === 'not_contains' || isExactOp(op);
}

/** The numeric "contains exact" operators: the whole cell must equal one of the typed values. */
export function isExactOp(op: string): boolean {
	return op === 'contains_exact' || op === 'not_contains_exact';
}

/**
 * Build the tree for `column contains v1 OR v2 ...`. Blank values are dropped, and the result is
 * null when no value is left. An empty column means "All columns" and becomes `_any_`.
 */
export function containsAnyTree(column: string, values: string[], negate: boolean): Filter | null {
	const col = column === '' ? '_any_' : column;
	const leaves: Filter[] = [];
	for (const v of values) {
		if (v.trim() !== '') leaves.push({ column: col, op: 'contains', value: v });
	}
	if (leaves.length === 0) return null;
	const any: Filter = leaves.length === 1 ? leaves[0] : { or: leaves };
	return negate ? { not: any } : any;
}

/**
 * Inverse of containsAnyTree, used to seed the bar. Accepts a single contains leaf or an OR of them
 * on one column, either under NOT or not. Anything else (mixed columns, other ops, AND groups)
 * returns null and stays read-only.
 */
export function treeToContainsAny(
	tree: Filter
): { column: string; negate: boolean; values: string[] } | null {
	let node = tree;
	let negate = false;
	if ('not' in node) {
		negate = true;
		node = node.not;
	}
	if ('and' in node || 'not' in node) return null;
	const terms: Filter[] = 'or' in node ? node.or : [node];
	if (terms.length === 0) return null;
	let column: string | null = null;
	const values: string[] = [];
	for (const t of terms) {
		if ('and' in t || 'or' in t || 'not' in t) return null;
		const leaf = t as FilterLeaf;
		if (leaf.op !== 'contains' || typeof leaf.value !== 'string' || leaf.value === '') return null;
		if (column !== null && column !== leaf.column) return null;
		column = leaf.column;
		values.push(leaf.value);
	}
	if (column === null) return null;
	return { column: column === '_any_' ? '' : column, negate, values };
}

/**
 * Build the tree for `column exactly v1 OR v2 ...` on a numeric column. Each value becomes a
 * `numExact` leaf, so the cell must equal the typed digits as a whole. Blank values are dropped.
 */
export function exactAnyTree(column: string, values: string[], negate: boolean): Filter | null {
	const col = column === '' ? '_any_' : column;
	const leaves: Filter[] = [];
	for (const v of values) {
		if (v.trim() !== '') leaves.push({ column: col, op: 'numExact', value: v.trim() });
	}
	if (leaves.length === 0) return null;
	const any: Filter = leaves.length === 1 ? leaves[0] : { or: leaves };
	return negate ? { not: any } : any;
}

/** Inverse of exactAnyTree, used to seed the bar with exact chips. */
export function treeToExactAny(
	tree: Filter
): { column: string; negate: boolean; values: string[] } | null {
	let node = tree;
	let negate = false;
	if ('not' in node) {
		negate = true;
		node = node.not;
	}
	if ('and' in node || 'not' in node) return null;
	const terms: Filter[] = 'or' in node ? node.or : [node];
	if (terms.length === 0) return null;
	let column: string | null = null;
	const values: string[] = [];
	for (const t of terms) {
		if ('and' in t || 'or' in t || 'not' in t) return null;
		const leaf = t as FilterLeaf;
		if (leaf.op !== 'numExact' || typeof leaf.value !== 'string' || leaf.value === '') return null;
		if (column !== null && column !== leaf.column) return null;
		column = leaf.column;
		values.push(leaf.value);
	}
	if (column === null) return null;
	return { column: column === '_any_' ? '' : column, negate, values };
}

/** Operators that test the cell itself, so they take no typed value. */
export function isNoValueOp(op: string): boolean {
	return op === 'is_empty' || op === 'not_is_empty';
}

/** Operators whose value is a two-part "lo,hi" range box. */
export function isRangeOp(op: string): boolean {
	return op === 'outside' || op === 'between';
}

/** Split a "lo,hi" range box into its two bounds, or null when either bound is blank. */
export function parseRangeBounds(text: string): [string, string] | null {
	const parts = text.split(',').map((p) => p.trim());
	if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
	return [parts[0], parts[1]];
}

/** Inclusive range: a row matches when lo <= cell <= hi. */
export function betweenTree(column: string, lo: string, hi: string): Filter {
	return {
		and: [
			{ column, op: 'gte', value: lo },
			{ column, op: 'lte', value: hi }
		]
	};
}

/** Text-condition base name (from the operator dropdown) to the engine operator. */
export function textLeafOp(base: string): FilterOp {
	if (base === 'eq') return 'eq';
	if (base === 'starts_with') return 'startsWith';
	if (base === 'ends_with') return 'endsWith';
	return 'contains';
}

/** Engine operator to the text-condition base name, used when seeding a row from a filter. */
export function textBaseOf(op: FilterOp): string {
	if (op === 'eq') return 'eq';
	if (op === 'startsWith') return 'starts_with';
	if (op === 'endsWith') return 'ends_with';
	return 'contains';
}
