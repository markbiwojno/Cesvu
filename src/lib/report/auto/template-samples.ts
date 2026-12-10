/**
 * src/lib/report/auto/template-samples.ts - the example rows for each downloadable template.
 *
 * The catalog says WHICH columns a report reads; this file says what a few believable rows
 * look like, and which columns are filled by a formula (a balance is the total minus what
 * was paid). templates.ts joins the two. A test checks that every catalog field has a sample
 * here, so adding a field to a report cannot leave its template behind.
 *
 * All values are made up. Dates are UTC midnight; percentages are stored as 0 to 1.
 */

import type { ReportId } from './catalog.js';

export type SampleValue = string | number | Date | null;
export type SampleRow = Record<string, SampleValue>;

export interface FormulaColumn {
	/** Builds the cell formula; `ref(key)` is this row's cell for that field. */
	formula: (ref: (key: string) => string) => string;
	/** What the formula gives for a row. Stored with it, so the file reads correctly before a spreadsheet program recalculates. */
	value: (row: SampleRow) => number;
	/** Said in the Read me sheet. */
	explain: string;
}

export interface TemplateSpec {
	/** Field keys in the order the columns appear. Must list every catalog field once. */
	order: string[];
	rows: SampleRow[];
	/** Field key -> formula that fills the column. */
	formulas?: Record<string, FormulaColumn>;
	/** Field keys shown as percentages (stored as 0 to 1). */
	percent?: string[];
}

const d = (y: number, m: number, day: number): Date => new Date(Date.UTC(y, m - 1, day));
const n = (v: SampleValue | undefined): number => (typeof v === 'number' ? v : 0);

const balanceFormula: FormulaColumn = {
	formula: (ref) => ref('total') + '-' + ref('paid'),
	value: (r) => n(r.total) - n(r.paid),
	explain: 'Calculated: Invoice Total minus Amount Paid. You can type your own figures over it.'
};

export const TEMPLATE_SPECS: Record<ReportId, TemplateSpec> = {
	financial: {
		order: ['date', 'account', 'dept', 'revenue', 'expenses', 'opcosts', 'net'],
		rows: [
			{ date: d(2026, 10, 1), account: 'Subscriptions', dept: 'Sales', revenue: 12000, expenses: 2500, opcosts: 1500 },
			{ date: d(2026, 10, 8), account: 'Hosting', dept: 'Engineering', revenue: 0, expenses: 3200, opcosts: 400 },
			{ date: d(2026, 10, 15), account: 'Consulting', dept: 'Sales', revenue: 8500, expenses: 1200, opcosts: 300 },
			{ date: d(2026, 10, 22), account: 'Advertising', dept: 'Marketing', revenue: 0, expenses: 2800, opcosts: 200 },
			{ date: d(2026, 10, 29), account: 'Support Services', dept: 'Operations', revenue: 4200, expenses: 900, opcosts: 100 }
		],
		formulas: {
			net: {
				formula: (ref) => ref('revenue') + '-' + ref('expenses') + '-' + ref('opcosts'),
				value: (r) => n(r.revenue) - n(r.expenses) - n(r.opcosts),
				explain: 'Calculated: Revenue minus Expenses minus Operating Costs. You can type your own figures over it.'
			}
		}
	},
	'sales-performance': {
		order: ['saleId', 'date', 'salesperson', 'employeeId', 'region', 'product', 'quantity', 'unitPrice', 'amount', 'target'],
		rows: [
			{ saleId: 'S-1001', date: d(2026, 10, 2), salesperson: 'Sample Rep A', employeeId: 'E-101', region: 'North', product: 'Product X', quantity: 10, unitPrice: 250, target: 3000 },
			{ saleId: 'S-1002', date: d(2026, 10, 5), salesperson: 'Sample Rep B', employeeId: 'E-102', region: 'South', product: 'Product Y', quantity: 4, unitPrice: 600, target: 3000 },
			{ saleId: 'S-1003', date: d(2026, 10, 9), salesperson: 'Sample Rep A', employeeId: 'E-101', region: 'North', product: 'Product Y', quantity: 6, unitPrice: 600, target: 3000 },
			{ saleId: 'S-1004', date: d(2026, 10, 14), salesperson: 'Sample Rep C', employeeId: 'E-103', region: 'West', product: 'Product X', quantity: 12, unitPrice: 250, target: 2500 },
			{ saleId: 'S-1005', date: d(2026, 10, 21), salesperson: 'Sample Rep B', employeeId: 'E-102', region: 'South', product: 'Product Z', quantity: 3, unitPrice: 900, target: 3000 }
		],
		formulas: {
			amount: {
				formula: (ref) => ref('quantity') + '*' + ref('unitPrice'),
				value: (r) => n(r.quantity) * n(r.unitPrice),
				explain: 'Calculated: Quantity times Unit Price. You can type your own figures over it.'
			}
		}
	},
	inventory: {
		order: ['sku', 'productName', 'category', 'warehouse', 'quantity', 'reorderLevel', 'unitCost', 'unitPrice', 'supplier', 'lastUpdated'],
		rows: [
			{ sku: 'SKU-001', productName: 'Widget A', category: 'Hardware', warehouse: 'Main', quantity: 120, reorderLevel: 50, unitCost: 4.5, unitPrice: 9.99, supplier: 'Sample Supplier A', lastUpdated: d(2026, 10, 28) },
			{ sku: 'SKU-002', productName: 'Widget B', category: 'Hardware', warehouse: 'Main', quantity: 30, reorderLevel: 40, unitCost: 7.25, unitPrice: 14.5, supplier: 'Sample Supplier A', lastUpdated: d(2026, 10, 28) },
			{ sku: 'SKU-003', productName: 'Cable Pack', category: 'Accessories', warehouse: 'East', quantity: 300, reorderLevel: 100, unitCost: 1.2, unitPrice: 3.5, supplier: 'Sample Supplier B', lastUpdated: d(2026, 10, 25) },
			{ sku: 'SKU-004', productName: 'Power Unit', category: 'Electronics', warehouse: 'East', quantity: 18, reorderLevel: 20, unitCost: 22, unitPrice: 39.99, supplier: 'Sample Supplier C', lastUpdated: d(2026, 10, 20) },
			{ sku: 'SKU-005', productName: 'Mounting Kit', category: 'Accessories', warehouse: 'Main', quantity: 75, reorderLevel: 25, unitCost: 3.1, unitPrice: 8, supplier: 'Sample Supplier B', lastUpdated: d(2026, 10, 30) }
		]
	},
	payroll: {
		order: ['employeeId', 'employeeName', 'department', 'jobTitle', 'payPeriod', 'regularHours', 'overtimeHours', 'hourlyRate', 'grossPay', 'taxDeduction', 'netPay'],
		rows: [
			{ employeeId: 'E-101', employeeName: 'Sample Employee A', department: 'Sales', jobTitle: 'Account Manager', payPeriod: 'October 2026', regularHours: 160, overtimeHours: 8, hourlyRate: 30, grossPay: 5160, taxDeduction: 1032 },
			{ employeeId: 'E-102', employeeName: 'Sample Employee B', department: 'Sales', jobTitle: 'Sales Associate', payPeriod: 'October 2026', regularHours: 160, overtimeHours: 0, hourlyRate: 25, grossPay: 4000, taxDeduction: 800 },
			{ employeeId: 'E-103', employeeName: 'Sample Employee C', department: 'Engineering', jobTitle: 'Developer', payPeriod: 'October 2026', regularHours: 152, overtimeHours: 4, hourlyRate: 40, grossPay: 6320, taxDeduction: 1580 },
			{ employeeId: 'E-104', employeeName: 'Sample Employee D', department: 'Operations', jobTitle: 'Coordinator', payPeriod: 'October 2026', regularHours: 160, overtimeHours: 12, hourlyRate: 22, grossPay: 3916, taxDeduction: 700 },
			{ employeeId: 'E-105', employeeName: 'Sample Employee E', department: 'Finance', jobTitle: 'Analyst', payPeriod: 'October 2026', regularHours: 160, overtimeHours: 0, hourlyRate: 35, grossPay: 5600, taxDeduction: 1400 }
		],
		formulas: {
			netPay: {
				formula: (ref) => ref('grossPay') + '-' + ref('taxDeduction'),
				value: (r) => n(r.grossPay) - n(r.taxDeduction),
				explain: 'Calculated: Gross Pay minus Tax Deduction. You can type your own figures over it.'
			}
		}
	},
	'project-status': {
		order: ['projectId', 'projectName', 'manager', 'task', 'startDate', 'dueDate', 'completionDate', 'status', 'budget', 'actualCost', 'percentComplete'],
		rows: [
			{ projectId: 'P-01', projectName: 'Website Redesign', manager: 'Sample Manager A', task: 'Design mockups', startDate: d(2026, 8, 1), dueDate: d(2026, 8, 31), completionDate: d(2026, 8, 28), status: 'Complete', budget: 8000, actualCost: 7600, percentComplete: 1 },
			{ projectId: 'P-01', projectName: 'Website Redesign', manager: 'Sample Manager A', task: 'Build pages', startDate: d(2026, 9, 1), dueDate: d(2026, 10, 15), completionDate: null, status: 'In Progress', budget: 15000, actualCost: 9800, percentComplete: 0.6 },
			{ projectId: 'P-02', projectName: 'Mobile App', manager: 'Sample Manager B', task: 'Requirements', startDate: d(2026, 9, 10), dueDate: d(2026, 10, 10), completionDate: d(2026, 10, 12), status: 'Complete', budget: 5000, actualCost: 5400, percentComplete: 1 },
			{ projectId: 'P-02', projectName: 'Mobile App', manager: 'Sample Manager B', task: 'Prototype', startDate: d(2026, 10, 11), dueDate: d(2026, 12, 15), completionDate: null, status: 'In Progress', budget: 12000, actualCost: 3000, percentComplete: 0.25 },
			{ projectId: 'P-03', projectName: 'Data Migration', manager: 'Sample Manager A', task: 'Migration plan', startDate: d(2026, 12, 1), dueDate: d(2027, 1, 15), completionDate: null, status: 'Not Started', budget: 6000, actualCost: 0, percentComplete: 0 }
		],
		percent: ['percentComplete']
	},
	'business-kpi': {
		order: ['kpiId', 'metric', 'department', 'period', 'actual', 'target', 'unit', 'performance', 'status'],
		rows: [
			{ kpiId: 'K-01', metric: 'Monthly Revenue', department: 'Sales', period: 'October 2026', actual: 118000, target: 120000, unit: 'USD', status: 'On track' },
			{ kpiId: 'K-02', metric: 'Customer Satisfaction', department: 'Support', period: 'October 2026', actual: 4.4, target: 4.5, unit: 'score', status: 'On track' },
			{ kpiId: 'K-03', metric: 'New Customers', department: 'Marketing', period: 'October 2026', actual: 85, target: 100, unit: 'customers', status: 'At risk' },
			{ kpiId: 'K-04', metric: 'Orders Shipped On Time', department: 'Operations', period: 'October 2026', actual: 940, target: 1000, unit: 'orders', status: 'At risk' },
			{ kpiId: 'K-05', metric: 'Training Hours', department: 'People', period: 'October 2026', actual: 310, target: 300, unit: 'hours', status: 'On track' }
		],
		formulas: {
			performance: {
				formula: (ref) => ref('actual') + '/' + ref('target'),
				value: (r) => n(r.actual) / n(r.target),
				explain: 'Calculated: Actual divided by Target. For a measure where lower is better, use Target divided by Actual instead.'
			}
		},
		percent: ['performance']
	},
	'accounts-receivable': {
		order: ['invoice', 'customerId', 'customer', 'invoiceDate', 'dueDate', 'total', 'paid', 'balance', 'payDate', 'status'],
		rows: [
			{ invoice: 'INV-1001', customerId: 'C-001', customer: 'Sample Customer A', invoiceDate: d(2026, 9, 1), dueDate: d(2026, 10, 1), total: 1200, paid: 1200, payDate: d(2026, 9, 20), status: 'Paid' },
			{ invoice: 'INV-1002', customerId: 'C-002', customer: 'Sample Customer B', invoiceDate: d(2026, 9, 10), dueDate: d(2026, 10, 10), total: 800, paid: 300, payDate: d(2026, 10, 2), status: 'Part paid' },
			{ invoice: 'INV-1003', customerId: 'C-001', customer: 'Sample Customer A', invoiceDate: d(2026, 10, 5), dueDate: d(2026, 11, 4), total: 1500, paid: 0, payDate: null, status: 'Open' },
			{ invoice: 'INV-1004', customerId: 'C-003', customer: 'Sample Customer C', invoiceDate: d(2026, 8, 15), dueDate: d(2026, 9, 14), total: 600, paid: 0, payDate: null, status: 'Overdue' },
			{ invoice: 'INV-1005', customerId: 'C-002', customer: 'Sample Customer B', invoiceDate: d(2026, 10, 20), dueDate: d(2026, 11, 19), total: 950, paid: 950, payDate: d(2026, 11, 8), status: 'Paid' }
		],
		formulas: { balance: balanceFormula }
	},
	'accounts-payable': {
		order: ['invoice', 'vendorId', 'vendor', 'invoiceDate', 'dueDate', 'total', 'paid', 'balance', 'payDate', 'status'],
		rows: [
			{ invoice: 'BILL-2001', vendorId: 'V-001', vendor: 'Sample Vendor A', invoiceDate: d(2026, 9, 3), dueDate: d(2026, 10, 3), total: 2400, paid: 2400, payDate: d(2026, 9, 28), status: 'Paid' },
			{ invoice: 'BILL-2002', vendorId: 'V-002', vendor: 'Sample Vendor B', invoiceDate: d(2026, 9, 12), dueDate: d(2026, 10, 12), total: 1800, paid: 600, payDate: d(2026, 10, 5), status: 'Part paid' },
			{ invoice: 'BILL-2003', vendorId: 'V-001', vendor: 'Sample Vendor A', invoiceDate: d(2026, 10, 8), dueDate: d(2026, 11, 7), total: 3100, paid: 0, payDate: null, status: 'Open' },
			{ invoice: 'BILL-2004', vendorId: 'V-003', vendor: 'Sample Vendor C', invoiceDate: d(2026, 8, 20), dueDate: d(2026, 9, 19), total: 750, paid: 0, payDate: null, status: 'Overdue' },
			{ invoice: 'BILL-2005', vendorId: 'V-002', vendor: 'Sample Vendor B', invoiceDate: d(2026, 10, 22), dueDate: d(2026, 11, 21), total: 1250, paid: 1250, payDate: d(2026, 11, 10), status: 'Paid' }
		],
		formulas: { balance: balanceFormula }
	},
	production: {
		order: ['productionId', 'date', 'product', 'machine', 'shift', 'planned', 'produced', 'defective', 'good', 'downtime'],
		rows: [
			{ productionId: 'B-1001', date: d(2026, 10, 1), product: 'Widget A', machine: 'Line 1', shift: 'Day', planned: 1000, produced: 980, defective: 25, downtime: 1.5 },
			{ productionId: 'B-1002', date: d(2026, 10, 1), product: 'Widget B', machine: 'Line 2', shift: 'Day', planned: 800, produced: 810, defective: 12, downtime: 0.5 },
			{ productionId: 'B-1003', date: d(2026, 10, 2), product: 'Widget A', machine: 'Line 1', shift: 'Night', planned: 1000, produced: 900, defective: 40, downtime: 3 },
			{ productionId: 'B-1004', date: d(2026, 10, 2), product: 'Widget C', machine: 'Line 3', shift: 'Day', planned: 600, produced: 590, defective: 8, downtime: 0 },
			{ productionId: 'B-1005', date: d(2026, 10, 3), product: 'Widget B', machine: 'Line 2', shift: 'Night', planned: 800, produced: 760, defective: 20, downtime: 2 }
		],
		formulas: {
			good: {
				formula: (ref) => ref('produced') + '-' + ref('defective'),
				value: (r) => n(r.produced) - n(r.defective),
				explain: 'Calculated: Units Produced minus Defective Units. You can type your own figures over it.'
			}
		}
	},
	customer: {
		order: ['customerId', 'customerName', 'type', 'region', 'joinDate', 'orderId', 'orderDate', 'product', 'quantity', 'amount', 'status'],
		rows: [
			{ customerId: 'C-001', customerName: 'Sample Customer A', type: 'Enterprise', region: 'North', joinDate: d(2025, 3, 14), orderId: 'O-5001', orderDate: d(2026, 9, 2), product: 'Plan Pro', quantity: 5, amount: 2500, status: 'Active' },
			{ customerId: 'C-002', customerName: 'Sample Customer B', type: 'Small business', region: 'South', joinDate: d(2025, 11, 2), orderId: 'O-5002', orderDate: d(2026, 9, 18), product: 'Plan Basic', quantity: 2, amount: 400, status: 'Active' },
			{ customerId: 'C-001', customerName: 'Sample Customer A', type: 'Enterprise', region: 'North', joinDate: d(2025, 3, 14), orderId: 'O-5003', orderDate: d(2026, 10, 6), product: 'Plan Pro', quantity: 3, amount: 1500, status: 'Active' },
			{ customerId: 'C-003', customerName: 'Sample Customer C', type: 'Small business', region: 'West', joinDate: d(2026, 2, 20), orderId: 'O-5004', orderDate: d(2026, 10, 15), product: 'Plan Basic', quantity: 1, amount: 200, status: 'New' },
			{ customerId: 'C-004', customerName: 'Sample Customer D', type: 'Enterprise', region: 'East', joinDate: d(2024, 7, 9), orderId: 'O-5005', orderDate: d(2026, 5, 30), product: 'Plan Pro', quantity: 4, amount: 2000, status: 'Inactive' }
		]
	}
};