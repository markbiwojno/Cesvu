/**
 * src/lib/report/pdf-note-placement.ts — maps note positions in the PDF's
 * extracted text back to spots on the ORIGINAL pages.
 *
 * The PDF's `documentText` is the per-page extracted text (pdf.ts) joined with
 * "Page N:" headers and then whitespace-normalised for display, while pin
 * offsets index into that final string. Whitespace is the ONLY thing those
 * steps change — the sequence of NON-whitespace characters is identical — so a
 * note's position can be re-expressed as "the k-th non-whitespace character",
 * and k can be located on a page without any other bookkeeping:
 *
 *   k  →  which "Page N:" block  →  which line / text item  →  x on the page
 *
 * Page text items are walked in the SAME reading order the stored text was
 * built from (pdf.ts orderPageItems), so item characters and stored characters
 * line up one-to-one. When they don't (a stored text that doesn't match the
 * items) the note degrades to PAGE level — still on the right page, stacked
 * in the top margin — and is reported via `degraded` so the report can say so.
 *
 * Pure: no pdf.js, no DOM. The caller extracts the items (extractPagesItems()
 * in the browser) and hands them in, which keeps this unit-testable.
 */

import type { PositionedTextItem } from '$lib/parsers/pdf.js';
import type { PdfTagPlacement } from './pdf-writer.js';
import {
	groupNotesByPosition,
	pinNumbers,
	type DocumentNoteInput
} from './document-notes-report.js';
import { pagePositionFromOffset, type PageSizePt } from './pdf-viewer-geometry.js';

const nonSpace = (ch: string): boolean => !/\s/.test(ch);

/** Count the non-whitespace characters in text[0, end). */
function countNonSpaceBefore(text: string, end: number): number {
	let n = 0;
	for (let i = 0; i < end && i < text.length; i++) if (nonSpace(text[i])) n++;
	return n;
}

/** Non-whitespace length of a string. */
function nonSpaceLength(text: string): number {
	let n = 0;
	for (const ch of text) if (nonSpace(ch)) n++;
	return n;
}

/**
 * Place a note that was pinned in the visual PDF viewer. Prefers the exact
 * click position saved on the note; otherwise inverts the viewer's
 * offset→height mapping (older notes). Returns null when neither resolves.
 */
function placeViewerNote(
	note: DocumentNoteInput,
	docTextLength: number,
	geometry: { pages: PageSizePt[] }
): Omit<PdfTagPlacement, 'numbers'> | null {
	if (note.pdf && note.pdf.page >= 1 && note.pdf.page <= geometry.pages.length) {
		return {
			pageNumber: note.pdf.page,
			x: null,
			y: null,
			size: 0,
			fractions: { xFrac: note.pdf.xFrac, yFrac: note.pdf.yFrac, anchor: 'center' }
		};
	}
	const spot = pagePositionFromOffset(note.offset, docTextLength, geometry.pages);
	if (!spot) return null;
	return {
		pageNumber: spot.page,
		x: null,
		y: null,
		size: 0,
		fractions: { xFrac: 0, yFrac: spot.yFrac, anchor: 'left-margin' }
	};
}

export interface PdfPlacementResult {
	placements: PdfTagPlacement[];
	/** Tags that fell back to page level (position not resolvable). */
	degradedCount: number;
}

/**
 * Compute a placement for each tag group.
 *
 * @param documentText  the normalised text pin offsets index into
 * @param pageTexts     per-page extracted text, as stored on the parsed file
 * @param pageLines     per-page positioned lines from orderPageItems() (index 0 = page 1);
 *                      may be shorter/empty — then everything degrades to page level
 */
export function placeNotesOnPdf(
	documentText: string,
	notes: DocumentNoteInput[],
	pageTexts: string[],
	pageLines: PositionedTextItem[][][],
	/** Page sizes (points, as displayed) — enables the viewer-geometry placement
	 *  for notes pinned in the visual PDF viewer. Omit to place everything by text. */
	viewerGeometry?: { pages: PageSizePt[] }
): PdfPlacementResult {
	// Each page contributes "Page N:" + its text to the stored text; the
	// header's own non-whitespace characters are never part of a page's body.
	const headerLens = pageTexts.map((_, i) => nonSpaceLength(`Page ${i + 1}:`));
	const bodyLens = pageTexts.map(nonSpaceLength);
	const pageStart: number[] = []; // k at which each page's BODY begins
	let acc = 0;
	for (let i = 0; i < pageTexts.length; i++) {
		acc += headerLens[i];
		pageStart.push(acc);
		acc += bodyLens[i];
	}

	const placements: PdfTagPlacement[] = [];
	let degradedCount = 0;

	// Notes dropped in the visual PDF viewer carry a position the text can't
	// reproduce, so they're placed by the viewer's own geometry (below) and
	// kept OUT of the text-based pass; everything else is placed by text.
	const numberOf = pinNumbers(notes);
	const textNotes: DocumentNoteInput[] = [];
	const viewerNotes: Array<{ note: DocumentNoteInput; number: number }> = [];
	for (const n of notes) {
		if (viewerGeometry && n.createdInLens === 'document' && (n.pdf || viewerGeometry.pages.length > 0)) {
			viewerNotes.push({ note: n, number: numberOf.get(n)! });
		} else {
			textNotes.push(n);
		}
	}

	for (const { note, number } of viewerNotes) {
		const placed = placeViewerNote(note, documentText.length, viewerGeometry!);
		if (placed) placements.push({ ...placed, numbers: [number], ...(note.color ? { color: note.color } : {}) });
		else textNotes.push(note); // couldn't resolve → fall back to text placement
	}

	// Text-based numbering must stay the ORIGINAL creation-order numbering, so
	// pass the numbers through rather than renumbering the filtered subset.
	const fixedNumbers = new Map(textNotes.map((n) => [n, numberOf.get(n)!]));
	for (const g of groupNotesByPosition(documentText, textNotes, [], (n) => fixedNumbers.get(n)!)) {
		// k = number of body characters strictly before the tag position, i.e.
		// the tag goes right after the k-th non-whitespace character.
		const k = countNonSpaceBefore(documentText, g.pos);

		// Find the page whose body contains character k (the tag follows it).
		let pageIdx = -1;
		for (let i = 0; i < pageTexts.length; i++) {
			if (k > pageStart[i] && k <= pageStart[i] + bodyLens[i]) {
				pageIdx = i;
				break;
			}
			if (k <= pageStart[i]) {
				pageIdx = i; // pinned in/just before this page's header → top of that page
				break;
			}
		}
		if (pageIdx === -1) pageIdx = Math.max(0, pageTexts.length - 1);

		const local = k - pageStart[pageIdx]; // chars of this page's body before the tag
		const spot = local > 0 ? locateOnPage(pageLines[pageIdx], local) : null;
		if (!spot) degradedCount++;
		placements.push({
			numbers: g.numbers,
			...(g.color ? { color: g.color } : {}),
			pageNumber: pageIdx + 1,
			x: spot ? spot.x : null,
			y: spot ? spot.y : null,
			size: spot ? spot.size : 0
		});
	}
	return { placements, degradedCount };
}

/**
 * Rough relative glyph width (em fractions, Helvetica-like). Only the RATIOS
 * matter — they're scaled to the item's real advance width — so this just has
 * to rank narrow vs. wide characters well enough that a position inside a
 * multi-word item (pdf producers often emit a whole line as one item) isn't
 * spread evenly across characters, which put tags several points off.
 */
function glyphWeight(ch: string): number {
	if (ch === ' ') return 0.278;
	if ('il.,:;!|\'`'.includes(ch)) return 0.25;
	if ('Ijtf()[]/\\-'.includes(ch)) return 0.3;
	if (ch === 'r') return 0.333;
	if ('mM'.includes(ch)) return 0.83;
	if ('wW'.includes(ch)) return 0.78;
	if (/[A-Z]/.test(ch)) return 0.68;
	if (/[0-9]/.test(ch)) return 0.556;
	return 0.54; // other lowercase and symbols
}

/** Fraction of an item's width that lies before string index `idx`. */
function widthFraction(str: string, idx: number): number {
	if (str.length === 0) return 1;
	let before = 0;
	let total = 0;
	for (let i = 0; i < str.length; i++) {
		const w = glyphWeight(str[i]);
		total += w;
		if (i < idx) before += w;
	}
	return total > 0 ? before / total : idx / str.length;
}

/**
 * Walk a page's lines and return the spot just after the `local`-th
 * non-whitespace character. x is interpolated within the text item by
 * character index — exact at word ends, close inside long items.
 */
function locateOnPage(
	lines: PositionedTextItem[][] | undefined,
	local: number
): { x: number; y: number; size: number } | null {
	if (!lines || lines.length === 0) return null;
	let seen = 0;
	for (const line of lines) {
		for (const item of line) {
			const len = nonSpaceLength(item.str);
			if (seen + len < local) {
				seen += len;
				continue;
			}
			// The target character is inside this item.
			const within = local - seen; // non-space chars of this item up to the tag
			let visible = 0;
			let idx = 0; // index in item.str just after the `within`-th non-space char
			for (; idx < item.str.length && visible < within; idx++) {
				if (nonSpace(item.str[idx])) visible++;
			}
			const frac = widthFraction(item.str, idx);
			const width = item.width > 0 ? item.width : item.size * 0.5 * item.str.length;
			return { x: item.x + width * frac, y: item.y, size: item.size };
		}
	}
	return null; // fewer characters on the page than expected → mismatch
}
