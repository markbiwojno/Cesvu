/**
 * Converts between the filter bar's editable rows (Condition) and engine filter leaves.
 * FilterBar.svelte and DocumentPane.svelte both use these, so they seed and publish the same way.
 */
import type { Filter, FilterLeaf, FilterOp } from './filter.js';
import {
	betweenTree,
	containsAnyTree,
	exactAnyTree,
	isContainsOp,
	isExactOp,
	parseRangeBounds,
	textBaseOf,
	textLeafOp
} from './filter-values.js';

export interface Condition {
	id: number;
	column: string;
	kind: 'text' | 'number' | 'date';
	op: string;
	value: string;
	/** Text and numeric contains rows: the chip values, OR-ed. `value` is the box text not yet a chip. */
	values?: string[];
}

export type ColumnKind = Condition['kind'];

/** "YYYY-MM-DD" to local-midnight ms, or null when it does not parse. */
export function dateInputToMs(iso: string): number | null {
	if (!iso) return null;
	const [y, m, d] = iso.split('-').map(Number);
	const ms = new Date(y, m - 1, d).getTime();
	return isNaN(ms) ? null : ms;
}

/** Local-midnight ms to "YYYY-MM-DD" for a native date input. */
export function msToDateInput(ms: number): string {
	const d = new Date(ms);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "YYYY-MM-DD" to "MM/DD/YYYY", the format the leaf matcher parses for date comparisons. */
export function dateInputToSlash(iso: string): string {
	const ms = dateInputToMs(iso);
	if (ms === null) return iso;
	const d = new Date(ms);
	return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`;
}

/** "not_contains" to { base: 'contains', negate: true }. */
export function splitOp(op: string): { base: string; negate: boolean } {
	if (op.startsWith('not_')) return { base: op.slice(4), negate: true };
	return { base: op, negate: false };
}

/** Map one row to a filter node, or null when the row has no value yet. */
export function conditionToLeaf(c: Condition): Filter | null {
	const column = c.column || '_any_';
	const { base, negate } = splitOp(c.op);
	if ((c.kind === 'text' || c.kind === 'number') && isContainsOp(c.op)) {
		const vals = [...(c.values ?? []), c.value];
		return isExactOp(c.op)
			? exactAnyTree(c.column, vals, negate)
			: containsAnyTree(c.column, vals, negate);
	}
	if (base === 'is_empty') {
		const node: Filter = { column, op: 'isEmpty' };
		return negate ? { not: node } : node;
	}
	let leaf: FilterLeaf;
	if (c.kind === 'date') {
		if (!c.value) return null;
		const dateOps: Record<string, FilterOp> = {
			before: 'lt',
			after: 'gt',
			on_or_before: 'lte',
			on_or_after: 'gte'
		};
		leaf = { column, op: dateOps[base] ?? 'eq', value: dateInputToSlash(c.value) };
	} else if (c.kind === 'number') {
		if (base === 'between') {
			const bounds = parseRangeBounds(c.value);
			return bounds ? betweenTree(column, bounds[0], bounds[1]) : null;
		}
		if (base === 'outside') {
			const bounds = parseRangeBounds(c.value);
			if (!bounds) return null;
			leaf = { column, op: 'outside', value: bounds };
		} else {
			if (c.value.trim() === '') return null;
			leaf = { column, op: base as FilterOp, value: c.value.trim() };
		}
	} else {
		if (c.value === '') return null;
		leaf = { column, op: textLeafOp(base), value: c.value };
	}
	return negate ? { not: leaf } : leaf;
}
