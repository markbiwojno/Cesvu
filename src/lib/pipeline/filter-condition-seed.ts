/**
 * Seeding half of filter-condition.ts: turns one engine leaf back into an editable row.
 * Kept separate from conditionToLeaf so each file stays small.
 */
import type { FilterLeaf } from './filter.js';
import { textBaseOf } from './filter-values.js';
import {
	type ColumnKind,
	type Condition,
	dateInputToMs,
	msToDateInput
} from './filter-condition.js';

/**
 * Seed one leaf as a row. `negate` is true when the leaf sat under a NOT wrapper.
 * `kindOf` gives a column's kind. `nextId` supplies the row id.
 */
export function leafToCondition(
	leaf: FilterLeaf,
	negate: boolean,
	kindOf: (column: string) => ColumnKind,
	nextId: () => number
): Condition | null {
	const column = leaf.column === '_any_' ? '' : leaf.column;
	const val = Array.isArray(leaf.value) ? leaf.value.join(', ') : String(leaf.value ?? '');
	const pfx = (base: string, neg: boolean) => (neg ? `not_${base}` : base);
	const valLooksLikeDate =
		/^\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}$/.test(val) || /^\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2}/.test(val);
	const valIsNumeric = val !== '' && !isNaN(Number(val.replace(/[$,\s]/g, '')));
	const row = (kind: ColumnKind, op: string, value: string): Condition => ({
		id: nextId(),
		column,
		kind,
		op,
		value
	});
	const dateValue = (): string => {
		const ms = dateInputToMs(val) ?? new Date(val).getTime();
		return isNaN(ms) ? '' : msToDateInput(ms);
	};

	// Comparisons: a date-looking value seeds a date row, anything else a number row.
	const dateOpMap: Record<string, string> = {
		lt: 'before',
		gt: 'after',
		lte: 'on_or_before',
		gte: 'on_or_after'
	};
	if (leaf.op in dateOpMap) {
		if (valLooksLikeDate) return row('date', pfx(dateOpMap[leaf.op], negate), dateValue());
		return row('number', leaf.op, val);
	}

	// 'outside' takes a [lo, hi] tuple. The row stores it as "lo,hi".
	if (leaf.op === 'outside') {
		const arr = Array.isArray(leaf.value) ? leaf.value : [];
		return row('number', 'outside', `${String(arr[0] ?? '')},${String(arr[1] ?? '')}`);
	}

	if (leaf.op === 'eq' && valLooksLikeDate) return row('date', pfx('on', negate), dateValue());

	if ((leaf.op === 'eq' || leaf.op === 'neq') && valIsNumeric) {
		return row('number', leaf.op === 'neq' || negate ? 'neq' : 'eq', val);
	}

	// A blank-cell test. A negated one becomes "is not empty".
	if (leaf.op === 'isEmpty') return row('text', negate ? 'not_is_empty' : 'is_empty', '');

	// Anything else is a text row. neq is a negated eq.
	const base = textBaseOf(leaf.op === 'neq' ? 'eq' : leaf.op);
	const neg = negate || leaf.op === 'neq';
	const kind: ColumnKind = base === 'contains' && kindOf(column) === 'number' ? 'number' : 'text';
	return row(kind, pfx(base, neg), val);
}
