/**
 * src/lib/report/pdf-link.ts - the footer credit ("Generated with Cesvu.com") with a clickable,
 * underlined "Cesvu.com". pdf-lib has no link helper, so the Link annotation is built by hand.
 * Shared by the table-report writer and the Automated report writer so the code lives once.
 */

import { PDFString, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { CREDIT_TEXT, CREDIT_LINK_TEXT, CREDIT_URL } from './disclaimer.js';

type Color = ReturnType<typeof rgb>;

/** Width of the whole credit line at this size (callers use it to leave room for it). */
export function creditWidth(font: PDFFont, size: number): number {
	return font.widthOfTextAtSize(CREDIT_TEXT, size);
}

/** Put an invisible clickable rectangle on the page that opens `url`. */
export function addLink(page: PDFPage, rect: { x1: number; y1: number; x2: number; y2: number }, url: string): void {
	const ctx = page.doc.context;
	const annot = ctx.obj({
		Type: 'Annot',
		Subtype: 'Link',
		Rect: [rect.x1, rect.y1, rect.x2, rect.y2],
		Border: [0, 0, 0],
		A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) }
	});
	page.node.addAnnot(ctx.register(annot));
}

/**
 * Draw the credit with its right edge at `rightX` and its baseline at `y`. "Generated with " is
 * plain text; "Cesvu.com" is underlined and links to CREDIT_URL.
 */
export function drawCredit(page: PDFPage, font: PDFFont, size: number, rightX: number, y: number, color: Color): void {
	const prefix = CREDIT_TEXT.slice(0, CREDIT_TEXT.length - CREDIT_LINK_TEXT.length);
	const x = rightX - creditWidth(font, size);
	const linkX = x + font.widthOfTextAtSize(prefix, size);
	const linkW = font.widthOfTextAtSize(CREDIT_LINK_TEXT, size);
	page.drawText(prefix, { x, y, size, font, color });
	page.drawText(CREDIT_LINK_TEXT, { x: linkX, y, size, font, color });
	page.drawLine({ start: { x: linkX, y: y - 1.5 }, end: { x: linkX + linkW, y: y - 1.5 }, thickness: 0.4, color });
	addLink(page, { x1: linkX, y1: y - 2, x2: linkX + linkW, y2: y + size }, CREDIT_URL);
}
