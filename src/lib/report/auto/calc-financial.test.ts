import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { readWorkbookData } from './sheet-data.js';
import { book } from './test-helpers.js';
import { FINANCIAL } from './catalog.js';
import { detectReport } from './detect.js';
import { calculateFinancial } from './calc-financial.js';

const d = (month: number, day: number) => new Date(Date.UTC(2026, month, day));
const HEAD = ['Transaction ID', 'Transaction Date', 'Account Name', 'Department', 'Revenue', 'Expenses', 'Operating Costs', 'Net Profit'];

function run(aoa: unknown[][], tweak?: (ws: XLSX.WorkSheet) => void, currency?: string) {
	const sheet = readWorkbookData(XLSX, book(aoa, tweak)).sheets[0];
	const det = detectReport(sheet, FINANCIAL);
	return { det, calc: calculateFinancial(det.quality, det.mapping, { currency }) };
}

// Hand-calculated: revenue 1000+600+250 = 1850; expenses 100+400+300+80+0+150 = 1030;
// operating costs 50+100+20+10+0+30 = 210; net = 1850 - 1030 - 210 = 610.
const ROWS: unknown[][] = [
	['T1', d(9, 1), 'Subscriptions', 'Sales', 1000, 100, 50, 850],
	['T2', d(9, 2), 'Hosting', 'Engineering', 0, 400, 100, -500],
	['T3', d(10, 3), 'Advertising', 'Marketing', 0, 300, 20, -320],
	['T4', d(10, 4), 'Consulting', 'Sales', 600, 80, 10, 510],
	['T5', d(10, 5), 'Licences', 'Sales', 250, 0, 0, 250],
	['T6', d(11, 6), 'Support', 'Engineering', 0, 150, 30, -180]
];

describe('calculateFinancial: totals', () => {
	const { calc } = run([HEAD, ...ROWS]);

	it('adds revenue, expenses, operating costs and net profit from the parts', () => {
		expect(calc.rowsUsed).toBe(6);
		expect(calc.revenue).toEqual({ value: 1850, reason: null });
		expect(calc.expenses).toEqual({ value: 1030, reason: null });
		expect(calc.operatingCosts).toEqual({ value: 210, reason: null });
		expect(calc.netProfit).toEqual({ value: 610, reason: null });
		expect(calc.margin.value).toBeCloseTo(610 / 1850, 10);
		expect(calc.netBasis).toBe('Revenue minus Expenses minus Operating Costs');
	});

	it('keeps a real zero as zero', () => {
		const z = run([HEAD, ['T1', d(9, 1), 'A', 'Sales', 0, 0, 0, 0]]);
		expect(z.calc.revenue).toEqual({ value: 0, reason: null });
		expect(z.calc.margin.value).toBeNull();
		expect(z.calc.margin.reason).toBe('Net profit is not available'.replace('Net profit is not available', 'Revenue is zero or negative'));
	});

	it('groups by department, largest revenue first', () => {
		expect(calc.byDepartment.map((g) => g.name)).toEqual(['Sales', 'Engineering', 'Marketing']);
		const sales = calc.byDepartment[0];
		expect(sales).toMatchObject({ rows: 3, revenue: 1850, expenses: 180, operatingCosts: 60, net: 1610 });
		expect(calc.byDepartment[1]).toMatchObject({ revenue: 0, expenses: 550, operatingCosts: 130, net: -680, margin: null });
	});

	it('groups by month in date order, and gives the reporting period', () => {
		expect(calc.byMonth.map((g) => [g.name, g.revenue, g.net])).toEqual([
			['2026-10', 1000, 350],
			['2026-11', 850, 440],
			['2026-12', 0, -180]
		]);
		expect(calc.period).toEqual({ start: Date.UTC(2026, 9, 1), end: Date.UTC(2026, 11, 6) });
	});

	it('compares the last month with the one before', () => {
		expect(calc.revenueGrowthLabel).toBe('2026-12 against 2026-11');
		expect(calc.revenueGrowth.value).toBeCloseTo((0 - 850) / 850, 10);
	});

	it('ranks accounts', () => {
		expect(calc.topRevenueAccounts.map((g) => g.name)).toEqual(['Subscriptions', 'Consulting', 'Licences']);
		expect(calc.topCostAccounts[0].name).toBe('Hosting');
	});

	it('matches the stored net profit column', () => {
		expect(calc.storedNet).toEqual({ checked: 6, differing: 0, examples: [] });
		expect(calc.totals).toEqual([]);
	});
});

describe('calculateFinancial: unavailable is not zero', () => {
	it('says net profit is unavailable when Operating Costs is blank on some rows, and notes the partial total', () => {
		const rows = ROWS.map((r) => [...r]);
		rows[1][6] = null;
		const { calc } = run([HEAD, ...rows]);
		expect(calc.netProfit.value).toBeNull();
		expect(calc.netProfit.reason).toContain('blank on 1 row');
		expect(calc.margin.value).toBeNull();
		expect(calc.operatingCosts.value).toBe(110);
		expect(calc.figureNotes.join(' ')).toContain('blank on 1 row(s)');
		expect(calc.revenue.value).toBe(1850);
		const eng = calc.byDepartment.find((g) => g.name === 'Engineering')!;
		expect(eng.operatingCosts).toBeNull();
		expect(eng.net).toBeNull();
		expect(calc.summary.join(' ')).toContain('Net profit is not available');
	});

	it('calculates from Revenue minus Expenses when the sheet has no Operating Costs column, and says so', () => {
		const head = ['Transaction Date', 'Department', 'Revenue', 'Expenses'];
		const { calc } = run([head, [d(9, 1), 'Sales', 500, 200], [d(9, 2), 'Sales', 100, 40]]);
		expect(calc.operatingCosts.value).toBeNull();
		expect(calc.operatingCosts.reason).toContain('No Operating Costs column');
		expect(calc.netProfit.value).toBe(360);
		expect(calc.netBasis).toContain('this sheet has no Operating Costs column');
	});

	it('leaves out the monthly trend and period when there is no date column', () => {
		const head = ['Department', 'Revenue', 'Expenses', 'Operating Costs'];
		const { calc } = run([head, ['Sales', 500, 200, 10], ['Sales', 100, 40, 5]]);
		expect(calc.byMonth).toEqual([]);
		expect(calc.period).toEqual({ start: null, end: null });
		expect(calc.revenueGrowth.reason).toBe('No date column');
		expect(calc.summary.join(' ')).toContain('no usable dates');
	});

	it('does not invent growth from a single month', () => {
		const { calc } = run([HEAD, ROWS[0], ROWS[1]]);
		expect(calc.revenueGrowth.value).toBeNull();
		expect(calc.revenueGrowth.reason).toBe('Needs at least two months of dated rows');
	});

	it('counts rows without a usable date apart from the others', () => {
		const rows = ROWS.map((r) => [...r]);
		rows[2][1] = 'sometime';
		const { calc } = run([HEAD, ...rows]);
		expect(calc.undatedRows).toBe(1);
		expect(calc.rowsUsed).toBe(6);
	});
});

describe('calculateFinancial: bad rows and the Total row', () => {
	it('leaves an excluded row out of every figure, and says which row', () => {
		const rows = ROWS.map((r) => [...r]);
		rows[3][4] = 'Finance & HR';
		const { calc, det } = run([HEAD, ...rows]);
		expect(det.quality.excluded.map((e) => e.rowNumber)).toEqual([5]);
		expect(calc.rowsUsed).toBe(5);
		expect(calc.revenue.value).toBe(1250);
		expect(calc.summary.join(' ')).toContain('1 row(s) could not be used');
		expect(calc.summary.join(' ')).toContain('rows 5');
	});

	it('excludes the Total row and finds no difference when it agrees', () => {
		const total = ['Total', null, null, null, 1850, 1030, 210, 610];
		const { calc, det } = run([HEAD, ...ROWS, total]);
		expect(det.quality.totals).toHaveLength(1);
		expect(calc.rowsUsed).toBe(6);
		expect(calc.revenue.value).toBe(1850);
		expect(calc.totals.every((t) => t.matches)).toBe(true);
		expect(calc.observations.join(' ')).not.toContain('Total row');
	});

	it('reports a Total row that disagrees, and when an excluded row explains it', () => {
		const rows = ROWS.map((r) => [...r]);
		rows[2][4] = 'oops';
		rows[2][5] = 300;
		const total = ['Total', null, null, null, 1850, 1030, 210, 610];
		const { calc } = run([HEAD, ...rows, total]);
		const exp = calc.totals.find((t) => t.label === 'Expenses')!;
		expect(exp.matches).toBe(false);
		expect(exp.difference).toBe(-300);
		expect(exp.explainedByExcluded).toBe(true);
		expect(calc.observations.join(' ')).toContain("Total row (row 8) states Expenses of $1,030.00, but the valid rows give $730.00");
		expect(calc.observations.join(' ')).toContain('excluded row(s) 4');
	});

	it('recalculates net profit when the stored Net Profit total is wrong, and says which figure it used', () => {
		const total = ['Total', null, null, null, 1850, 1030, 210, 999];
		const { calc } = run([HEAD, ...ROWS, total]);
		expect(calc.netProfit.value).toBe(610);
		const recalc = calc.totals.find((t) => t.label.startsWith('Net Profit (recalculated'))!;
		expect(recalc).toMatchObject({ stated: 999, computed: 610, difference: -389, matches: false });
		expect(calc.observations.join(' ')).toContain('states Net Profit (recalculated from its parts) of $999.00');
	});

	it('flags stored Net Profit values that differ from the parts', () => {
		const rows = ROWS.map((r) => [...r]);
		rows[0][7] = 800;
		const { calc } = run([HEAD, ...rows]);
		expect(calc.storedNet).toMatchObject({ checked: 6, differing: 1 });
		expect(calc.storedNet!.examples[0]).toEqual({ rowNumber: 2, stored: 800, calculated: 850 });
		expect(calc.observations.join(' ')).toContain('differs from Revenue minus Expenses minus Operating Costs on 1 of 6');
	});
});

describe('calculateFinancial: wording and currency', () => {
	it('writes sentences from the numbers only, in the chosen currency', () => {
		const usd = run([HEAD, ...ROWS]).calc.summary[0];
		expect(usd).toBe('Revenue was $1,850.00 against expenses of $1,030.00 and operating costs of $210.00, giving a net profit of $610.00 (33.0% of revenue).');
		const eur = run([HEAD, ...ROWS], undefined, 'EUR').calc.summary[0];
		expect(eur).toContain('\u20AC1,850.00');
	});

	it('names the best and worst department and the largest cost', () => {
		const obs = run([HEAD, ...ROWS]).calc.observations.join(' ');
		expect(obs).toContain('highest net result is Sales ($1,610.00)');
		expect(obs).toContain('lowest is Engineering (-$680.00)');
		expect(obs).toContain('largest cost is Hosting');
	});

	it('says when net profit is negative', () => {
		const { calc } = run([HEAD, ['T1', d(9, 1), 'A', 'Sales', 100, 80, 50, -30]]);
		expect(calc.netProfit.value).toBe(-30);
		expect(calc.observations.join(' ')).toContain('Net profit is negative');
	});

	it('rounds sums of decimals to cents', () => {
		const { calc } = run([HEAD, ['T1', d(9, 1), 'A', 'Sales', 0.1, 0, 0, 0.1], ['T2', d(9, 2), 'A', 'Sales', 0.2, 0, 0, 0.2]]);
		expect(calc.revenue.value).toBe(0.3);
	});
});