/**
 * Compiled filters. `evaluate()` re-interprets the filter tree for every row; for an "All columns"
 * search that means building an object per cell and re-deciding the operator a million times.
 * `compileFilter()` decides everything once and returns a plain `(row) => boolean`.
 *
 * Results are identical to `evaluate()`. The only shortcut is for "All columns" text leaves
 * (contains / eq / startsWith / endsWith / neq): the cheap string test runs first, and the slower
 * value matcher (numbers, Excel date serials, dates) only runs when the query itself looks like a
 * number or a date — otherwise it can never match anything the string test missed.
 */
import { evaluate, parseRowRuns } from './filter.js';
import type { Filter, FilterLeaf, LeafMatchFn } from './filter.js';
import { parseCellDate } from './valueMatch.js';

export type RowPredicate = (row: Record<string, unknown>) => boolean;

export interface CompileOptions {
	/** Columns an "All columns" leaf searches. Default: every key of the row. */
	columns?: string[];
	matchFn?: LeafMatchFn;
	/**
	 * Promise that `matchFn` is `matchesValue()` (or agrees with it). Only then may the compiler skip
	 * calling it for queries that are neither numbers nor dates. Without a matchFn this is moot.
	 */
	valueMatching?: boolean;
}

/** True when `matchesValue` could match this query by number or date rather than by text. */
export function isSpecialQuery(q: string): boolean {
	const t = q.trim();
	return Number.isFinite(Number(t.replace(/[$,%\s]/g, ''))) || parseCellDate(t) !== null;
}

function compileAnyColumn(leaf: FilterLeaf, opts: CompileOptions): RowPredicate | null {
	const op = leaf.op;
	if (op !== 'contains' && op !== 'eq' && op !== 'neq' && op !== 'startsWith' && op !== 'endsWith') return null;
	const v = leaf.value;
	if (typeof v !== 'string' || v === '' || v !== v.trim()) return null;
	const mf = opts.matchFn;
	if (mf && !opts.valueMatching) return null;

	const vl = v.toLowerCase();
	const callMf = !!mf && isSpecialQuery(v);
	// neq is "no column equals it", so it tests equality per cell and negates the whole row.
	const test: 'eq' | 'contains' | 'startsWith' | 'endsWith' = op === 'neq' ? 'eq' : op;

	const hit = (raw: unknown): boolean => {
		if (raw === null || raw === undefined) return false;
		const sl = (typeof raw === 'string' ? raw : String(raw)).toLowerCase();
		let h =
			test === 'contains' ? sl.includes(vl)
			: test === 'eq' ? sl === vl
			: test === 'startsWith' ? sl.startsWith(vl)
			: sl.endsWith(vl);
		if (!h && callMf && (test === 'eq' || test === 'contains')) h = mf!(raw, v, test);
		return h;
	};

	const cols = opts.columns;
	return (row) => {
		if ('_any_' in row) return evaluate(leaf, row, mf);
		let any = false;
		if (cols) {
			for (let i = 0; i < cols.length; i++) {
				if (hit(row[cols[i]])) { any = true; break; }
			}
		} else {
			for (const k in row) {
				if (hit(row[k])) { any = true; break; }
			}
		}
		return op === 'neq' ? !any : any;
	};
}

export function compileFilter(filter: Filter, opts: CompileOptions = {}): RowPredicate {
	if ('and' in filter) {
		const parts = filter.and.map((f) => compileFilter(f, opts));
		return (row) => {
			for (let i = 0; i < parts.length; i++) if (!parts[i](row)) return false;
			return true;
		};
	}
	if ('or' in filter) {
		const parts = filter.or.map((f) => compileFilter(f, opts));
		return (row) => {
			for (let i = 0; i < parts.length; i++) if (parts[i](row)) return true;
			return false;
		};
	}
	if ('not' in filter) {
		const inner = compileFilter(filter.not, opts);
		return (row) => !inner(row);
	}
	const leaf = filter as FilterLeaf;
	if (leaf.column === '_any_') {
		const fast = compileAnyColumn(leaf, opts);
		if (fast) return fast;
		const cols = opts.columns;
		if (cols) {
			// Same meaning as evaluate()'s "_any_" branch, but over the given columns and with the
			// per-column leaves built once instead of per row.
			const perCol = cols.map((c) => ({ ...leaf, column: c }));
			const mf = opts.matchFn;
			return leaf.op === 'neq'
				? (row) => perCol.every((l) => evaluate(l, row, mf))
				: (row) => perCol.some((l) => evaluate(l, row, mf));
		}
	}
	return (row) => evaluate(leaf, row, opts.matchFn);
}

/**
 * Original-row ranges outside of which NO row can match (a row-set leaf, alone or inside an AND),
 * or null. Lets a big-file filter skip whole pieces of the file unparsed.
 */
export function requiredRowRuns(filter: Filter): [number, number][] | null {
	if ('and' in filter) {
		for (const f of filter.and) {
			const r = requiredRowRuns(f);
			if (r) return r;
		}
		return null;
	}
	if ('or' in filter || 'not' in filter) return null;
	const leaf = filter as FilterLeaf;
	return leaf.op === 'rows' ? parseRowRuns(leaf.value) : null;
}

/**
 * A lower-case text that EVERY matching row must contain verbatim in the raw file, or null when no
 * such guarantee exists. Lets a big-file search skip whole blocks of bytes without parsing them.
 *
 * Only plain "All columns contains <text>" leaves qualify (alone or inside an AND). The text must be
 * safe to look for in the raw bytes: ASCII, no quote / line break / delimiter (those are written
 * differently in the file than in a cell), not a number or a date (those match by value, e.g. "1e5"
 * is the number 100000), and containing at least one character a stringified number never has.
 */
export function requiredRawNeedle(filter: Filter, delimiter: string): string | null {
	if ('and' in filter) {
		for (const f of filter.and) {
			const n = requiredRawNeedle(f, delimiter);
			if (n !== null) return n;
		}
		return null;
	}
	if ('or' in filter || 'not' in filter) return null;
	const leaf = filter as FilterLeaf;
	if (leaf.column !== '_any_' || leaf.op !== 'contains') return null;
	const v = leaf.value;
	if (typeof v !== 'string' || v === '' || v !== v.trim()) return null;
	if (!/^[\x20-\x7e]+$/.test(v)) return null;
	if (v.includes('"') || v.includes(delimiter)) return null;
	if (/^[0-9eE+\-.\s]*$/.test(v)) return null;
	if (isSpecialQuery(v)) return null;
	return v.toLowerCase();
}
