import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { readWorkbookData } from './sheet-data.js';
import { book } from './test-helpers.js';
import { definitionFor, type ReportId } from './catalog.js';
import { detectReport } from './detect.js';
import { calculateSales } from './calc-sales.js';
import { calculateInventory } from './calc-inventory.js';
import { calculatePayroll, overtimeMultiplier } from './calc-payroll.js';
import { calculateProduction } from './calc-production.js';
import { calculateProject, taskState, defaultProjectAsOf } from './calc-project.js';
import { calculateKpi, bandOf } from './calc-kpi.js';
import { calculateCustomer } from './calc-customer.js';
import { calculateLedger } from './calc-ledger.js';

const D = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
const ms = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d);
function det(id: ReportId, aoa: unknown[][]) {
	const sheet = readWorkbookData(XLSX, book(aoa)).sheets[0];
	return detectReport(sheet, definitionFor(id)!);
}

describe('sales', () => {
	const head = ['Sale ID', 'Date', 'Salesperson', 'Region', 'Product', 'Quantity', 'Unit Price', 'Sales Amount', 'Sales Target'];
	const rows: unknown[][] = [
		['S1', D(2026, 10, 1), 'Ann', 'East', 'Widget', 2, 100, 200, 150],
		['S2', D(2026, 10, 2), 'Ann', 'East', 'Gadget', 1, 300, 300, 250],
		['S3', D(2026, 11, 3), 'Bob', 'West', 'Widget', 4, 50, 200, 300],
		['S4', D(2026, 11, 4), 'Bob', 'West', 'Widget', 5, 40, 200, null]
	];
	const d = det('sales-performance', [head, ...rows]);
	const r = calculateSales(d.quality, d.mapping);
	it('adds sales, and measures attainment only on rows that have a target (blank is not zero)', () => {
		expect(r.sales.value).toBe(900);
		expect(r.target.value).toBe(700);
		// rows with a target: sales 200+300+200 = 700 against 700
		expect(r.attainment.value).toBeCloseTo(1, 10);
		expect(r.rowsWithoutTarget).toBe(1);
		expect(r.figureNotes.join(' ')).toContain('Sales Target is blank on 1 row');
	});
	it('ranks people and groups by region, product and month', () => {
		expect(r.byPerson.map((g) => [g.name, g.sales, g.target, g.attainment])).toEqual([['Ann', 500, 400, 500 / 400], ['Bob', 400, 300, 200 / 300]]);
		expect(r.byRegion.map((g) => g.name)).toEqual(['East', 'West']);
		expect(r.byProduct.map((g) => [g.name, g.sales])).toEqual([['Widget', 600], ['Gadget', 300]]);
		expect(r.byMonth.map((g) => [g.name, g.sales])).toEqual([['2026-10', 500], ['2026-11', 400]]);
		expect(r.growth.value).toBeCloseTo((400 - 500) / 500, 10);
	});
	it('says attainment is unavailable when no target exists, instead of showing 0%', () => {
		const x = det('sales-performance', [['Salesperson', 'Sales Amount'], ['Ann', 10]]);
		const y = calculateSales(x.quality, x.mapping);
		expect(y.attainment.value).toBeNull();
		expect(y.attainment.reason).toBe('No Sales Target column');
	});
	it('does not claim a gap between a person and target when the target is blank for them', () => {
		const x = det('sales-performance', [['Salesperson', 'Sales Amount', 'Sales Target'], ['Ann', 10, null], ['Bob', 20, 10]]);
		const y = calculateSales(x.quality, x.mapping);
		expect(y.byPerson.find((g) => g.name === 'Ann')!.attainment).toBeNull();
	});
});

describe('inventory', () => {
	const head = ['SKU', 'Product Name', 'Warehouse', 'Category', 'Stock Quantity', 'Reorder Level', 'Unit Cost', 'Unit Price'];
	const rows: unknown[][] = [
		['A1', 'Mouse', 'East', 'Peripherals', 10, 5, 2, 5],
		['A2', 'Keyboard', 'East', 'Peripherals', 3, 5, 10, 20],
		['A3', 'Monitor', 'West', 'Displays', 0, 2, 100, 150],
		['A4', 'Cable', 'West', 'Cables', 50, 20, 1, 3]
	];
	const d = det('inventory', [head, ...rows]);
	const r = calculateInventory(d.quality, d.mapping);
	it('values stock at cost and at price (quantity x unit)', () => {
		// cost: 20 + 30 + 0 + 50 = 100; price: 50 + 60 + 0 + 150 = 260
		expect(r.valueAtCost.value).toBe(100);
		expect(r.valueAtPrice.value).toBe(260);
		expect(r.potentialMargin.value).toBe(160);
		expect(r.units.value).toBe(63);
	});
	it('finds low and out-of-stock items separately', () => {
		expect(r.lowStock.map((p) => [p.sku, p.shortBy])).toEqual([['A2', 2]]);
		expect(r.outOfStock.map((p) => p.sku)).toEqual(['A3']);
		expect(r.lowStockCount.value).toBe(1);
		expect(r.outOfStockCount.value).toBe(1);
	});
	it('groups by warehouse with shares', () => {
		expect(r.byWarehouse.map((g) => [g.name, g.valueAtCost])).toEqual([['West', 50], ['East', 50]].sort((a, b) => (b[1] as number) - (a[1] as number) || String(a[0]).localeCompare(String(b[0]))));
	});
	it('does not give a partial value at price when Unit Price is blank on a row', () => {
		const x = det('inventory', [head, ['A1', 'Mouse', 'East', 'P', 10, 5, 2, null], ['A2', 'Key', 'East', 'P', 3, 5, 10, 20]]);
		const y = calculateInventory(x.quality, x.mapping);
		expect(y.valueAtPrice.value).toBeNull();
		expect(y.valueAtPrice.reason).toContain('blank on some rows');
		expect(y.valueAtCost.value).toBe(50);
		expect(y.figureNotes.join(' ')).toContain('Unit Price is blank on 1 row');
	});
	it('lists negative quantities as errors, and flags a price below cost and a repeated SKU', () => {
		const x = det('inventory', [head, ['A1', 'Mouse', 'East', 'P', -4, 5, 2, 1], ['A1', 'Mouse', 'West', 'P', 4, 5, 2, 1]]);
		const y = calculateInventory(x.quality, x.mapping);
		expect(y.negative.map((p) => p.rowNumber)).toEqual([2]);
		expect(y.negativeCount).toBe(1);
		expect(y.belowCost).toHaveLength(2);
		expect(y.duplicateSkus).toEqual([{ sku: 'A1', rows: [2, 3] }]);
	});
	it('says low stock cannot be checked without a Reorder Level column', () => {
		const x = det('inventory', [['SKU', 'Stock Quantity', 'Unit Cost'], ['A1', 1, 2]]);
		const y = calculateInventory(x.quality, x.mapping);
		expect(y.lowStockCount.value).toBeNull();
		expect(y.lowStockCount.reason).toBe('No Reorder Level column');
	});
});

describe('payroll', () => {
	const head = ['Employee ID', 'Employee Name', 'Department', 'Pay Period', 'Regular Hours', 'Overtime Hours', 'Hourly Rate', 'Gross Pay', 'Tax Deduction', 'Net Pay'];
	const rows: unknown[][] = [
		['E1', 'Ann', 'Eng', 'P1', 80, 4, 50, 4300, 800, 3500],
		['E2', 'Bob', 'Eng', 'P1', 80, 0, 40, 3200, 600, 2600],
		['E3', 'Cy', 'Ops', 'P1', 80, 2, 30, 2490, 400, 2090]
	];
	const d = det('payroll', [head, ...rows]);
	const r = calculatePayroll(d.quality, d.mapping);
	it('adds the sheet\'s own gross, tax and net, and the hours', () => {
		expect(r.gross.value).toBe(9990);
		expect(r.tax.value).toBe(1800);
		expect(r.net.value).toBe(8190);
		expect(r.totalHours.value).toBe(246);
		expect(r.overtimeHours.value).toBe(6);
		expect(r.overtimeShare.value).toBeCloseTo(6 / 246, 10);
	});
	it('works the overtime multiplier out from the data (1.5 here), not assumed', () => {
		// 4300 = 80*50 + 4*50*M -> M = 1.5 ; 2490 = 80*30 + 2*30*M -> M = 1.5
		expect(r.overtimeMultiplier).toBe(1.5);
		expect(r.multiplierNote).toContain('worked out from the sheet');
	});
	it('reports no single multiplier when rows disagree', () => {
		const m = overtimeMultiplier([{ reg: 80, ot: 4, rate: 50, gross: 4300 }, { reg: 80, ot: 2, rate: 30, gross: 2520 }]);
		expect(m.m).toBeNull();
		expect(m.tested).toBe(2);
	});
	it('makes net pay unavailable, not zero, when it is blank on a row', () => {
		const x = det('payroll', [head, rows[0], ['E2', 'Bob', 'Eng', 'P1', 80, 0, 40, 3200, 600, null]]);
		const y = calculatePayroll(x.quality, x.mapping);
		expect(y.net.value).toBeNull();
		expect(y.net.reason).toBe('Net Pay is blank on 1 row');
		expect(y.gross.value).toBe(7500);
		expect(y.byDepartment[0].net).toBeNull();
	});
	it('flags net that is not gross minus tax, and tax above gross', () => {
		const x = det('payroll', [head, ['E1', 'Ann', 'Eng', 'P1', 80, 0, 50, 4000, 800, 3000], ['E2', 'Bob', 'Eng', 'P1', 80, 0, 10, 800, 900, -100]]);
		const y = calculatePayroll(x.quality, x.mapping);
		expect(y.netCheck).toEqual({ checked: 2, differing: 1 });
		expect(y.flags.map((f) => f.message).join(' ')).toContain('is not gross pay minus tax');
		expect(y.flags.map((f) => f.message).join(' ')).toContain('tax deduction exceeds gross pay');
	});
	it('counts an employee on two rows once and says so', () => {
		const x = det('payroll', [head, rows[0], ['E1', 'Ann', 'Eng', 'P2', 80, 0, 50, 4000, 800, 3200]]);
		const y = calculatePayroll(x.quality, x.mapping);
		expect(y.employees.value).toBe(1);
		expect(y.duplicateEmployees).toEqual([{ name: 'Ann', rows: [2, 3] }]);
	});
});

describe('production', () => {
	const head = ['Production Date', 'Product', 'Machine ID', 'Production Shift', 'Units Planned', 'Units Produced', 'Defective Units', 'Good Units', 'Downtime Hours'];
	const rows: unknown[][] = [
		[D(2026, 11, 1), 'P1', 'M1', 'Day', 100, 90, 9, 81, 1],
		[D(2026, 11, 2), 'P1', 'M2', 'Night', 100, 110, 1, 109, 0.5],
		[D(2026, 12, 1), 'P2', 'M1', 'Day', 200, 200, 0, 200, 0]
	];
	const d = det('production', [head, ...rows]);
	const r = calculateProduction(d.quality, d.mapping);
	it('computes attainment, defect rate and yield from the sums', () => {
		expect(r.planned.value).toBe(400);
		expect(r.produced.value).toBe(400);
		expect(r.defective.value).toBe(10);
		expect(r.good.value).toBe(390);
		expect(r.attainment.value).toBe(1);
		expect(r.defectRate.value).toBeCloseTo(10 / 400, 12);
		expect(r.yieldRate.value).toBeCloseTo(390 / 400, 12);
		expect(r.downtime.value).toBe(1.5);
	});
	it('groups by machine, product, shift and month', () => {
		expect(r.byMachine.find((g) => g.name === 'M1')).toMatchObject({ runs: 2, produced: 290, defective: 9 });
		expect(r.byMachine.find((g) => g.name === 'M1')!.defectRate).toBeCloseTo(9 / 290, 12);
		expect(r.byShift.map((g) => g.name).sort()).toEqual(['Day', 'Night']);
		expect(r.byMonth.map((g) => [g.name, g.produced])).toEqual([['2026-11', 200], ['2026-12', 200]]);
	});
	it('shows no rate for a group that produced nothing', () => {
		const x = det('production', [head, [D(2026, 11, 1), 'P1', 'M1', 'Day', 100, 0, 0, 0, 1]]);
		const y = calculateProduction(x.quality, x.mapping);
		expect(y.defectRate.value).toBeNull();
		expect(y.defectRate.reason).toBe('No units were produced');
		expect(y.byMachine[0].defectRate).toBeNull();
	});
	it('flags defective above produced and a Good Units figure that disagrees', () => {
		const x = det('production', [head, [D(2026, 11, 1), 'P1', 'M1', 'Day', 100, 10, 12, 5, 0]]);
		const y = calculateProduction(x.quality, x.mapping);
		const text = y.flags.map((f) => f.message).join(' ');
		expect(text).toContain('exceed units produced');
		expect(text).toContain('Good units (5) is not produced minus defective');
		expect(y.goodCheck).toEqual({ checked: 1, differing: 1 });
	});
	it('makes downtime unavailable, not zero, when blank on a row', () => {
		const x = det('production', [head, [D(2026, 11, 1), 'P1', 'M1', 'Day', 100, 90, 9, 81, null]]);
		const y = calculateProduction(x.quality, x.mapping);
		expect(y.downtime.value).toBeNull();
		expect(y.downtime.reason).toContain('blank on 1 row');
	});
	it('removes float noise from summed hours', () => {
		const x = det('production', [head, [D(2026, 11, 1), 'P', 'M', 'D', 1, 1, 0, 1, 0.1], [D(2026, 11, 2), 'P', 'M', 'D', 1, 1, 0, 1, 0.2]]);
		expect(calculateProduction(x.quality, x.mapping).downtime.value).toBe(0.3);
	});
});

describe('project status', () => {
	const head = ['Project Name', 'Project Manager', 'Task Name', 'Start Date', 'Due Date', 'Completion Date', 'Status', 'Budget', 'Actual Cost', 'Completion Percentage'];
	const rows: unknown[][] = [
		['Alpha', 'Dee', 't1', D(2026, 10, 1), D(2026, 10, 10), D(2026, 10, 12), 'Completed', 100, 120, 1],
		['Alpha', 'Dee', 't2', D(2026, 10, 11), D(2026, 10, 25), null, 'In Progress', 200, 150, 0.5],
		['Beta', 'Eli', 't3', D(2026, 11, 1), D(2026, 11, 30), null, 'At Risk', 300, null, 0.2],
		['Beta', 'Eli', 't4', D(2026, 11, 2), D(2026, 12, 31), null, 'Not Started', 400, 0, 0]
	];
	const d = det('project-status', [head, ...rows]);
	const r = calculateProject(d.quality, d.mapping);
	it('reads task states from the status wording', () => {
		expect(['Completed', 'in progress', 'Not Started', 'At Risk', 'Blocked', 'Weird'].map(taskState)).toEqual(['done', 'in-progress', 'not-started', 'at-risk', 'at-risk', 'other']);
		expect(r.states).toEqual({ done: 1, 'in-progress': 1, 'not-started': 1, 'at-risk': 1, other: 0 });
	});
	it('adds budget and cost over tasks that have a value, and compares only where both exist', () => {
		expect(r.budget.value).toBe(1000);
		expect(r.actual.value).toBe(270);
		// both: t1 (120-100), t2 (150-200), t4 (0-400) => 20 - 50 - 400 = -430 over budget 700
		expect(r.variance.value).toBe(-430);
		expect(r.variancePercent.value).toBeCloseTo(-430 / 700, 10);
		expect(r.figureNotes.join(' ')).toContain('Actual Cost is blank on 1 task');
		expect(r.figureNotes.join(' ')).toContain('only on the 3 tasks that have both');
	});
	it('defaults the as-of date to the latest start or completion date, never a due date', () => {
		expect(defaultProjectAsOf([{ start: ms(2026, 11, 2), done: ms(2026, 10, 12) }])).toBe(ms(2026, 11, 2));
		expect(r.asOf).toBe(ms(2026, 11, 2));
		expect(r.asOfIsDefault).toBe(true);
		expect(r.asOfBasis).toContain('due dates are not used');
	});
	it('counts overdue from due dates against the as-of date, and late finishes', () => {
		// as of 2026-11-02: t2 due 10-25 is overdue; t3 due 11-30 and t4 due 12-31 are not
		expect(r.overdueTasks.value).toBe(1);
		expect(r.overdueList[0].message).toContain('8 day(s) past its due date of 2026-10-25');
		expect(r.lateFinishes.value).toBe(1);
		const later = calculateProject(d.quality, d.mapping, { asOf: ms(2026, 12, 15) });
		expect(later.overdueTasks.value).toBe(2);
		expect(later.asOfIsDefault).toBe(false);
	});
	it('says overdue is unavailable when an unfinished task has no due date', () => {
		const x = det('project-status', [head, ['A', 'M', 't', D(2026, 10, 1), null, null, 'In Progress', 1, 1, 0.5]]);
		const y = calculateProject(x.quality, x.mapping);
		expect(y.overdueTasks.value).toBeNull();
		expect(y.overdueTasks.reason).toContain('Due Date is blank on 1 unfinished task');
	});
	it('flags a status that disagrees with the completion date or the percentage', () => {
		const x = det('project-status', [head, ['A', 'M', 't', D(2026, 10, 1), D(2026, 10, 5), null, 'Completed', 1, 1, 0.4]]);
		const y = calculateProject(x.quality, x.mapping);
		const text = y.observations.join(' ');
		expect(text).toContain('status that disagrees with the completion date');
		expect(text).toContain('completion percentage that disagrees with the status');
	});
	it('groups by project with its own variance', () => {
		const alpha = r.byProject.find((g) => g.name === 'Alpha')!;
		expect(alpha).toMatchObject({ tasks: 2, done: 1, budget: 300, actual: 270, variance: -30 });
		expect(r.byManager.map((m) => m.name).sort()).toEqual(['Dee', 'Eli']);
	});
});

describe('business kpi', () => {
	const head = ['Metric Name', 'Department', 'Reporting Period', 'Actual Value', 'Target Value', 'Unit', 'Performance Percentage', 'Status'];
	const rows: unknown[][] = [
		['Revenue', 'Sales', '2026-10', 90, 100, 'USD', 0.9, 'At Risk'],
		['Revenue', 'Sales', '2026-11', 110, 100, 'USD', 1.1, 'On Track'],
		['Response time', 'Ops', '2026-10', 10, 8, 'Minutes', 0.8, 'Behind'],
		['Response time', 'Ops', '2026-11', 8, 8, 'Minutes', 1, 'On Track'],
		['Win rate', 'Sales', '2026-11', 0.2, 0.25, '%', 0.8, 'Behind']
	];
	const d = det('business-kpi', [head, ...rows]);
	const r = calculateKpi(d.quality, d.mapping);
	it('reads lower-is-better from the sheet\'s own Performance column, not from the name', () => {
		const rt = r.series.find((s) => s.metric === 'Response time')!;
		expect(rt.direction).toBe('lower');
		expect(rt.directionBasis).toContain('Target / Actual on every row');
		expect(r.series.find((s) => s.metric === 'Revenue')!.direction).toBe('higher');
	});
	it('computes attainment per KPI on the latest reading', () => {
		const byName = Object.fromEntries(r.latest.map((e) => [e.metric, e]));
		expect(byName['Revenue'].attainment).toBeCloseTo(1.1, 10);
		expect(byName['Response time'].attainment).toBeCloseTo(1, 10);
		expect(byName['Win rate'].attainment).toBeCloseTo(0.8, 10);
		expect(r.met.value).toBe(2);
		expect(r.below.value).toBe(1);
	});
	it('never adds values across units: there is no summed actual or target anywhere', () => {
		expect(JSON.stringify(r)).not.toMatch(/totalActual|sumActual|totalTarget/);
		expect(r.averageAttainment.value).toBeCloseTo((1.1 + 1 + 0.8) / 3, 10);
	});
	it('shows change over periods per KPI', () => {
		const rev = r.series.find((s) => s.metric === 'Revenue')!;
		expect(rev.change).toBe(20);
		expect(rev.changePercent).toBeCloseTo(20 / 90, 10);
	});
	it('treats every KPI as higher-is-better, and says so, when there is no Performance column', () => {
		const x = det('business-kpi', [['Metric Name', 'Actual Value', 'Target Value'], ['Cost', 8, 10]]);
		const y = calculateKpi(x.quality, x.mapping);
		expect(y.series[0].direction).toBe('higher');
		expect(y.directionNote).toContain('no Performance Percentage column');
	});
	it('does not call a KPI below target when every KPI met target', () => {
		const x = det('business-kpi', [head, ['A', 'Sales', '2026-11', 110, 100, 'USD', 1.1, 'On Track'], ['B', 'Sales', '2026-11', 101, 100, 'USD', 1.01, 'On Track']]);
		const text = calculateKpi(x.quality, x.mapping).observations.join(' ');
		expect(text).toContain('Every KPI met its target on the latest reading');
		expect(text).not.toContain('furthest below target');
	});
	it('bands attainment at 100% and 90%', () => {
		expect([1, 1.2, 0.95, 0.9, 0.89, null].map(bandOf)).toEqual(['met', 'met', 'near', 'near', 'below', null]);
	});
	it('leaves a zero target out of the counts and says so', () => {
		const x = det('business-kpi', [head, ['Bugs', 'Eng', '2026-10', 3, 0, 'Count', null, 'On Track']]);
		const y = calculateKpi(x.quality, x.mapping);
		expect(y.series[0].latest.attainment).toBeNull();
		expect([y.met.value, y.near.value, y.below.value]).toEqual([0, 0, 0]);
		expect(y.figureNotes.join(' ')).toContain('Attainment cannot be worked out');
	});
});

describe('customer', () => {
	const head = ['Customer ID', 'Customer Name', 'Customer Type', 'Region', 'Order ID', 'Order Date', 'Product', 'Order Quantity', 'Order Amount', 'Customer Status'];
	const rows: unknown[][] = [
		['C1', 'Acme', 'Enterprise', 'East', 'O1', D(2026, 10, 1), 'Pro', 5, 500, 'Active'],
		['C1', 'Acme', 'Enterprise', 'East', 'O2', D(2026, 11, 1), 'Pro', 3, 300, 'Active'],
		['C2', 'Birch', 'SMB', 'West', 'O3', D(2026, 11, 2), 'Lite', 1, 100, 'At Risk'],
		['C3', 'Cedar', 'SMB', 'West', 'O4', D(2026, 11, 3), 'Lite', 2, null, 'Churned']
	];
	const d = det('customer', [head, ...rows]);
	const r = calculateCustomer(d.quality, d.mapping);
	it('counts distinct customers and orders, and adds only the amounts that exist', () => {
		expect(r.customers.value).toBe(3);
		expect(r.orders.value).toBe(4);
		expect(r.revenue.value).toBe(900);
		expect(r.averageOrder.value).toBe(300);
		expect(r.ordersWithoutAmount).toEqual([5]);
		expect(r.repeatCustomers).toBe(1);
	});
	it('counts revenue at risk from the status wording and shows the words used', () => {
		expect(r.atRiskRevenue.value).toBe(100);
		expect(r.atRiskShare.value).toBeCloseTo(100 / 900, 10);
		expect(r.atRiskWords).toContain("'At Risk', 'Churned'");
	});
	it('groups by type and region, and ranks customers', () => {
		expect(r.byType.map((g) => [g.name, g.revenue])).toEqual([['Enterprise', 800], ['SMB', 100]]);
		expect(r.topCustomers.map((c) => [c.name, c.orders, c.revenue])).toEqual([['Acme', 2, 800], ['Birch', 1, 100], ['Cedar', 1, 0]]);
		expect(r.byMonth.map((g) => g.name)).toEqual(['2026-10', '2026-11']);
	});
	it('says revenue is unavailable without an Order Amount column', () => {
		const x = det('customer', [['Customer Name', 'Region'], ['Acme', 'East']]);
		const y = calculateCustomer(x.quality, x.mapping);
		expect(y.revenue.value).toBeNull();
		expect(y.revenue.reason).toBe('No Order Amount column');
		expect(y.customers.value).toBe(1);
	});
});

describe('accounts payable wording', () => {
	it('uses vendor, billed and received wording and the same aging rules as receivables', () => {
		const head = ['Vendor Name', 'Invoice Number', 'Invoice Date', 'Due Date', 'Invoice Amount', 'Amount Paid', 'Payment Date'];
		const d = det('accounts-payable', [head, ['Hostco', 'P1', D(2026, 9, 1), D(2026, 9, 30), 900, 400, D(2026, 9, 25)], ['Paperco', 'P2', D(2026, 10, 1), D(2026, 12, 1), 100, 0, null]]);
		const r = calculateLedger(d.quality, d.mapping, { party: 'vendor', partyKey: 'vendor' });
		expect(r.summary[0]).toContain('were received');
		expect(r.asOf).toBe(ms(2026, 10, 1));
		expect(r.aging[2].amount).toBe(0);
		expect(r.overdue.value).toBe(500);
		expect(r.parties[0].name).toBe('Hostco');
	});
});
