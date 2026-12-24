import { filterRowsChunked } from './filter-async.js';
import type { Filter } from './filter.js';
import { conjunctKeys, extraConditions } from './filter-refine.js';

type RunResult<T> = { rows: T[]; truncated: boolean; totalMatches: number } | null;
type Run<T> = (signal: AbortSignal, onProgress: (fraction: number) => void) => Promise<RunResult<T>>;

/** What a result was computed from; it can only be narrowed while all of this is unchanged. */
export interface ResultMeta {
	/** The data the scan read (row array, file buffer, columns...), compared item by item with ===. */
	identity: readonly unknown[];
	tree: Filter;
}

interface CachedResult<T> {
	identity: readonly unknown[];
	keys: string[];
	rows: T[];
}

const MAX_CACHED = 6;

const sameIdentity = (a: readonly unknown[], b: readonly unknown[]) =>
	a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Reactive wrapper around `filterRowsChunked`. `start()` cancels any scan in progress, keeps showing
 * the previous result until the new one is ready, and exposes progress for a "Searching…" banner.
 *
 * It also remembers complete results, so a filter that only ADDS conditions to one of them
 * (`startTree`) scans the rows that already matched instead of the whole table or file.
 */
export class AsyncRowFilter<T> {
	rows = $state.raw<T[]>([]);
	searching = $state(false);
	/** 0..1 */
	progress = $state(0);
	truncated = $state(false);
	/** All matches found, including ones beyond the display cap. */
	total = $state(0);
	#ctl: AbortController | null = null;
	#hasResult = false;
	#cache: CachedResult<T>[] = [];

	#begin(run: Run<T>, meta?: ResultMeta): void {
		this.#ctl?.abort();
		const ctl = new AbortController();
		this.#ctl = ctl;
		this.searching = true;
		this.progress = 0;
		void run(ctl.signal, (f) => {
			if (!ctl.signal.aborted) this.progress = f;
		}).then(
			(res) => {
				if (ctl.signal.aborted || res === null) return;
				this.rows = res.rows;
				this.truncated = res.truncated;
				this.total = res.totalMatches;
				this.#hasResult = true;
				this.searching = false;
				this.progress = 1;
				// A result cut off at the cap is missing matches, so it can never be narrowed.
				if (meta && !res.truncated) this.#remember(meta, res.rows);
			},
			() => {
				if (!ctl.signal.aborted) this.searching = false;
			}
		);
	}

	#remember(meta: ResultMeta, rows: T[]): void {
		const keys = conjunctKeys(meta.tree);
		const n = keys.length;
		this.#cache = this.#cache.filter((e) => {
			if (!sameIdentity(e.identity, meta.identity)) return false;
			if (e.keys.length !== n) return true;
			// Same conditions, or the same base with a different last condition (a value being typed).
			for (let i = 0; i < n - 1; i++) if (e.keys[i] !== keys[i]) return true;
			return false;
		});
		this.#cache.push({ identity: meta.identity, keys, rows });
		if (this.#cache.length > MAX_CACHED) this.#cache.shift();
	}

	start(source: readonly T[], predicate: (row: T) => boolean, meta?: ResultMeta): void {
		this.#begin(
			(signal, onProgress) =>
				filterRowsChunked(source, predicate, {
					signal,
					onProgress: (done, total) => onProgress(total === 0 ? 1 : done / total)
				}),
			meta
		);
	}

	/** Like `start`, for a scan that reads its own data (for example the whole CSV file). */
	startCustom(run: Run<T>, meta?: ResultMeta): void {
		this.#begin(run, meta);
	}

	/**
	 * Filter by `tree`. When `tree` is a remembered complete result's filter plus extra conditions
	 * (same `identity`), only that result's rows are scanned with the extra conditions. Otherwise
	 * it scans everything: `fullScan` when given (a file scan), else `source`.
	 * Returns true when it narrowed an earlier result.
	 */
	startTree(
		source: readonly T[],
		identity: readonly unknown[],
		tree: Filter,
		buildPredicate: (tree: Filter) => (row: T) => boolean,
		fullScan?: Run<T>
	): boolean {
		const meta: ResultMeta = { identity, tree };
		let best: { entry: CachedResult<T>; extra: Filter[] } | null = null;
		for (const entry of this.#cache) {
			if (!sameIdentity(entry.identity, identity)) continue;
			const extra = extraConditions(entry.keys, tree);
			if (extra === null) continue;
			if (best === null || entry.keys.length > best.entry.keys.length) best = { entry, extra };
		}
		if (best) {
			const extraTree: Filter = best.extra.length === 1 ? best.extra[0] : { and: best.extra };
			this.start(best.entry.rows, buildPredicate(extraTree), meta);
			return true;
		}
		if (fullScan) this.startCustom(fullScan, meta);
		else this.start(source, buildPredicate(tree), meta);
		return false;
	}

	/** Stop scanning and forget the result (the filter was cleared or the data is small again). */
	cancel(): void {
		this.#ctl?.abort();
		this.#ctl = null;
		this.searching = false;
		this.truncated = false;
		this.progress = 0;
		this.#cache = [];
		if (this.#hasResult) {
			this.#hasResult = false;
			this.rows = [];
			this.total = 0;
		}
	}
}
