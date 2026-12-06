/**
* src/lib/report/auto/calc-payroll.ts - deterministic figures for the Employee
* and Payroll Report. Pure: rows in, numbers out.
*
* Definitions (stated in the report):
*   Gross, tax and net are the sums of the sheet's Gross Pay, Tax Deduction and
*   Net Pay columns. They are NOT re-derived from hours and rates, because the
*   overtime multiplier is the sheet's own rule. Instead the report CHECKS the
*   sheet: net = gross - tax on every row, and (as a stated test, with the
*   multiplier worked out from the data) gross against hours x rate.
*   Total hours = regular + overtime hours. Overtime share = overtime / total hours.
*   Net Pay and Tax Deduction blank on a row make the matching totals unavailable
*   (a blank is never counted as zero pay).
*/

import type { Mapping, QualityResult } from './data-quality.js';
import { figure, unavailable, roundMoney, roundNum, type Figure } from './figures.js';
import { formatMoney, formatPercent, formatDecimal, formatCount } from './format.js';
import { byValueDesc, groupRows, labelOf, mapped, numOf, plural, rowList, textOf } from './calc-common.js';
import { totalsObservations } from './totals-notes.js';

export interface PayGroup {
	name: string;
	employees: number;
	gross: number;
	tax: number | null;
	net: number | null;
	hours: number | null;
	overtimeHours: number | null;
	share: number | null;
}

export interface PayFlag {
	rowNumber: number;
	employee: string;
	message: string;
}

export interface PayrollResult {
	rowsUsed: number;
	employees: Figure;
	gross: Figure;
	tax: Figure;
	net: Figure;
	taxRate: Figure;
	averageGross: Figure;
	totalHours: Figure;
	overtimeHours: Figure;
	overtimeShare: Figure;
	/** Period text(s) found in the data, in order. */
	periods: string[];
	/** When the data fits "gross = regular x rate + overtime x rate x M" on every row with overtime, M; else null. */
	overtimeMultiplier: number | null;
	multiplierNote: string;
	figureNotes: string[];
	byDepartment: PayGroup[];
	topEarners: Array<{ name: string; department: string; gross: number; net: number | null }>;
	duplicateEmployees: Array<{ name: string; rows: number[] }>;
	flags: PayFlag[];
	netCheck: { checked: number; differing: number } | null;
	summary: string[];
	observations: string[];
}

interface P {
	row: number;
	name: string;
	id: string;
	dept: string;
	gross: number;
	tax: number | null;
	net: number | null;
	reg: number | null;
	ot: number | null;
	rate: number | null;
	period: string;
}

const FLAG_CAP = 25;
const TOP_N = 5;

function groupOfPay(name: string, items: P[], total: number): PayGroup {
	const gross = roundMoney(items.reduce((s, p) => s + p.gross, 0));
	const all = <K extends 'tax' | 'net' | 'reg' | 'ot'>(k: K) => items.every((p) => p[k] !== null);
	const sum = (k: 'tax' | 'net' | 'reg' | 'ot') => items.reduce((s, p) => s + (p[k] as number), 0);
	const hoursKnown = all('reg') && all('ot');
	return {
		name,
		employees: new Set(items.map((p) => p.id || p.name)).size,
		gross,
		tax: all('tax') ? roundMoney(sum('tax')) : null,
		net: all('net') ? roundMoney(sum('net')) : null,
		hours: hoursKnown ? roundNum(sum('reg') + sum('ot')) : null,
		overtimeHours: all('ot') ? roundNum(sum('ot')) : null,
		share: total > 0 ? gross / total : null
	};
}

/** Work out the overtime multiplier M that makes gross = reg x rate + ot x rate x M on every row with overtime; null if none fits. */
export function overtimeMultiplier(rows: Array<{ reg: number | null; ot: number | null; rate: number | null; gross: number }>): { m: number | null; tested: number } {
	const withOt = rows.filter((p) => p.reg !== null && p.ot !== null && p.rate !== null && p.ot > 0 && p.rate > 0);
	if (withOt.length === 0) return { m: null, tested: 0 };
	const ms = withOt.map((p) => (p.gross - (p.reg as number) * (p.rate as number)) / ((p.ot as number) * (p.rate as number)));
	const first = ms[0];
	return ms.every((m) => Math.abs(m - first) <= 0.005) ? { m: Math.round(first * 1000) / 1000, tested: withOt.length } : { m: null, tested: withOt.length };
}

export function calculatePayroll(quality: QualityResult, mapping: Mapping, options: { currency?: string } = {}): PayrollResult {
	const cur = options.currency ?? 'USD';
	const money = (n: number | null) => formatMoney(n, cur);
	const usable = mapped(mapping, 'grossPay') && mapped(mapping, 'employeeName');
	const figureNotes: string[] = [];
	const has = (k: string) => mapped(mapping, k);

	const rows: P[] = (usable ? quality.valid : []).map((v) => ({
		row: v.rowNumber,
		name: labelOf(v, 'employeeName', 'employee'),
		id: has('employeeId') ? textOf(v.values.employeeId) : '',
		dept: has('department') ? labelOf(v, 'department', 'department') : '',
		gross: numOf(v.values.grossPay) as number,
		tax: has('taxDeduction') ? numOf(v.values.taxDeduction) : null,
		net: has('netPay') ? numOf(v.values.netPay) : null,
		reg: has('regularHours') ? numOf(v.values.regularHours) : null,
		ot: has('overtimeHours') ? numOf(v.values.overtimeHours) : null,
		rate: has('hourlyRate') ? numOf(v.values.hourlyRate) : null,
		period: has('payPeriod') ? textOf(v.values.payPeriod) : ''
	}));
	const n = rows.length;
	const none = unavailable(usable ? 'No usable rows' : 'No Gross Pay or Employee Name column was found');

	const sumFig = (k: 'tax' | 'net', label: string): Figure => {
		if (!has(k === 'tax' ? 'taxDeduction' : 'netPay')) return unavailable('No ' + label + ' column');
		if (n === 0) return none;
		const blank = rows.filter((p) => p[k] === null);
		if (blank.length > 0) {
			figureNotes.push(label + ' is blank on ' + plural(blank.length, 'row') + ', so its total is not available for the whole sheet (rows ' + rowList(blank.map((p) => p.row)) + ').');
			return unavailable(label + ' is blank on ' + plural(blank.length, 'row'));
		}
		return figure(roundMoney(rows.reduce((s, p) => s + (p[k] as number), 0)));
	};
	const gross: Figure = n === 0 ? none : figure(roundMoney(rows.reduce((s, p) => s + p.gross, 0)));
	const tax = sumFig('tax', 'Tax Deduction');
	const net = sumFig('net', 'Net Pay');
	const taxRate: Figure = tax.value === null ? unavailable(tax.reason ?? '') : gross.value !== null && gross.value > 0 ? figure(tax.value / gross.value) : unavailable('Gross pay is zero');
	const averageGross: Figure = n === 0 ? none : figure(roundMoney((gross.value as number) / n));

	const hoursOk = has('regularHours') && has('overtimeHours') && n > 0 && rows.every((p) => p.reg !== null && p.ot !== null);
	const regSum = rows.reduce((s, p) => s + (p.reg ?? 0), 0);
	const otSum = rows.reduce((s, p) => s + (p.ot ?? 0), 0);
	const totalHours: Figure = !has('regularHours') || !has('overtimeHours') ? unavailable('No Regular Hours or Overtime Hours column') : n === 0 ? none : !hoursOk ? unavailable('Hours are blank on some rows') : figure(roundNum(regSum + otSum));
	const overtimeHours: Figure = !has('overtimeHours') ? unavailable('No Overtime Hours column') : n === 0 ? none : rows.some((p) => p.ot === null) ? unavailable('Overtime Hours is blank on some rows') : figure(roundNum(otSum));
	const overtimeShare: Figure = totalHours.value === null || overtimeHours.value === null ? unavailable(totalHours.reason ?? overtimeHours.reason ?? '') : totalHours.value > 0 ? figure(overtimeHours.value / totalHours.value) : unavailable('No hours were recorded');

	const periods = [...new Set(rows.map((p) => p.period).filter((p) => p !== ''))];
	const ot = overtimeMultiplier(rows);
	let multiplierNote = '';
	if (ot.tested > 0) {
		multiplierNote = ot.m !== null ? 'On all ' + ot.tested + ' rows with overtime, gross pay equals regular hours x rate plus overtime hours x rate x ' + ot.m + '. That multiplier is worked out from the sheet, not assumed.' : 'Gross pay does not follow one overtime multiplier across the ' + ot.tested + ' rows with overtime, so pay rules differ between rows or some figures are not hours x rate.';
	}

	const flags: PayFlag[] = [];
	const flag = (p: P, message: string) => { if (flags.length < FLAG_CAP) flags.push({ rowNumber: p.row, employee: p.name, message }); };
	let netChecked = 0;
	let netDiffering = 0;
	for (const p of rows) {
		if (p.net !== null && p.tax !== null) {
			netChecked++;
			if (Math.abs(p.net - (p.gross - p.tax)) > 0.01) {
				netDiffering++;
				flag(p, 'Net pay ' + money(p.net) + ' is not gross pay minus tax (' + money(roundMoney(p.gross - p.tax)) + ').');
			}
		}
		if (p.gross < 0) flag(p, 'Gross pay is negative (' + money(p.gross) + ').');
		if (p.tax !== null && p.tax > p.gross && p.gross >= 0) flag(p, 'The tax deduction exceeds gross pay.');
		if (p.tax !== null && p.tax < 0) flag(p, 'The tax deduction is negative.');
		if ((p.reg !== null && p.reg < 0) || (p.ot !== null && p.ot < 0)) flag(p, 'Hours are negative.');
		if (ot.m !== null && p.reg !== null && p.ot !== null && p.rate !== null && p.ot === 0 && Math.abs(p.gross - p.reg * p.rate) > 0.01) flag(p, 'Gross pay differs from regular hours x rate (' + money(roundMoney(p.reg * p.rate)) + ') on a row with no overtime.');
	}

	const byDepartment = has('department') ? byValueDesc([...groupRows(rows, (p) => p.dept)].map(([name, l]) => groupOfPay(name, l, gross.value ?? 0)), (g) => g.gross) : [];
	const topEarners = [...rows].sort((a, b) => b.gross - a.gross || a.name.localeCompare(b.name)).slice(0, TOP_N).map((p) => ({ name: p.name, department: p.dept, gross: p.gross, net: p.net }));
	const byName = groupRows(rows, (p) => (p.id || p.name).toLowerCase());
	const duplicateEmployees = [...byName].filter(([, l]) => l.length > 1).map(([, l]) => ({ name: l[0].name, rows: l.map((p) => p.row) }));
	const empCount = new Set(rows.map((p) => (p.id || p.name).toLowerCase())).size;

	const summary: string[] = [];
	if (n > 0) {
		let line = plural(empCount, 'employee') + ' were paid ' + money(gross.value) + ' gross';
		line += tax.value !== null ? ', with ' + money(tax.value) + ' in tax deductions (' + formatPercent(taxRate.value) + ' of gross)' : '';
		line += net.value !== null ? ' and ' + money(net.value) + ' net.' : '. Net pay is not available: ' + (net.reason ?? '') + '.';
		summary.push(line);
		if (totalHours.value !== null) summary.push(formatDecimal(totalHours.value, 1) + ' hours were worked, of which ' + formatDecimal(overtimeHours.value, 1) + ' (' + formatPercent(overtimeShare.value) + ') were overtime.');
		if (periods.length > 0) summary.push('Pay period' + (periods.length === 1 ? '' : 's') + ': ' + periods.slice(0, 3).join('; ') + (periods.length > 3 ? '; ...' : '') + '.');
	}
	if (quality.excluded.length > 0) summary.push(plural(quality.excluded.length, 'row') + ' could not be used and are left out of every figure. See the data quality section.');

	const observations: string[] = [];
	if (byDepartment.length >= 2) observations.push('The largest payroll cost is ' + byDepartment[0].name + ' (' + money(byDepartment[0].gross) + (byDepartment[0].share !== null ? ', ' + formatPercent(byDepartment[0].share) + ' of gross pay' : '') + '); the smallest is ' + byDepartment[byDepartment.length - 1].name + ' (' + money(byDepartment[byDepartment.length - 1].gross) + ').');
	const otDept = byDepartment.filter((g) => g.overtimeHours !== null && g.hours !== null && g.hours > 0).sort((a, b) => (b.overtimeHours as number) / (b.hours as number) - (a.overtimeHours as number) / (a.hours as number) || a.name.localeCompare(b.name))[0];
	if (otDept && byDepartment.length >= 2 && (otDept.overtimeHours as number) > 0) observations.push(otDept.name + ' has the highest overtime share (' + formatPercent((otDept.overtimeHours as number) / (otDept.hours as number)) + ' of its hours).');
	if (topEarners.length >= 2) observations.push('The highest gross pay is ' + topEarners[0].name + ' (' + money(topEarners[0].gross) + ').');
	if (multiplierNote) observations.push(multiplierNote);
	if (netDiffering > 0) observations.push('Net pay differs from gross minus tax on ' + netDiffering + ' of ' + netChecked + ' row(s); the sheet\'s own figures are reported as they are.');
	if (duplicateEmployees.length > 0) observations.push(plural(duplicateEmployees.length, 'employee') + ' appear on more than one row (for example ' + duplicateEmployees[0].name + ', rows ' + rowList(duplicateEmployees[0].rows) + '); this is normal only when each row is a different pay period.');
	observations.push(...totalsObservations(quality, (x) => money(x)));

	return { rowsUsed: n, employees: n === 0 ? none : figure(empCount), gross, tax, net, taxRate, averageGross, totalHours, overtimeHours, overtimeShare, periods, overtimeMultiplier: ot.m, multiplierNote, figureNotes, byDepartment, topEarners, duplicateEmployees, flags, netCheck: has('netPay') && has('taxDeduction') ? { checked: netChecked, differing: netDiffering } : null, summary, observations };
}

export { formatCount };
