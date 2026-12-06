/**
* src/lib/report/auto/blocks.ts - drawing blocks shared by every specialised
* layout: a key-figure strip, a table that wraps text and repeats its header on
* a new page, and horizontal / vertical bar charts. Each block checks that it
* fits and starts a new page when it does not. Text is wrapped or truncated,
* never allowed to run off the page.
*/

import { rgb } from 'pdf-lib';
import { wrapText, truncateToWidth } from '../pdf-layout.js';
import { COLORS, MARGIN, SIZES, hasRoom, newPage, text, heading, type Brand, type Cursor } from './brand.js';

export interface KeyFigure {
	label: string;
	value: string;
	/** Small line under the value (a note or a reason). */
	sub?: string;
	tone?: 'normal' | 'bad' | 'warn';
}

/** A row of up to `perRow` key figures in boxes. Always drawn (locked content when it holds headline figures). */
export function keyFigures(brand: Brand, c: Cursor, figs: KeyFigure[], perRow = 4): Cursor {
	let cur = c;
	const gap = 8;
	const w = (brand.contentWidth - gap * (perRow - 1)) / perRow;
	const boxH = 54;
	for (let i = 0; i < figs.length; i += perRow) {
		if (!hasRoom(brand, cur, boxH + 6)) cur = newPage(brand);
		const row = figs.slice(i, i + perRow);
		row.forEach((f, k) => {
			const x = MARGIN + k * (w + gap);
			cur.page.drawRectangle({ x, y: cur.y - boxH, width: w, height: boxH, color: COLORS.band, borderColor: COLORS.faint, borderWidth: 0.6 });
			cur.page.drawRectangle({ x, y: cur.y - boxH, width: 3, height: boxH, color: f.tone === 'bad' ? COLORS.bad : f.tone === 'warn' ? COLORS.warn : COLORS.brand });
			cur.page.drawText(truncateToWidth(brand.s(f.label), brand.regular, SIZES.small, w - 14), { x: x + 9, y: cur.y - 14, size: SIZES.small, font: brand.regular, color: COLORS.muted });
			const valueSize = brand.bold.widthOfTextAtSize(brand.s(f.value), 15) > w - 14 ? 11 : 15;
			cur.page.drawText(truncateToWidth(brand.s(f.value), brand.bold, valueSize, w - 14), { x: x + 9, y: cur.y - 32, size: valueSize, font: brand.bold, color: f.tone === 'bad' ? COLORS.bad : COLORS.ink });
			if (f.sub) cur.page.drawText(truncateToWidth(brand.s(f.sub), brand.regular, SIZES.tiny, w - 14), { x: x + 9, y: cur.y - 46, size: SIZES.tiny, font: brand.regular, color: COLORS.muted });
		});
		cur.y -= boxH + 8;
	}
	return cur;
}

export interface TableColumn {
	header: string;
	/** Relative width (default 1). */
	weight?: number;
	align?: 'left' | 'right';
}

export interface TableRowSpec {
	cells: string[];
	bold?: boolean;
	/** Highlight (e.g. a total row). */
	shade?: boolean;
	color?: 'bad' | 'warn';
}

const CELL_PAD = 4;

/** A table with wrapped cells and a repeating header. Returns the cursor below it. */
export function table(brand: Brand, c: Cursor, columns: TableColumn[], rows: TableRowSpec[], opts: { maxCellLines?: number } = {}): Cursor {
	const maxLines = opts.maxCellLines ?? 6;
	const totalWeight = columns.reduce((a, col) => a + (col.weight ?? 1), 0);
	const widths = columns.map((col) => ((col.weight ?? 1) / totalWeight) * brand.contentWidth);
	const size = SIZES.body - 0.5;
	const lineH = size + 3;
	let cur = c;

	const drawHeader = () => {
		const h = lineH + 8;
		cur.page.drawRectangle({ x: MARGIN, y: cur.y - h, width: brand.contentWidth, height: h, color: COLORS.brandLight });
		let x = MARGIN;
		columns.forEach((col, i) => {
			const label = truncateToWidth(brand.s(col.header), brand.bold, size, widths[i] - CELL_PAD * 2);
			const tw = brand.bold.widthOfTextAtSize(label, size);
			cur.page.drawText(label, { x: col.align === 'right' ? x + widths[i] - CELL_PAD - tw : x + CELL_PAD, y: cur.y - lineH - 1, size, font: brand.bold, color: COLORS.brandDark });
			x += widths[i];
		});
		cur.y -= h;
	};

	// Lay every row out first, so a page break never leaves a single row (often the Total row) alone on a page.
	const prepared = rows.map((row) => {
		const font = row.bold ? brand.bold : brand.regular;
		const wrapped = row.cells.map((cell, i) => {
			const lines = wrapText(brand.s(cell), font, size, widths[i] - CELL_PAD * 2);
			if (lines.length <= maxLines) return lines;
			const kept = lines.slice(0, maxLines);
			kept[maxLines - 1] = truncateToWidth(kept[maxLines - 1] + '...', font, size, widths[i] - CELL_PAD * 2);
			return kept;
		});
		return { row, font, wrapped, h: Math.max(...wrapped.map((l) => l.length)) * lineH + 6 };
	});

	if (!hasRoom(brand, cur, lineH * 3 + 12)) cur = newPage(brand);
	drawHeader();
	prepared.forEach((p, idx) => {
		// The last two rows travel together.
		const need = idx === prepared.length - 2 ? p.h + prepared[idx + 1].h : p.h;
		if (!hasRoom(brand, cur, need)) {
			cur = newPage(brand);
			drawHeader();
		}
		if (p.row.shade) cur.page.drawRectangle({ x: MARGIN, y: cur.y - p.h, width: brand.contentWidth, height: p.h, color: COLORS.band });
		let x = MARGIN;
		p.wrapped.forEach((lines, i) => {
			const align = columns[i].align ?? 'left';
			lines.forEach((line, k) => {
				const tw = p.font.widthOfTextAtSize(line, size);
				cur.page.drawText(line, { x: align === 'right' ? x + widths[i] - CELL_PAD - tw : x + CELL_PAD, y: cur.y - 3 - lineH * (k + 1) + 3, size, font: p.font, color: p.row.color === 'bad' ? COLORS.bad : p.row.color === 'warn' ? COLORS.warn : COLORS.ink });
			});
			x += widths[i];
		});
		cur.page.drawLine({ start: { x: MARGIN, y: cur.y - p.h }, end: { x: MARGIN + brand.contentWidth, y: cur.y - p.h }, thickness: 0.3, color: COLORS.faint });
		cur.y -= p.h;
	});
	cur.y -= 8;
	return cur;
}

export interface BarItem {
	label: string;
	value: number;
	/** Text shown at the end of the bar. */
	display: string;
	tone?: 'normal' | 'bad';
}

/** Horizontal bars, one per item, sized by absolute value. Handles negative values with a different colour. */
export function barChart(brand: Brand, c: Cursor, title: string, items: BarItem[], opts: { maxBars?: number } = {}): Cursor {
	const shown = items.slice(0, opts.maxBars ?? 12);
	if (shown.length === 0) return c;
	const rowH = 17;
	const labelW = Math.min(150, brand.contentWidth * 0.3);
	const valueW = 90;
	const need = SIZES.h2 + 10 + shown.length * rowH + 8;
	let cur = c;
	if (!hasRoom(brand, cur, need)) cur = newPage(brand);
	text(brand, cur, truncateToWidth(brand.s(title), brand.bold, SIZES.h2, brand.contentWidth), { size: SIZES.h2, bold: true });
	cur.y -= SIZES.h2 + 8;
	const plotX = MARGIN + labelW;
	const plotW = brand.contentWidth - labelW - valueW;
	const max = Math.max(...shown.map((i) => Math.abs(i.value)), 1e-9);
	for (const it of shown) {
		cur.page.drawText(truncateToWidth(brand.s(it.label), brand.regular, SIZES.small + 0.5, labelW - 8), { x: MARGIN, y: cur.y - 11, size: SIZES.small + 0.5, font: brand.regular, color: COLORS.ink });
		const w = Math.max(it.value === 0 ? 0 : 1.5, (Math.abs(it.value) / max) * plotW);
		// An explicit tone wins (a negative variance can be good news); with no tone, a negative value is drawn in the warning colour.
		const bad = it.tone === undefined ? it.value < 0 : it.tone === 'bad';
		if (w > 0) cur.page.drawRectangle({ x: plotX, y: cur.y - 13, width: w, height: 9, color: bad ? COLORS.bad : COLORS.brand });
		cur.page.drawText(truncateToWidth(brand.s(it.display), brand.regular, SIZES.small + 0.5, valueW + plotW - w - 4), { x: plotX + w + 5, y: cur.y - 11, size: SIZES.small + 0.5, font: brand.regular, color: COLORS.muted });
		cur.y -= rowH;
	}
	cur.y -= 8;
	return cur;
}

export interface ColumnPoint {
	label: string;
	/** One or more series values at this label. */
	values: number[];
}

export const SERIES_COLORS = [rgb(2 / 255, 132 / 255, 199 / 255), rgb(0.75, 0.45, 0.2), rgb(0.5, 0.5, 0.55)];

/** Grouped vertical bars with a zero line (e.g. revenue and costs per month). */
export function columnChart(brand: Brand, c: Cursor, title: string, points: ColumnPoint[], seriesNames: string[], formatTick: (n: number) => string): Cursor {
	if (points.length === 0) return c;
	const plotH = 110;
	const need = SIZES.h2 + 10 + plotH + 30;
	let cur = c;
	if (!hasRoom(brand, cur, need)) cur = newPage(brand);
	text(brand, cur, truncateToWidth(brand.s(title), brand.bold, SIZES.h2, brand.contentWidth), { size: SIZES.h2, bold: true });
	cur.y -= SIZES.h2 + 6;
	// legend
	let lx = MARGIN;
	seriesNames.forEach((name, i) => {
		cur.page.drawRectangle({ x: lx, y: cur.y - 8, width: 7, height: 7, color: SERIES_COLORS[i % SERIES_COLORS.length] });
		cur.page.drawText(brand.s(name), { x: lx + 10, y: cur.y - 8, size: SIZES.tiny, font: brand.regular, color: COLORS.muted });
		lx += 16 + brand.regular.widthOfTextAtSize(brand.s(name), SIZES.tiny) + 8;
	});
	cur.y -= 14;
	const axisW = 46;
	const plotX = MARGIN + axisW;
	const plotW = brand.contentWidth - axisW;
	const all = points.flatMap((p) => p.values);
	const maxV = Math.max(...all, 0);
	const minV = Math.min(...all, 0);
	const span = maxV - minV || 1;
	const top = cur.y;
	const yAt = (v: number) => top - ((maxV - v) / span) * plotH;
	const zeroY = yAt(0);
	for (const v of [maxV, minV]) {
		cur.page.drawText(truncateToWidth(brand.s(formatTick(v)), brand.regular, SIZES.tiny, axisW - 4), { x: MARGIN, y: yAt(v) - 3, size: SIZES.tiny, font: brand.regular, color: COLORS.muted });
	}
	cur.page.drawLine({ start: { x: plotX, y: zeroY }, end: { x: plotX + plotW, y: zeroY }, thickness: 0.5, color: COLORS.muted });
	const groupW = plotW / points.length;
	const barW = Math.min(18, (groupW * 0.8) / Math.max(1, points[0].values.length));
	points.forEach((p, i) => {
		const gx = plotX + i * groupW + (groupW - barW * p.values.length) / 2;
		p.values.forEach((v, k) => {
			const y = yAt(v);
			const h = Math.abs(zeroY - y);
			if (h > 0) cur.page.drawRectangle({ x: gx + k * barW, y: Math.min(y, zeroY), width: barW - 1, height: h, color: SERIES_COLORS[k % SERIES_COLORS.length] });
		});
		cur.page.drawText(truncateToWidth(brand.s(p.label), brand.regular, SIZES.tiny, groupW - 2), { x: plotX + i * groupW + 1, y: top - plotH - 11, size: SIZES.tiny, font: brand.regular, color: COLORS.muted });
	});
	cur.y = top - plotH - 22;
	return cur;
}

export { heading };