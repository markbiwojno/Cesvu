import { describe, it, expect } from 'vitest';
import {
	buildExcerpt,
	estimatePageNumber,
	buildDocumentNoteRows,
	buildDocumentNoteSection,
	numberNotes,
	snapToWordEnd,
	buildDocumentSegments,
	buildNoteListEntries,
	type DocumentNoteInput
} from './document-notes-report.js';

const SAMPLE_TEXT =
	'The quick brown fox jumps over the lazy dog. '.repeat(10) + // ~460 chars
	'This is the final sentence of the document.';

function note(overrides: Partial<DocumentNoteInput> = {}): DocumentNoteInput {
	return {
		offset: 0,
		body: 'A note',
		author: 'You',
		createdAt: 1000,
		...overrides
	};
}

describe('buildExcerpt', () => {
	it('returns empty string for empty document text', () => {
		expect(buildExcerpt('', 10)).toBe('');
	});

	it('includes surrounding context without ellipsis when near the very start', () => {
		const text = 'Short document with a note near the start.';
		const excerpt = buildExcerpt(text, 5);
		expect(excerpt.startsWith('…')).toBe(false);
	});

	it('ellipsizes both ends when the note is in the middle of a long document', () => {
		const excerpt = buildExcerpt(SAMPLE_TEXT, Math.floor(SAMPLE_TEXT.length / 2));
		expect(excerpt.startsWith('…')).toBe(true);
		expect(excerpt.endsWith('…')).toBe(true);
	});

	it('does not ellipsize the end when the note is near the very end', () => {
		const excerpt = buildExcerpt(SAMPLE_TEXT, SAMPLE_TEXT.length - 2);
		expect(excerpt.endsWith('…')).toBe(false);
	});

	it('collapses internal whitespace', () => {
		const text = 'word1   word2\n\nword3';
		const excerpt = buildExcerpt(text, 10);
		expect(excerpt).not.toMatch(/\s{2,}/);
	});
});

describe('estimatePageNumber', () => {
	it('returns null when pageCount is null or zero', () => {
		expect(estimatePageNumber(50, 100, null)).toBeNull();
		expect(estimatePageNumber(50, 100, 0)).toBeNull();
	});

	it('returns null when document text length is zero', () => {
		expect(estimatePageNumber(0, 0, 5)).toBeNull();
	});

	it('estimates page 1 for an offset at the very start', () => {
		expect(estimatePageNumber(0, 1000, 10)).toBe(1);
	});

	it('estimates the last page for an offset at the very end', () => {
		expect(estimatePageNumber(1000, 1000, 10)).toBe(10);
	});

	it('estimates a middle page proportionally', () => {
		// 500/1000 = 50% through a 10-page document → page 5.
		expect(estimatePageNumber(500, 1000, 10)).toBe(5);
	});

	it('clamps to pageCount even if offset exceeds documentTextLength', () => {
		expect(estimatePageNumber(5000, 1000, 10)).toBe(10);
	});
});

describe('buildDocumentNoteRows', () => {
	it('sorts rows by document position ascending (reading order)', () => {
		const notes: DocumentNoteInput[] = [
			note({ offset: 300, body: 'third', createdAt: 1 }),
			note({ offset: 10, body: 'first', createdAt: 3 }),
			note({ offset: 150, body: 'second', createdAt: 2 })
		];
		const rows = buildDocumentNoteRows(notes, SAMPLE_TEXT, null);
		expect(rows.map((r) => r.noteBody)).toEqual(['first', 'second', 'third']);
	});

	it('includes null pageNumber for every row when pageCount is null (txt/md/docx)', () => {
		const notes: DocumentNoteInput[] = [note({ offset: 20 })];
		const rows = buildDocumentNoteRows(notes, SAMPLE_TEXT, null);
		expect(rows[0].pageNumber).toBeNull();
	});

	it('includes an approximate pageNumber for every row when pageCount is set (PDF)', () => {
		const notes: DocumentNoteInput[] = [note({ offset: 0 }), note({ offset: SAMPLE_TEXT.length })];
		const rows = buildDocumentNoteRows(notes, SAMPLE_TEXT, 5);
		expect(rows[0].pageNumber).toBe(1);
		expect(rows[1].pageNumber).toBe(5);
	});

	it('returns an empty array for an empty notes list', () => {
		expect(buildDocumentNoteRows([], SAMPLE_TEXT, null)).toEqual([]);
	});

	it('carries through author/createdAt/body unchanged', () => {
		const notes: DocumentNoteInput[] = [
			note({ offset: 0, body: 'hello', author: 'Alice', createdAt: 42 })
		];
		const rows = buildDocumentNoteRows(notes, SAMPLE_TEXT, null);
		expect(rows[0]).toMatchObject({ noteBody: 'hello', author: 'Alice', createdAt: 42 });
	});
});

describe('buildDocumentNoteSection', () => {
	it('omits the Page column entirely when no row has a pageNumber', () => {
		const rows = buildDocumentNoteRows([note({ offset: 0 })], SAMPLE_TEXT, null);
		const section = buildDocumentNoteSection(rows);
		expect(section.columns).toEqual(['#', 'Excerpt', 'Note']);
	});

	it('includes the Page (approx.) column when pageCount was supplied', () => {
		const rows = buildDocumentNoteRows([note({ offset: 0 })], SAMPLE_TEXT, 3);
		const section = buildDocumentNoteSection(rows);
		expect(section.columns).toEqual(['#', 'Page (approx.)', 'Excerpt', 'Note']);
	});

	it('falls back to placeholder text for an empty note body', () => {
		const rows = buildDocumentNoteRows([note({ offset: 0, body: '' })], SAMPLE_TEXT, null);
		const section = buildDocumentNoteSection(rows);
		expect(section.lines[0].kind).toBe('data');
		expect(section.lines[0].kind === 'data' && section.lines[0].cells).toContain('(empty note)');
	});

	it('produces one data line per row, in the same order as the input rows', () => {
		const rows = buildDocumentNoteRows(
			[note({ offset: 50, body: 'b' }), note({ offset: 10, body: 'a' })],
			SAMPLE_TEXT,
			null
		);
		const section = buildDocumentNoteSection(rows);
		expect(section.lines).toHaveLength(2);
		expect(section.heading).toBe('Notes (in reading order)');
	});
});

describe('numberNotes', () => {
	it('numbers by creation order (oldest first), like the on-screen pins', () => {
		const numbered = numberNotes([
			note({ offset: 5, body: 'b', createdAt: 20 }),
			note({ offset: 90, body: 'a', createdAt: 10 })
		]);
		expect(numbered.map((n) => [n.number, n.body])).toEqual([
			[1, 'a'],
			[2, 'b']
		]);
	});

	it('does not mutate the input array', () => {
		const input = [note({ createdAt: 2 }), note({ createdAt: 1 })];
		numberNotes(input);
		expect(input[0].createdAt).toBe(2);
	});
});

describe('snapToWordEnd', () => {
	const text = 'alpha beta gamma';
	it('moves a mid-word offset to the end of that word', () => {
		expect(snapToWordEnd(text, 8)).toBe(10); // inside "beta"
	});
	it('leaves offsets on a whitespace boundary alone', () => {
		expect(snapToWordEnd(text, 5)).toBe(5);
		expect(snapToWordEnd(text, 6)).toBe(6);
	});
	it('clamps to 0 and to the text length', () => {
		expect(snapToWordEnd(text, -4)).toBe(0);
		expect(snapToWordEnd(text, 999)).toBe(text.length);
	});
});

describe('buildDocumentSegments', () => {
	const text = 'alpha beta gamma';

	it('returns a single text segment when there are no notes', () => {
		expect(buildDocumentSegments(text, [])).toEqual([{ kind: 'text', text }]);
	});

	it('splits text around a marker without losing or duplicating any characters', () => {
		const segs = buildDocumentSegments(text, [note({ offset: 8, createdAt: 1 })]);
		expect(segs).toEqual([
			{ kind: 'text', text: 'alpha beta' },
			{ kind: 'marker', numbers: [1] },
			{ kind: 'text', text: ' gamma' }
		]);
		const rebuilt = segs.map((s) => (s.kind === 'text' ? s.text : '')).join('');
		expect(rebuilt).toBe(text);
	});

	it('puts a marker at the very start with no empty leading text segment', () => {
		const segs = buildDocumentSegments(text, [note({ offset: 0 })]);
		expect(segs[0]).toEqual({ kind: 'marker', numbers: [1] });
	});

	it('puts a marker at the very end with no empty trailing text segment', () => {
		const segs = buildDocumentSegments(text, [note({ offset: 9999 })]);
		expect(segs[segs.length - 1]).toEqual({ kind: 'marker', numbers: [1] });
	});

	it('merges notes that snap to the same spot into one marker, sorted by number', () => {
		const segs = buildDocumentSegments(text, [
			note({ offset: 8, createdAt: 2 }),
			note({ offset: 7, createdAt: 1 })
		]);
		const markers = segs.filter((s) => s.kind === 'marker');
		expect(markers).toEqual([{ kind: 'marker', numbers: [1, 2] }]);
	});

	it('orders markers by position in the text, not by note number', () => {
		const segs = buildDocumentSegments(text, [
			note({ offset: 14, createdAt: 1 }), // later in text, created first
			note({ offset: 2, createdAt: 2 })
		]);
		const markers = segs.filter((s) => s.kind === 'marker');
		expect(markers).toEqual([
			{ kind: 'marker', numbers: [2] },
			{ kind: 'marker', numbers: [1] }
		]);
	});
});

describe('buildNoteListEntries', () => {
	it('lists notes in number order and substitutes a placeholder for an empty body', () => {
		const entries = buildNoteListEntries([
			note({ body: '', createdAt: 2, author: 'Bo' }),
			note({ body: 'first', createdAt: 1, author: 'Al' })
		]);
		expect(entries.map((e) => e.number)).toEqual([1, 2]);
		expect(entries[0].body).toBe('first');
		expect(entries[1].body).toBe('(empty note)');
		expect(entries[0].meta).toContain('Al');
	});
});

describe('excerpts table cross-reference', () => {
	it('carries the pin number into the # column', () => {
		const rows = buildDocumentNoteRows(
			[note({ offset: 50, createdAt: 1 }), note({ offset: 5, createdAt: 2 })],
			SAMPLE_TEXT,
			null
		);
		// Sorted by position, but numbered by creation order.
		expect(rows.map((r) => r.number)).toEqual([2, 1]);
		const section = buildDocumentNoteSection(rows);
		const first = section.lines[0];
		expect(first.kind === 'data' && first.cells[0]).toBe('2');
	});
});

describe('buildDocumentSegments — DOCX image tokens', () => {
	const text = 'Before.\n\n![]()\n\nAfter text.';

	it('turns each token into an image segment when the counts match', () => {
		const segs = buildDocumentSegments(text, [], { imageCount: 1 });
		expect(segs.map((s) => s.kind)).toEqual(['text', 'image', 'text']);
		expect(segs[1]).toEqual({ kind: 'image', index: 0 });
	});

	it('numbers images in document order', () => {
		const segs = buildDocumentSegments('a ![]() b ![alt]() c', [], { imageCount: 2 });
		expect(segs.filter((s) => s.kind === 'image')).toEqual([
			{ kind: 'image', index: 0 },
			{ kind: 'image', index: 1 }
		]);
	});

	it('drops the tokens entirely when the counts do not match (never guesses a pairing)', () => {
		const segs = buildDocumentSegments(text, [], { imageCount: 3 });
		expect(segs.some((s) => s.kind === 'image')).toBe(false);
		const joined = segs.map((s) => (s.kind === 'text' ? s.text : '')).join('');
		expect(joined).not.toContain('![]()');
	});

	it('leaves text untouched when no image info is supplied (non-DOCX)', () => {
		const segs = buildDocumentSegments(text, []);
		expect(segs).toEqual([{ kind: 'text', text }]);
	});

	it('moves a pin that lands inside an image token to just after the image', () => {
		const inside = text.indexOf('![]()') + 2;
		const segs = buildDocumentSegments(text, [note({ offset: inside })], { imageCount: 1 });
		const kinds = segs.map((s) => s.kind);
		expect(kinds.indexOf('marker')).toBe(kinds.indexOf('image') + 1);
	});

	it('keeps a note placed before an image before it', () => {
		const segs = buildDocumentSegments(text, [note({ offset: 3 })], { imageCount: 1 });
		const kinds = segs.map((s) => s.kind);
		expect(kinds.indexOf('marker')).toBeLessThan(kinds.indexOf('image'));
	});
});

