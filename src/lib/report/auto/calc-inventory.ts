/**
* src/lib/report/auto/calc-inventory.ts - deterministic figures for the
* Inventory Report. Pure: rows in, numbers out.
*
* Definitions (stated in the report):
*   Stock value (cost)  = Stock Quantity x Unit Cost, summed over the valid rows.
*   Stock value (price) = Stock Quantity x Unit Price (only when Unit Price is mapped
*   and present on every row; otherwise it is unavailable, not partial).
*   Potential margin    = value at price - value at cost, same condition.
*   Low stock           = Stock Quantity at or below Reorder Level (needs that column).
*   Out of stock        = Stock Quantity of zero.
*   Negative quantity   = an inventory error, listed separately (never netted away).
*/

import type { Mapping, QualityResult } from './data-quality.js';
import { figure, unavailable, roundMoney, type Figure } from './figures.js';
import { formatMoney, formatPercent, formatCount, monthKey } from './format.js';
import { byValueDesc, dateRange, groupRows, labelOf, mapped, numOf, plural, rowList } from './calc-common.js';
import { totalsObservations } from './totals-notes.js';

export interface InventoryGroup {
	name: string;
	items: number;
	units: number;
	valueAtCost: number;
	valueAtPrice: number | null;
	lowStock: number | null;
	share: number | null;
}

export interface StockItem {
	rowNumber: number;
	sku: string;
	name: string;
	warehouse: string;
	quantity: number;
	reorderLevel: number | null;
	/** units short of the reorder level (reorder level minus quantity), >= 0. */
	shortBy: number;
	valueAtCost: number;
}

export interface InventoryResult {
	rowsUsed: number;
	skus: Figure;
	units: Figure;
	valueAtCost: Figure;
	valueAtPrice: Figure;
	potentialMargin: Figure;
	marginRate: Figure;
	lowStockCount: Figure;
	outOfStockCount: Figure;
	negativeCount: number;
	duplicateSkus: Array<{ sku: string; rows: number[] }>;
	belowCost: StockItem[];
	figureNotes: string[];
	byWarehouse: InventoryGroup[];
	byCategory: InventoryGroup[];
	bySupplier: InventoryGroup[];
	lowStock: StockItem[];
	outOfStock: StockItem[];
	negative: StockItem[];
	topValue: StockItem[];
	oldestUpdate: number | null;
	newestUpdate: number | null;
	summary: string[];
	observations: string[];
}

interface P extends StockItem {
	unitCost: number;
	unitPrice: number | null;
	category: string;
	supplier: string;
}

const TOP_N = 10;
const LIST_CAP = 25;

function groupOfInv(name: string, items: P[], priceComplete: boolean, hasReorder: boolean, total: number): InventoryGroup {
	const valueAtCost = roundMoney(items.reduce((s, p) => s + p.valueAtCost, 0));
	return {
		name,
		items: items.length,
		units: items.reduce((s, p) => s + p.quantity, 0),
		valueAtCost,
		valueAtPrice: priceComplete ? roundMoney(items.reduce((s, p) => s + p.quantity * (p.unitPrice as number), 0)) : null,
		lowStock: hasReorder ? items.filter((p) => p.reorderLevel !== null && p.quantity <= p.reorderLevel).length : null,
		share: total > 0 ? valueAtCost / total : null
	};
}

export function calculateInventory(quality: QualityResult, mapping: Mapping, options: { currency?: string } = {}): InventoryResult {
	const cur = options.currency ?? 'USD';
	const money = (n: number | null) => formatMoney(n, cur);
	const usable = mapped(mapping, 'quantity') && mapped(mapping, 'unitCost') && mapped(mapping, 'sku');
	const hasReorder = mapped(mapping, 'reorderLevel');
	const hasPrice = mapped(mapping, 'unitPrice');
	const figureNotes: string[] = [];

	const rows: P[] = (usable ? quality.valid : []).map((v) => {
		const quantity = numOf(v.values.quantity) as number;
		const unitCost = numOf(v.values.unitCost) as number;
		const reorderLevel = hasReorder ? numOf(v.values.reorderLevel) : null;
		return {
			rowNumber: v.rowNumber,
			sku: labelOf(v, 'sku', 'SKU'),
			name: mapped(mapping, 'productName') ? labelOf(v, 'productName', 'product name') : labelOf(v, 'sku', 'SKU'),
			warehouse: mapped(mapping, 'warehouse') ? labelOf(v, 'warehouse', 'warehouse') : '',
			category: mapped(mapping, 'category') ? labelOf(v, 'category', 'category') : '',
			supplier: mapped(mapping, 'supplier') ? labelOf(v, 'supplier', 'supplier') : '',
			quantity,
			unitCost,
			unitPrice: hasPrice ? numOf(v.values.unitPrice) : null,
			reorderLevel,
			shortBy: reorderLevel !== null && quantity <= reorderLevel ? reorderLevel - quantity : 0,
			valueAtCost: roundMoney(quantity * unitCost)
		};
	});
	const n = rows.length;
	const none = unavailable(usable ? 'No usable rows' : 'No SKU, Stock Quantity or Unit Cost column was found');

	const priceRows = rows.filter((p) => p.unitPrice !== null);
	const priceComplete = hasPrice && n > 0 && priceRows.length === n;
	if (hasPrice && n > 0 && !priceComplete) {
		figureNotes.push('Unit Price is blank on ' + plural(n - priceRows.length, 'row') + ', so the value at price and the margin are not available for the whole sheet (rows ' + rowList(rows.filter((p) => p.unitPrice === null).map((p) => p.rowNumber)) + ').');
	}

	const totalCost = roundMoney(rows.reduce((s, p) => s + p.valueAtCost, 0));
	const valueAtCost: Figure = n === 0 ? none : figure(totalCost);
	const valueAtPrice: Figure = !hasPrice ? unavailable('No Unit Price column') : n === 0 ? none : !priceComplete ? unavailable('Unit Price is blank on some rows') : figure(roundMoney(rows.reduce((s, p) => s + p.quantity * (p.unitPrice as number), 0)));
	const potentialMargin: Figure = valueAtPrice.value === null ? unavailable(valueAtPrice.reason ?? 'Value at price is not available') : figure(roundMoney(valueAtPrice.value - totalCost));
	const marginRate: Figure = potentialMargin.value === null ? unavailable(potentialMargin.reason ?? '') : valueAtPrice.value !== null && valueAtPrice.value > 0 ? figure(potentialMargin.value / valueAtPrice.value) : unavailable('Value at price is zero');

	const negative = rows.filter((p) => p.quantity < 0);
	const outOfStock = rows.filter((p) => p.quantity === 0);
	const lowStock = rows.filter((p) => p.reorderLevel !== null && p.quantity >= 0 && p.quantity <= p.reorderLevel && p.quantity !== 0);
	const reorderBlank = hasReorder ? rows.filter((p) => p.reorderLevel === null).length : 0;
	if (reorderBlank > 0) figureNotes.push('Reorder Level is blank on ' + plural(reorderBlank, 'row') + '; those items are not checked for low stock.');
	const lowStockCount: Figure = !hasReorder ? unavailable('No Reorder Level column') : n === 0 ? none : figure(lowStock.length);
	const outOfStockCount: Figure = n === 0 ? none : figure(outOfStock.length);

	const bySku = groupRows(rows, (p) => p.sku.toLowerCase());
	const duplicateSkus = [...bySku].filter(([, l]) => l.length > 1).map(([, l]) => ({ sku: l[0].sku, rows: l.map((p) => p.rowNumber) }));
	const belowCost = priceComplete ? rows.filter((p) => (p.unitPrice as number) < p.unitCost) : [];

	const grp = (key: (p: P) => string, enabled: boolean) => (enabled ? byValueDesc([...groupRows(rows, key)].map(([name, l]) => groupOfInv(name, l, priceComplete, hasReorder, totalCost)), (g) => g.valueAtCost) : []);
	const byWarehouse = grp((p) => p.warehouse, mapped(mapping, 'warehouse'));
	const byCategory = grp((p) => p.category, mapped(mapping, 'category'));
	const bySupplier = grp((p) => p.supplier, mapped(mapping, 'supplier'));

	const stamps = mapped(mapping, 'lastUpdated') ? quality.valid.map((v) => numOf(v.values.lastUpdated)) : [];
	const range = dateRange(stamps);
	const byShort = (a: StockItem, b: StockItem) => b.shortBy - a.shortBy || a.sku.localeCompare(b.sku);
	const strip = (p: P): StockItem => ({ rowNumber: p.rowNumber, sku: p.sku, name: p.name, warehouse: p.warehouse, quantity: p.quantity, reorderLevel: p.reorderLevel, shortBy: p.shortBy, valueAtCost: p.valueAtCost });

	const units = n === 0 ? none : figure(rows.reduce((s, p) => s + p.quantity, 0));
	const summary: string[] = [];
	if (n > 0) {
		let line = plural(n, 'item') + ' are listed, holding ' + formatCount(units.value) + ' units worth ' + money(totalCost) + ' at cost';
		line += valueAtPrice.value !== null ? ' and ' + money(valueAtPrice.value) + ' at selling price (a potential margin of ' + money(potentialMargin.value) + ', ' + formatPercent(marginRate.value) + ').' : '. The value at selling price is not available: ' + (valueAtPrice.reason ?? '') + '.';
		summary.push(line);
		if (hasReorder) summary.push(lowStock.length === 0 && outOfStock.length === 0 ? 'No item is at or below its reorder level.' : plural(lowStock.length, 'item') + ' ' + (lowStock.length === 1 ? 'is' : 'are') + ' at or below the reorder level and ' + plural(outOfStock.length, 'item') + ' ' + (outOfStock.length === 1 ? 'is' : 'are') + ' out of stock.');
	}
	if (quality.excluded.length > 0) summary.push(plural(quality.excluded.length, 'row') + ' could not be used and are left out of every figure. See the data quality section.');

	const observations: string[] = [];
	if (byWarehouse.length >= 2) observations.push('The warehouse holding the most stock value is ' + byWarehouse[0].name + ' (' + money(byWarehouse[0].valueAtCost) + (byWarehouse[0].share !== null ? ', ' + formatPercent(byWarehouse[0].share) + ' of the total' : '') + ').');
	if (byCategory.length >= 2) observations.push('The category with the most stock value is ' + byCategory[0].name + ' (' + money(byCategory[0].valueAtCost) + ').');
	const top = [...rows].sort((a, b) => b.valueAtCost - a.valueAtCost || a.sku.localeCompare(b.sku))[0];
	if (top && totalCost > 0) observations.push('The single most valuable item is ' + top.name + ' (' + money(top.valueAtCost) + ', ' + formatPercent(top.valueAtCost / totalCost) + ' of the total).');
	if (hasReorder && lowStock.length + outOfStock.length === 0 && n > 0) observations.push('Every item with a reorder level is above it, so the low-stock list is empty.');
	if (negative.length > 0) observations.push(plural(negative.length, 'item') + ' show a negative stock quantity, which is an inventory error (rows ' + rowList(negative.map((p) => p.rowNumber)) + '). They are listed below and not netted against other stock.');
	if (duplicateSkus.length > 0) observations.push(plural(duplicateSkus.length, 'SKU') + ' appear on more than one row (for example ' + duplicateSkus[0].sku + ', rows ' + rowList(duplicateSkus[0].rows) + '); a SKU held in several warehouses is normal, an accidental repeat is not.');
	if (belowCost.length > 0) observations.push(plural(belowCost.length, 'item') + ' have a selling price below cost (rows ' + rowList(belowCost.map((p) => p.rowNumber)) + ').');
	observations.push(...totalsObservations(quality, (x) => money(x)));
	const stale = range.start;
	if (stale !== null) observations.push('Stock records were last updated between ' + new Date(range.start as number).toISOString().slice(0, 10) + ' and ' + new Date(range.end as number).toISOString().slice(0, 10) + '.');

	return {
		rowsUsed: n,
		skus: n === 0 ? none : figure(n),
		units,
		valueAtCost,
		valueAtPrice,
		potentialMargin,
		marginRate,
		lowStockCount,
		outOfStockCount,
		negativeCount: negative.length,
		duplicateSkus,
		belowCost: belowCost.slice(0, LIST_CAP).map(strip),
		figureNotes,
		byWarehouse,
		byCategory,
		bySupplier,
		lowStock: lowStock.sort(byShort).slice(0, LIST_CAP).map(strip),
		outOfStock: outOfStock.slice(0, LIST_CAP).map(strip),
		negative: negative.slice(0, LIST_CAP).map(strip),
		topValue: [...rows].sort((a, b) => b.valueAtCost - a.valueAtCost || a.sku.localeCompare(b.sku)).slice(0, TOP_N).map(strip),
		oldestUpdate: range.start,
		newestUpdate: range.end,
		summary,
		observations
	};
}
