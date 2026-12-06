/**
* src/lib/report/text-groups.ts - row-level structure for Text Column
* Analysis: near-duplicate descriptions, service groups, and how many
* different offerings each row lists (generalist vs specialist).
*
* All three work on each row's set of term stems (see text-clean.ts), are
* deterministic, and explain themselves with row numbers. None of this knows
* what a business actually does - it only reflects the wording.
*/

/** One analysed row, as the grouping steps see it. */
export interface GroupRow {
	/** Row number to show the reader. */
	row: number;
	/** The original cell text. */
	text: string;
	/** Stems of the row's meaningful terms (stop words already removed). */
	stems: ReadonlySet<string>;
}

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
	let inter = 0;
	const [small, big] = a.size <= b.size ? [a, b] : [b, a];
	for (const x of small) if (big.has(x)) inter++;
	const union = a.size + b.size - inter;
	return union === 0 ? 0 : inter / union;
}

// ---------------------------------------------------------------------------
// Near-duplicates
// ---------------------------------------------------------------------------

/** Rows whose term sets overlap at least this much (Jaccard) are near-duplicates. */
export const NEAR_DUPLICATE_SIMILARITY = 0.75;
/** A row needs at least this many terms to be compared by wording. */
export const MIN_TERMS_FOR_NEAR_DUPLICATE = 2;

export interface DuplicateItem {
	row: number;
	text: string;
}

export interface DuplicateCluster {
	/** Number of rows in the cluster. */
	size: number;
	/** Every row number, ascending. */
	rows: number[];
	/** Up to six rows to show. */
	items: DuplicateItem[];
	/** Lowest similarity between linked rows in the cluster (1 = identical). */
	similarity: number;
	/** True when every row has the same text apart from case and spacing. */
	exact: boolean;
}

const normalizeText = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
* Find clusters of rows with the same or almost the same wording. Rows are
* linked when their text matches exactly (ignoring case and spacing) or their
* term sets reach the similarity threshold; linked rows form one cluster.
* Candidate pairs come from a prefix filter on the rarest terms, so a large
* column does not need every pair compared.
*/
export function findNearDuplicates(
	rows: ReadonlyArray<GroupRow>,
	options: { similarity?: number } = {}
): DuplicateCluster[] {
	const t = options.similarity ?? NEAR_DUPLICATE_SIMILARITY;
	const n = rows.length;
	const parent = Array.from({ length: n }, (_, i) => i);
	const find = (x: number): number => {
		while (parent[x] !== x) {
			parent[x] = parent[parent[x]];
			x = parent[x];
		}
		return x;
	};
	const edges: Array<[number, number, number]> = [];
	const link = (a: number, b: number, sim: number) => {
		edges.push([a, b, sim]);
		const ra = find(a);
		const rb = find(b);
		if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
	};

	// exact text
	const byText = new Map<string, number>();
	rows.forEach((r, i) => {
		const key = normalizeText(r.text);
		const first = byText.get(key);
		if (first === undefined) byText.set(key, i);
		else link(first, i, 1);
	});

	// near matches on wording
	const df = new Map<string, number>();
	for (const r of rows) for (const s of r.stems) df.set(s, (df.get(s) ?? 0) + 1);
	const postings = new Map<string, number[]>();
	const bySignature = new Map<string, number>();
	rows.forEach((r, i) => {
		if (r.stems.size < MIN_TERMS_FOR_NEAR_DUPLICATE) return;
		// Rows with exactly the same terms are linked at once and only the first one
		// is compared with the rest, so thousands of identical rows stay cheap.
		const signature = [...r.stems].sort().join(' ');
		const same = bySignature.get(signature);
		if (same !== undefined) {
			link(same, i, 1);
			return;
		}
		bySignature.set(signature, i);
		const sorted = [...r.stems].sort((a, b) => df.get(a)! - df.get(b)! || a.localeCompare(b));
		const prefixLen = sorted.length - Math.ceil(t * sorted.length) + 1;
		const seen = new Set<number>();
		for (const s of sorted.slice(0, prefixLen)) {
			for (const j of postings.get(s) ?? []) {
				if (seen.has(j)) continue;
				seen.add(j);
				const sim = jaccard(r.stems, rows[j].stems);
				if (sim >= t) link(j, i, sim);
			}
		}
		for (const s of sorted.slice(0, prefixLen)) {
			const list = postings.get(s);
			if (list) list.push(i);
			else postings.set(s, [i]);
		}
	});

	const members = new Map<number, number[]>();
	const minSim = new Map<number, number>();
	for (let i = 0; i < n; i++) {
		const r = find(i);
		const list = members.get(r);
		if (list) list.push(i);
		else members.set(r, [i]);
	}
	for (const [a, , sim] of edges) {
		const r = find(a);
		minSim.set(r, Math.min(minSim.get(r) ?? 1, sim));
	}

	const clusters: DuplicateCluster[] = [];
	for (const [root, idx] of members) {
		if (idx.length < 2) continue;
		const sorted = idx.map((i) => rows[i]).sort((a, b) => a.row - b.row);
		const first = normalizeText(sorted[0].text);
		clusters.push({
			size: sorted.length,
			rows: sorted.map((r) => r.row),
			items: sorted.slice(0, 6).map((r) => ({ row: r.row, text: r.text })),
			similarity: minSim.get(root) ?? 1,
			exact: sorted.every((r) => normalizeText(r.text) === first)
		});
	}
	return clusters.sort((a, b) => b.size - a.size || a.rows[0] - b.rows[0]);
}

// ---------------------------------------------------------------------------
// Service groups
// ---------------------------------------------------------------------------

/** A term must appear in at least this many rows to seed or join a group. */
export const GROUP_MIN_TERM_ROWS = 3;
/** Share of the smaller term's rows that must also contain the other term. */
export const GROUP_LINK_OVERLAP = 0.6;
/** ...and the two terms must share at least this many rows. */
export const GROUP_MIN_SHARED_ROWS = 2;
/** Only the most frequent terms are considered, so a very large column stays fast. */
export const GROUP_MAX_CANDIDATES = 300;

export interface GroupTerm {
	stem: string;
	/** Surface form to show. */
	term: string;
	/** True for terms in many rows (filler such as "services"); never grouped. */
	common: boolean;
}

export interface ServiceGroup {
	/** Top terms joined for display, e.g. "water, damage, restoration". */
	label: string;
	/** Terms in the group, most frequent first. */
	terms: string[];
	/** Rows containing at least one of the group's terms. */
	rows: number;
	share: number;
	/** Up to three rows that use the most of the group's terms. */
	examples: DuplicateItem[];
}

/**
* Build overlapping service groups from terms that tend to appear in the same
* rows ("water" / "damage" / "restoration"). A row can belong to several
* groups. Terms are taken from most to least frequent; each joins the first
* group whose seed it overlaps enough with, or starts a new one. Groups with a
* single term are dropped, since the term list already shows them.
*/
export function buildServiceGroups(
	rows: ReadonlyArray<GroupRow>,
	terms: ReadonlyArray<GroupTerm>,
	options: { maxGroups?: number } = {}
): ServiceGroup[] {
	const maxGroups = options.maxGroups ?? 8;
	const rowSets = new Map<string, Set<number>>();
	rows.forEach((r, i) => {
		for (const s of r.stems) {
			let set = rowSets.get(s);
			if (!set) rowSets.set(s, (set = new Set()));
			set.add(i);
		}
	});
	const size = (g: GroupTerm) => rowSets.get(g.stem)?.size ?? 0;
	const candidates = terms
		.filter((t) => !t.common && size(t) >= GROUP_MIN_TERM_ROWS)
		.sort((a, b) => size(b) - size(a) || a.term.localeCompare(b.term))
		.slice(0, GROUP_MAX_CANDIDATES);

	const groups: Array<{ seed: Set<number>; members: GroupTerm[] }> = [];
	for (const t of candidates) {
		const mine = rowSets.get(t.stem)!;
		let best = -1;
		let bestScore = 0;
		groups.forEach((g, gi) => {
			let inter = 0;
			for (const r of mine) if (g.seed.has(r)) inter++;
			const score = inter / Math.min(mine.size, g.seed.size);
			if (inter >= GROUP_MIN_SHARED_ROWS && score >= GROUP_LINK_OVERLAP && score > bestScore) {
				best = gi;
				bestScore = score;
			}
		});
		if (best >= 0) groups[best].members.push(t);
		else groups.push({ seed: mine, members: [t] });
	}

	const out: ServiceGroup[] = [];
	for (const g of groups) {
		if (g.members.length < 2) continue;
		const stems = new Set(g.members.map((m) => m.stem));
		const hits: Array<{ i: number; n: number }> = [];
		rows.forEach((r, i) => {
			let count = 0;
			for (const s of r.stems) if (stems.has(s)) count++;
			if (count > 0) hits.push({ i, n: count });
		});
		hits.sort((a, b) => b.n - a.n || rows[a.i].row - rows[b.i].row);
		const shown = g.members.map((m) => m.term);
		out.push({
			label: shown.slice(0, 3).join(', '),
			terms: shown.slice(0, 8),
			rows: hits.length,
			share: rows.length ? hits.length / rows.length : 0,
			examples: hits.slice(0, 3).map((h) => ({ row: rows[h.i].row, text: rows[h.i].text }))
		});
	}
	return out.sort((a, b) => b.rows - a.rows || a.label.localeCompare(b.label)).slice(0, maxGroups);
}

// ---------------------------------------------------------------------------
// Generalist vs specialist
// ---------------------------------------------------------------------------

/** Rows listing this many distinct offerings or fewer are "focused". */
export const SPECIALIST_MAX = 2;
/** Rows listing this many or more are "broad". */
export const GENERALIST_MIN = 6;

export interface BreadthRow {
	row: number;
	text: string;
	/** Distinct offerings found in the row. */
	offerings: number;
}

export interface BreadthSummary {
	/** Rows with 1 to SPECIALIST_MAX offerings. */
	focused: number;
	/** Rows between the two limits. */
	middle: number;
	/** Rows with GENERALIST_MIN or more offerings. */
	broad: number;
	/** Median and largest number of offerings in a row. */
	median: number;
	max: number;
	/** The rows listing the most offerings (up to five, broad rows only). */
	widest: BreadthRow[];
}

/** Count how broad each row's list of offerings is. Rows with none are skipped. */
export function summarizeBreadth(rows: ReadonlyArray<BreadthRow>): BreadthSummary {
	const withAny = rows.filter((r) => r.offerings > 0);
	const counts = withAny.map((r) => r.offerings).sort((a, b) => a - b);
	const mid = counts.length >> 1;
	const median = counts.length === 0 ? 0 : counts.length % 2 ? counts[mid] : (counts[mid - 1] + counts[mid]) / 2;
	return {
		focused: counts.filter((c) => c <= SPECIALIST_MAX).length,
		middle: counts.filter((c) => c > SPECIALIST_MAX && c < GENERALIST_MIN).length,
		broad: counts.filter((c) => c >= GENERALIST_MIN).length,
		median,
		max: counts.length ? counts[counts.length - 1] : 0,
		widest: withAny
			.filter((r) => r.offerings >= GENERALIST_MIN)
			.sort((a, b) => b.offerings - a.offerings || a.row - b.row)
			.slice(0, 5)
	};
}