/**
 * src/lib/report/pdf-note-extract.ts — browser-side glue for the PDF variant of
 * the Document Notes Report: extracts positioned text lines for the pages that
 * carry notes, then hands everything to the pure placement logic.
 *
 * Runs on the MAIN thread with `unpdf` (the same loader pdf.ts uses). Only
 * plain data crosses into the report Web Worker, so pdf.js never has to start
 * inside our own worker.
 *
 * Only pages that actually hold a note are parsed (page text positions are
 * the expensive part); the rest are skipped.
 */

import { orderPageItems, type RawTextItem, type PositionedTextItem } from '$lib/parsers/pdf.js';
import type { PdfPageText } from '$lib/types.js';
import type { DocumentNoteInput } from './document-notes-report.js';
import { placeNotesOnPdf, type PdfPlacementResult } from './pdf-note-placement.js';
import type { PageSizePt } from './pdf-viewer-geometry.js';

/**
 * Compute tag placements for a PDF. Falls back to page-level placement for
 * any page whose positions can't be extracted.
 */
export async function computePdfPlacements(
	bytes: ArrayBuffer,
	documentText: string,
	notes: DocumentNoteInput[],
	pages: PdfPageText[]
): Promise<PdfPlacementResult> {
	const pageTexts = pages.map((p) => p.text);

	const pageLines: PositionedTextItem[][][] = pages.map(() => []);
	let pageSizes: PageSizePt[] = [];
	try {
		const { getDocumentProxy } = await import('unpdf');
		// unpdf/pdf.js may detach the buffer — hand it a copy.
		const pdf = await getDocumentProxy(new Uint8Array(bytes.slice(0)));

		// Displayed size of every page (rotation and crop box applied), in points.
		// Needed to turn a viewer note's offset into a page + height.
		const needSizes = notes.some((n) => n.createdInLens === 'document');
		if (needSizes) {
			try {
				for (let i = 1; i <= pdf.numPages; i++) {
					const vp = (await pdf.getPage(i)).getViewport({ scale: 1 });
					pageSizes.push({ width: vp.width, height: vp.height });
				}
			} catch {
				pageSizes = []; // → viewer notes fall back to text placement
			}
		}

		// A first pass without positions just tells us which pages need their
		// text positions (only the notes placed by TEXT do).
		const rough = placeNotesOnPdf(
			documentText,
			notes,
			pageTexts,
			[],
			pageSizes.length > 0 ? { pages: pageSizes } : undefined
		);
		const wanted = new Set(
			rough.placements.filter((p) => !p.fractions).map((p) => p.pageNumber)
		);
		for (const pageNumber of wanted) {
			try {
				const page = await pdf.getPage(pageNumber);
				const content = await page.getTextContent();
				const items = (content.items as unknown[]).filter(
					(it): it is RawTextItem =>
						!!it && typeof (it as { str?: unknown }).str === 'string'
				);
				pageLines[pageNumber - 1] = orderPageItems(items);
			} catch {
				// leave this page empty → its notes degrade to page level
			}
		}
	} catch {
		// pdf.js unavailable → everything degrades to page level
	}

	return placeNotesOnPdf(
		documentText,
		notes,
		pageTexts,
		pageLines,
		pageSizes.length > 0 ? { pages: pageSizes } : undefined
	);
}
