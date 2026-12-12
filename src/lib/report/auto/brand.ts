/**
* src/lib/report/auto/brand.ts - the shared branding and formatting engine for
* the Automated Report Generator. Every report type uses it for the same
* cover block, running footer, page numbers, colours, fonts and logo; each
* report type then lays out its own body (layout-financial.ts, layout-ledger.ts).
*
* Fonts: the same embedded Noto Sans the other reports use. Colours: the app's
* brand blue. Logo: the app's own logo drawn from vector paths, or a PNG/JPG the
* user uploads. All text goes through the font-coverage sanitiser so a character
* the font cannot draw becomes "?" (and is counted), never a crash.
*/

import { PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { buildCoverageSet, sanitizeForFont } from '../font-coverage.js';
import { wrapText, wrapTitle, truncateToWidth } from '../pdf-layout.js';
import { reportDisclaimer } from '../disclaimer.js';
import { drawCredit, creditWidth as creditLineWidth } from '../pdf-link.js';
import { LOGO_PATHS, LOGO_VIEWBOX } from './logo-paths.js';
import type { BrandLogo, Orientation, PageSize } from './settings.js';
export { sniffImageFormat } from './image-format.js';
export type { BrandLogo, Orientation, PageSize } from './settings.js';

export const PAGE_SIZES = {
	Letter: [612, 792] as [number, number],
	A4: [595.28, 841.89] as [number, number]
};


/** The app's brand blue (brand-600) and supporting tones. */
export const COLORS = {
	brand: rgb(2 / 255, 132 / 255, 199 / 255),
	brandDark: rgb(3 / 255, 105 / 255, 161 / 255),
	brandLight: rgb(224 / 255, 242 / 255, 254 / 255),
	ink: rgb(0.1, 0.1, 0.1),
	muted: rgb(0.4, 0.4, 0.4),
	faint: rgb(0.85, 0.85, 0.85),
	band: rgb(0.96, 0.97, 0.98),
	warn: rgb(0.7, 0.33, 0.05),
	warnBg: rgb(1, 0.96, 0.9),
	good: rgb(0.1, 0.5, 0.3),
	bad: rgb(0.7, 0.15, 0.15)
};

export const MARGIN = 40;
export const SIZES = { title: 20, h1: 13, h2: 10.5, body: 9, small: 7.5, tiny: 7 };
export const LINE = 12;

export interface ReportIdentity {
	/** e.g. "Accounts Receivable Report". Always printed (locked content). */
	title: string;
	fileName: string;
	sheetName: string;
	sha256Full: string;
	generatedAtDisplay: string;
	/** Reporting period text, e.g. "2026-10-02 to 2026-12-30" or "n/a". Always printed. */
	periodText: string;
	currency: string;
	/** Extra identification lines (e.g. the as-of date). Always printed. */
	extraLines?: string[];
}

export interface BrandOptions {
	pageSize: PageSize;
	orientation: Orientation;
	logo?: BrandLogo;
	/** Cesvu credit in the footer (default true). */
	branding?: boolean;
	/** Logo and "Automated Report" label at the top of the cover (default true). Independent of `branding`. */
	header?: boolean;
}

export interface Brand {
	doc: PDFDocument;
	regular: PDFFont;
	bold: PDFFont;
	pageWidth: number;
	pageHeight: number;
	contentWidth: number;
	/** Characters the font could not draw and replaced with "?". */
	replaced: () => number;
	/** Sanitise text for the font (counts replacements). */
	s: (text: string) => string;
	logoImage: PDFImage | null;
	/** False when the user switched the Cesvu footer credit off. */
	branding: boolean;
	/** False when the user switched the cover header (logo and label) off. */
	header: boolean;
	pages: PDFPage[];
}

export function pageDimensions(size: PageSize, orientation: Orientation): { w: number; h: number } {
	const [w, h] = PAGE_SIZES[size];
	return orientation === 'landscape' ? { w: h, h: w } : { w, h };
}

export async function createBrand(
	regularBytes: ArrayBuffer | Uint8Array,
	boldBytes: ArrayBuffer | Uint8Array,
	options: BrandOptions
): Promise<Brand> {
	const doc = await PDFDocument.create();
	doc.registerFontkit(fontkit);
	doc.setCreationDate(new Date('2024-01-01T00:00:00.000Z'));
	doc.setModificationDate(new Date('2024-01-01T00:00:00.000Z'));
	doc.setProducer('CESVU');
	const regular = await doc.embedFont(regularBytes, { subset: false, customName: 'NotoSans' });
	const bold = await doc.embedFont(boldBytes, { subset: false, customName: 'NotoSans-Bold' });
	const coverage = buildCoverageSet({ characterSet: regular.getCharacterSet() });
	let replacedCount = 0;
	const s = (text: string): string => {
		const r = sanitizeForFont(text, coverage);
		replacedCount += r.replacedCount;
		return r.text;
	};
	let logoImage: PDFImage | null = null;
	if (options.logo?.bytes && options.logo.format) {
		try {
			logoImage = options.logo.format === 'png' ? await doc.embedPng(options.logo.bytes) : await doc.embedJpg(options.logo.bytes);
		} catch {
			logoImage = null; // unreadable upload: fall back to the app logo
		}
	}
	const { w, h } = pageDimensions(options.pageSize, options.orientation);
	return { doc, regular, bold, pageWidth: w, pageHeight: h, contentWidth: w - MARGIN * 2, replaced: () => replacedCount, s, logoImage, branding: options.branding !== false, header: options.header !== false, pages: [] };
}

/** Draw the logo (uploaded image or the app logo) inside a box, keeping its shape. Returns the drawn width. */
export function drawLogo(brand: Brand, page: PDFPage, x: number, yTop: number, maxW: number, maxH: number): number {
	if (brand.logoImage) {
		const img = brand.logoImage;
		const scale = Math.min(maxW / img.width, maxH / img.height);
		const w = img.width * scale;
		const h = img.height * scale;
		page.drawImage(img, { x, y: yTop - h, width: w, height: h });
		return w;
	}
	const vb = LOGO_VIEWBOX;
	const scale = Math.min(maxW / vb.width, maxH / vb.height);
	const w = vb.width * scale;
	const h = vb.height * scale;
	for (const path of LOGO_PATHS) {
		// drawSvgPath puts the path origin at (x, y) with y growing DOWN, scaled; shift by the viewBox origin.
		page.drawSvgPath(path, { x: x - vb.x * scale, y: yTop + vb.y * scale, scale, color: COLORS.ink });
	}
	return w;
}

/** A page cursor: where the next thing goes. y is the top of free space. */
export interface Cursor {
	page: PDFPage;
	y: number;
}

// Room kept free above the margin for the footer: rule, file line, full SHA-256 line, disclaimer line.
const FOOTER_HEIGHT = 43;

export function newPage(brand: Brand): Cursor {
	const page = brand.doc.addPage([brand.pageWidth, brand.pageHeight]);
	brand.pages.push(page);
	return { page, y: brand.pageHeight - MARGIN };
}

export const bottomLimit = (): number => MARGIN + FOOTER_HEIGHT;

/** True when `height` more points fit on the page. */
export function hasRoom(brand: Brand, c: Cursor, height: number): boolean {
	return c.y - height >= bottomLimit();
}

export function text(brand: Brand, c: Cursor, str: string, opts: { x?: number; size?: number; bold?: boolean; color?: ReturnType<typeof rgb> } = {}): void {
	const size = opts.size ?? SIZES.body;
	const font = opts.bold ? brand.bold : brand.regular;
	if (str === '') return;
	c.page.drawText(brand.s(str), { x: opts.x ?? MARGIN, y: c.y - size, size, font, color: opts.color ?? COLORS.ink });
}

/** Draw wrapped paragraph text; returns the new cursor, moving to a new page when needed. */
export function paragraph(brand: Brand, c: Cursor, str: string, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; indent?: number; gapAfter?: number } = {}): Cursor {
	const size = opts.size ?? SIZES.body;
	const indent = opts.indent ?? 0;
	const font = opts.bold ? brand.bold : brand.regular;
	const lines = wrapText(brand.s(str), font, size, brand.contentWidth - indent);
	let cur = c;
	for (const line of lines) {
		if (!hasRoom(brand, cur, size + 3)) cur = newPage(brand);
		text(brand, cur, line, { x: MARGIN + indent, size, bold: opts.bold, color: opts.color });
		cur.y -= size + 3;
	}
	cur.y -= opts.gapAfter ?? 4;
	return cur;
}

/** A section heading with a thin brand rule under it. Keeps the heading with at least `keepWith` points of content. */
export function heading(brand: Brand, c: Cursor, str: string, keepWith = 60): Cursor {
	let cur = c;
	if (!hasRoom(brand, cur, SIZES.h1 + 14 + keepWith)) cur = newPage(brand);
	cur.y -= 6;
	text(brand, cur, truncateToWidth(brand.s(str), brand.bold, SIZES.h1, brand.contentWidth), { size: SIZES.h1, bold: true, color: COLORS.brandDark });
	cur.y -= SIZES.h1 + 3;
	cur.page.drawLine({ start: { x: MARGIN, y: cur.y }, end: { x: MARGIN + brand.contentWidth, y: cur.y }, thickness: 0.8, color: COLORS.brand });
	cur.y -= 8;
	return cur;
}

/** A shaded note box (data quality notes beside a headline figure, etc.). */
export function noteBox(brand: Brand, c: Cursor, lines: string[], tone: 'warn' | 'info' = 'warn'): Cursor {
	if (lines.length === 0) return c;
	const size = SIZES.small + 0.5;
	const inner = brand.contentWidth - 16;
	const wrapped = lines.flatMap((l) => wrapText(brand.s(l), brand.regular, size, inner));
	const h = wrapped.length * (size + 3) + 10;
	let cur = c;
	if (!hasRoom(brand, cur, h)) cur = newPage(brand);
	cur.page.drawRectangle({
		x: MARGIN,
		y: cur.y - h,
		width: brand.contentWidth,
		height: h,
		color: tone === 'warn' ? COLORS.warnBg : COLORS.brandLight,
		borderColor: tone === 'warn' ? COLORS.warn : COLORS.brand,
		borderWidth: 0.6
	});
	let y = cur.y - 6;
	for (const line of wrapped) {
		cur.page.drawText(line, { x: MARGIN + 8, y: y - size, size, font: brand.regular, color: tone === 'warn' ? COLORS.warn : COLORS.brandDark });
		y -= size + 3;
	}
	cur.y -= h + 6;
	return cur;
}

/**
* The cover block on page 1: logo, title, and the identification table. All of
* it is locked content (it is always drawn, whatever sections the user turned off).
*/
export function drawCover(brand: Brand, id: ReportIdentity): Cursor {
	const c = newPage(brand);
	// The header (logo + label) has its own switch. The logo is the user's upload, else the Cesvu logo.
	if (brand.header) {
		const logoW = drawLogo(brand, c.page, MARGIN, c.y, 90, 26);
		c.page.drawText(brand.s('Automated Report'), { x: MARGIN + logoW + 10, y: c.y - 16, size: SIZES.small, font: brand.regular, color: COLORS.muted });
	}
	drawCoverDisclaimer(brand, c.page, c.y);
	c.y -= 38;
	c.page.drawRectangle({ x: MARGIN, y: c.y, width: brand.contentWidth, height: 3, color: COLORS.brand });
	c.y -= 12;
	const titleLines = wrapTitle(brand.s(id.title), brand.bold, SIZES.title, brand.contentWidth, 2);
	for (const line of titleLines) {
		text(brand, c, line, { size: SIZES.title, bold: true });
		c.y -= SIZES.title + 4;
	}
	c.y -= 4;

	const rows: Array<[string, string]> = [
		['Source file', id.fileName],
		['Worksheet', id.sheetName],
		['Reporting period', id.periodText],
		...((id.extraLines ?? []).map((l) => {
			const i = l.indexOf(': ');
			return (i > 0 ? [l.slice(0, i), l.slice(i + 2)] : ['', l]) as [string, string];
		})),
		['Currency', id.currency],
		['Generated', id.generatedAtDisplay],
		['File SHA-256', id.sha256Full]
	];
	const labelW = 110;
	for (const [label, value] of rows) {
		const lines = wrapText(brand.s(value), brand.regular, SIZES.body, brand.contentWidth - labelW);
		text(brand, c, label, { size: SIZES.body, bold: true, color: COLORS.muted });
		let y = c.y;
		for (const line of lines) {
			c.page.drawText(line, { x: MARGIN + labelW, y: y - SIZES.body, size: SIZES.body, font: brand.regular, color: COLORS.ink });
			y -= SIZES.body + 3;
		}
		c.y = y - 2;
	}
	c.y -= 6;
	return c;
}

/**
* The disclaimer to the right of the logo: a block in the right 42% of the page, small and
* grey, wrapped to at most three lines (cut with an ellipsis after that), so a wide uploaded
* logo can neither push it off the page nor overlap it. Locked content, drawn on every cover.
*/
export function drawCoverDisclaimer(brand: Brand, page: PDFPage, yTop: number): void {
	const size = 6.5;
	const width = brand.contentWidth * 0.42;
	const x = MARGIN + brand.contentWidth - width;
	const lines = wrapText(brand.s(reportDisclaimer('general').full), brand.regular, size, width);
	const shown = lines.slice(0, 3);
	if (lines.length > 3) shown[2] = truncateToWidth(shown[2] + ' ' + lines.slice(3).join(' '), brand.regular, size, width);
	shown.forEach((line, i) => {
		page.drawText(line, { x, y: yTop - 8 - i * (size + 2.5), size, font: brand.regular, color: COLORS.muted });
	});
}

/** Footer on every page: file name, generated time, page x of y, then the full SHA-256 on its own line. Locked content. */
export function drawFooters(brand: Brand, id: ReportIdentity): void {
	const total = brand.pages.length;
	brand.pages.forEach((page, i) => {
		const y = MARGIN + 5; // file line; the hash line sits 9 below it and the disclaimer line 18 below it
		page.drawLine({ start: { x: MARGIN, y: y + 14 }, end: { x: MARGIN + brand.contentWidth, y: y + 14 }, thickness: 0.4, color: COLORS.faint });
		const right = brand.s('Page ' + (i + 1) + ' of ' + total);
		const rightW = brand.regular.widthOfTextAtSize(right, SIZES.tiny);
		const leftText = brand.s(id.fileName + ' \u00B7 ' + id.title + ' \u00B7 Generated ' + id.generatedAtDisplay);
		page.drawText(truncateToWidth(leftText, brand.regular, SIZES.tiny, brand.contentWidth - rightW - 12), { x: MARGIN, y, size: SIZES.tiny, font: brand.regular, color: COLORS.muted });
		page.drawText(right, { x: MARGIN + brand.contentWidth - rightW, y, size: SIZES.tiny, font: brand.regular, color: COLORS.muted });
		// The full SHA-256 of the file, on its own line so it is never cut: if it would not fit the
		// line, the type is made smaller instead.
		const hashText = brand.s('SHA-256 ' + id.sha256Full);
		const hashNatural = brand.regular.widthOfTextAtSize(hashText, SIZES.tiny);
		const hashSize = hashNatural > brand.contentWidth ? (SIZES.tiny * brand.contentWidth) / hashNatural : SIZES.tiny;
		page.drawText(hashText, { x: MARGIN, y: y - 9, size: hashSize, font: brand.regular, color: COLORS.muted });
		// The credit sits right-aligned on the disclaimer line; the disclaimer is cut short to leave room for it.
		const creditW = brand.branding ? creditLineWidth(brand.regular, SIZES.tiny) : 0;
		const noteRoom = brand.branding ? brand.contentWidth - creditW - 12 : brand.contentWidth;
		page.drawText(truncateToWidth(brand.s(reportDisclaimer('general').short), brand.regular, SIZES.tiny, Math.max(noteRoom, 0)), { x: MARGIN, y: y - 18, size: SIZES.tiny, font: brand.regular, color: COLORS.muted });
		if (brand.branding) drawCredit(page, brand.regular, SIZES.tiny, MARGIN + brand.contentWidth, y - 18, COLORS.muted);
	});
}