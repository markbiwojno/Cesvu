/**
* src/lib/report/auto/calc-common.ts - small helpers the calculation modules share.
* Every one is pure and deterministic.
*/

import type { Mapping, ValidRow } from './data-quality.js';
import { monthKey } from './format.js';

export const NOT_STATED = (what: string) => '(' + what + ' not stated)';

export const mapped = (mapping: Mapping, key: string): boolean => mapping[key] !== null && mapping[key] !== undefined;

export const numOf = (v: unknown): number | null => (typeof v === 'number' ? v : null);

export const textOf = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Group rows by a key; first-seen order is kept, so results are stable. */
export function groupRows<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
	const map = new Map<string, T[]>();
	for (const r of rows) {
		const k = key(r);
		const list = map.get(k);
		if (list) list.push(r);
		else map.set(k, [r]);
	}
	return map;
}

/** The label of a text field for a row, or a stated-as-missing label. */
export function labelOf(row: ValidRow, field: string, what: string): string {
	const t = textOf(row.values[field]);
	return t === '' ? NOT_STATED(what) : t;
}

/** Earliest and latest dates (epoch ms) among the given values; nulls when none. */
export function dateRange(values: Array<number | null>): { start: number | null; end: number | null } {
	const d = values.filter((v): v is number => v !== null);
	return d.length === 0 ? { start: null, end: null } : { start: Math.min(...d), end: Math.max(...d) };
}

export function monthOf(ms: number | null): string | null {
	return ms === null ? null : monthKey(ms);
}

/** Rows listed as text for the preview/observations: "3, 7, 9, ..." with a cap. */
export function rowList(rows: number[], cap = 8): string {
	return rows.slice(0, cap).join(', ') + (rows.length > cap ? ', ...' : '');
}

export const plural = (n: number, one: string, many = one + 's'): string => n.toLocaleString('en-US') + ' ' + (n === 1 ? one : many);

/** Sort descending by a number, ties by name, so output never depends on input order quirks. */
export function byValueDesc<T extends { name: string }>(items: T[], value: (t: T) => number): T[] {
	return [...items].sort((a, b) => value(b) - value(a) || a.name.localeCompare(b.name));
}
