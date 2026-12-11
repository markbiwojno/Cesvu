/**
 * src/lib/report/report-header.ts - the header block at the top of page 1: the logo (the user's own
 * PNG/JPG, or the Cesvu logo when none is added), the report's name beside it, and a blue rule.
 * It is the same block the Automated reports have on their cover, shared so every report can use it.
 *
 * Off (or not given) draws nothing, so page 1 is exactly as it was. An unreadable logo falls back to
 * the Cesvu logo instead of failing. Only page 1 gets a header.
 */

import { rgb, type PDFDocument, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { LOGO_PATHS, LOGO_VIEWBOX } from './auto/logo-paths.js';
import { truncateToWidth } from './pdf-layout.js';

export interface ReportHeaderLogo {
	/** PNG or JPEG bytes. */
	bytes: Uint8Array;
	format: 'png' | 'jpg';
}

export interface ReportHeader {
	/** Draw the header. */
	show: boolean;
	/** The user's logo. Omitted = the Cesvu logo. */
	logo?: ReportHeaderLogo;
}

const BRAND_BLUE = rgb(2 / 255, 132 / 255, 199 / 255);
const INK = rgb(0.1, 0.1, 0.1);
const MUTED = rgb(0.4, 0.4, 0.4);
const LABEL_SIZE = 7.5;
const LOGO_MAX_W = 90;
const LOGO_MAX_H = 26;
/** Space the header takes above the title, from the top of the page's free area. */
export const HEADER_BLOCK_HEIGHT = 38 + 3 + 12;

/**
 * Draw a logo inside a box, keeping its shape: the image when given, else the Cesvu logo from vector
 * paths. `yTop` is the top edge. Returns the width drawn.
 */
export function drawLogoMark(
	page: PDFPage,
	image: PDFImage | null,
	x: number,
	yTop: number,
	maxW: number,
	maxH: number,
	ink: ReturnType<typeof rgb> = INK
): number {
	if (image) {
		const scale = Math.min(maxW / image.width, maxH / image.height);
		const w = image.width * scale;
		const h = image.height * scale;
		page.drawImage(image, { x, y: yTop - h, width: w, height: h });
		return w;
	}
	const vb = LOGO_VIEWBOX;
	const scale = Math.min(maxW / vb.width, maxH / vb.height);
	for (const path of LOGO_PATHS) {
		// drawSvgPath puts the path origin at (x, y) with y growing DOWN, scaled; shift by the viewBox origin.
		page.drawSvgPath(path, { x: x - vb.x * scale, y: yTop + vb.y * scale, scale, color: ink });
	}
	return vb.width * scale;
}

/** "Key Facts Report" from "contract.pdf \u2014 Key Facts Report"; the whole title when there is no dash. */
export function reportNameFromTitle(title: string): string {
	const i = title.lastIndexOf(' \u2014 ');
	return (i >= 0 ? title.slice(i + 3) : title).trim();
}

/** Embed the user's logo; null when there is none or it cannot be read (the caller then uses the Cesvu logo). */
async function embedLogo(doc: PDFDocument, logo: ReportHeaderLogo | undefined): Promise<PDFImage | null> {
	if (!logo?.bytes || logo.bytes.length === 0) return null;
	try {
		return logo.format === 'png' ? await doc.embedPng(logo.bytes) : await doc.embedJpg(logo.bytes);
	} catch {
		return null;
	}
}

/**
 * Draw the header at the top of the cursor's page and move the cursor below it. `title` is the
 * report's (already sanitized) title; the name after its dash is printed beside the logo.
 */
export async function drawReportHeader(
	doc: PDFDocument,
	cursor: { page: PDFPage; y: number; left: number },
	header: ReportHeader | undefined,
	title: string,
	regular: PDFFont,
	contentWidth: number
): Promise<void> {
	if (!header?.show) return;
	const image = await embedLogo(doc, header.logo);
	const logoW = drawLogoMark(cursor.page, image, cursor.left, cursor.y, LOGO_MAX_W, LOGO_MAX_H);
	const labelX = cursor.left + logoW + 10;
	const label = truncateToWidth(reportNameFromTitle(title), regular, LABEL_SIZE, Math.max(contentWidth - logoW - 10, 0));
	cursor.page.drawText(label, { x: labelX, y: cursor.y - 16, size: LABEL_SIZE, font: regular, color: MUTED });
	cursor.y -= 38;
	cursor.page.drawRectangle({ x: cursor.left, y: cursor.y, width: contentWidth, height: 3, color: BRAND_BLUE });
	cursor.y -= 12;
}
