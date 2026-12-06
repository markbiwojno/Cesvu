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

// ---------------------------------------------------------------------------
// The other reports. Field keys are what the calculation and layout modules read.
// ---------------------------------------------------------------------------

const field = (
	key: string,
	label: string,
	type: CatalogField['type'],
	policy: CatalogField['policy'],
	synonyms: string[],
	extra: Partial<CatalogField> = {}
): CatalogField => ({ key, label, type, policy, synonyms, ...extra });

const gt = (v: FieldValue | undefined): string => (typeof v === 'string' ? v.trim().toLowerCase() : '');

export const SALES_PERFORMANCE: ReportDefinition = {
	id: 'sales-performance',
	title: REPORT_TITLES['sales-performance'],
	fields: [
		field('saleId', 'Sale ID', 'text', 'optional', ['sale number', 'order id', 'deal id', 'sale no']),
		field('date', 'Date', 'date', 'optional', ['sale date', 'order date', 'closed date', 'close date', 'date of sale']),
		field('salesperson', 'Salesperson', 'text', 'required', ['sales rep', 'sales representative', 'rep', 'account executive', 'seller', 'sales person', 'sales owner']),
		field('employeeId', 'Employee ID', 'text', 'optional', ['emp id', 'rep id', 'salesperson id', 'staff id']),
		field('region', 'Region', 'text', 'optional', ['territory', 'area', 'sales region', 'market']),
		field('product', 'Product', 'text', 'optional', ['product name', 'item', 'service', 'product line']),
		field('quantity', 'Quantity', 'number', 'optional', ['qty', 'units', 'units sold', 'quantity sold']),
		field('unitPrice', 'Unit Price', 'number', 'optional', ['price', 'price per unit', 'selling price'], { summable: false }),
		field('amount', 'Sales Amount', 'number', 'required', ['sales', 'amount', 'total sales', 'sale amount', 'sales total', 'revenue', 'net sales', 'deal value', 'total']),
		field('target', 'Sales Target', 'number', 'optional', ['target', 'quota', 'sales quota', 'goal', 'sales goal'])
	],
	relationships: [
		{
			id: 'amount-ties',
			description: 'Sales Amount equals Quantity times Unit Price',
			test: (v) => {
				const q = num(v.quantity);
				const p = num(v.unitPrice);
				const a = num(v.amount);
				if (q === null || p === null || a === null) return null;
				return close(a, q * p);
			}
		}
	],
	conflictingTerms: ['invoice', 'vendor', 'supplier', 'sku', 'payroll', 'machine', 'kpi'],
	sheetNameHints: ['sales', 'deals', 'pipeline', 'orders']
};

export const INVENTORY: ReportDefinition = {
	id: 'inventory',
	title: REPORT_TITLES.inventory,
	fields: [
		field('sku', 'SKU', 'text', 'required', ['item number', 'item code', 'part number', 'product code', 'product id', 'item id', 'stock code']),
		field('productName', 'Product Name', 'text', 'optional', ['product', 'item', 'item name', 'description', 'part name']),
		field('category', 'Category', 'text', 'optional', ['product category', 'item category', 'group', 'product group']),
		field('warehouse', 'Warehouse', 'text', 'optional', ['location', 'storage location', 'site', 'stock location', 'depot']),
		field('quantity', 'Stock Quantity', 'number', 'required', ['quantity', 'qty', 'on hand', 'quantity on hand', 'stock', 'units in stock', 'stock level', 'qty on hand']),
		field('reorderLevel', 'Reorder Level', 'number', 'optional', ['reorder point', 'min stock', 'minimum stock', 'min level', 'safety stock', 'reorder threshold'], { summable: false }),
		field('unitCost', 'Unit Cost', 'number', 'required', ['cost', 'cost price', 'purchase price', 'cost per unit', 'standard cost', 'unit cost price'], { summable: false }),
		field('unitPrice', 'Unit Price', 'number', 'optional', ['price', 'selling price', 'retail price', 'sale price', 'list price'], { summable: false }),
		field('supplier', 'Supplier', 'text', 'optional', ['supplier name', 'manufacturer', 'preferred supplier']),
		field('lastUpdated', 'Last Updated', 'date', 'optional', ['updated', 'date updated', 'last updated date', 'last counted', 'last count date', 'stock date'])
	],
	relationships: [],
	conflictingTerms: ['invoice', 'customer', 'employee', 'payroll', 'revenue', 'expenses', 'salesperson'],
	sheetNameHints: ['inventory', 'stock', 'warehouse', 'items']
};

export const PAYROLL: ReportDefinition = {
	id: 'payroll',
	title: REPORT_TITLES.payroll,
	fields: [
		field('employeeId', 'Employee ID', 'text', 'optional', ['emp id', 'employee number', 'staff id', 'employee no', 'worker id']),
		field('employeeName', 'Employee Name', 'text', 'required', ['employee', 'name', 'staff name', 'worker', 'full name']),
		field('department', 'Department', 'text', 'optional', ['dept', 'team', 'division', 'cost center']),
		field('jobTitle', 'Job Title', 'text', 'optional', ['title', 'position', 'role']),
		field('payPeriod', 'Pay Period', 'text', 'optional', ['period', 'payroll period', 'pay run', 'pay date']),
		field('regularHours', 'Regular Hours', 'number', 'optional', ['hours', 'hours worked', 'regular hrs', 'standard hours', 'base hours']),
		field('overtimeHours', 'Overtime Hours', 'number', 'optional', ['overtime', 'ot hours', 'overtime hrs']),
		field('hourlyRate', 'Hourly Rate', 'number', 'optional', ['rate', 'pay rate', 'hourly wage', 'wage rate'], { summable: false }),
		field('grossPay', 'Gross Pay', 'number', 'required', ['gross', 'gross wages', 'gross salary', 'gross earnings', 'total pay', 'gross amount']),
		field('taxDeduction', 'Tax Deduction', 'number', 'optional', ['tax', 'taxes', 'tax withheld', 'deductions', 'withholding', 'tax withholding', 'total deductions']),
		field('netPay', 'Net Pay', 'number', 'optional', ['net', 'net wages', 'net salary', 'take home', 'take home pay', 'net earnings', 'net amount'])
	],
	relationships: [
		{
			id: 'net-pay-ties',
			description: 'Net Pay equals Gross Pay minus Tax Deduction',
			test: (v) => {
				const g = num(v.grossPay);
				const t = num(v.taxDeduction);
				const n = num(v.netPay);
				if (g === null || t === null || n === null) return null;
				return close(n, g - t);
			}
		}
	],
	conflictingTerms: ['invoice', 'customer', 'sku', 'vendor', 'revenue', 'machine'],
	sheetNameHints: ['payroll', 'employee', 'wages', 'salary', 'staff']
};

export const PROJECT_STATUS: ReportDefinition = {
	id: 'project-status',
	title: REPORT_TITLES['project-status'],
	fields: [
		field('projectId', 'Project ID', 'text', 'optional', ['project number', 'project code', 'project no']),
		field('projectName', 'Project Name', 'text', 'required', ['project', 'project title', 'initiative', 'program']),
		field('manager', 'Project Manager', 'text', 'optional', ['manager', 'pm', 'owner', 'project lead', 'lead']),
		field('task', 'Task Name', 'text', 'optional', ['task', 'activity', 'milestone', 'task description', 'deliverable']),
		field('startDate', 'Start Date', 'date', 'optional', ['start', 'planned start', 'begin date', 'date started']),
		field('dueDate', 'Due Date', 'date', 'optional', ['end date', 'deadline', 'finish date', 'planned end', 'target date', 'due']),
		field('completionDate', 'Completion Date', 'date', 'optional', ['completed date', 'date completed', 'actual end', 'actual finish', 'completed on'], { blankNote: 'Blank on tasks that are not finished yet' }),
		field('status', 'Status', 'text', 'required', ['task status', 'project status', 'state', 'progress status']),
		field('budget', 'Budget', 'number', 'optional', ['planned cost', 'budgeted cost', 'estimated cost', 'budget amount', 'planned budget']),
		field('actualCost', 'Actual Cost', 'number', 'optional', ['actual', 'cost to date', 'spend', 'actual spend', 'actuals', 'spent']),
		field('percentComplete', 'Completion Percentage', 'number', 'optional', ['percent complete', 'pct complete', 'completion', 'progress', 'completion percent', 'percent done'], { summable: false })
	],
	relationships: [
		{
			id: 'status-ties',
			description: 'Status agrees with Completion Date (finished tasks have one, open tasks do not)',
			test: (v, mapped) => {
				if (!mapped('completionDate')) return null;
				const s = gt(v.status);
				if (s === '') return null;
				const done = /^(complete|completed|done|closed|finished)$/.test(s);
				const has = typeof v.completionDate === 'number';
				return done ? has : !has;
			}
		}
	],
	conflictingTerms: ['invoice', 'customer', 'vendor', 'sku', 'employee', 'payroll', 'revenue'],
	sheetNameHints: ['project', 'task', 'milestone', 'schedule']
};

export const BUSINESS_KPI: ReportDefinition = {
	id: 'business-kpi',
	title: REPORT_TITLES['business-kpi'],
	fields: [
		field('kpiId', 'KPI ID', 'text', 'optional', ['kpi code', 'metric id', 'measure id']),
		field('metric', 'Metric Name', 'text', 'required', ['metric', 'kpi name', 'measure', 'indicator', 'kpi', 'measure name']),
		field('department', 'Department', 'text', 'optional', ['dept', 'team', 'function', 'business unit', 'owner']),
		field('period', 'Reporting Period', 'text', 'optional', ['period', 'month', 'quarter', 'reporting month']),
		field('actual', 'Actual Value', 'number', 'required', ['actual', 'current value', 'value', 'result', 'actual result', 'achieved', 'measured value'], { summable: false }),
		field('target', 'Target Value', 'number', 'required', ['target', 'goal', 'objective', 'planned value', 'target result'], { summable: false }),
		field('unit', 'Unit', 'text', 'optional', ['units', 'uom', 'unit of measure', 'measure unit']),
		field('performance', 'Performance Percentage', 'number', 'optional', ['performance', 'achievement', 'achievement percentage', 'attainment', 'performance percent', 'percent of target'], { summable: false }),
		field('status', 'Status', 'text', 'optional', ['kpi status', 'health', 'rag', 'rag status'])
	],
	relationships: [
		{
			id: 'performance-ties',
			description: 'Performance Percentage equals Actual divided by Target (or Target divided by Actual for measures where lower is better)',
			test: (v) => {
				const a = num(v.actual);
				const t = num(v.target);
				const p = num(v.performance);
				if (a === null || t === null || p === null || t === 0) return null;
				const higher = Math.abs(p - a / t) <= 0.005;
				const lower = a !== 0 && Math.abs(p - t / a) <= 0.005;
				return higher || lower;
			}
		}
	],
	conflictingTerms: ['invoice', 'customer', 'vendor', 'sku', 'payroll', 'employee', 'machine'],
	sheetNameHints: ['kpi', 'scorecard', 'metrics', 'performance']
};

export const PRODUCTION: ReportDefinition = {
	id: 'production',
	title: REPORT_TITLES.production,
	fields: [
		field('productionId', 'Production ID', 'text', 'optional', ['batch id', 'run id', 'work order', 'batch number', 'job id', 'lot number']),
		field('date', 'Production Date', 'date', 'optional', ['date', 'run date', 'shift date', 'manufacturing date', 'batch date']),
		field('product', 'Product', 'text', 'optional', ['product name', 'item', 'part', 'part name']),
		field('machine', 'Machine ID', 'text', 'optional', ['machine', 'line', 'production line', 'equipment', 'line id', 'work center', 'machine name']),
		field('planned', 'Units Planned', 'number', 'required', ['planned units', 'planned', 'target units', 'planned quantity', 'scheduled units', 'plan']),
		field('produced', 'Units Produced', 'number', 'required', ['produced', 'actual units', 'units made', 'output', 'quantity produced', 'total produced', 'units built']),
		field('defective', 'Defective Units', 'number', 'required', ['defects', 'defective', 'rejects', 'scrap', 'scrap units', 'units rejected', 'defect count', 'rejected units', 'failed units']),
		field('good', 'Good Units', 'number', 'optional', ['good', 'good output', 'passed units', 'units passed', 'yield units', 'acceptable units']),
		field('downtime', 'Downtime Hours', 'number', 'optional', ['downtime', 'downtime hrs', 'stoppage hours', 'idle hours']),
		field('shift', 'Production Shift', 'text', 'optional', ['shift', 'work shift', 'shift name'])
	],
	relationships: [
		{
			id: 'good-ties',
			description: 'Good Units equals Units Produced minus Defective Units',
			test: (v) => {
				const p = num(v.produced);
				const d = num(v.defective);
				const g = num(v.good);
				if (p === null || d === null || g === null) return null;
				return close(g, p - d);
			}
		}
	],
	conflictingTerms: ['invoice', 'customer', 'vendor', 'employee', 'payroll', 'revenue', 'salesperson'],
	sheetNameHints: ['production', 'manufacturing', 'output', 'plant']
};

export const CUSTOMER: ReportDefinition = {
	id: 'customer',
	title: REPORT_TITLES.customer,
	fields: [
		field('customerId', 'Customer ID', 'text', 'optional', ['customer number', 'customer no', 'client id', 'client number', 'account id', 'cust id', 'account number']),
		field('customerName', 'Customer Name', 'text', 'required', ['customer', 'client', 'client name', 'account name', 'company', 'company name', 'account']),
		field('type', 'Customer Type', 'text', 'optional', ['segment', 'customer segment', 'tier', 'customer tier', 'client type', 'account type']),
		field('region', 'Region', 'text', 'optional', ['territory', 'area', 'country', 'state', 'market']),
		field('joinDate', 'Join Date', 'date', 'optional', ['signup date', 'customer since', 'date joined', 'registration date', 'onboarding date', 'created date', 'acquisition date']),
		field('orderId', 'Order ID', 'text', 'optional', ['order number', 'order no', 'order']),
		field('orderDate', 'Order Date', 'date', 'optional', ['date ordered', 'purchase date', 'date of order']),
		field('product', 'Product', 'text', 'optional', ['product name', 'item', 'plan', 'service', 'subscription']),
		field('quantity', 'Order Quantity', 'number', 'optional', ['quantity', 'qty', 'units', 'order qty', 'quantity ordered']),
		field('amount', 'Order Amount', 'number', 'optional', ['order total', 'order value', 'amount', 'revenue', 'total', 'purchase amount', 'order revenue', 'spend']),
		field('status', 'Customer Status', 'text', 'optional', ['status', 'account status', 'lifecycle stage', 'customer state'])
	],
	relationships: [],
	conflictingTerms: ['invoice', 'vendor', 'supplier', 'sku', 'employee', 'payroll', 'salesperson', 'machine'],
	sheetNameHints: ['customer', 'client', 'crm', 'accounts']
};

export const ACCOUNTS_PAYABLE: ReportDefinition = {
	id: 'accounts-payable',
	title: REPORT_TITLES['accounts-payable'],
	fields: [
		field('invoice', 'Invoice Number', 'text', 'required', ['invoice no', 'invoice id', 'invoice', 'inv no', 'bill number', 'bill no', 'document number']),
		field('vendor', 'Vendor Name', 'text', 'required', ['vendor', 'supplier', 'supplier name', 'payee', 'creditor', 'biller']),
		field('invoiceDate', 'Invoice Date', 'date', 'required', ['bill date', 'date received', 'received date', 'issue date']),
		field('dueDate', 'Due Date', 'date', 'required', ['payment due date', 'payment due', 'due', 'maturity date', 'date due']),
		field('total', 'Invoice Amount', 'number', 'required', ['invoice total', 'invoice value', 'billed amount', 'amount billed', 'bill amount', 'amount', 'total']),
		field('paid', 'Amount Paid', 'number', 'required', ['paid', 'paid amount', 'payments', 'payment amount', 'amount settled', 'payments made']),
		field('balance', 'Outstanding Balance', 'number', 'optional', ['balance', 'balance due', 'outstanding', 'amount outstanding', 'open balance', 'remaining balance', 'amount due', 'amount owed']),
		field('payDate', 'Payment Date', 'date', 'optional', ['date paid', 'paid date', 'settlement date'], { blankNote: 'Blank on invoices that have not been paid yet' }),
		field('status', 'Payment Status', 'text', 'optional', ['status', 'invoice status', 'state']),
		field('vendorId', 'Vendor ID', 'text', 'optional', ['vendor number', 'vendor no', 'supplier id', 'supplier number', 'payee id'])
	],
	relationships: ACCOUNTS_RECEIVABLE.relationships,
	conflictingTerms: ['customer', 'client', 'receivable', 'sku', 'employee', 'payroll'],
	sheetNameHints: ['payable', 'a p', 'ap ', 'bills', 'vendor', 'supplier', 'creditors']
};
/** Every report that can be generated. */
export const REPORT_DEFINITIONS: ReportDefinition[] = [
	FINANCIAL,
	SALES_PERFORMANCE,
	INVENTORY,
	PAYROLL,
	PROJECT_STATUS,
	BUSINESS_KPI,
	ACCOUNTS_RECEIVABLE,
	ACCOUNTS_PAYABLE,
	PRODUCTION,
	CUSTOMER
];

export function definitionFor(id: ReportId): ReportDefinition | undefined {
	return REPORT_DEFINITIONS.find((d) => d.id === id);
}