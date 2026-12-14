/**
 * src/lib/report/group-outliers.ts — "compare within a category" outliers.
 *
 * Each row's amount is judged only against rows with the same category label (for example the
 * same NAICS industry code), using the same Tukey fence (k × IQR) as the per-column check, but
 * computed inside each category. A farm is then compared with other farms, not with a bakery.
 *
 * The category column is a LABEL: its digits are never treated as a quantity. For codes whose
 * leading digits nest (NAICS 111110 → 11111 → 1111 → 111 → 11) a row can be compared on the
 * first N digits; a category with fewer than MIN_GROUP_ROWS rows is rolled up to the next
 * shorter prefix (down to 2 digits), and rows that still sit in a too-small category are counted
 * but not flagged.
 *
 * Wording: a flagged row is "unusual for its category", never an error.
 */

import { quantile } from 'simple-statistics';
import type { ParsedRow } from './summary-report.js';
import type { OutlierSensitivity } from './outlier-report.js';
import {
	MIN_GROUP_ROWS,
	MAX_GROUP_DETAIL_ROWS,
	OTHER_GROUP,
	fmtNum,
	labelOf,
	type GroupSpec,
	type GroupSummaryRow,
	type GroupDetailRow,
	type GroupColumnResult,
	type GroupOutlierAnalysis
} from './group-types.js';

export * from './group-types.js';

const SENSITIVITY_MULTIPLIER: Record<OutlierSensitivity, number> = { standard: 1.5, extreme: 3 };

export function findGroupOutliers(
	rows: ParsedRow[],
	valueColumns: string[],
	group: GroupSpec,
	sensitivity: OutlierSensitivity,
	useLog: boolean
): GroupOutlierAnalysis {
	const k = SENSITIVITY_MULTIPLIER[sensitivity];
	const f = useLog ? Math.log10 : (v: number) => v;
	const back = useLog ? (v: number) => 10 ** v : (v: number) => v;
	const fixedLen = group.digits && group.digits > 0 ? Math.floor(group.digits) : null;
	const auto = fixedLen === null && group.rollup === true;
	let overallLen: number | null = fixedLen;
	const columns: GroupColumnResult[] = [];
	let totalFlagged = 0;

	for (const column of valueColumns) {
		const idx: number[] = [];
		const vals: number[] = [];
		const displays: string[] = [];
		let notTestable = 0;
		for (let i = 0; i < rows.length; i++) {
			const cv = rows[i][column];
			if (!cv || cv.isBlank || cv.isError || cv.numeric === null || !Number.isFinite(cv.numeric) || (useLog && cv.numeric <= 0)) {
				notTestable++;
				continue;
			}
			idx.push(i);
			vals.push(cv.numeric);
			displays.push(String(rows[i][group.column]?.display ?? ''));
		}

		let maxLen = fixedLen;
		if (auto) {
			let longest = 0;
			for (const d of displays) longest = Math.max(longest, Math.min(12, d.replace(/\D/g, '').length));
			maxLen = longest > 0 ? longest : null;
			if (maxLen !== null) overallLen = Math.max(overallLen ?? 0, maxLen);
		}
		const minLen = maxLen === null ? null : Math.min(maxLen, 2);

		// Rows per label at every prefix length, so a small category can roll up to a shorter one.
		const lens: (number | null)[] = [];
		if (maxLen === null) lens.push(null);
		else for (let L = maxLen; L >= (minLen as number); L--) lens.push(L);
		const counts = lens.map((L) => {
			const m = new Map<string, number>();
			for (const d of displays) {
				const key = labelOf(d, L);
				m.set(key, (m.get(key) ?? 0) + 1);
			}
			return m;
		});

		const members = new Map<string, number[]>();
		const rolled = new Set<string>();
		for (let j = 0; j < vals.length; j++) {
			let chosen = OTHER_GROUP;
			for (let li = 0; li < lens.length; li++) {
				const key = labelOf(displays[j], lens[li]);
				if ((counts[li].get(key) ?? 0) >= MIN_GROUP_ROWS) {
					chosen = key;
					if (li > 0) rolled.add(key);
					break;
				}
			}
			const list = members.get(chosen);
			if (list) list.push(j);
			else members.set(chosen, [j]);
		}

		const summaries: GroupSummaryRow[] = [];
		const flaggedAll: { j: number; group: string; lo: number; hi: number; med: number; dist: number }[] = [];
		let unjudged = 0;
		for (const [label, list] of members) {
			if (label === OTHER_GROUP) {
				unjudged += list.length;
				summaries.push({ group: label, rows: list.length, flagged: 0, lo: null, hi: null, median: null, note: 'not judged' });
				continue;
			}
			const t = list.map((j) => f(vals[j]));
			const q1 = quantile(t, 0.25);
			const q3 = quantile(t, 0.75);
			const med = quantile(t, 0.5);
			const iqr = q3 - q1;
			const note = rolled.has(label) ? 'combined on fewer digits' : undefined;
			if (iqr <= 0) {
				summaries.push({ group: label, rows: list.length, flagged: 0, lo: back(q1), hi: back(q3), median: back(med), note: 'no spread' });
				continue;
			}
			const lo = q1 - k * iqr;
			const hi = q3 + k * iqr;
			let flagged = 0;
			for (let n = 0; n < list.length; n++) {
				if (t[n] < lo || t[n] > hi) {
					flagged++;
					flaggedAll.push({ j: list[n], group: label, lo: back(lo), hi: back(hi), med: back(med), dist: Math.abs(t[n] - med) / iqr });
				}
			}
			summaries.push({ group: label, rows: list.length, flagged, lo: back(lo), hi: back(hi), median: back(med), note });
		}

		flaggedAll.sort((a, b) => b.dist - a.dist);
		const details: GroupDetailRow[] = flaggedAll.slice(0, MAX_GROUP_DETAIL_ROWS).map((e) => {
			const v = vals[e.j];
			const gap = useLog
				? `${fmtNum(v / e.med)}× the category median`
				: `${v >= e.med ? '+' : '-'}${fmtNum(Math.abs(v - e.med))} vs the category median`;
			return {
				rowNumber: idx[e.j] + 1,
				group: e.group,
				display: rows[idx[e.j]][column].display,
				typical: `${fmtNum(e.lo)} – ${fmtNum(e.hi)} (median ${fmtNum(e.med)})`,
				gap
			};
		});

		summaries.sort((a, b) => b.flagged - a.flagged || b.rows - a.rows);
		totalFlagged += flaggedAll.length;
		columns.push({
			column,
			tested: vals.length,
			notTestable,
			unjudged,
			groupCount: members.size,
			flaggedCount: flaggedAll.length,
			groups: summaries,
			details
		});
	}
	return { groupColumn: group.column, digits: auto ? undefined : (fixedLen ?? undefined), auto, columns, totalFlagged };
}
