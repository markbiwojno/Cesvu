/**
* Independent reference for the eight further supplied workbooks. It does NOT import
* any app code: it reads the raw cells with SheetJS and works the expected figures
* out its own way. Skips (with a message) when the sample folder is missing.
*/

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import { readWorkbookData } from './sheet-data.js';
import { analyzeSheet } from './analyze.js';
import type { ReportId } from './catalog.js';
import { resultOf } from './test-helpers.js';
import type { SalesResult } from './calc-sales.js';
import type { InventoryResult } from './calc-inventory.js';
import type { PayrollResult } from './calc-payroll.js';
import type { ProjectResult } from './calc-project.js';
import type { KpiResult } from './calc-kpi.js';
import type { LedgerResult } from './calc-ledger.js';
import type { ProductionResult } from './calc-production.js';
import type { CustomerResult } from './calc-customer.js';

const DIR = process.env.CESVU_SAMPLE_WORKBOOKS ?? 'C:/Users/mark/Desktop/excel templates';
const HAVE = existsSync(DIR);
const suite = HAVE ? describe : describe.skip;
if (!HAVE) console.warn('[auto-report] Sample workbook folder not found (' + DIR + '): the real-workbook tests are skipped.');

type Has = { result?: unknown };
const sal = (a: Has) => resultOf<SalesResult>(a);
const inv = (a: Has) => resultOf<InventoryResult>(a);
const pay = (a: Has) => resultOf<PayrollResult>(a);
const proj = (a: Has) => resultOf<ProjectResult>(a);
const kp = (a: Has) => resultOf<KpiResult>(a);
const led = (a: Has) => resultOf<LedgerResult>(a);
const prod = (a: Has) => resultOf<ProductionResult>(a);
const cust = (a: Has) => resultOf<CustomerResult>(a);

type Row = { n: number; v: Record<string, any> };
function raw(file: string): Row[] {
	const ws = XLSX.read(readFileSync(join(DIR, file)), { type: 'buffer' }).Sheets.Sheet1;
	return XLSX.utils.sheet_to_json<Record<string, any>>(ws, { defval: null }).map((v, i) => ({ n: i + 2, v }));
}
const isTotal = (r: Row, first: string) => typeof r.v[first] === 'string' && /^\s*total\b/i.test(r.v[first]);
const round2 = (x: number) => Math.round(x * 100) / 100;
const sum = (rows: Row[], h: string) => round2(rows.reduce((s, r) => s + (typeof r.v[h] === 'number' ? r.v[h] : 0), 0));
const day = (serial: number) => Math.round((serial - 25569) * 86400000);
const sheetOf = (file: string) => readWorkbookData(XLSX, new Uint8Array(readFileSync(join(DIR, file)))).sheets[0];
const analyze = (file: string, id: ReportId, settings: object = {}) => analyzeSheet(sheetOf(file), id, { settings: { currency: 'USD', ...settings } as never });

suite('the other eight supplied workbooks', () => {
	describe('sales performance.xlsx', () => {
		const f = 'sales performance.xlsx';
		const data = () => raw(f).filter((r) => !isTotal(r, 'Sale ID'));
		it('excludes the shifted Total row and says it is shifted', () => {
			const a = analyze(f, 'sales-performance');
			expect(a.detection.quality.totals.map((t) => t.rowNumber)).toEqual([32]);
			expect(a.detection.quality.totalsShifts.length).toBeGreaterThan(0);
			expect(a.warnings.join(' ')).toContain('looks shifted by one column');
		});
		it('matches independently computed sales, target and attainment', () => {
			const a = analyze(f, 'sales-performance');
			const s = sum(data(), 'Sales Amount');
			const t = sum(data(), 'Sales Target');
			expect(sal(a).sales.value).toBe(s);
			expect(sal(a).target.value).toBe(t);
			expect(sal(a).attainment.value).toBeCloseTo(s / t, 10);
			expect(sal(a).rowsUsed).toBe(data().length);
		});
		it('ranks people the way an independent grouping does', () => {
			const a = analyze(f, 'sales-performance');
			const by = new Map<string, number>();
			for (const r of data()) by.set(r.v['Salesperson'], round2((by.get(r.v['Salesperson']) ?? 0) + r.v['Sales Amount']));
			const expected = [...by].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
			expect(sal(a).byPerson.map((g) => [g.name, g.sales])).toEqual(expected);
		});
	});

	describe('inventory report.xlsx', () => {
		const f = 'inventory report.xlsx';
		it('matches independently computed stock value, and reports an empty low-stock list as none', () => {
			const a = analyze(f, 'inventory');
			const rows = raw(f);
			const cost = round2(rows.reduce((s, r) => s + r.v['Stock Quantity'] * r.v['Unit Cost'], 0));
			const price = round2(rows.reduce((s, r) => s + r.v['Stock Quantity'] * r.v['Unit Price'], 0));
			expect(inv(a).valueAtCost.value).toBe(cost);
			expect(inv(a).valueAtPrice.value).toBe(price);
			expect(inv(a).potentialMargin.value).toBe(round2(price - cost));
			expect(inv(a).units.value).toBe(rows.reduce((s, r) => s + r.v['Stock Quantity'], 0));
			const low = rows.filter((r) => r.v['Stock Quantity'] <= r.v['Reorder Level']).length;
			expect(inv(a).lowStockCount.value).toBe(low);
			expect(inv(a).lowStock).toHaveLength(low);
		});
	});

	describe('employee payroll.xlsx', () => {
		const f = 'employee payroll.xlsx';
		it('keeps the blank Net Pay unavailable instead of counting it as zero', () => {
			const a = analyze(f, 'payroll');
			const rows = raw(f);
			const blank = rows.filter((r) => r.v['Net Pay'] === null).map((r) => r.n);
			expect(blank).toEqual([24]);
			expect(a.detection.quality.missing.find((m) => m.field === 'netPay')!.rows).toEqual(blank);
			expect(pay(a).net.value).toBeNull();
			expect(pay(a).net.reason).toContain('blank on 1 row');
		});
		it('matches independently computed gross, tax and hours, and finds the 1.5 multiplier from the data', () => {
			const a = analyze(f, 'payroll');
			const rows = raw(f);
			expect(pay(a).gross.value).toBe(sum(rows, 'Gross Pay'));
			expect(pay(a).tax.value).toBe(sum(rows, 'Tax Deduction'));
			expect(pay(a).totalHours.value).toBe(rows.reduce((s, r) => s + r.v['Regular Hours'] + r.v['Overtime Hours'], 0));
			expect(pay(a).overtimeMultiplier).toBe(1.5);
		});
	});

	describe('project status.xlsx', () => {
		const f = 'project status.xlsx';
		const tasks = () => raw(f).filter((r) => !isTotal(r, 'Project ID'));
		it('excludes the shifted Total row and says it is shifted', () => {
			const a = analyze(f, 'project-status');
			expect(a.detection.quality.totals.map((t) => t.rowNumber)).toEqual([27]);
			expect(a.detection.quality.totalsShifts.length).toBeGreaterThan(0);
			expect(a.detection.quality.excluded).toEqual([]);
		});
		it('matches independently computed budget, cost, variance and completion', () => {
			const a = analyze(f, 'project-status');
			expect(proj(a).budget.value).toBe(sum(tasks(), 'Budget'));
			expect(proj(a).actual.value).toBe(sum(tasks(), 'Actual Cost'));
			expect(proj(a).variance.value).toBe(round2(sum(tasks(), 'Actual Cost') - sum(tasks(), 'Budget')));
			const pct = tasks().reduce((s, r) => s + r.v['Completion Percentage'], 0) / tasks().length;
			expect(proj(a).percentComplete.value).toBeCloseTo(pct, 6);
			const done = tasks().filter((r) => r.v['Status'] === 'Completed').length;
			expect(proj(a).states.done).toBe(done);
		});
		it('defaults the as-of date to the latest start or completion date, never a due date, and counts overdue from due dates', () => {
			const a = analyze(f, 'project-status');
			const dates: number[] = [];
			for (const r of tasks()) for (const h of ['Start Date', 'Completion Date']) if (typeof r.v[h] === 'number') dates.push(day(r.v[h]));
			const latestDue = Math.max(...tasks().map((r) => day(r.v['Due Date'])));
			expect(proj(a).asOf).toBe(Math.max(...dates));
			expect(Math.max(...dates)).toBeLessThan(latestDue);
			const asOf = proj(a).asOf as number;
			const overdue = tasks().filter((r) => r.v['Status'] !== 'Completed' && day(r.v['Due Date']) < asOf).length;
			expect(proj(a).overdueTasks.value).toBe(overdue);
			const late = tasks().filter((r) => r.v['Status'] === 'Completed' && r.v['Completion Date'] > r.v['Due Date']).length;
			expect(proj(a).lateFinishes.value).toBe(late);
		});
	});

	describe('business kpi.xlsx', () => {
		const f = 'business kpi.xlsx';
		it('never adds KPIs of different units, and reads lower-is-better from the sheet', () => {
			const a = analyze(f, 'business-kpi');
			const k = kp(a);
			const rows = raw(f);
			const metrics = new Set(rows.map((r) => r.v['Metric Name'] + '|' + r.v['Unit']));
			expect(k.series).toHaveLength(metrics.size);
			expect(k.series.filter((s) => s.direction === 'lower').map((s) => s.metric).sort()).toEqual(['Close Cycle Time', 'Customer Acquisition Cost', 'Mean Time to Recovery']);
			expect(JSON.stringify(k)).not.toMatch(/"totalActual"|"sumActual"/);
		});
		it('matches the independent attainment of each KPI on the latest period', () => {
			const a = analyze(f, 'business-kpi');
			const rows = raw(f);
			const lower = new Set(['Close Cycle Time', 'Customer Acquisition Cost', 'Mean Time to Recovery']);
			for (const s of kp(a).series) {
				const mine = rows.filter((r) => r.v['Metric Name'] === s.metric).sort((x, y) => String(x.v['Reporting Period']).localeCompare(String(y.v['Reporting Period'])));
				const last = mine[mine.length - 1].v;
				const expected = lower.has(s.metric) ? last['Target Value'] / last['Actual Value'] : last['Actual Value'] / last['Target Value'];
				expect(s.latest.attainment, s.metric).toBeCloseTo(expected, 10);
			}
		});
	});

	describe('accounts payable.xlsx', () => {
		const f = 'accounts payable.xlsx';
		const rows = () => raw(f).filter((r) => !isTotal(r, 'Vendor ID'));
		it('matches independently computed billed, paid and outstanding', () => {
			const a = analyze(f, 'accounts-payable');
			expect(led(a).invoiced.value).toBe(sum(rows(), 'Invoice Amount'));
			expect(led(a).paid.value).toBe(sum(rows(), 'Amount Paid'));
			expect(led(a).outstanding.value).toBe(round2(sum(rows(), 'Invoice Amount') - sum(rows(), 'Amount Paid')));
			expect(a.detection.quality.totals.map((t) => t.rowNumber)).toEqual([32]);
			expect(a.detection.quality.totalsChecks.every((c) => c.matches)).toBe(true);
		});
		it('defaults the as-of date to the latest invoice or payment date and ages from due dates', () => {
			const a = analyze(f, 'accounts-payable');
			const dates: number[] = [];
			for (const r of rows()) for (const h of ['Invoice Date', 'Payment Date']) if (typeof r.v[h] === 'number') dates.push(day(r.v[h]));
			expect(led(a).asOf).toBe(Math.max(...dates));
			const asOf = led(a).asOf as number;
			const bands = [0, 0, 0, 0, 0];
			for (const r of rows()) {
				const out = round2(r.v['Invoice Amount'] - r.v['Amount Paid']);
				if (out <= 0.005) continue;
				const d = Math.floor((asOf - day(r.v['Due Date'])) / 86400000);
				bands[d <= 0 ? 0 : d <= 30 ? 1 : d <= 60 ? 2 : d <= 90 ? 3 : 4] = round2(bands[d <= 0 ? 0 : d <= 30 ? 1 : d <= 60 ? 2 : d <= 90 ? 3 : 4] + out);
			}
			expect(led(a).aging.map((b) => b.amount)).toEqual(bands);
		});
	});

	describe('production report.xlsx', () => {
		const f = 'production report.xlsx';
		const rows = () => raw(f).filter((r) => !isTotal(r, 'Production ID'));
		it('matches independently computed totals and rates, and the Total row agrees', () => {
			const a = analyze(f, 'production');
			const p = sum(rows(), 'Units Produced');
			const d = sum(rows(), 'Defective Units');
			expect(prod(a).planned.value).toBe(sum(rows(), 'Units Planned'));
			expect(prod(a).produced.value).toBe(p);
			expect(prod(a).defectRate.value).toBeCloseTo(d / p, 12);
			expect(prod(a).yieldRate.value).toBeCloseTo(sum(rows(), 'Good Units') / p, 12);
			expect(prod(a).downtime.value).toBeCloseTo(sum(rows(), 'Downtime Hours'), 6);
			expect(a.detection.quality.totalsChecks.every((c) => c.matches)).toBe(true);
		});
	});

	describe('customer report.xlsx', () => {
		const f = 'customer report.xlsx';
		it('keeps the order with a blank amount as an order, adds nothing for it, and lists it', () => {
			const a = analyze(f, 'customer');
			const rows = raw(f);
			const blank = rows.filter((r) => r.v['Order Amount'] === null).map((r) => r.n);
			expect(blank).toEqual([21]);
			expect(cust(a).ordersWithoutAmount).toEqual(blank);
			expect(cust(a).orders.value).toBe(rows.length);
			expect(cust(a).revenue.value).toBe(sum(rows, 'Order Amount'));
		});
		it('counts distinct customers and at-risk revenue from the status wording', () => {
			const a = analyze(f, 'customer');
			const rows = raw(f);
			expect(cust(a).customers.value).toBe(new Set(rows.map((r) => r.v['Customer ID'])).size);
			const risk = round2(rows.filter((r) => /risk|churn/i.test(r.v['Customer Status'] ?? '') && typeof r.v['Order Amount'] === 'number').reduce((s, r) => s + r.v['Order Amount'], 0));
			expect(cust(a).atRiskRevenue.value).toBe(risk);
		});
	});
});