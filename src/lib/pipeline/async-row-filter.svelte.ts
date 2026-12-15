import { filterRowsChunked } from './filter-async.js';

/**
 * Reactive wrapper around `filterRowsChunked`. `start()` cancels any scan in progress, keeps showing
 * the previous result until the new one is ready, and exposes progress for a "Searching…" banner.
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

	start(source: readonly T[], predicate: (row: T) => boolean): void {
		this.#ctl?.abort();
		const ctl = new AbortController();
		this.#ctl = ctl;
		this.searching = true;
		this.progress = 0;
		void filterRowsChunked(source, predicate, {
			signal: ctl.signal,
			onProgress: (done, total) => {
				if (!ctl.signal.aborted) this.progress = total === 0 ? 1 : done / total;
			}
		}).then(
			(res) => {
				if (ctl.signal.aborted || res === null) return;
				this.rows = res.rows;
				this.truncated = res.truncated;
				this.total = res.totalMatches;
				this.#hasResult = true;
				this.searching = false;
				this.progress = 1;
			},
			() => {
				if (!ctl.signal.aborted) this.searching = false;
			}
		);
	}

	/** Like `start`, for a scan that reads its own data (for example the whole CSV file). */
	startCustom(
		run: (
			signal: AbortSignal,
			onProgress: (fraction: number) => void
		) => Promise<{ rows: T[]; truncated: boolean; totalMatches: number } | null>
	): void {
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
			},
			() => {
				if (!ctl.signal.aborted) this.searching = false;
			}
		);
	}

	/** Stop scanning and forget the result (the filter was cleared or the data is small again). */
	cancel(): void {
		this.#ctl?.abort();
		this.#ctl = null;
		this.searching = false;
		this.truncated = false;
		this.progress = 0;
		if (this.#hasResult) {
			this.#hasResult = false;
			this.rows = [];
			this.total = 0;
		}
	}
}
