/**
* src/lib/report/auto/calc-production.ts - deterministic figures for the
* Production Report. Pure: rows in, numbers out.
*
* Definitions (stated in the report):
*   Attainment   = Units Produced / Units Planned.
*   Defect rate  = Defective Units / Units Produced (of everything produced).
*   Yield        = Good Units / Units Produced, where Good Units is the sheet's column
*                  when mapped and otherwise Units Produced - Defective Units.
*   Downtime     = the sum of Downtime Hours (unavailable when blank on some rows).
* A rate is never shown for a group that produced nothing (no 0 / 0).
*/

import type { Mapping, QualityResult } from './data-quality.js';
import { figure, unavailable, roundNum, type Figure } from './figures.js';
import { formatPercent, formatCount, formatDecimal } from './format.js';
import { byValueDesc, dateRange, groupRows, labelOf, mapped, monthOf, numOf, plural, rowList } from './calc-common.js';
import { totalsObservations } from './totals-notes.js';

export interface ProdGroup {
	name: string;
	runs: number;
	planned: number;
	produced: number;
	defective: number;
	good: number;
	attainment: number | null;
	defectRate: number | null;
	yieldRate: number | null;
	downtime: number | null;
}

export interface ProdFlag {
	rowNumber: number;
	message: string;
}

export interface ProductionResult {
	rowsUsed: number;
	planned: Figure;
	produced: Figure;
	defective: Figure;
	good: Figure;
	attainment: Figure;
	defectRate: Figure;
	yieldRate: Figure;
	downtime: Figure;
	downtimePerRun: Figure;
	goodBasis: string;
	figureNotes: string[];
	byProduct: ProdGroup[];
	byMachine: ProdGroup[];
	byShift: ProdGroup[];
	byMonth: ProdGroup[];
	undatedRows: number;
	period: { start: number | null; end: number | null };
	flags: ProdFlag[];
	goodCheck: { checked: number; differing: number } | null;
	summary: string[];
	observations: string[];
}

interface P {
	row: number;
	planned: number;
	produced: number;
	defective: number;
	good: number | null;
	downtime: number | null;
	date: number | null;
	product: string;
	machine: string;
	shift: string;
}

const FLAG_CAP = 25;

function groupOfProd(name: string, items: P[]): ProdGroup {
	const planned = items.reduce((s, p) => s + p.planned, 0);
	const produced = items.reduce((s, p) => s + p.produced, 0);
	const defective = items.reduce((s, p) => s + p.defective, 0);
	const good = items.reduce((s, p) => s + (p.good ?? p.produced - p.defective), 0);
	const dtKnown = items.every((p) => p.downtime !== null);
	return {
		name,
		runs: items.length,
		planned,
		produced,
		defective,
		good,
		attainment: planned > 0 ? produced / planned : null,
		defectRate: produced > 0 ? defective / produced : null,
		yieldRate: produced > 0 ? good / produced : null,
		downtime: dtKnown ? roundNum(items.reduce((s, p) => s + (p.downtime as number), 0)) : null
	};
}

export function calculateProduction(quality: QualityResult, mapping: Mapping): ProductionResult {
	const has = (k: string) => mapped(mapping, k);
	const usable = has('planned') && has('produced') && has('defective');
	const figureNotes: string[] = [];

	const rows: P[] = (usable ? quality.valid : []).map((v) => ({
		row: v.rowNumber,
		planned: numOf(v.values.planned) as number,
		produced: numOf(v.values.produced) as number,
		defective: numOf(v.values.defective) as number,
		good: has('good') ? numOf(v.values.good) : null,
		downtime: has('downtime') ? numOf(v.values.downtime) : null,
		date: has('date') ? numOf(v.values.date) : null,
		product: has('product') ? labelOf(v, 'product', 'product') : '',
		machine: has('machine') ? labelOf(v, 'machine', 'machine') : '',
		shift: has('shift') ? labelOf(v, 'shift', 'shift') : ''
	}));
	const n = rows.length;
	const none = unavailable(usable ? 'No usable rows' : 'No Units Planned, Units Produced or Defective Units column was found');

	const planned = rows.reduce((s, p) => s + p.planned, 0);
	const produced = rows.reduce((s, p) => s + p.produced, 0);
	const defective = rows.reduce((s, p) => s + p.defective, 0);
	const goodMissing = has('good') ? rows.filter((p) => p.good === null) : [];
	if (goodMissing.length > 0) figureNotes.push('Good Units is blank on ' + plural(goodMissing.length, 'row') + '; for those rows good units are taken as produced minus defective (rows ' + rowList(goodMissing.map((p) => p.row)) + ').');
	const good = rows.reduce((s, p) => s + (p.good ?? p.produced - p.defective), 0);
	const goodBasis = has('good') ? "the sheet's Good Units column" : 'Units Produced minus Defective Units (the sheet has no Good Units column)';

	const downtimeBlank = has('downtime') ? rows.filter((p) => p.downtime === null) : [];
	const downtime: Figure = !has('downtime') ? unavailable('No Downtime Hours column') : n === 0 ? none : downtimeBlank.length > 0 ? unavailable('Downtime Hours is blank on ' + plural(downtimeBlank.length, 'row')) : figure(roundNum(rows.reduce((s, p) => s + (p.downtime as number), 0)));
	if (downtimeBlank.length > 0) figureNotes.push('Downtime Hours is blank on ' + plural(downtimeBlank.length, 'row') + ', so total downtime is not available (rows ' + rowList(downtimeBlank.map((p) => p.row)) + ').');

	const fig = (v: number): Figure => (n === 0 ? none : figure(v));
	const rate = (num: number, den: number, why: string): Figure => (n === 0 ? none : den > 0 ? figure(num / den) : unavailable(why));

	const grp = (key: (p: P) => string, enabled: boolean) => (enabled ? byValueDesc([...groupRows(rows, key)].map(([name, l]) => groupOfProd(name, l)), (g) => g.produced) : []);
	const byProduct = grp((p) => p.product, has('product'));
	const byMachine = grp((p) => p.machine, has('machine'));
	const byShift = grp((p) => p.shift, has('shift'));
	const dated = rows.filter((p) => p.date !== null);
	const undatedRows = has('date') ? n - dated.length : 0;
	const byMonth = [...groupRows(dated, (p) => monthOf(p.date) as string)].map(([name, l]) => groupOfProd(name, l)).sort((a, b) => a.name.localeCompare(b.name));
	const period = dateRange(dated.map((p) => p.date));

	const flags: ProdFlag[] = [];
	const flag = (row: number, message: string) => { if (flags.length < FLAG_CAP) flags.push({ rowNumber: row, message }); };
	let goodChecked = 0;
	let goodDiffering = 0;
	for (const p of rows) {
		if (p.defective > p.produced) flag(p.row, 'Defective units (' + formatCount(p.defective) + ') exceed units produced (' + formatCount(p.produced) + ').');
		if (p.produced > p.planned && p.planned > 0 && p.produced > p.planned * 1.5) flag(p.row, 'Produced units are more than 150% of plan.');
		if (p.planned < 0 || p.produced < 0 || p.defective < 0) flag(p.row, 'A unit count is negative.');
		if (p.good !== null) {
			goodChecked++;
			if (p.good !== p.produced - p.defective) {
				goodDiffering++;
				flag(p.row, 'Good units (' + formatCount(p.good) + ') is not produced minus defective (' + formatCount(p.produced - p.defective) + ').');
			}
		}
	}

	const summary: string[] = [];
	const gAll = n > 0 ? groupOfProd('All', rows) : null;
	if (gAll) {
		summary.push(formatCount(produced) + ' units were produced against a plan of ' + formatCount(planned) + (gAll.attainment !== null ? ' (' + formatPercent(gAll.attainment) + ' of plan)' : '') + ' across ' + plural(n, 'production run') + '.');
		summary.push(formatCount(defective) + ' units were defective' + (gAll.defectRate !== null ? ' (a defect rate of ' + formatPercent(gAll.defectRate, 2) + ')' : '') + ' and ' + formatCount(good) + ' were good' + (gAll.yieldRate !== null ? ' (a yield of ' + formatPercent(gAll.yieldRate, 2) + ')' : '') + '.');
		if (downtime.value !== null) summary.push('Machines were down for ' + formatDecimal(downtime.value, 1) + ' hours in total.');
	}
	if (quality.excluded.length > 0) summary.push(plural(quality.excluded.length, 'row') + ' could not be used and are left out of every figure. See the data quality section.');

	const observations: string[] = [];
	const pct = (x: number | null, d = 2) => formatPercent(x, d);
	const rankBy = (list: ProdGroup[], pick: (g: ProdGroup) => number | null, dir: 1 | -1) => list.filter((g) => pick(g) !== null).sort((a, b) => dir * ((pick(a) as number) - (pick(b) as number)) || a.name.localeCompare(b.name));
	for (const [label, list] of [['machine', byMachine], ['product', byProduct], ['shift', byShift]] as const) {
		const ranked = rankBy(list, (g) => g.defectRate, -1);
		if (ranked.length >= 2) observations.push('The ' + label + ' with the highest defect rate is ' + ranked[0].name + ' (' + pct(ranked[0].defectRate) + '); the lowest is ' + ranked[ranked.length - 1].name + ' (' + pct(ranked[ranked.length - 1].defectRate) + ').');
	}
	const att = rankBy(byProduct, (g) => g.attainment, 1);
	if (att.length >= 2) observations.push('Against plan, ' + att[0].name + ' is furthest behind (' + formatPercent(att[0].attainment) + ') and ' + att[att.length - 1].name + ' is furthest ahead (' + formatPercent(att[att.length - 1].attainment) + ').');
	const dt = byMachine.filter((g) => g.downtime !== null).sort((a, b) => (b.downtime as number) - (a.downtime as number) || a.name.localeCompare(b.name));
	if (dt.length >= 2 && (dt[0].downtime as number) > 0) observations.push('The machine with the most downtime is ' + dt[0].name + ' (' + formatDecimal(dt[0].downtime, 1) + ' hours).');
	if (goodDiffering > 0) observations.push('The sheet\'s Good Units differs from produced minus defective on ' + goodDiffering + ' of ' + goodChecked + ' row(s); the sheet\'s own figures are used for good units.');
	observations.push(...totalsObservations(quality, (x) => formatCount(x)));

	return {
		rowsUsed: n,
		planned: fig(planned),
		produced: fig(produced),
		defective: fig(defective),
		good: fig(good),
		attainment: rate(produced, planned, 'No units were planned'),
		defectRate: rate(defective, produced, 'No units were produced'),
		yieldRate: rate(good, produced, 'No units were produced'),
		downtime,
		downtimePerRun: downtime.value !== null && n > 0 ? figure(downtime.value / n) : unavailable(downtime.reason ?? 'No usable rows'),
		goodBasis,
		figureNotes,
		byProduct,
		byMachine,
		byShift,
		byMonth,
		undatedRows,
		period,
		flags,
		goodCheck: has('good') ? { checked: goodChecked, differing: goodDiffering } : null,
		summary,
		observations
	};
}
