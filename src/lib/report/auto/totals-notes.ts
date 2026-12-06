/**
* src/lib/report/auto/totals-notes.ts - plain-language notes about the sheet's
* own Total row, shared by the report modules. A Total row that disagrees with
* the valid rows is reported; one whose figures sit under the wrong headings
* (shifted by a column) is reported as shifted, not as a pile of mismatches.
*/

import type { QualityResult } from './data-quality.js';

const fmt = (money: (n: number) => string) => money;

/** One line per problem, for the preview warnings. */
export function totalsWarnings(quality: QualityResult, money: (n: number) => string): string[] {
	const out: string[] = [];
	const shifted = [...new Set(quality.totalsShifts.map((s) => s.rowNumber))];
	for (const row of shifted) {
		out.push('Total row (row ' + row + ') looks shifted by one column: its figures sit under the wrong headings, so it cannot cross-check the data.');
	}
	for (const t of quality.totalsChecks) {
		if (t.matches || t.equalsSumOf) continue;
		out.push('Total row (row ' + t.rowNumber + ') says ' + t.label + ' is ' + fmt(money)(t.stated) + ' but the valid rows give ' + fmt(money)(t.computed) + '.');
	}
	return out;
}

/** One line per problem, for the observations section. */
export function totalsObservations(quality: QualityResult, money: (n: number) => string): string[] {
	const out: string[] = [];
	const excluded = quality.excluded.slice(0, 10).map((e) => e.rowNumber).join(', ');
	const seen = new Set<number>();
	for (const s of quality.totalsShifts) {
		if (seen.has(s.rowNumber)) continue;
		seen.add(s.rowNumber);
		const examples = quality.totalsShifts.filter((x) => x.rowNumber === s.rowNumber).slice(0, 2).map((x) => 'the figure under ' + x.column + ' equals the ' + x.equalsSumOf + ' total').join(', ');
		out.push("The sheet's Total row (row " + s.rowNumber + ') looks shifted by one column (' + examples + '). It was not used as a cross-check.');
	}
	for (const t of quality.totalsChecks) {
		if (t.matches || t.equalsSumOf) continue;
		let line = "The sheet's Total row (row " + t.rowNumber + ') states ' + t.label + ' of ' + money(t.stated) + ', but the valid rows give ' + money(t.computed) + ' (a difference of ' + money(Math.abs(t.difference)) + ').';
		if (t.matchesWithExcluded && quality.excluded.length > 0) line += ' The gap equals the values in the excluded row(s) ' + excluded + '.';
		out.push(line);
	}
	return out;
}
