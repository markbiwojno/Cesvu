import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { readWorkbookData } from './sheet-data.js';
import { book, books } from './test-helpers.js';
import { FINANCIAL, ACCOUNTS_RECEIVABLE, REPORT_DEFINITIONS } from './catalog.js';
import {
	detectReport,
	detectWorkbook,
	normalizeName,
	scoreName,
	statusFor,
	DEFAULT_THRESHOLDS
} from './detect.js';

const d = (day: number, month = 9) => new Date(Date.UTC(2026, month, day));
const sheetOf = (aoa: unknown[][], name = 'Sheet1') => readWorkbookData(XLSX, book(aoa, undefined, name)).sheets[0];

// Invented rows, shaped like common ledgers.
const FIN_HEAD = ['Transaction ID', 'Transaction Date', 'Account Name', 'Department', 'Revenue', 'Expenses', 'Operating Costs', 'Net Profit'];
const FIN_ROWS: unknown[][] = [
	['T1', d(1), 'Subscriptions', 'Sales', 1000, 100, 50, 850],
	['T2', d(2), 'Hosting', 'Engineering', 0, 400, 100, -500],
	['T3', d(3), 'Advertising', 'Marketing', 0, 300, 20, -320],
	['T4', d(4), 'Consulting', 'Sales', 600, 80, 10, 510],
	['T5', d(5), 'Licences', 'Sales', 250, 0, 0, 250],
	['T6', d(6), 'Support', 'Engineering', 0, 150, 30, -180]
];
const AR_HEAD = ['Invoice Number', 'Customer ID', 'Customer Name', 'Invoice Date', 'Due Date', 'Invoice Total', 'Amount Paid', 'Outstanding Balance', 'Payment Date', 'Status'];
const AR_ROWS: unknown[][] = [
	['I1', 'C1', 'Acme', d(1), d(31), 1000, 1000, 0, d(20), 'Paid'],
	['I2', 'C2', 'Birch', d(2), d(1, 10), 500, 200, 300, d(25), 'Overdue'],
	['I3', 'C3', 'Cedar', d(3), d(2, 10), 800, 0, 800, null, 'Open'],
	['I4', 'C1', 'Acme', d(5), d(5, 10), 400, 400, 0, d(30), 'Paid']
];
const AP_HEAD = ['Vendor ID', 'Vendor Name', 'Invoice Number', 'Invoice Date', 'Due Date', 'Invoice Amount', 'Amount Paid', 'Outstanding Balance', 'Payment Date', 'Payment Status'];
const AP_ROWS: unknown[][] = [
	['V1', 'Hostco', 'P1', d(1), d(31), 900, 900, 0, d(20), 'Paid'],
	['V2', 'Paperco', 'P2', d(2), d(1, 10), 400, 100, 300, d(25), 'Overdue'],
	['V3', 'Truckco', 'P3', d(3), d(2, 10), 700, 0, 700, null, 'Open']
];

describe('statusFor', () => {
	it('maps scores to ready, confirm and unsupported', () => {
		expect(statusFor(100)).toBe('ready');
		expect(statusFor(80)).toBe('ready');
		expect(statusFor(79)).toBe('confirm');
		expect(statusFor(60)).toBe('confirm');
		expect(statusFor(59)).toBe('unsupported');
		expect(statusFor(0)).toBe('unsupported');
	});

	it('uses thresholds that can be changed', () => {
		expect(statusFor(70, { ready: 70, confirm: 40 })).toBe('ready');
		expect(statusFor(45, { ready: 70, confirm: 40 })).toBe('confirm');
		expect(statusFor(39, { ready: 70, confirm: 40 })).toBe('unsupported');
		expect(DEFAULT_THRESHOLDS).toEqual({ ready: 80, confirm: 60 });
	});

	it('refuses thresholds that cannot be ordered', () => {
		expect(() => statusFor(50, { ready: 60, confirm: 60 })).toThrow();
		expect(() => statusFor(50, { ready: 50, confirm: 70 })).toThrow();
	});
});

describe('name matching', () => {
	it('normalises case, punctuation and ampersands', () => {
		expect(normalizeName('  Net_Profit/Loss ')).toBe('net profit loss');
		expect(normalizeName('Finance & HR')).toBe('finance and hr');
	});

	const revenue = FINANCIAL.fields.find((f) => f.key === 'revenue')!;
	it('scores an exact name, a synonym, a typo and an unrelated name differently', () => {
		expect(scoreName('Revenue', revenue)).toEqual({ confidence: 1, method: 'exact' });
		expect(scoreName('Total Revenue', revenue)).toEqual({ confidence: 0.92, method: 'synonym' });
		const typo = scoreName('Revenu', revenue);
		expect(typo.method).toBe('fuzzy');
		expect(typo.confidence).toBeGreaterThan(0.6);
		expect(typo.confidence).toBeLessThan(0.92);
		expect(scoreName('Warehouse', revenue)).toEqual({ confidence: 0, method: 'none' });
		expect(scoreName('', revenue).confidence).toBe(0);
	});

	it('does not match short unrelated words by accident', () => {
		const net = FINANCIAL.fields.find((f) => f.key === 'net')!;
		expect(scoreName('Next', net).method).toBe('none');
	});
});

describe('detectReport: financial', () => {
	const r = detectReport(sheetOf([FIN_HEAD, ...FIN_ROWS]), FINANCIAL);

	it('is ready, with every field mapped by exact name', () => {
		expect(r.score).toBeGreaterThanOrEqual(90);
		expect(r.status).toBe('ready');
		expect(r.matches.every((m) => m.method === 'exact')).toBe(true);
		expect(r.mapping.revenue).toBe(4);
		expect(r.mapping.opcosts).toBe(6);
	});

	it('reports the evidence it used', () => {
		expect(r.evidence.join(' ')).toContain('All required fields have a column');
		expect(r.evidence.join(' ')).toContain('holds on 6 of 6 rows');
		expect(r.relationships[0]).toMatchObject({ id: 'net-ties', tested: 6, agreed: 6 });
	});

	it('finds columns from synonyms', () => {
		const s = sheetOf([['Posting Date', 'GL Account', 'Total Revenue', 'Costs'], [d(1), 'Sales', 100, 40], [d(2), 'Sales', 200, 90]]);
		const x = detectReport(s, FINANCIAL);
		expect(x.mapping.revenue).toBe(2);
		expect(x.mapping.expenses).toBe(3);
		expect(x.mapping.date).toBe(0);
		expect(x.mapping.account).toBe(1);
		expect(x.matches.find((m) => m.field === 'revenue')!.method).toBe('synonym');
	});

	it('is not confident when the columns that tie figures together do not agree', () => {
		const wrong = FIN_ROWS.map((row, i) => [...row.slice(0, 7), 9999 + i]);
		const x = detectReport(sheetOf([FIN_HEAD, ...wrong]), FINANCIAL);
		expect(x.score).toBeLessThan(r.score);
		expect(x.warnings.join(' ')).toContain('holds on only 0 of 6 rows');
	});

	it('does not accept a column whose values are text for a number field', () => {
		const rows = FIN_ROWS.map((row) => [...row.slice(0, 4), 'n/a', ...row.slice(5)]);
		const x = detectReport(sheetOf([FIN_HEAD, ...rows]), FINANCIAL);
		expect(x.mapping.revenue).toBeNull();
		expect(x.status).toBe('unsupported');
		expect(x.warnings.join(' ')).toContain('No column was found for: Revenue');
	});

	it('cannot be ready when a required field has no column', () => {
		const head = FIN_HEAD.filter((h) => h !== 'Expenses');
		const rows = FIN_ROWS.map((row) => row.filter((_, i) => i !== 5));
		const x = detectReport(sheetOf([head, ...rows]), FINANCIAL);
		expect(x.score).toBeLessThan(60);
		expect(x.status).toBe('unsupported');
	});

	it('adds credit for a sheet name that fits the report', () => {
		const plain = detectReport(sheetOf([FIN_HEAD, ...FIN_ROWS], 'Data'), FINANCIAL);
		const named = detectReport(sheetOf([FIN_HEAD, ...FIN_ROWS], 'Financial Summary'), FINANCIAL);
		expect(named.evidence.join(' ')).toContain("The sheet name 'Financial Summary' fits this report");
		expect(plain.evidence.join(' ')).not.toContain('sheet name');
		expect(named.score).toBeGreaterThanOrEqual(plain.score);
	});

	it('lowers the score of a sheet whose headers belong to another report', () => {
		const head = [...FIN_HEAD, 'Invoice Number', 'Customer ID'];
		const rows = FIN_ROWS.map((row, i) => [...row, 'I' + i, 'C' + i]);
		const x = detectReport(sheetOf([head, ...rows]), FINANCIAL);
		expect(x.warnings.join(' ')).toContain('point to a different kind of report');
		expect(x.score).toBeLessThan(r.score);
	});
});

describe('detectReport: accounts receivable', () => {
	const ar = detectReport(sheetOf([AR_HEAD, ...AR_ROWS]), ACCOUNTS_RECEIVABLE);

	it('is ready on a receivables ledger', () => {
		expect(ar.status).toBe('ready');
		expect(ar.mapping.customer).toBe(2);
		expect(ar.mapping.total).toBe(5);
		expect(ar.relationships[0]).toMatchObject({ tested: 4, agreed: 4 });
	});

	it('does not take a payables ledger for receivables', () => {
		const x = detectReport(sheetOf([AP_HEAD, ...AP_ROWS]), ACCOUNTS_RECEIVABLE);
		expect(x.status).toBe('unsupported');
		expect(x.mapping.customer).toBeNull();
		expect(x.warnings.join(' ')).toContain("'Vendor Name'");
	});

	it('does not take a receivables ledger for the financial report', () => {
		const x = detectReport(sheetOf([AR_HEAD, ...AR_ROWS]), FINANCIAL);
		expect(x.status).toBe('unsupported');
		expect(x.score).toBeLessThan(30);
	});

	it('reads dates stored as text', () => {
		const rows = AR_ROWS.map((row) => row.map((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v)));
		const x = detectReport(sheetOf([AR_HEAD, ...rows]), ACCOUNTS_RECEIVABLE);
		expect(x.status).toBe('ready');
		expect(x.mapping.invoiceDate).toBe(3);
		expect(x.quality.excluded).toEqual([]);
	});

	it('marks a choice as ambiguous, and asks for confirmation, when two columns fit equally', () => {
		const head = ['Invoice Number', 'Customer', 'Invoice Date', 'Due Date', 'Amount', 'Total', 'Paid'];
		const rows = [['I1', 'Acme', d(1), d(31), 100, 100, 100], ['I2', 'Birch', d(2), d(30), 200, 200, 50]];
		const x = detectReport(sheetOf([head, ...rows]), ACCOUNTS_RECEIVABLE);
		const m = x.matches.find((f) => f.field === 'total')!;
		expect(m.ambiguous).toBe(true);
		expect(m.confidence).toBeLessThanOrEqual(0.7);
		expect(m.alternatives.length).toBeGreaterThan(0);
		expect(x.warnings.join(' ')).toContain('Please confirm the choice');
	});
});

describe('user overrides', () => {
	const head = ['Invoice Number', 'Customer', 'Invoice Date', 'Due Date', 'Amount', 'Total', 'Paid'];
	const rows = [['I1', 'Acme', d(1), d(31), 100, 100, 100], ['I2', 'Birch', d(2), d(30), 200, 200, 50]];
	const sheet = sheetOf([head, ...rows]);

	it('takes a corrected mapping as given, and it settles the ambiguity', () => {
		const x = detectReport(sheet, ACCOUNTS_RECEIVABLE, { overrides: { total: 5 } });
		const m = x.matches.find((f) => f.field === 'total')!;
		expect(m.column).toBe(5);
		expect(m.method).toBe('user');
		expect(m.ambiguous).toBe(false);
		expect(x.mapping.total).toBe(5);
	});

	it('lets the user say a field has no column', () => {
		const x = detectReport(sheet, ACCOUNTS_RECEIVABLE, { overrides: { customer: null } });
		expect(x.mapping.customer).toBeNull();
		expect(x.status).toBe('unsupported');
	});

	it('warns when the chosen column does not look like the field type', () => {
		const x = detectReport(sheet, ACCOUNTS_RECEIVABLE, { overrides: { total: 1 } });
		expect(x.warnings.join(' ')).toContain("'Customer' was chosen for Invoice Total");
	});

	it('does not let two fields share one column', () => {
		const x = detectReport(sheet, ACCOUNTS_RECEIVABLE, { overrides: { total: 5 } });
		const used = Object.values(x.mapping).filter((c): c is number => c !== null);
		expect(new Set(used).size).toBe(used.length);
	});
});

describe('detectWorkbook', () => {
	const bytes = books([
		{ name: 'Ledger', aoa: [FIN_HEAD, ...FIN_ROWS] },
		{ name: 'Receivables', aoa: [AR_HEAD, ...AR_ROWS] }
	]);
	const wb = readWorkbookData(XLSX, bytes);
	const results = detectWorkbook(wb, REPORT_DEFINITIONS);

	it('scores every sheet against every report, independently', () => {
		expect(results).toHaveLength(2 * REPORT_DEFINITIONS.length);
		const fin = results.find((r) => r.sheetName === 'Ledger' && r.reportId === 'financial')!;
		const ar = results.find((r) => r.sheetName === 'Receivables' && r.reportId === 'accounts-receivable')!;
		expect(fin.status).toBe('ready');
		expect(ar.status).toBe('ready');
		expect(results.find((r) => r.sheetName === 'Ledger' && r.reportId === 'accounts-receivable')!.status).toBe('unsupported');
		expect(results.find((r) => r.sheetName === 'Receivables' && r.reportId === 'financial')!.status).toBe('unsupported');
	});

	it('keeps the sheet index on every result and sorts best first', () => {
		expect(results[0].score).toBeGreaterThanOrEqual(results[results.length - 1].score);
		expect(results.find((r) => r.sheetName === 'Receivables')!.sheetIndex).toBe(1);
	});

	it('applies custom thresholds', () => {
		const strict = detectWorkbook(wb, REPORT_DEFINITIONS, { thresholds: { ready: 101, confirm: 100 } });
		expect(strict.every((r) => r.status !== 'ready')).toBe(true);
	});
});