import { describe, it, expect } from 'vitest';
import { placeNotesOnPdf } from './pdf-note-placement.js';
import { orderPageItems, pageItemsToText, buildPdfAiContext } from '$lib/parsers/pdf.js';
import { normalizeContractText } from '$lib/stores/workspace.svelte.js';

/** A text item `width` points wide, 10pt font, at (x, y). */
const item = (str: string, x: number, y: number, width: number) => ({
	str,
	transform: [10, 0, 0, 10, x, y],
	width
});

/**
 * Build the same artefacts the app has for a PDF: per-page text (pdf.ts), the
 * joined + normalised documentText (DocumentPane/workspace), and positioned
 * lines per page.
 */
function fixture(pages: ReturnType<typeof item>[][]) {
	const pageTexts = pages.map((items) => pageItemsToText(items));
	const documentText = normalizeContractText(
		buildPdfAiContext(pageTexts.map((text, i) => ({ pageNumber: i + 1, text })))
	);
	const pageLines = pages.map((items) => orderPageItems(items));
	return { pageTexts, documentText, pageLines };
}

const note = (offset: number, createdAt = 1) => ({ offset, body: 'b', author: 'You', createdAt });

describe('placeNotesOnPdf', () => {
	// Page 1: "Alpha beta" on one line, "gamma" below. Page 2: "delta epsilon".
	const pages = [
		[item('Alpha', 10, 700, 30), item('beta', 50, 700, 24), item('gamma', 10, 680, 30)],
		[item('delta', 10, 700, 30), item('epsilon', 50, 700, 42)]
	];

	it('puts a tag after a word on the right page at that word\u2019s end', () => {
		const { pageTexts, documentText, pageLines } = fixture(pages);
		const pin = documentText.indexOf('beta') + 2; // inside "beta"
		const { placements, degradedCount } = placeNotesOnPdf(
			documentText,
			[note(pin)],
			pageTexts,
			pageLines
		);
		expect(degradedCount).toBe(0);
		expect(placements).toHaveLength(1);
		expect(placements[0].pageNumber).toBe(1);
		// "beta" starts at x=50 and is 24 wide → its end is x=74, on the y=700 line.
		expect(placements[0].x).toBeCloseTo(74, 1);
		expect(placements[0].y).toBe(700);
		expect(placements[0].size).toBe(10);
	});

	it('finds a note on the second page', () => {
		const { pageTexts, documentText, pageLines } = fixture(pages);
		const pin = documentText.indexOf('epsilon') + 3;
		const { placements } = placeNotesOnPdf(documentText, [note(pin)], pageTexts, pageLines);
		expect(placements[0].pageNumber).toBe(2);
		expect(placements[0].x).toBeCloseTo(92, 1); // 50 + 42
	});

	it('maps a note on a lower line to that line\u2019s baseline', () => {
		const { pageTexts, documentText, pageLines } = fixture(pages);
		const pin = documentText.indexOf('gamma') + 1;
		const { placements } = placeNotesOnPdf(documentText, [note(pin)], pageTexts, pageLines);
		expect(placements[0].pageNumber).toBe(1);
		expect(placements[0].y).toBe(680);
	});

	it('merges notes that snap to the same word into one placement', () => {
		const { pageTexts, documentText, pageLines } = fixture(pages);
		const base = documentText.indexOf('beta');
		const { placements } = placeNotesOnPdf(
			documentText,
			[note(base + 1, 2), note(base + 3, 1)],
			pageTexts,
			pageLines
		);
		expect(placements).toHaveLength(1);
		expect(placements[0].numbers).toEqual([1, 2]);
	});

	it('degrades to page level (right page, no position) when positions are missing', () => {
		const { pageTexts, documentText } = fixture(pages);
		const pin = documentText.indexOf('epsilon') + 3;
		const { placements, degradedCount } = placeNotesOnPdf(
			documentText,
			[note(pin)],
			pageTexts,
			[] // no positioned lines at all
		);
		expect(degradedCount).toBe(1);
		expect(placements[0].pageNumber).toBe(2);
		expect(placements[0].x).toBeNull();
		expect(placements[0].y).toBeNull();
	});

	it('degrades instead of mis-placing when the page items don\u2019t match the stored text', () => {
		const { pageTexts, documentText } = fixture(pages);
		const pin = documentText.indexOf('beta') + 2;
		// Items for page 1 hold far fewer characters than the stored page text.
		const wrong = [[[{ str: 'Al', x: 10, y: 700, width: 12, size: 10 }]], []];
		const { placements, degradedCount } = placeNotesOnPdf(documentText, [note(pin)], pageTexts, wrong);
		expect(degradedCount).toBe(1);
		expect(placements[0].pageNumber).toBe(1);
		expect(placements[0].x).toBeNull();
	});

	it('puts a note pinned inside a "Page N:" header at the top of that page', () => {
		const { pageTexts, documentText, pageLines } = fixture(pages);
		const pin = documentText.indexOf('Page 2:') + 2;
		const { placements } = placeNotesOnPdf(documentText, [note(pin)], pageTexts, pageLines);
		expect(placements[0].pageNumber).toBe(2);
		expect(placements[0].x).toBeNull();
	});

	it('returns nothing for no notes', () => {
		const { pageTexts, documentText, pageLines } = fixture(pages);
		expect(placeNotesOnPdf(documentText, [], pageTexts, pageLines)).toEqual({
			placements: [],
			degradedCount: 0
		});
	});
});

describe('computePdfPlacements — against a real PDF parsed by the app\'s own parser', () => {
	it('lands each tag at the end of the word the note was pinned in', async () => {
		const { PDFDocument, StandardFonts } = await import('pdf-lib');
		const { parsePDFBytes } = await import('$lib/parsers/pdf.js');
		const { computePdfPlacements } = await import('./pdf-note-extract.js');

		const doc = await PDFDocument.create();
		const font = await doc.embedFont(StandardFonts.Helvetica);
		const p1 = doc.addPage([612, 792]);
		p1.drawText('Alpha beta gamma', { x: 50, y: 700, size: 12, font });
		p1.drawText('second line here', { x: 50, y: 680, size: 12, font });
		const p2 = doc.addPage([612, 792]);
		p2.drawText('delta epsilon zeta', { x: 50, y: 700, size: 12, font });
		const saved = await doc.save();
		const bytes = saved.slice(); // owned copy

		const parsed = await parsePDFBytes(bytes, 'real.pdf');
		const pages = (parsed.parsedData as { pages: { pageNumber: number; text: string }[] }).pages;
		const documentText = normalizeContractText(buildPdfAiContext(pages));

		const pin = (word: string, inside = 2) => ({
			offset: documentText.indexOf(word) + inside,
			body: 'n',
			author: 'You',
			createdAt: 1
		});

		const cases: Array<[string, number, string]> = [
			['beta', 1, 'Alpha beta'],
			['line', 1, 'second line'],
			['epsilon', 2, 'delta epsilon']
		];
		for (const [word, expectedPage, upTo] of cases) {
			const { placements, degradedCount } = await computePdfPlacements(
				bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
				documentText,
				[pin(word)],
				pages
			);
			expect(degradedCount).toBe(0);
			expect(placements[0].pageNumber).toBe(expectedPage);
			// The tag's x is the right edge of the text up to and including this word.
			const expectedX = 50 + font.widthOfTextAtSize(upTo, 12);
			// Position inside a multi-word item is interpolated from rough glyph
			// widths, not real font metrics, so allow ~1.5pt (a quarter of a
			// character at 12pt) — far below anything visible for a tag.
			expect(Math.abs(placements[0].x! - expectedX)).toBeLessThan(1.5);
		}
	});
});

describe('placeNotesOnPdf — notes pinned in the visual PDF viewer', () => {
	const pages = [
		[item('Alpha', 10, 700, 30), item('beta', 50, 700, 24)],
		[item('delta', 10, 700, 30), item('epsilon', 50, 700, 42)]
	];
	const sizes = [
		{ width: 595, height: 842 },
		{ width: 595, height: 842 }
	];

	const viewerNote = (extra: Record<string, unknown>) => ({
		offset: 5,
		body: 'b',
		author: 'You',
		createdAt: 1,
		createdInLens: 'document' as const,
		...extra
	});

	it('uses the exact saved click position when the note has one', () => {
		const { pageTexts, documentText, pageLines } = fixture(pages);
		const { placements } = placeNotesOnPdf(
			documentText,
			[viewerNote({ pdf: { page: 2, xFrac: 0.4, yFrac: 0.3 } })],
			pageTexts,
			pageLines,
			{ pages: sizes }
		);
		expect(placements).toHaveLength(1);
		expect(placements[0].pageNumber).toBe(2);
		expect(placements[0].fractions).toEqual({ xFrac: 0.4, yFrac: 0.3, anchor: 'center' });
	});

	it('ignores the text offset entirely for a note with a saved position', () => {
		const { pageTexts, documentText, pageLines } = fixture(pages);
		// offset points into page 1's text, but the click was on page 2.
		const { placements } = placeNotesOnPdf(
			documentText,
			[viewerNote({ offset: 3, pdf: { page: 2, xFrac: 0.1, yFrac: 0.9 } })],
			pageTexts,
			pageLines,
			{ pages: sizes }
		);
		expect(placements[0].pageNumber).toBe(2);
	});

	it('derives page + height from the offset for an older viewer note (left margin)', () => {
		const { pageTexts, documentText, pageLines } = fixture(pages);
		const { placements } = placeNotesOnPdf(
			documentText,
			[viewerNote({ offset: Math.round(documentText.length * 0.9) })],
			pageTexts,
			pageLines,
			{ pages: sizes }
		);
		expect(placements[0].pageNumber).toBe(2);
		expect(placements[0].fractions?.anchor).toBe('left-margin');
		expect(placements[0].fractions?.xFrac).toBe(0);
	});

	it('keeps contract-lens notes on the exact text-based placement', () => {
		const { pageTexts, documentText, pageLines } = fixture(pages);
		const pin = documentText.indexOf('beta') + 2;
		const { placements } = placeNotesOnPdf(
			documentText,
			[{ offset: pin, body: 'b', author: 'You', createdAt: 1, createdInLens: 'contract' as const }],
			pageTexts,
			pageLines,
			{ pages: sizes }
		);
		expect(placements[0].fractions).toBeUndefined();
		expect(placements[0].x).toBeCloseTo(74, 1);
	});

	it('keeps notes with no recorded origin on the text-based placement', () => {
		const { pageTexts, documentText, pageLines } = fixture(pages);
		const pin = documentText.indexOf('beta') + 2;
		const { placements } = placeNotesOnPdf(
			documentText,
			[{ offset: pin, body: 'b', author: 'You', createdAt: 1 }],
			pageTexts,
			pageLines,
			{ pages: sizes }
		);
		expect(placements[0].fractions).toBeUndefined();
	});

	it('falls back to text placement for a viewer note when page sizes are unavailable', () => {
		const { pageTexts, documentText, pageLines } = fixture(pages);
		const pin = documentText.indexOf('beta') + 2;
		const { placements } = placeNotesOnPdf(
			documentText,
			[viewerNote({ offset: pin })],
			pageTexts,
			pageLines // no viewerGeometry
		);
		expect(placements[0].fractions).toBeUndefined();
		expect(placements[0].pageNumber).toBe(1);
	});

	it('keeps each note\'s on-screen pin number when notes are split between the two methods', () => {
		const { pageTexts, documentText, pageLines } = fixture(pages);
		const pin = documentText.indexOf('epsilon') + 2;
		const { placements } = placeNotesOnPdf(
			documentText,
			[
				// created first → pin 1, placed by text
				{ offset: pin, body: 'a', author: 'You', createdAt: 1, createdInLens: 'contract' as const },
				// created second → pin 2, placed by viewer geometry
				viewerNote({ createdAt: 2, pdf: { page: 1, xFrac: 0.5, yFrac: 0.5 } })
			],
			pageTexts,
			pageLines,
			{ pages: sizes }
		);
		const byNumber = Object.fromEntries(placements.map((p) => [p.numbers[0], p]));
		expect(byNumber[1].pageNumber).toBe(2); // the text-placed note is still #1
		expect(byNumber[2].pageNumber).toBe(1); // the viewer-placed note is still #2
	});
});
