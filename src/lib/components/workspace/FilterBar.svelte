<script lang="ts">
	/**
	 * FilterBar.svelte — editable AND-only filter bar driven by
	 * workspace.activeFilter.
	 *
	 * Used by SpreadsheetViewer.svelte (the XLSX path). DocumentPane
	 * still has its own inline conditions implementation — that one
	 * was the original; this component is the lift-target for a
	 * future refactor that consolidates the two.
	 *
	 * Behavior:
	 *  - Reads workspace.activeFilter and seeds an internal
	 *    `conditions` array (a flat list of AND-joined rows).
	 *  - Renders one row per condition: column → operator → value → ✕
	 *  - Edits publish back to workspace.activeFilter.
	 *  - Supports the same ops as the chat engine: text (contains / not
	 *    contains / equals / not equals), number (= / ≠ / < / ≤ / >
	 *    / ≥ / outside), date (on / not on / before / after / on or
	 *    before / on or after).
	 *  - The 'outside' op is a numeric op with a tuple value [lo, hi]
	 *    (IQR fence). It renders as a number row whose value is
	 *    "lo,hi" — the user can edit the two bounds in a single
	 *    input. The filter is stored as a single `outside` leaf in
	 *    workspace.activeFilter.filterTree, so every consumer
	 *    (SpreadsheetViewer's filter eval, DocumentPane's
	 *    filter-eval worker, the chat engine) treats it identically
	 *    to any other comparison op.
	 *  - Filters that can't be represented as AND-joined editable
	 *    rows (OR trees, nested groups) are shown as a read-only
	 *    banner with `describeFilter(tree)`.
	 */

	import { workspace } from '$lib/stores/workspace.svelte.js';
	import {
		evaluate as evalFilter,
		describeFilter,
		countMatches,
		type Filter,
		type FilterLeaf,
		type FilterOp,
		FILTER_DEBOUNCE_MS
	} from '$lib/pipeline/filter.js';
	import { matchesValue } from '$lib/pipeline/valueMatch.js';
	import { ASYNC_FILTER_MIN_ROWS, ENTER_TO_SEARCH_MIN_ROWS, MAX_FILTER_RESULT_ROWS } from '$lib/pipeline/filter-async.js';
import { betweenTree, containsAnyTree, exactAnyTree, isContainsOp, isExactOp, isNoValueOp, isRangeOp, parseRangeBounds, textBaseOf, textLeafOp, treeToContainsAny, treeToExactAny } from '$lib/pipeline/filter-values.js';
import FilterValueChips from '$lib/components/workspace/FilterValueChips.svelte';
	import CopyRowsButton from '$lib/components/viewer/CopyRowsButton.svelte';

	// ── Props ──────────────────────────────────────────────────────────────

	interface Props {
		/** Column names for the picker dropdown. */
		columns: string[];
		/** The full row buffer — used to recompute matchCount on edits. */
		rows: Record<string, unknown>[];
		/** Optional: the live filtered row count. If not provided, we
		 *  recompute on the fly via countMatches(). */
		matchCount?: number;
		/** The rows as displayed (filtered and sorted), for the Copy matching rows button. */
		displayRows?: Record<string, unknown>[];
		/** Excel only: full date-time text per original row, so Copy gives the full date. */
		fullValues?: Record<string, string>[];
		/** A large table is still being scanned in slices. */
		searching?: boolean;
		/** Scan progress, 0..1. */
		progress?: number;
		/** More rows matched than are listed. */
		truncated?: boolean;
	}

	let { columns, rows, matchCount: matchCountProp, displayRows, fullValues, searching = false, progress = 0, truncated = false }: Props = $props();

	// ── Instance API ─────────────────────────────────────────────────────
	// Exposed so a parent (e.g. SpreadsheetViewer's toolbar "Filter" button)
	// can trigger "+ Add condition" from outside without duplicating the
	// conditions-array logic. Access via `bind:this={filterBarRef}` then
	// `filterBarRef.addCondition()`. See the addCondition() definition below
	// for the actual row-insertion logic — this is just the public handle.
	export function addConditionExternal() {
		addCondition();
	}

	// ── Operator dropdowns ────────────────────────────────────────────────

	const TEXT_OPS = [
		{ value: 'contains', label: 'contains' },
		{ value: 'not_contains', label: 'not contains' },
		{ value: 'eq', label: 'equals' },
		{ value: 'not_eq', label: 'not equals' },
		{ value: 'starts_with', label: 'starts with' },
		{ value: 'not_starts_with', label: 'not starts with' },
		{ value: 'ends_with', label: 'ends with' },
		{ value: 'not_ends_with', label: 'not ends with' },
		{ value: 'is_empty', label: 'is empty' },
		{ value: 'not_is_empty', label: 'is not empty' }
	] as const;
	const NUMBER_OPS = [
		{ value: 'eq', label: '= equals' },
		{ value: 'neq', label: '≠ not equal' },
		{ value: 'contains', label: 'contains' },
		{ value: 'contains_exact', label: 'contains exact' },
		{ value: 'not_contains', label: 'not contains' },
		{ value: 'not_contains_exact', label: 'not contains exact' },
		{ value: 'lt', label: '< less than' },
		{ value: 'lte', label: '≤ less or equal' },
		{ value: 'gt', label: '> greater than' },
		{ value: 'gte', label: '≥ greater or equal' },
		{ value: 'outside', label: '↔ outside [lo, hi]' },
		{ value: 'between', label: 'between lo and hi' },
		{ value: 'is_empty', label: 'is empty' },
		{ value: 'not_is_empty', label: 'is not empty' }
	] as const;
	const DATE_OPS = [
		{ value: 'on', label: 'on' },
		{ value: 'not_on', label: 'not on' },
		{ value: 'before', label: 'before' },
		{ value: 'not_before', label: 'not before' },
		{ value: 'after', label: 'after' },
		{ value: 'not_after', label: 'not after' },
		{ value: 'on_or_before', label: 'on or before' },
		{ value: 'on_or_after', label: 'on or after' }
	] as const;

	// ── Condition type + state ──────────────────────────────────────────

	interface Condition {
		id: number;
		column: string;
		kind: 'text' | 'number' | 'date';
		op: string;
		value: string;
		/** Text contains rows: the chip values, OR-ed. `value` is the box text not yet a chip. */
		values?: string[];
	}

	let nextConditionId = 0;
	let conditions = $state<Condition[]>([]);
	let selfUpdate = false; // re-entrancy guard for the seed effect

	// Date helpers (same as DocumentPane)
	function dateInputToMs(iso: string): number | null {
		if (!iso) return null;
		const [y, m, d] = iso.split('-').map(Number);
		const ms = new Date(y, m - 1, d).getTime();
		return isNaN(ms) ? null : ms;
	}
	function msToDateInput(ms: number): string {
		const d = new Date(ms);
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
	}
	function dateInputToSlash(iso: string): string {
		const ms = dateInputToMs(iso);
		if (ms === null) return iso;
		const d = new Date(ms);
		return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`;
	}

	// Heuristics (mirrors DocumentPane)
	function columnIsDate(col: string): boolean {
		const cl = col.toLowerCase().replace(/[\s_-]/g, '');
		return /date|updated|created|modified|expir|issued|timestamp/.test(cl);
	}
	function columnIsNumber(col: string, cols: string[]): boolean {
		if (!col || columnIsDate(col)) return false;
		// Sample a few rows to see if the column holds numeric data
		let seen = 0, numeric = 0;
		for (let i = 0; i < Math.min(rows.length, 50); i++) {
			const raw = (rows[i] as Record<string, unknown>)[col];
			if (raw === null || raw === undefined) continue;
			const s = String(raw).trim();
			if (s === '') continue;
			seen++;
			const cleaned = s.replace(/[$,\s]/g, '');
			if (cleaned !== '' && !isNaN(Number(cleaned)) && isFinite(Number(cleaned))) numeric++;
		}
		// Use the prop columns if we have nothing else
		if (seen === 0 && cols.length > 0) {
			// We couldn't sample — fall back to the column name heuristic
			// (treat as text by default).
			return false;
		}
		return seen >= 3 && numeric / seen >= 0.8;
	}
	function defaultKindFor(column: string): Condition['kind'] {
		if (column && columnIsDate(column)) return 'date';
		if (column && columnIsNumber(column, columns)) return 'number';
		return 'text';
	}

	// ── Split / base op ──────────────────────────────────────────────────
	function splitOp(op: string): { base: string; negate: boolean } {
		if (op.startsWith('not_')) return { base: op.slice(4), negate: true };
		return { base: op, negate: false };
	}

	// ── Condition → Filter leaf ──────────────────────────────────────────
	function conditionToLeaf(c: Condition): Filter | null {
		const column = c.column || '_any_';
		const { base, negate } = splitOp(c.op);
		if ((c.kind === 'text' || c.kind === 'number') && isContainsOp(c.op)) {
			const vals = [...(c.values ?? []), c.value];
			return isExactOp(c.op) ? exactAnyTree(c.column, vals, negate) : containsAnyTree(c.column, vals, negate);
		}
		if (base === 'is_empty') {
			const node: Filter = { column, op: 'isEmpty' };
			return negate ? { not: node } : node;
		}
		let leaf: FilterLeaf;
		if (c.kind === 'date') {
			if (!c.value) return null;
			const dateStr = dateInputToSlash(c.value);
			let op: FilterOp;
			switch (base) {
				case 'before':        op = 'lt'; break;
				case 'after':         op = 'gt'; break;
				case 'on_or_before':  op = 'lte'; break;
				case 'on_or_after':   op = 'gte'; break;
				default:              op = 'eq'; break; // 'on'
			}
			leaf = { column, op, value: dateStr };
		} else if (c.kind === 'number') {
			// 'outside' takes a tuple [lo, hi] as its value. The condition
			// stores it as the string "lo,hi" — split it back on publish.
			if (base === 'between') {
				const bounds = parseRangeBounds(c.value);
				return bounds ? betweenTree(column, bounds[0], bounds[1]) : null;
			}
			if (base === 'outside') {
				const parts = c.value.split(',').map((s) => s.trim());
				if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
				leaf = { column, op: 'outside', value: parts };
			} else {
				if (c.value.trim() === '') return null;
				leaf = { column, op: base as FilterOp, value: c.value.trim() };
			}
		} else {
			// text
			if (c.value === '') return null;
			const op: FilterOp = textLeafOp(base);
			leaf = { column, op, value: c.value };
		}
		return negate ? { not: leaf } : leaf;
	}

	// ── Filter tree → Condition[] (the seed) ───────────────────────────
	function leafToCondition(leaf: FilterLeaf, negate: boolean): Condition | null {
		const column = leaf.column === '_any_' ? '' : leaf.column;
		const val = Array.isArray(leaf.value) ? leaf.value.join(', ') : String(leaf.value ?? '');
		const pfx = (base: string, neg: boolean) => (neg ? `not_${base}` : base);
		const valLooksLikeDate = /^\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}$/.test(val) || /^\d{4}[\/\-.]\d{1,2}[\/\-.]\d{1,2}/.test(val);

		// Comparison ops (lt/gt/lte/gte): a DATE-looking value → date row
		const dateOpMap: Record<string, string> = { lt: 'before', gt: 'after', lte: 'on_or_before', gte: 'on_or_after' };
		if (leaf.op in dateOpMap) {
			if (valLooksLikeDate) {
				const ms = dateInputToMs(val) ?? new Date(val).getTime();
				return {
					id: nextConditionId++,
					column, kind: 'date',
					op: pfx(dateOpMap[leaf.op], negate),
					value: isNaN(ms) ? '' : msToDateInput(ms)
				};
			}
			return { id: nextConditionId++, column, kind: 'number', op: leaf.op, value: val };
		}

		// 'outside' is a numeric op with a tuple value [lo, hi]
		if (leaf.op === 'outside') {
			const arr = Array.isArray(leaf.value) ? leaf.value : [];
			const lo = String(arr[0] ?? '');
			const hi = String(arr[1] ?? '');
			return { id: nextConditionId++, column, kind: 'number', op: 'outside', value: `${lo},${hi}` };
		}

		// eq on a date-looking value → date "on" row
		if (leaf.op === 'eq' && valLooksLikeDate) {
			const ms = dateInputToMs(val) ?? new Date(val).getTime();
			return {
				id: nextConditionId++, column, kind: 'date',
				op: pfx('on', negate),
				value: isNaN(ms) ? '' : msToDateInput(ms)
			};
		}

		// eq/neq on a numeric value → number row
		if ((leaf.op === 'eq' || leaf.op === 'neq') && val !== '' && !isNaN(Number(val.replace(/[$,\s]/g, '')))) {
			const op = leaf.op === 'neq' || negate ? 'neq' : 'eq';
			return { id: nextConditionId++, column, kind: 'number', op, value: val };
		}

		// Otherwise a text row
		// Blank-cell test. A negated one (from a NOT wrapper) becomes "is not empty".
		if (leaf.op === 'isEmpty') {
			return { id: nextConditionId++, column, kind: 'text', op: negate ? 'not_is_empty' : 'is_empty', value: '' };
		}
		const base = textBaseOf(leaf.op === 'neq' ? 'eq' : leaf.op);
		const neg = negate || leaf.op === 'neq';
		return { id: nextConditionId++, column, kind: (base === 'contains' && defaultKindFor(column) === 'number') ? 'number' : 'text', op: pfx(base, neg), value: val };
	}

	/** An OR of contains values (or NOT of one) seeds as one chip row. */
	function seedContainsAny(tree: Filter): Condition | null {
		if (!('or' in tree) && !('not' in tree && 'or' in tree.not)) return null;
		const s = treeToContainsAny(tree);
		if (!s) return null;
		return { id: nextConditionId++, column: s.column, kind: defaultKindFor(s.column) === 'number' ? 'number' : 'text', op: s.negate ? 'not_contains' : 'contains', value: '', values: s.values };
	}

	/** An OR of strict numeric matches (or NOT of one) seeds as one exact chip row. */
	function seedExactAny(tree: Filter): Condition | null {
		const s = treeToExactAny(tree);
		if (!s) return null;
		return { id: nextConditionId++, column: s.column, kind: 'number', op: s.negate ? 'not_contains_exact' : 'contains_exact', value: '', values: s.values };
	}

	function treeToConditions(tree: Filter): Condition[] {
		const chips = seedExactAny(tree) ?? seedContainsAny(tree);
		if (chips) return [chips];
		if ('and' in tree) return tree.and.flatMap(treeToConditions);
		if ('not' in tree) {
			const inner = tree.not;
			if ('and' in inner || 'or' in inner) return []; // can't represent nested groups
			const c = leafToCondition(inner as FilterLeaf, true);
			return c ? [c] : [];
		}
		if ('or' in tree) return []; // OR not representable
		if ((tree as FilterLeaf).op === 'rows') return []; // row-set filter: shown read-only
		const c = leafToCondition(tree as FilterLeaf, false);
		return c ? [c] : [];
	}

	// LeafMatchFn: bridge to matchesValue() so date-serial⇄date equivalence works.
	const leafMatch = (cell: unknown, query: string, op: 'eq' | 'contains' | 'startsWith' | 'endsWith') => {
		if (op === 'eq' || op === 'contains') return matchesValue(cell, query, op);
		return false;
	};

	function publishConditions() {
		if (valueDebounce) { clearTimeout(valueDebounce); valueDebounce = null; }
		pendingValue = false;
		const leaves: Filter[] = [];
		for (const c of conditions) {
			const node = conditionToLeaf(c);
			if (!node) continue;
			leaves.push(node);
		}
		selfUpdate = true;
		if (leaves.length === 0) {
			workspace.clearActiveFilter();
			return;
		}
		const tree: Filter = leaves.length === 1 ? leaves[0] : { and: leaves };
		// A million-row table is not counted here: the viewer scans in slices and reports the total.
		const matchCount = rows.length >= ASYNC_FILTER_MIN_ROWS ? 0 : countMatches(tree, rows, leafMatch);
		workspace.setActiveFilter({
			pattern: describeFilter(tree),
			matchCount,
			filterTree: tree
		});
	}

	// ── Row mutation handlers ──────────────────────────────────────────
	function addCondition() {
		const used = new Set(conditions.map((c) => c.column));
		const col = columns.find((c) => !used.has(c)) ?? '';
		const kind = defaultKindFor(col);
		conditions.push({
			id: nextConditionId++,
			column: col,
			kind,
			op: kind === 'date' ? 'on' : kind === 'number' ? 'eq' : 'contains',
			value: ''
		});
		// New row has no value yet — don't publish.
	}
	function removeCondition(id: number) {
		conditions = conditions.filter((c) => c.id !== id);
		publishConditions();
	}
	function setConditionColumn(id: number, column: string) {
		const c = conditions.find((x) => x.id === id);
		if (!c) return;
		c.column = column;
		const want = defaultKindFor(column);
		if (want !== c.kind) {
			c.kind = want;
			c.op = want === 'date' ? 'on' : want === 'number' ? 'eq' : 'contains';
			c.value = '';
			c.values = [];
		}
		publishConditions();
	}
	function setConditionOp(id: number, op: string) {
		const c = conditions.find((x) => x.id === id);
		if (!c) return;
		const wasChips = isContainsOp(c.op);
		c.op = op;
		if ((c.kind === 'text' || c.kind === 'number') && wasChips !== isContainsOp(op)) {
			// Moving between contains (chips) and equals (one value). Equals keeps only the first value.
			const all = [...(c.values ?? []), c.value].filter((v) => v.trim() !== '');
			c.values = isContainsOp(op) ? all : [];
			c.value = isContainsOp(op) ? '' : (all[0] ?? '');
		}
		publishConditions();
	}
	let valueDebounce: ReturnType<typeof setTimeout> | null = null;
	/** A typed value that has not been applied yet (it is waiting for Enter or the debounce). */
	let pendingValue = false;
	/** On a very large table an "All columns" text search runs only on Enter, not as you type. */
	function needsEnterToSearch(c: { kind: string; column: string }): boolean {
		return c.kind === 'text' && c.column === '' && rows.length >= ENTER_TO_SEARCH_MIN_ROWS;
	}
	/** Apply a pending typed value now (Enter / leaving the box). */
	function flushConditionValue() {
		if (valueDebounce || pendingValue) publishConditions();
	}
	function setConditionValue(id: number, value: string, debounce: boolean) {
		const c = conditions.find((x) => x.id === id);
		if (!c) return;
		c.value = value;
		if (debounce) {
			pendingValue = true;
			if (valueDebounce) { clearTimeout(valueDebounce); valueDebounce = null; }
			if (!needsEnterToSearch(c)) valueDebounce = setTimeout(publishConditions, FILTER_DEBOUNCE_MS);
		} else {
			publishConditions();
		}
	}

	// ── Seed from activeFilter (re-seeded when filter changes externally) ───
	/** A chip list changed. `draft` is the box text that is not yet a chip. */
	function setConditionChips(id: number, values: string[], draft: string, debounce: boolean) {
		const c = conditions.find((x) => x.id === id);
		if (!c) return;
		c.values = values;
		c.value = draft;
		if (debounce) {
			pendingValue = true;
			if (valueDebounce) { clearTimeout(valueDebounce); valueDebounce = null; }
			if (!needsEnterToSearch(c)) valueDebounce = setTimeout(publishConditions, FILTER_DEBOUNCE_MS);
		} else {
			publishConditions();
		}
	}

	function seedFromActiveFilter() {
		const f = workspace.activeFilter;
		if (!f) { conditions = []; return; }
		if (f.filterTree) {
			conditions = treeToConditions(f.filterTree);
			return;
		}
		// Legacy single-condition form: some callers (notably the chat query
		// engine's simple-pattern path) set only {column, pattern, valueOp}
		// without a filterTree. Synthesize a leaf and run it through the same
		// leafToCondition() the tree path uses, so the chip renders instead of an
		// empty bar. valueOp (when present) preserves equals / not-equals /
		// not-contains; the default is 'contains' (the chat default). When no
		// column was resolved (multi-column OR search) there's nothing editable
		// to show — fall through to [] and let the read-only banner handle it.
		if (f.column && f.pattern) {
			const c =
				f.valueOp === 'eq'
					? leafToCondition({ column: f.column, op: 'eq', value: f.pattern } as FilterLeaf, false)
					: f.valueOp === 'neq'
						? leafToCondition({ column: f.column, op: 'neq', value: f.pattern } as FilterLeaf, false)
						: f.valueOp === 'not_contains'
							? leafToCondition({ column: f.column, op: 'contains', value: f.pattern } as FilterLeaf, true)
							: leafToCondition({ column: f.column, op: 'contains', value: f.pattern } as FilterLeaf, false);
			conditions = c ? [c] : [];
			return;
		}
		conditions = [];
	}


	$effect(() => {
		void workspace.activeFilter;
		if (selfUpdate) { selfUpdate = false; return; }
		seedFromActiveFilter();
	});

	/** True when there's a filter we couldn't represent as editable rows
	 * (e.g. OR / nested). Read-only banner. */
	const isReadOnlyFilter = $derived(
		!!workspace.activeFilter && workspace.activeFilter.filterTree !== undefined
		&& conditions.length === 0
		&& !workspace.activeFilter.dateFilter
	);

	// Compute live matchCount for the banner.
	const liveMatchCount = $derived(
		matchCountProp ?? (workspace.activeFilter?.matchCount ?? 0)
	);
</script>

{#if workspace.activeFilter || conditions.length > 0}
	<div class="px-4 py-2 bg-amber-50 dark:bg-amber-950/60 border-b border-amber-300 dark:border-amber-800/60 flex-shrink-0 space-y-1.5">
		<!-- Header line: row count + clear -->
		<div class="flex items-center gap-2">
			<span class="text-amber-600 dark:text-amber-400 text-xs" aria-hidden="true">🔍</span>
			{#if searching}
				<span class="text-xs text-amber-700 dark:text-amber-300" role="status">
					Searching {rows.length.toLocaleString()} rows… <strong class="text-amber-800 dark:text-amber-200 tabular-nums">{Math.round(progress * 100)}%</strong>
				</span>
				<button onclick={() => { conditions = []; workspace.clearActiveFilter(); }} class="text-xs underline text-amber-700 dark:text-amber-400">Cancel</button>
			{:else}
				<span class="text-xs text-amber-700 dark:text-amber-300">
					Showing <strong class="text-amber-800 dark:text-amber-200 tabular-nums">{liveMatchCount.toLocaleString()}</strong> rows
				</span>
				{#if truncated}
					<span class="text-[11px] text-amber-700 dark:text-amber-300/90">Only the first {MAX_FILTER_RESULT_ROWS.toLocaleString()} are listed. Narrow the search to see the rest.</span>
				{/if}
			{/if}
			<div class="ml-auto flex flex-col items-end gap-1">
				<button
					onclick={() => { conditions = []; workspace.clearActiveFilter(); }}
					class="text-xs text-amber-700 hover:text-amber-900 dark:text-amber-500 dark:hover:text-amber-300 transition-colors px-2 py-0.5 rounded border border-amber-400 dark:border-amber-800 hover:border-amber-600"
				>Clear filter</button>
				{#if displayRows}
					<CopyRowsButton rows={displayRows} {columns} {fullValues} />
				{/if}
			</div>
		</div>

		{#if isReadOnlyFilter}
			<!-- Filter we can't represent as editable rows (e.g. OR / nested). -->
			<p class="text-xs text-amber-700 dark:text-amber-300/90 italic">
				matching <strong class="text-amber-800 dark:text-amber-200">{workspace.activeFilter?.filterTree
					? describeFilter(workspace.activeFilter.filterTree)
					: workspace.activeFilter?.pattern}</strong>
			</p>
		{:else}
			<!-- Editable condition rows -->
			{#each conditions as cond, idx (cond.id)}
				{#if idx > 0}
					<div class="flex items-center gap-2 pl-5">
						<span class="text-[10px] font-semibold tracking-wider text-amber-600/80 dark:text-amber-500/80 uppercase">and</span>
					</div>
				{/if}
				<div class="flex flex-wrap items-center gap-1.5 pl-5">
					<!-- Column -->
					<select
						class="bg-white border border-amber-400 text-amber-900 dark:bg-amber-900/40 dark:border-amber-700/60 dark:text-amber-100 rounded px-1.5 py-0.5 text-xs focus:outline-none focus:border-amber-500"
						value={cond.column}
						onchange={(e) => setConditionColumn(cond.id, (e.currentTarget as HTMLSelectElement).value)}
						aria-label="Filter column"
					>
						<option value="">All columns</option>
						{#each columns as c}
							<option value={c}>{c}</option>
						{/each}
					</select>

					<!-- Operator (op set depends on column kind) -->
					<select
						class="bg-white border border-amber-400 text-amber-900 dark:bg-amber-900/40 dark:border-amber-700/60 dark:text-amber-100 rounded px-1.5 py-0.5 text-xs focus:outline-none focus:border-amber-500"
						value={cond.op}
						onchange={(e) => setConditionOp(cond.id, (e.currentTarget as HTMLSelectElement).value)}
						aria-label="Comparison operator"
					>
						{#each (cond.kind === 'date' ? DATE_OPS : cond.kind === 'number' ? NUMBER_OPS : TEXT_OPS) as op}
							<option value={op.value}>{op.label}</option>
						{/each}
					</select>

					<!-- Value input — date / number / text -->
					{#if isNoValueOp(cond.op)}
<span class="text-xs italic text-amber-700/70 dark:text-amber-300/70 px-1">no value needed</span>
{:else if cond.kind === 'date'}
						<input
							type="date"
							class="bg-white border border-amber-400 text-amber-900 dark:bg-amber-900/40 dark:border-amber-700/60 dark:text-amber-100 rounded px-1.5 py-0.5 text-xs focus:outline-none focus:border-amber-500 dark:[color-scheme:dark]"
							value={cond.value}
							onchange={(e) => setConditionValue(cond.id, (e.currentTarget as HTMLInputElement).value, false)}
							aria-label="Filter date value"
						/>
					{:else if cond.kind === 'number' && !isContainsOp(cond.op)}
						<input
							type="text"
							inputmode="decimal"
							class="bg-white border border-amber-400 text-amber-900 placeholder-amber-400 dark:bg-amber-900/40 dark:border-amber-700/60 dark:text-amber-100 dark:placeholder-amber-500/60 rounded px-2 py-0.5 text-xs focus:outline-none focus:border-amber-500 w-28 dark:[color-scheme:dark]"
							value={cond.value}
							oninput={(e) => setConditionValue(cond.id, (e.currentTarget as HTMLInputElement).value, true)}
							onkeydown={(e) => { if (e.key === 'Enter') flushConditionValue(); }}
							onblur={flushConditionValue}
							placeholder={isRangeOp(cond.op) ? 'lo,hi' : 'number…'}
							aria-label="Filter number value"
						/>
					{:else if isContainsOp(cond.op)}
						<FilterValueChips
							label="Filter value"
							values={cond.values ?? []}
							draft={cond.value}
							onchange={(vals, draft, debounce) => setConditionChips(cond.id, vals, draft, debounce)}
						/>
					{:else}
						<input
							type="text"
							class="bg-white border border-amber-400 text-amber-900 placeholder-amber-400 dark:bg-amber-900/40 dark:border-amber-700/60 dark:text-amber-100 dark:placeholder-amber-500/60 rounded px-2 py-0.5 text-xs focus:outline-none focus:border-amber-500 w-40"
							value={cond.value}
							oninput={(e) => setConditionValue(cond.id, (e.currentTarget as HTMLInputElement).value, true)}
							onkeydown={(e) => { if (e.key === 'Enter') flushConditionValue(); }}
							onblur={flushConditionValue}
							placeholder="value…"
							aria-label="Filter value"
						/>
					{/if}

					<button
						onclick={() => removeCondition(cond.id)}
						class="text-amber-500/70 hover:text-rose-600 dark:hover:text-rose-300 transition-colors px-1 text-sm leading-none"
						title="Remove condition"
						aria-label="Remove condition"
					>✕</button>
				</div>
			{/each}

			{#if conditions.some(needsEnterToSearch)}
				<p class="pl-5 text-[11px] text-amber-700 dark:text-amber-300/90">
					Searching every column of {rows.length.toLocaleString()} rows can be slow. Type your search and press Enter, or pick a column to make it faster.
				</p>
			{/if}
			<!-- Add condition -->
			<div class="pl-5 pt-0.5">
				<button
					onclick={addCondition}
					class="inline-flex items-center gap-1 text-xs text-amber-700 hover:text-amber-900 dark:text-amber-400 dark:hover:text-amber-200 transition-colors px-2 py-0.5 rounded border border-dashed border-amber-500 dark:border-amber-700/70 hover:border-amber-600 dark:hover:border-amber-500"
				>
					<span class="text-sm leading-none">+</span> Add condition
				</button>
			</div>
		{/if}
	</div>
{/if}
