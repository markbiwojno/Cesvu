/**
* src/lib/report/auto/layout-inventory.ts - the Inventory Report page layout.
* Leads with stock value and the items that need attention (low, out of stock,
* negative); then warehouses, categories, suppliers and the most valuable items.
*/

import { formatMoney, formatPercent, formatFigureMoney, formatCount, formatDate } from './format.js';
import type { InventoryResult, StockItem } from './calc-inventory.js';
import { heading, paragraph, COLORS, SIZES } from './brand.js';
import { table, barChart } from './blocks.js';
import type { LayoutInput } from './layout-financial.js';
import type { DrawResult, Fonts } from './report-module.js';
import { openReport, closeReport, summarySection, observationsSection, qualitySection, emptyNote } from './layout-kit.js';

export async function drawInventoryReport(fonts: Fonts, input: LayoutInput, r: InventoryResult): Promise<DrawResult> {
	const cur = input.settings.currency;
	const money = (n: number | null) => formatMoney(n, cur);
	const { brand, c: c0 } = await openReport(
		fonts,
		input,
		[
			{ label: 'Stock value (cost)', value: formatFigureMoney(r.valueAtCost, cur), sub: r.valueAtCost.reason ?? formatCount(r.rowsUsed) + ' item(s)' },
			{ label: 'Stock value (price)', value: formatFigureMoney(r.valueAtPrice, cur), sub: r.valueAtPrice.reason ?? 'Potential margin ' + money(r.potentialMargin.value) },
			{ label: 'Units in stock', value: formatCount(r.units.value), sub: r.units.reason ?? undefined },
			{ label: 'Low or out of stock', value: r.lowStockCount.value === null ? 'n/a' : formatCount(r.lowStockCount.value + (r.outOfStockCount.value ?? 0)), sub: r.lowStockCount.reason ?? (formatCount(r.lowStockCount.value) + ' low, ' + formatCount(r.outOfStockCount.value) + ' out'), tone: (r.lowStockCount.value ?? 0) + (r.outOfStockCount.value ?? 0) > 0 ? 'warn' : 'normal' }
		],
		'Stock value is quantity times unit cost (or unit price), summed over the valid rows. Low stock means a quantity at or below the Reorder Level.',
		r.figureNotes
	);
	let c = c0;
	c = summarySection(brand, c, input, r.summary);

	if (input.settings.sections.charts) {
		if (r.byWarehouse.length > 0 || r.byCategory.length > 0) c = heading(brand, c, 'Charts', 150);
		if (r.byWarehouse.length > 0) c = barChart(brand, c, 'Stock value (cost) by warehouse', r.byWarehouse.map((g) => ({ label: g.name, value: g.valueAtCost, display: money(g.valueAtCost) })));
		if (r.byCategory.length > 0) c = barChart(brand, c, 'Stock value (cost) by category', r.byCategory.map((g) => ({ label: g.name, value: g.valueAtCost, display: money(g.valueAtCost) })));
	}

	const itemTable = (list: StockItem[], extra: 'short' | 'value') =>
		table(brand, c, [{ header: 'SKU', weight: 2 }, { header: 'Product', weight: 4 }, { header: 'Warehouse', weight: 2.5 }, { header: 'Quantity', weight: 1.5, align: 'right' }, { header: extra === 'short' ? 'Reorder level' : 'Value at cost', weight: 2, align: 'right' }, ...(extra === 'short' ? [{ header: 'Short by', weight: 1.4, align: 'right' as const }] : [])], list.map((p) => ({ cells: [p.sku, p.name, p.warehouse, formatCount(p.quantity), extra === 'short' ? formatCount(p.reorderLevel) : money(p.valueAtCost), ...(extra === 'short' ? [formatCount(p.shortBy)] : [])] })));

	if (input.settings.sections.tables) {
		// Items that need attention come first, and an empty list is stated.
		if (r.lowStockCount.value === null) c = paragraph(brand, c, 'Low stock cannot be checked: ' + (r.lowStockCount.reason ?? '') + '.', { size: SIZES.small, color: COLORS.warn });
		else if (r.lowStock.length === 0) c = emptyNote(brand, c, 'Items at or below reorder level', 'No item is at or below its reorder level.');
		else {
			c = heading(brand, c, 'Items at or below reorder level');
			c = itemTable(r.lowStock, 'short');
		}
		if (r.outOfStock.length > 0) {
			c = heading(brand, c, 'Items out of stock');
			c = itemTable(r.outOfStock, 'short');
		}
		if (r.negative.length > 0) {
			c = heading(brand, c, 'Items with a negative quantity (inventory error)');
			c = itemTable(r.negative, 'value');
		}
		if (r.belowCost.length > 0) {
			c = heading(brand, c, 'Items priced below cost');
			c = itemTable(r.belowCost, 'value');
		}
		if (r.byWarehouse.length > 0) {
			c = heading(brand, c, 'By warehouse');
			c = table(brand, c, [{ header: 'Warehouse', weight: 3 }, { header: 'Items', weight: 1, align: 'right' }, { header: 'Units', weight: 1.4, align: 'right' }, { header: 'Value (cost)', weight: 2, align: 'right' }, { header: 'Value (price)', weight: 2, align: 'right' }, { header: 'Low stock', weight: 1.3, align: 'right' }, { header: 'Share', weight: 1.1, align: 'right' }], r.byWarehouse.map((g) => ({ cells: [g.name, formatCount(g.items), formatCount(g.units), money(g.valueAtCost), money(g.valueAtPrice), formatCount(g.lowStock), formatPercent(g.share)] })));
		}
		for (const [title, list] of [['By category', r.byCategory], ['By supplier', r.bySupplier]] as const) {
			if (list.length === 0) continue;
			c = heading(brand, c, title);
			c = table(brand, c, [{ header: title.slice(3).replace(/^./, (x) => x.toUpperCase()), weight: 4 }, { header: 'Items', weight: 1, align: 'right' }, { header: 'Units', weight: 1.4, align: 'right' }, { header: 'Value (cost)', weight: 2, align: 'right' }, { header: 'Share', weight: 1.1, align: 'right' }], list.map((g) => ({ cells: [g.name, formatCount(g.items), formatCount(g.units), money(g.valueAtCost), formatPercent(g.share)] })));
		}
		if (r.topValue.length > 0) {
			c = heading(brand, c, 'Most valuable items');
			c = itemTable(r.topValue, 'value');
		}
		if (r.newestUpdate !== null) c = paragraph(brand, c, 'Records were last updated between ' + formatDate(r.oldestUpdate) + ' and ' + formatDate(r.newestUpdate) + '.', { size: SIZES.small, color: COLORS.muted });
	}

	c = observationsSection(brand, c, input, r.observations);
	const disc: string[] = [];
	if (r.duplicateSkus.length > 0) disc.push(r.duplicateSkus.length + ' SKU(s) appear on more than one row.');
	if (r.negativeCount > 0) disc.push(r.negativeCount + ' item(s) have a negative stock quantity.');
	c = qualitySection(brand, c, input, disc);
	return closeReport(brand, input);
}
