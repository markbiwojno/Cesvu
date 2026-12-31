/**
 * src/lib/report/document-notes-report.ts — pure data prep for the
 * "Document Notes Report" PDF (txt / md / docx / non-contract PDF).
 *
 * Closes the gap the Cell Commentary Report (spreadsheet lens) and the
 * Contract Risk Report's inline notes (contract lens) already solved for
 * their own surfaces: exporting the user's pinned prose notes to a portable
 * PDF. This is the document-lens equivalent — no classifier, no clause
 * splitting, no risk/party/date extraction, just notes sorted by DOCUMENT
 * POSITION (reading order) with a surrounding-text excerpt so a reader can
 * tell what each note is about without the original file open.
 *
 * Sort order deliberately differs from Cell Commentary's "newest first"
 * convention: document position is what matters when reading linearly, same
 * as how the notes already render as pins while reading top-to-bottom.
 *
 * No DOM, no Worker dependency — like cell-commentary-report.ts, this is
 * cheap enough (N notes, each an O(1) string slice) to run entirely
 * synchronously on the main thread before handing off to the Worker purely
 * for the PDF draw/save step.
 */

import type {
	ReportTableSection,
	ReportLine,
	DocumentSegment,
	NoteListEntry
} from './pdf-writer.js';
import { IMAGE_TOKEN_RE } from './docx-images.js';
import { explicitPalette, type NoteColor } from '$lib/stores/note-colors.js';

/**
 * The slice of a prose note this module needs — deliberately NOT importing
 * the full `Note`/`notesStore` type here (same reasoning as
 * contract-report.ts's ContractNoteInput: keeps this plain/worker-safe file
 * free of notesStore.svelte.ts's Svelte-runes dependency). The caller
 * (GenerateReportModal.svelte) maps its notes down to this shape.
 */
export interface DocumentNoteInput {
	/** Character offset into workspace.documentText this note is anchored at. */
	offset: number;
	body: string;
	author: string;
	createdAt: number;
	/** The note's pin colour; absent = default yellow. Colours its [n] tag when every note on the tag shares it. */
	color?: NoteColor;
	/**
	 * Which lens dropped the pin. For a PDF this decides how trustworthy
	 * `offset` is: 'contract' offsets are exact text positions, 'document'
	 * (visual viewer) offsets are only a proportional estimate of a click.
	 */
	createdInLens?: 'contract' | 'document';
	/** Exact click position, saved on viewer notes made after this was added. */
	pdf?: { page: number; xFrac: number; yFrac: number };
	/**
	 * Replies in this note's thread, in thread order. They print under the note's number; they
	 * are never numbered, tagged or placed in the text themselves.
	 */
	replies?: DocumentReplyInput[];
}

/** One reply printed beneath its thread's note. */
export interface DocumentReplyInput {
	body: string;
	author: string;
	createdAt: number;
}

export interface DocumentNoteRow {
	/** The note's on-screen pin number (creation order) — see numberNotes(). */
	number: number;
	offset: number;
	/** Surrounding text (±EXCERPT_RADIUS chars), ellipsized at cut points. */
	excerpt: string;
	/**
	 * Approximate 1-based PDF page number, or null when the document has no
	 * page concept (txt/md/docx) or `pageCount` wasn't supplied. Computed
	 * with the SAME proportional offset→page estimate PdfViewer.svelte uses
	 * for its note pins, so this number matches what the user actually saw
	 * on screen — and is equally approximate (see that component's doc
	 * comment on docTextLength for the full caveat).
	 */
	pageNumber: number | null;
	noteBody: string;
	author: string;
	createdAt: number;
	/** Replies in the note's thread, in thread order (empty when there are none). */
	replies: DocumentReplyInput[];
}

/** Characters of context kept on each side of a note's offset. */
const EXCERPT_RADIUS = 60;

/**
 * Build one surrounding-text excerpt for `offset` within `documentText`,
 * trimmed to roughly word boundaries and ellipsized at either end when the
 * excerpt was actually truncated (not just because the note sits near the
 * very start/end of the document).
 */
export function buildExcerpt(documentText: string, offset: number): string {
	const len = documentText.length;
	if (len === 0) return '';
	const center = Math.max(0, Math.min(offset, len));
	let start = Math.max(0, center - EXCERPT_RADIUS);
	let end = Math.min(len, center + EXCERPT_RADIUS);

	// Nudge the start forward to the next word boundary (space) so we don't
	// open mid-word, unless that would swallow the whole excerpt.
	if (start > 0) {
		const nextSpace = documentText.indexOf(' ', start);
		if (nextSpace !== -1 && nextSpace < center) start = nextSpace + 1;
	}
	// Nudge the end backward to the previous word boundary similarly.
	if (end < len) {
		const prevSpace = documentText.lastIndexOf(' ', end);
		if (prevSpace !== -1 && prevSpace > center) end = prevSpace;
	}

	const truncatedStart = start > 0;
	const truncatedEnd = end < len;
	const slice = documentText.slice(start, end).replace(/\s+/g, ' ').trim();
	return `${truncatedStart ? '…' : ''}${slice}${truncatedEnd ? '…' : ''}`;
}

/**
 * Estimate a 1-based page number for `offset` by proportion — the SAME
 * `offset / docTextLength → fraction of pages` math PdfViewer.svelte uses
 * to place its note pins. Returns null when there's no page concept
 * (`pageCount` is null/0) or the document text is empty.
 */
export function estimatePageNumber(
	offset: number,
	documentTextLength: number,
	pageCount: number | null
): number | null {
	if (!pageCount || pageCount <= 0 || documentTextLength <= 0) return null;
	const frac = Math.max(0, Math.min(offset / documentTextLength, 1));
	return Math.max(1, Math.min(pageCount, Math.ceil(frac * pageCount) || 1));
}

export interface NumberedDocumentNote extends DocumentNoteInput {
	/** 1-based pin number, matching the on-screen pins (creation order). */
	number: number;
}

/**
 * Number notes by CREATION order (oldest first) — the same numbering the
 * on-screen pins and NotesPane bubbles use (notesStore sorts by createdAt),
 * so "Note 3" in the PDF is "Note 3" on screen. Array.sort is stable, so
 * same-millisecond notes keep the caller's order (the store's own order).
 */
export function numberNotes(notes: DocumentNoteInput[]): NumberedDocumentNote[] {
	return [...notes]
		.sort((a, b) => a.createdAt - b.createdAt)
		.map((n, i) => ({ ...n, number: i + 1 }));
}

/**
 * Pin number of each note, as a Map keyed by the ORIGINAL note objects (not
 * copies) — so a caller that filters `notes` into subsets can still look up the
 * number each note's on-screen pin has.
 */
export function pinNumbers(notes: DocumentNoteInput[]): Map<DocumentNoteInput, number> {
	const order = notes.map((n, i) => ({ n, i }));
	order.sort((a, b) => a.n.createdAt - b.n.createdAt || a.i - b.i);
	return new Map(order.map(({ n }, rank) => [n, rank + 1]));
}

/**
 * Move a pin offset forward to the end of the word it landed in, so a
 * marker tag is never drawn in the middle of a word. Offsets already on a
 * whitespace boundary (or at the very start/end) are left alone; offsets
 * past the end clamp to the text length.
 */
export function snapToWordEnd(text: string, offset: number): number {
	const len = text.length;
	if (offset <= 0) return 0;
	if (offset >= len) return len;
	if (/\s/.test(text[offset - 1]) || /\s/.test(text[offset])) return offset;
	let i = offset;
	while (i < len && !/\s/.test(text[i])) i++;
	return i;
}

/** One tag position: the snapped text offset and the note numbers sharing it. */
export interface NoteGroup {
	/** Snapped offset into the document text (the tag goes right here). */
	pos: number;
	/** Pin numbers at this spot, ascending. */
	numbers: number[];
	/**
	 * The shared colour of every note on this tag, when they all have the same one; absent when
	 * they differ or none is coloured (the tag then stays yellow).
	 */
	color?: NoteColor;
}

/** The colour a tag takes: the one colour all its notes share, or undefined if they differ. */
function sharedColor(colors: (NoteColor | undefined)[]): NoteColor | undefined {
	const first = colors[0];
	if (first === undefined) return undefined;
	return colors.every((c) => c === first) ? first : undefined;
}

/**
 * Snap every note to a word end and merge notes that land on the same spot.
 * Returned in document order. This is the single definition of "where does
 * note n's tag go" — both the text-reflow report (segments) and the PDF
 * overlay (placements) are built from it.
 */
export function groupNotesByPosition(
	documentText: string,
	notes: DocumentNoteInput[],
	/** Ranges a tag must never land inside (e.g. image tokens): a position
	 *  strictly inside one moves to its end. Sorted, non-overlapping. */
	atomicRanges: Array<{ start: number; end: number }> = [],
	/** Use these pin numbers instead of numbering `notes` by creation order —
	 *  needed when `notes` is a SUBSET of the document's notes, so a filtered
	 *  note keeps the number its on-screen pin has. */
	numberFor?: (note: DocumentNoteInput) => number
): NoteGroup[] {
	const byPos = new Map<number, { number: number; color: NoteColor | undefined }[]>();
	const numbered = numberFor
		? notes.map((n) => ({ offset: n.offset, number: numberFor(n), color: n.color }))
		: numberNotes(notes).map((n) => ({ offset: n.offset, number: n.number, color: n.color }));
	for (const n of numbered) {
		let pos = snapToWordEnd(documentText, n.offset);
		const inside = atomicRanges.find((r) => pos > r.start && pos < r.end);
		if (inside) pos = inside.end;
		const entry = { number: n.number, color: n.color };
		const existing = byPos.get(pos);
		if (existing) existing.push(entry);
		else byPos.set(pos, [entry]);
	}
	return [...byPos.keys()]
		.sort((a, b) => a - b)
		.map((pos) => {
			const members = byPos.get(pos)!.sort((a, b) => a.number - b.number);
			const color = sharedColor(members.map((m) => m.color));
			return { pos, numbers: members.map((m) => m.number), ...(color ? { color } : {}) };
		});
}

/**
 * Split the document into alternating text / marker segments for the
 * full-document report. Notes that snap to the same position share one
 * marker (`[2][5]`). Segments are built from the ORIGINAL text — the PDF
 * writer sanitizes each text segment itself — so offsets can never drift
 * when the font can't render a character and it is replaced.
 */
export function buildDocumentSegments(
	documentText: string,
	notes: DocumentNoteInput[],
	/**
	 * DOCX only: how many images were recovered. When it equals the number of
	 * `![alt]()` tokens in the text, each token becomes an `image` segment (the
	 * n-th token = the n-th image); on any mismatch the tokens are dropped
	 * instead (never guess at a pairing). Omit for non-DOCX text.
	 */
	opts?: { imageCount: number }
): DocumentSegment[] {
	const tokens: Array<{ start: number; end: number }> = [];
	if (opts) {
		for (const m of documentText.matchAll(IMAGE_TOKEN_RE)) {
			tokens.push({ start: m.index!, end: m.index! + m[0].length });
		}
	}
	const pair = !!opts && tokens.length === opts.imageCount;

	/** Push text[a, b) with any image tokens inside it split out. */
	const pushText = (segments: DocumentSegment[], a: number, b: number) => {
		let at = a;
		for (let i = 0; i < tokens.length; i++) {
			const t = tokens[i];
			if (t.start < a || t.end > b) continue;
			if (t.start > at) segments.push({ kind: 'text', text: documentText.slice(at, t.start) });
			if (pair) segments.push({ kind: 'image', index: i });
			at = t.end;
		}
		if (b > at) segments.push({ kind: 'text', text: documentText.slice(at, b) });
	};

	const segments: DocumentSegment[] = [];
	let cursor = 0;
	for (const g of groupNotesByPosition(documentText, notes, tokens)) {
		if (g.pos > cursor) pushText(segments, cursor, g.pos);
		segments.push({ kind: 'marker', numbers: g.numbers, ...(g.color ? { color: g.color } : {}) });
		cursor = g.pos;
	}
	if (cursor < documentText.length) pushText(segments, cursor, documentText.length);
	return segments;
}

/** The end-of-document "Notes" list: one entry per note, in number order. */
export function buildNoteListEntries(notes: DocumentNoteInput[]): NoteListEntry[] {
	return numberNotes(notes).map((n) => ({
		number: n.number,
		...(n.color ? { color: n.color } : {}),
		body: n.body || '(empty note)',
		meta: `${n.author} · ${new Date(n.createdAt).toLocaleString()}`,
		...(n.replies && n.replies.length > 0
			? {
					replies: n.replies.map((r) => ({
						body: r.body || '(empty reply)',
						meta: `${r.author} · ${new Date(r.createdAt).toLocaleString()}`
					}))
				}
			: {})
	}));
}

/**
 * Build one {@link DocumentNoteRow} per prose note, sorted by DOCUMENT
 * POSITION ascending (reading order) — see this module's doc comment for
 * why that differs from Cell Commentary's newest-first convention.
 */
export function buildDocumentNoteRows(
	notes: DocumentNoteInput[],
	documentText: string,
	pageCount: number | null
): DocumentNoteRow[] {
	const rows: DocumentNoteRow[] = numberNotes(notes).map((n) => ({
		number: n.number,
		offset: n.offset,
		excerpt: buildExcerpt(documentText, n.offset),
		pageNumber: estimatePageNumber(n.offset, documentText.length, pageCount),
		noteBody: n.body,
		author: n.author,
		createdAt: n.createdAt,
		replies: n.replies ?? []
	}));

	rows.sort((a, b) => a.offset - b.offset);
	return rows;
}

/**
 * Build the single table section pdf-writer.ts draws for this report. Omits
 * the "Page (approx.)" column entirely for txt/md/docx (no `pageNumber` on
 * any row) rather than showing an all-blank column.
 */
export function buildDocumentNoteSection(rows: DocumentNoteRow[]): ReportTableSection {
	const hasPages = rows.some((r) => r.pageNumber !== null);
	const columns = hasPages
		? ['#', 'Page (approx.)', 'Excerpt', 'Note']
		: ['#', 'Excerpt', 'Note'];

	// A note's cell holds its replies after the note body, each on its own "Reply: author: text" run.
	const noteText = (r: DocumentNoteRow) =>
		[r.noteBody || '(empty note)', ...r.replies.map((rep) => `Reply: ${rep.author}: ${rep.body || '(empty reply)'}`)].join(' ');
	const lines: ReportLine[] = rows.map((r) => ({
		kind: 'data',
		cells: hasPages
			? [
					String(r.number),
					r.pageNumber !== null ? String(r.pageNumber) : '—',
					r.excerpt || '(no surrounding text)',
					noteText(r)
				]
			: [String(r.number), r.excerpt || '(no surrounding text)', noteText(r)]
	}));

	const columnSamples = columns.map((_, i) =>
		lines.slice(0, 20).map((l) => (l.kind === 'group-header' ? l.label : (l.cells[i] ?? '')))
	);
	return { heading: 'Notes (in reading order)', columns, columnSamples, lines };
}
