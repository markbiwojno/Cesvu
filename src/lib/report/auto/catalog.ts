/**
* src/lib/report/auto/catalog.ts - what each automated report needs from a sheet.
*
* A report definition is DATA: the fields it reads (with names and synonyms),
* which are required, the checks that tie columns together (e.g. balance =
* total - paid), words that signal a DIFFERENT report (a "Vendor" column means
* payables, not receivables), and sheet-name hints. detect.ts scores sheets
* against these definitions; the calc and layout modules use the same field keys.
*
* All ten categories are named here so the rest of the system is built for them;
* only the ones with a definition below can be generated yet.
*/

import type { FieldSpec, FieldValue } from './data-quality.js';

export const REPORT_IDS = [
	'financial',
	'sales-performance',
	'inventory',
	'payroll',
	'project-status',
	'business-kpi',
	'accounts-receivable',
	'accounts-payable',
	'production',
	'customer'
] as const;

export type ReportId = (typeof REPORT_IDS)[number];

export const REPORT_TITLES: Record<ReportId, string> = {
	financial: 'Financial Report',
	'sales-performance': 'Sales Performance Report',
	inventory: 'Inventory Report',
	payroll: 'Employee and Payroll Report',
	'project-status': 'Project Status Report',
	'business-kpi': 'Business KPI Report',
	'accounts-receivable': 'Accounts Receivable Report',
	'accounts-payable': 'Accounts Payable Report',
	production: 'Production Report',
	customer: 'Customer Report'
};

export interface CatalogField extends FieldSpec {
	/** Other names a sheet might use. The label is always an accepted name too. */
	synonyms: string[];
	/** How much this field counts toward the column score (default 1). */
	weight?: number;
}

/** A check that ties columns together. `test` looks at ONE valid row. */
export interface Relationship {
	id: string;
	description: string;
	/**
		* true = the row agrees, false = it disagrees, null = this row cannot be
		* tested (a needed value is unavailable). `mapped` says which fields have a column.
		*/
	test: (values: Record<string, FieldValue>, mapped: (key: string) => boolean) => boolean | null;
}

export interface ReportDefinition {
	id: ReportId;
	title: string;
	fields: CatalogField[];
	relationships: Relationship[];
	/** Header words that signal a different report; each one found lowers the score. */
	conflictingTerms: string[];
	/** Words in a worksheet name that support this report. */
	sheetNameHints: string[];
}

/** Differences up to one cent (plus float noise) count as equal. */
export const RELATIONSHIP_TOLERANCE = 0.01;

const num = (v: FieldValue | undefined): number | null => (typeof v === 'number' ? v : null);
const close = (a: number, b: number) => Math.abs(a - b) <= RELATIONSHIP_TOLERANCE + 1e-9 * Math.abs(b);

// ---------------------------------------------------------------------------
// Financial
// ---------------------------------------------------------------------------

export const FINANCIAL: ReportDefinition = {
	id: 'financial',
	title: REPORT_TITLES.financial,
	fields: [
		{
			key: 'revenue',
			label: 'Revenue',
			type: 'number',
			policy: 'required',
			synonyms: ['revenues', 'total revenue', 'gross revenue', 'income', 'sales', 'turnover', 'credit']
		},
		{
			key: 'expenses',
			label: 'Expenses',
			type: 'number',
			policy: 'required',
			synonyms: ['expense', 'total expenses', 'costs', 'expenditure', 'debit']
		},
		{
			key: 'opcosts',
			label: 'Operating Costs',
			type: 'number',
			policy: 'optional',
			synonyms: ['operating cost', 'operating expenses', 'operating expense', 'opex', 'overhead']
		},
		{
			key: 'net',
			label: 'Net Profit',
			type: 'number',
			policy: 'optional',
			synonyms: ['net income', 'net earnings', 'profit', 'profit loss', 'net', 'net profit loss']
		},
		{
			key: 'date',
			label: 'Transaction Date',
			type: 'date',
			policy: 'optional',
			synonyms: ['date', 'posting date', 'entry date', 'journal date', 'booking date', 'period']
		},
		{
			key: 'account',
			label: 'Account Name',
			type: 'text',
			policy: 'optional',
			synonyms: ['account', 'gl account', 'ledger account', 'account description', 'category']
		},
		{
			key: 'dept',
			label: 'Department',
			type: 'text',
			policy: 'optional',
			synonyms: ['dept', 'cost center', 'cost centre', 'division', 'business unit']
		}
	],
	relationships: [
		{
			id: 'net-ties',
			description: 'Net Profit equals Revenue minus Expenses (and Operating Costs, when the sheet has them)',
			test: (v, mapped) => {
				const revenue = num(v.revenue);
				const expenses = num(v.expenses);
				const net = num(v.net);
				if (revenue === null || expenses === null || net === null) return null;
				if (close(net, revenue - expenses)) return true;
				if (!mapped('opcosts')) return false;
				const op = num(v.opcosts);
				if (op === null) return null;
				return close(net, revenue - expenses - op);
			}
		}
	],
	conflictingTerms: ['invoice', 'customer', 'vendor', 'supplier', 'sku', 'employee', 'payroll'],
	sheetNameHints: ['financ', 'income', 'p l', 'profit', 'ledger', 'revenue', 'transactions']
};

// ---------------------------------------------------------------------------
// Accounts receivable
// ---------------------------------------------------------------------------

export const ACCOUNTS_RECEIVABLE: ReportDefinition = {
	id: 'accounts-receivable',
	title: REPORT_TITLES['accounts-receivable'],
	fields: [
		{
			key: 'invoice',
			label: 'Invoice Number',
			type: 'text',
			policy: 'required',
			synonyms: ['invoice no', 'invoice id', 'invoice', 'inv no', 'inv number', 'document number', 'doc number']
		},
		{
			key: 'customer',
			label: 'Customer Name',
			type: 'text',
			policy: 'required',
			synonyms: ['customer', 'client', 'client name', 'bill to', 'debtor', 'account name']
		},
		{
			key: 'invoiceDate',
			label: 'Invoice Date',
			type: 'date',
			policy: 'required',
			synonyms: ['date issued', 'issue date', 'billing date', 'invoice issued']
		},
		{
			key: 'dueDate',
			label: 'Due Date',
			type: 'date',
			policy: 'required',
			synonyms: ['payment due date', 'payment due', 'due', 'maturity date', 'date due']
		},
		{
			key: 'total',
			label: 'Invoice Total',
			type: 'number',
			policy: 'required',
			synonyms: ['invoice amount', 'invoice value', 'billed amount', 'amount billed', 'invoiced amount', 'amount', 'total']
		},
		{
			key: 'paid',
			label: 'Amount Paid',
			type: 'number',
			policy: 'required',
			synonyms: ['paid', 'paid amount', 'payments', 'payment amount', 'amount received', 'received', 'payments received']
		},
		{
			key: 'balance',
			label: 'Outstanding Balance',
			type: 'number',
			policy: 'optional',
			synonyms: ['balance', 'balance due', 'outstanding', 'amount outstanding', 'open balance', 'remaining balance', 'amount due']
		},
		{
			key: 'payDate',
			label: 'Payment Date',
			type: 'date',
			policy: 'optional',
			synonyms: ['date paid', 'paid date', 'received date', 'date received'],
			blankNote: 'Blank on invoices that have not been paid yet'
		},
		{
			key: 'status',
			label: 'Status',
			type: 'text',
			policy: 'optional',
			synonyms: ['payment status', 'invoice status', 'state']
		},
		{
			key: 'customerId',
			label: 'Customer ID',
			type: 'text',
			policy: 'optional',
			synonyms: ['customer number', 'customer no', 'client id', 'client number', 'account id', 'cust id']
		}
	],
	relationships: [
		{
			id: 'balance-ties',
			description: 'Outstanding Balance equals Invoice Total minus Amount Paid',
			test: (v) => {
				const total = num(v.total);
				const paid = num(v.paid);
				const balance = num(v.balance);
				if (total === null || paid === null || balance === null) return null;
				return close(balance, total - paid);
			}
		}
	],
	conflictingTerms: ['vendor', 'supplier', 'payee', 'creditor', 'payable', 'sku', 'employee', 'payroll'],
	sheetNameHints: ['receivable', 'a r', 'ar ', 'invoices', 'aging', 'ageing', 'debtors']
};

/** The reports that can be generated today. The other categories are named above and added later. */
export const REPORT_DEFINITIONS: ReportDefinition[] = [FINANCIAL, ACCOUNTS_RECEIVABLE];

export function definitionFor(id: ReportId): ReportDefinition | undefined {
	return REPORT_DEFINITIONS.find((d) => d.id === id);
}