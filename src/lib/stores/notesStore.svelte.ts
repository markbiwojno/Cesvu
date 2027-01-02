/**
 * src/lib/stores/notesStore.svelte.ts — user note-taking on contracts.
 *
 * A note is a free-text comment the user pins to a stable anchor. Two anchor
 * kinds are supported:
 *   - 'prose':  a character offset in the contract text (the original case)
 *   - 'cell':   a { sheet, column, rowIndex } coordinate in a tabular sheet
 *               (the CSV/Excel workbench)
 *
 * Notes render as numbered pins over the document/table (left pane) and as
 * editable chat-style bubbles in the Notes pane (right pane). Both anchor
 * kinds share the same `NotesPane` UI; the only difference is the anchor
 * chip in the bubble and the scroll/highlight target on click.
 *
 * Persistence:
 *   Notes are stored as {@link DocumentAnnotation} records in the active
 *   document's `annotations` array (see schema.ts — the field was reserved for
 *   exactly this). They are written to IndexedDB via updateDocument(), survive
 *   reload/re-open, and will be carried into the encrypted `.cesvu` export when
 *   that lands (annotations travel inside the payload, ContentType 0x02).
 *
 *   This is a module-level runes store (not a component) so the note list
 *   survives component unmount/remount while the user toggles panes. It is bound
 *   to a single active document at a time via bindDocument(); switching docs
 *   flushes nothing (each mutation persists eagerly) and reloads the new list.
 *
 * Author:
 *   v1 has no authentication, so every note is authored as "You". The author
 *   field exists for forward-compatibility with multi-party annotations.
 */

import type { DocumentAnnotation, NoteHistoryEntry, PdfPinPosition } from '$lib/schema.js';
import { appendHistory, snapshotOf, type NoteSnapshot } from '$lib/stores/note-history.js';
import { getDocument, updateDocument } from '$lib/stores/contract-store.svelte.js';
import { newId } from '$lib/utils/id.js';
import { parseNoteColor, type NoteColor } from '$lib/stores/note-colors.js';
import { DEFAULT_AUTHOR } from '$lib/stores/note-default-author.js';
import { parseNoteSort, DEFAULT_NOTE_SORT, type NoteSort } from '$lib/stores/note-sort.js';
import { removeThread, hasResolvedAncestor, sameAuthor, threadIds } from '$lib/stores/note-replies.js';
import { canEditBody, parseEditMode, type EditMode } from '$lib/stores/note-edit-mode.js';
import {
	rangeContains,
	rangesIntersect,
	subtractRange,
	rowAnchorContains,
	rowAnchorsIntersect,
	subtractRowAnchor,
	type RangeAnchor,
	type RowAnchor
} from '$lib/stores/note-range.js';

export type { RangeAnchor, RowAnchor } from '$lib/stores/note-range.js';


/** Cell-anchor payload. `rowIndex = -1` means the whole column. */
export type CellAnchor = { kind: 'cell'; sheet: string; column: string; rowIndex: number };
/** Prose-anchor payload. `offset` is a character offset into the document text. */
export type ProseAnchor = { kind: 'prose'; offset: number; pdf?: PdfPinPosition };
/** Discriminated union over both kinds. */
export type NoteAnchor = ProseAnchor | CellAnchor | RangeAnchor | RowAnchor;

/** A note as used by the UI. The structured `anchor` carries the location
 *  (prose offset or cell coordinate) regardless of which surface rendered
 *  the note. */
export interface Note {
	id: string;
	/** Structured location. Prose = char offset, cell = grid coordinate. */
	anchor: NoteAnchor;
	/**
	 * Which lens this note's pin was originally dropped in — 'contract'
	 * (ClauseHighlighter, exact) or 'document' (PdfViewer, approximate —
	 * PDF only). Undefined for notes created before this field existed, or
	 * for cell notes (spreadsheet lenses have no positional-drift issue).
	 * Used to warn the user when a PDF note is being viewed in the OTHER
	 * lens from the one it was created in, where the pin is only an
	 * approximate proportional-offset placement (see PdfViewer.svelte).
	 */
	createdInLens?: 'contract' | 'document';
	/** Self-reported author (always "You" in v1). */
	author: string;
	/** The note body. */
	body: string;
	/** ms epoch — creation. */
	createdAt: number;
	/** Pin colour in the CSV/Excel views. Undefined = the default yellow. */
	color?: NoteColor;
	/** The id of the note this replies to. Absent on top-level notes. */
	replyTo?: string;
	/**
	 * (optional) True once this note's thread is resolved. Resolved notes are read-only and cannot be
	 * replied to. Absent = open.
	 */
	resolved?: boolean;
	/** True when hidden from the Notes pane (and its pins). Hiding also hides replies. */
	hidden?: boolean;
	/** Earlier versions of the text and colour, oldest first. Written at export or import. */
	history?: NoteHistoryEntry[];
}

/* Default author for v1 (no auth): see note-default-author.ts. */

/** localStorage key for the user's self-set display name (v1.6+). */
const AUTHOR_NAME_KEY = 'cesvu:authorName';

/**
 * Read the user's stored display name, falling back to {@link DEFAULT_AUTHOR}
 * when unset or when localStorage is unavailable (e.g. SSR, privacy mode).
 * This is the name stamped onto NEW notes going forward — it does NOT
 * retroactively change any already-created note's `author` field.
 */
function readStoredAuthorName(): string {
	try {
		const stored = localStorage.getItem(AUTHOR_NAME_KEY);
		return stored && stored.trim() ? stored : DEFAULT_AUTHOR;
	} catch {
		return DEFAULT_AUTHOR;
	}
}

/** Reactive mirror of the stored name so the Notes pane and its popover re-render on rename. */
let authorName = $state(readStoredAuthorName());

function getStoredAuthorName(): string {
	return authorName;
}

/** localStorage key for the colour given to NEW notes. Absent means the default yellow. */
const DEFAULT_COLOR_KEY = 'cesvu:defaultNoteColor';

function readDefaultNoteColor(): NoteColor | undefined {
	try {
		return parseNoteColor(localStorage.getItem(DEFAULT_COLOR_KEY));
	} catch {
		return undefined;
	}
}

/** Mirrored in $state\ so the Notes pane re-renders when the default changes. */
let defaultNoteColor = $state<NoteColor | undefined>(readDefaultNoteColor());

/** Colour new notes start with; undefined is the default yellow. */
function getDefaultNoteColor(): NoteColor | undefined {
	return defaultNoteColor;
}

/** Choose the colour for future notes (undefined = yellow). Existing notes are untouched. */
function setDefaultNoteColor(color: NoteColor | undefined): void {
	defaultNoteColor = color;
	try {
		if (color) localStorage.setItem(DEFAULT_COLOR_KEY, color);
		else localStorage.removeItem(DEFAULT_COLOR_KEY);
	} catch {
		// localStorage unavailable - the choice still applies for this session.
	}
}

/** Spread into a new note: yellow adds nothing, so yellow notes are stored exactly as before. */
function defaultColorFields(): { color?: NoteColor } {
	return defaultNoteColor ? { color: defaultNoteColor } : {};
}

/**
 * Persist the user's display name for future notes. Empty/whitespace-only
 * input clears the override (falls back to {@link DEFAULT_AUTHOR} again).
 */
function setStoredAuthorName(name: string): void {
	const trimmed = name.trim();
	authorName = trimmed || DEFAULT_AUTHOR;
	try {
		if (trimmed) localStorage.setItem(AUTHOR_NAME_KEY, trimmed);
		else localStorage.removeItem(AUTHOR_NAME_KEY);
	} catch {
		// localStorage unavailable - the name still applies for this session.
	}
}

// ── State ────────────────────────────────────────────────────────────────────

/** localStorage key for the Notes pane sort order. Absent means newest first. */
const NOTE_SORT_KEY = 'cesvu:noteSort';

function readNoteSort(): NoteSort {
	try {
		return parseNoteSort(localStorage.getItem(NOTE_SORT_KEY));
	} catch {
		return DEFAULT_NOTE_SORT;
	}
}

/** Mirrored in $state so the Notes pane re-sorts when the choice changes. */
let noteSort = $state<NoteSort>(readNoteSort());

/** How the Notes pane lists notes. Display only; creation order is unchanged. */
function getNoteSort(): NoteSort {
	return noteSort;
}

/** Choose the Notes pane sort order and remember it for future sessions. */
function setNoteSort(sort: NoteSort): void {
	noteSort = sort;
	try {
		localStorage.setItem(NOTE_SORT_KEY, sort);
	} catch {
		// localStorage unavailable - the choice still applies for this session.
	}
}

/** localStorage key for the Annotate / Edit mode. Absent means Annotate. Persists across reloads. */
const EDIT_MODE_KEY = 'cesvu:editMode';

function readEditMode(): EditMode {
	try {
		return parseEditMode(localStorage.getItem(EDIT_MODE_KEY));
	} catch {
		return 'annotate';
	}
}

/** Mirrored in $state so the Notes pane re-renders when the mode changes. */
let editMode = $state<EditMode>(readEditMode());

/** Choose Annotate or Edit mode and remember it for future sessions. */
function setEditMode(mode: EditMode): void {
	editMode = mode;
	try {
		localStorage.setItem(EDIT_MODE_KEY, mode);
	} catch {
		// localStorage unavailable - the choice still applies for this session.
	}
}

let notes = $state<Note[]>([]);
/** The document id these notes belong to. null = unbound (in-memory only). */
let activeDocId = $state<string | null>(null);
/**
 * Text and colour of each note at the last export or import. Memory only, never written to the file.
 * Compared against the current notes at the next export to decide which history entries to add.
 */
let snapshot: NoteSnapshot = new Map();

// ── Persistence (IndexedDB, best-effort) ─────────────────────────────────────

/**
 * Encode a UI Note as the persisted DocumentAnnotation. We store BOTH
 * forms so old readers that only know `anchorId` still work, and new
 * readers can use the structured `anchor` for kind-aware rendering.
 *
 *   - prose note: anchorId = "<offset>" (legacy), anchor = { kind: 'prose', offset }
 *   - cell note:  anchorId = "cell://<sheet>/<column>/<rowIndex>", anchor = structured
 */
function toAnnotation(n: Note): DocumentAnnotation {
	let anchorId: string;
	if (n.anchor.kind === 'prose') {
		anchorId = String(n.anchor.offset);
	} else if (n.anchor.kind === 'range') {
		// Opaque legacy id for old readers; the structured `anchor` carries the real data.
		anchorId = `range://${encodeURIComponent(n.anchor.sheet)}/${n.anchor.cols.length}`;
	} else if (n.anchor.kind === 'row') {
		anchorId = `row://${encodeURIComponent(n.anchor.sheet)}/${n.anchor.runs.length}`;
	} else {
		const { sheet, column, rowIndex } = n.anchor;
		anchorId = `cell://${encodeURIComponent(sheet)}/${encodeURIComponent(column)}/${rowIndex}`;
	}
	return {
		id: n.id,
		anchorId,
		anchor: n.anchor,
		createdInLens: n.createdInLens,
		author: n.author,
		body: n.body,
		createdAt: n.createdAt,
		...(n.color ? { color: n.color } : {}),
		...(n.replyTo ? { replyTo: n.replyTo } : {}),
		...(n.resolved ? { resolved: true } : {}),
		...(n.hidden ? { hidden: true } : {}),
		...(n.history?.length ? { history: n.history } : {})
	};
}

/** Decode a persisted DocumentAnnotation back into a UI Note. The new
 *  `anchor` field wins; we fall back to the legacy `anchorId` string
 *  for notes written before v1.5. */
function fromAnnotation(a: DocumentAnnotation): Note {
	const note = a.anchor ? noteFromAnchor(a.id, a.anchor, a) : noteFromAnchorId(a.id, a.anchorId, a);
	const color = parseNoteColor(a.color);
	const coloured = color ? { ...note, color } : note;
	const replied = typeof a.replyTo === 'string' && a.replyTo ? { ...coloured, replyTo: a.replyTo } : coloured;
	const resolved = a.resolved === true ? { ...replied, resolved: true } : replied;
	const hidden = a.hidden === true ? { ...resolved, hidden: true } : resolved;
	return a.history?.length ? { ...hidden, history: a.history } : hidden;
}

/** Build a Note from a structured anchor. */
function noteFromAnchor(
	id: string,
	anchor: NoteAnchor,
	a: DocumentAnnotation
): Note {
	return {
		id,
		anchor,
		createdInLens: a.createdInLens,
		author: a.author || DEFAULT_AUTHOR,
		body: a.body,
		createdAt: a.createdAt
	};
}

/** Build a Note from a legacy anchorId string. Two prefixes are recognized:
 *  "cell://" → cell anchor (sheet/column/rowIndex URL-encoded), anything
 *  else → numeric char offset (prose). */
function noteFromAnchorId(
	id: string,
	anchorId: string,
	a: DocumentAnnotation
): Note {
	if (anchorId.startsWith('cell://')) {
		const rest = anchorId.slice('cell://'.length);
		const parts = rest.split('/');
		if (parts.length === 3) {
			const sheet = decodeURIComponent(parts[0]);
			const column = decodeURIComponent(parts[1]);
			const rowIndex = Number.parseInt(parts[2], 10);
			return {
				id,
				anchor: { kind: 'cell', sheet, column, rowIndex: Number.isFinite(rowIndex) ? rowIndex : 0 },
				author: a.author || DEFAULT_AUTHOR,
				body: a.body,
				createdAt: a.createdAt
			};
		}
	}
	const offset = Number.parseInt(anchorId, 10);
	return {
		id,
		anchor: { kind: 'prose', offset: Number.isFinite(offset) ? offset : 0 },
		author: a.author || DEFAULT_AUTHOR,
		body: a.body,
		createdAt: a.createdAt
	};
}

/** Write the current note list to the bound document. Fire-and-forget. */
function persist() {
	if (activeDocId === null) return;
	const annotations = notes.map(toAnnotation);
	updateDocument(activeDocId, { annotations }).catch((err: unknown) =>
		console.warn('[notesStore] persist failed:', err)
	);
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Bind to a document and load its persisted notes. Called when a contract
 * opens or resumes. A null id unbinds (notes stay in-memory only — e.g. when
 * IndexedDB was unavailable so beginContract never set an id).
 *
 * Returns `true` ONLY when notes were actually RESTORED from a persisted
 * record (the `saved.length > 0` branch below) — i.e. this call represents a
 * genuine "the user is (re)opening an existing annotated document" event.
 * Returns `false` for every other case: unbinding (`id === null`), a
 * same-id no-op, the MIGRATE branch (a brand-new record that just received
 * its id for the FIRST time via beginContract() — see that branch's comment),
 * and a genuinely new/empty document.
 *
 * WHY THIS DISTINCTION MATTERS (consumed by Workspace.svelte's
 * autoOpenNotesIfAny — see its doc comment for the full story): `id` going
 * from null to non-null does NOT always mean "a document was (re)opened."
 * It ALSO happens the very first time a user clicks Share/Export on a
 * document they've been working on all session — beginContract() persists
 * it for the first time right then, with whatever in-memory notes already
 * exist, in whatever lens the user happens to currently be in. Without this
 * return value, a caller watching `activeContractId` alone can't tell "the
 * user just reopened an annotated file" apart from "the user just exported
 * a file they were already actively editing" — and reacting to the latter
 * as though it were the former (e.g. forcing a lens switch) would yank the
 * user out of whatever they were doing, right as they click Share.
 */
async function bindDocument(id: string | null): Promise<boolean> {
	// Idempotent: binding to the SAME document is a no-op. Notes are bound to
	// the DOCUMENT, not the active lens, so toggling contract ⇄ document (which
	// re-fires the binding effect with an unchanged id) must NOT clear the
	// in-memory list and reload from the store. Wiping here was what made notes
	// vanish on a lens switch.
	if (id === activeDocId) return false;

	const prevId = activeDocId;
	const hadNotes = notes.length > 0;
	activeDocId = id;

	if (id === null) {
		notes = [];
		snapshot = new Map();
		return false;
	}

	try {
		const rec = await getDocument(id);
		const saved = rec && Array.isArray(rec.annotations) ? rec.annotations : [];
		if (saved.length > 0) {
			// Restore the document's persisted notes. This is the ONLY branch
			// that represents a genuine "reopened an existing annotated
			// document" event — see this function's doc comment.
			notes = saved.map(fromAnnotation).sort(sortByAnchor);
			snapshot = snapshotOf(notes);
			return true;
		} else if (prevId === null && hadNotes) {
			// MIGRATE: a freshly-uploaded file took notes BEFORE it had a persisted
			// record (activeDocId was null, so persist() no-oped). It just acquired
			// a real id (the first Export creates the record). Flush the in-memory
			// notes into the new record rather than clearing them — otherwise the
			// notes never make it into the .cesvu export. `notes` stays as-is.
			// NOT a "reopen" — this document was never closed, so returns false.
			persist();
			return false;
		} else {
			// New document with no saved notes → start clean.
			notes = [];
			snapshot = new Map();
			return false;
		}
	} catch (err) {
		console.warn('[notesStore] load failed:', err);
		return false;
	}
}



/** Sort comparator: CREATION ORDER (oldest first).
 *
 *  Notes — prose AND cell — are ordered by `createdAt`, so the numbered pins
 *  and NotesPane bubbles count in the order the user CREATED them, not by where
 *  they sit in the document/sheet. This is what the user expects: "note 1" is
 *  the first note you made, "note 2" the second, regardless of which row/cell
 *  each lands on. (An earlier version sorted by reading position — sheet, then
 *  rowIndex, then column — which made the numbers jump around relative to the
 *  order the notes were actually added.)
 *
 *  Ties on createdAt (same-millisecond creation) fall back to the note id so the
 *  order stays stable and deterministic across reloads. */
function sortByAnchor(a: Note, b: Note): number {
	if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}


/** Insert a note into the list keeping it ordered by the sortByAnchor
 *  comparator. The notes array isn't a priority structure, but keeping it
 *  sorted makes the NotesPane rendering deterministic and helps the
 *  scroll-to-note lookup in O(log n). */
function insertSorted(note: Note) {
	const idx = notes.findIndex((n) => sortByAnchor(n, note) > 0);
	if (idx === -1) notes = [...notes, note];
	else notes = [...notes.slice(0, idx), note, ...notes.slice(idx)];
}

/**
 * Add a new prose note pinned at `offset`. Returns the created note so the
 * caller (the document pane) can immediately request the composer to focus
 * it. The body starts empty; the user types it in the Insights composer.
 *
 * `createdInLens` records which reading surface dropped the pin
 * ('contract' from ClauseHighlighter, 'document' from PdfViewer). It's only
 * meaningful for PDFs — PdfViewer's pin is an approximate proportional
 * placement, while ClauseHighlighter's is an exact DOM-offset placement, so
 * a PDF note viewed in the OTHER lens from the one it was created in may
 * show its pin in a visibly different spot. Callers for non-PDF surfaces
 * (DocumentHighlighter) omit this — both lenses render identical text
 * there, so there's no positional drift to flag.
 */
function addNote(
	offset: number,
	body = '',
	createdInLens?: 'contract' | 'document',
	/** Exact PDF click position (visual viewer only) — see PdfPinPosition. */
	pdf?: PdfPinPosition
): Note {
	const note: Note = {
		id: newId('note'),
		anchor: pdf ? { kind: 'prose', offset, pdf } : { kind: 'prose', offset },
		createdInLens,
		author: getStoredAuthorName(),
		body,
		createdAt: Date.now(),
		...defaultColorFields()
	};
	insertSorted(note);
	persist();
	return note;
}

/**
 * Add a new cell note pinned to a { sheet, column, rowIndex } coordinate.
 * Used by the CSV/Excel workbench. `rowIndex = -1` produces a column-level
 * note (no specific row). The body starts empty; the user types it in the
 * Notes pane.
 */
function addNoteForCell(
	sheet: string,
	column: string,
	rowIndex: number,
	body = ''
): Note {
	const note: Note = {
		id: newId('note'),
		anchor: { kind: 'cell', sheet, column, rowIndex },
		author: getStoredAuthorName(),
		body,
		createdAt: Date.now(),
		...defaultColorFields()
	};
	insertSorted(note);
	persist();
	return note;
}

/**
 * Lookup: all notes anchored to a specific cell. Returns the array (possibly
 * empty) — the table viewer uses this to decide whether to render a pin in
 * the cell's top-right corner. The lookup is O(n) over the note list, but
 * the per-file note count is small (users mark dozens, not millions).
 */
function notesForCell(sheet: string, column: string, rowIndex: number): Note[] {
	return visibleOnly().filter(
		(n) =>
			n.anchor.kind === 'cell' &&
			n.anchor.sheet === sheet &&
			n.anchor.column === column &&
			n.anchor.rowIndex === rowIndex
	);
}

/** Lookup: all notes anchored to a specific column (including column-level
 *  notes where rowIndex = -1). The table viewer calls this per column to
 *  decide whether to render a pin next to the column header. */
function notesForColumn(sheet: string, column: string): Note[] {
	return visibleOnly().filter(
		(n) => n.anchor.kind === 'cell' && n.anchor.sheet === sheet && n.anchor.column === column
	);
}

/** Add ONE note covering many cells (multi-select). Body starts empty. */
function addNoteForRange(range: RangeAnchor, body = ''): Note {
	const note: Note = {
		id: newId('note'),
		anchor: range,
		author: getStoredAuthorName(),
		body,
		createdAt: Date.now(),
		...defaultColorFields()
	};
	insertSorted(note);
	persist();
	return note;
}

/** Notes (single-cell or range) that touch at least one selected cell. */
function notesTouchingRange(sel: RangeAnchor): Note[] {
	return visibleOnly().filter((n) => {
		const a = n.anchor;
		if (a.kind === 'range') return rangesIntersect(a, sel);
		if (a.kind !== 'cell' || a.rowIndex < 0) return false;
		return rangeContains(sel, a.sheet, a.column, a.rowIndex);
	});
}

/**
 * REPLACE the annotation on every selected cell with ONE new note: the selected cells are taken
 * out of any note that covers them (single-cell notes on them are deleted, range notes are
 * shrunk or split, emptied ones removed), then a single range note is added for the selection.
 * Notes keep their ids/bodies for the cells outside the selection.
 */
function replaceNotesForRange(sel: RangeAnchor, body = ''): Note {
	const next: Note[] = [];
	for (const n of notes) {
		const a = n.anchor;
		if (a.kind === 'range') {
			const rest = subtractRange(a, sel);
			if (rest) next.push(rest === a ? n : { ...n, anchor: rest });
		} else if (a.kind === 'cell' && a.rowIndex >= 0 && rangeContains(sel, a.sheet, a.column, a.rowIndex)) {
			continue;
		} else next.push(n);
	}
	notes = next;
	return addNoteForRange(sel, body);
}

/**
 * Add ONE note on whole rows (picked through their row numbers). Cell and multi-cell notes on those
 * rows are KEPT; only earlier row notes lose the rows now covered (so a row has at most one row note,
 * like "Replace note" does for cells). Emptied row notes are removed.
 */
function addNoteForRows(row: RowAnchor, body = ''): Note {
	const next: Note[] = [];
	for (const n of notes) {
		const a = n.anchor;
		if (a.kind === 'row') {
			const rest = subtractRowAnchor(a, row);
			if (rest) next.push(rest === a ? n : { ...n, anchor: rest });
		} else next.push(n);
	}
	notes = next;
	const note: Note = {
		id: newId('note'),
		anchor: row,
		author: getStoredAuthorName(),
		body,
		createdAt: Date.now(),
		...defaultColorFields()
	};
	insertSorted(note);
	persist();
	return note;
}

/** Row notes that cover at least one of the selected rows. */
function rowNotesTouching(sel: RowAnchor): Note[] {
	return visibleOnly().filter((n) => n.anchor.kind === 'row' && rowAnchorsIntersect(n.anchor, sel));
}

/** Row notes covering one row of a sheet. */
function notesForRowIndex(sheet: string, rowIndex: number): Note[] {
	return visibleOnly().filter((n) => n.anchor.kind === 'row' && rowAnchorContains(n.anchor, sheet, rowIndex));
}

/**
 * Add a reply to any note, including another reply. The reply shares the top-level note's
 * anchor, so it sits in the same place on the document. Unknown parents return null. The
 * author is always the stored display name and is not checked against the parent's.
 */
function addReply(parentId: string, body = ''): Note | null {
	const parent = notes.find((n) => n.id === parentId);
	if (!parent || parent.resolved || parent.hidden) return null;
	const note: Note = {
		id: newId('note'),
		anchor: parent.anchor,
		replyTo: parent.id,
		author: getStoredAuthorName(),
		body,
		createdAt: Date.now()
	};
	insertSorted(note);
	persist();
	return note;
}

/** True when the note with this id is resolved (read-only). */
function isResolved(id: string): boolean {
	return notes.some((n) => n.id === id && n.resolved === true);
}

/** True when the note is resolved or hidden. Its text, author and colour can't be changed. */
function isLocked(id: string): boolean {
	return notes.some((n) => n.id === id && (n.resolved === true || n.hidden === true));
}

/** Notes that are not hidden. Pins, counts, search and reports all read from this set. */
function visibleOnly(): Note[] {
	return notes.filter((n) => !n.hidden);
}

/**
 * True when the note was written under the current display name. This is a convention, not access
 * control: the name is typed, so anyone can type another person's name. Permanent delete is limited
 * to this check. Colour, hide and restore are open to any name.
 */
function isOwnNote(id: string): boolean {
	const n = notes.find((x) => x.id === id);
	return !!n && sameAuthor(authorName, n.author);
}

/**
 * True when the current mode and display name allow this note's text to change. Own notes mode
 * allows only notes under the current name. Edit mode allows any note. Resolved and hidden notes
 * are locked in both.
 */
function canEditNote(id: string): boolean {
	const n = notes.find((x) => x.id === id);
	if (!n) return false;
	return canEditBody({ mode: editMode, currentName: authorName, author: n.author, locked: isLocked(id) });
}

/**
 * Replace a note's body. No-op if the id is unknown, or if the current mode does not allow it (see
 * {@link canEditNote}). The author never changes, in either mode.
 */
function updateNote(id: string, body: string) {
	if (!canEditNote(id)) return;
	notes = notes.map((n) => (n.id === id ? { ...n, body } : n));
	persist();
}

/**
 * Record history for every note whose text or colour changed since the last export or import, then
 * take a new baseline. Call this immediately before writing the file. Editor = the display name in
 * use now. Notes created since the last baseline have no entry yet, so they get none.
 */
function recordExportHistory(): void {
	notes = appendHistory(notes, snapshot, getStoredAuthorName());
	snapshot = snapshotOf(notes);
	persist();
}

/**
 * Bring in the notes from an imported file. If the same document is already open, each open note
 * whose text or colour differs from the file gets a history entry holding the open version, with
 * the current display name as editor. Open notes that the file doesn't contain are kept. The file's
 * notes then become the new baseline. For a different document, nothing is compared. bindDocument
 * restores the file's notes and sets the baseline.
 */
function adoptImportedNotes(id: string, imported: DocumentAnnotation[]): void {
	if (id !== activeDocId) return;
	const open = new Map(notes.map((n) => [n.id, n] as const));
	const incoming = imported.map(fromAnnotation).map((n): Note => {
		const mine = open.get(n.id);
		if (!mine) return n;
		const mineColor = mine.color ?? 'yellow';
		const mineHidden = mine.hidden === true;
		if (mine.body === n.body && mineColor === (n.color ?? 'yellow') && mineHidden === (n.hidden === true)) return n;
		const longer = (mine.history?.length ?? 0) >= (n.history?.length ?? 0) ? mine.history : n.history;
		const entry: NoteHistoryEntry = {
			editor: getStoredAuthorName(),
			body: mine.body,
			color: mineColor,
			...(mineHidden ? { hidden: true } : {})
		};
		return { ...n, history: [...(longer ?? []), entry] };
	});
	const incomingIds = new Set(incoming.map((n) => n.id));
	notes = [...incoming, ...notes.filter((n) => !incomingIds.has(n.id))].sort(sortByAnchor);
	snapshot = snapshotOf(notes);
	persist();
}

/** Set (or with undefined, clear back to yellow) a note's pin colour. */
function setColor(id: string, color: NoteColor | undefined) {
	if (isLocked(id)) return;
	notes = notes.map((n) => {
		if (n.id !== id) return n;
		const { color: _old, ...rest } = n;
		return color ? { ...rest, color } : rest;
	});
	persist();
}

/**
 * Mark a thread resolved, or reopen it. Marking a note also marks every reply beneath it. Reopening
 * is refused while an ancestor is still resolved. No-op if the id is unknown.
 */
function setResolved(id: string, resolved: boolean) {
	if (!notes.some((n) => n.id === id)) return;
	if (!resolved && hasResolvedAncestor(notes, id)) return;
	const thread = threadIds(notes, id);
	notes = notes.map((n) => (thread.has(n.id) ? { ...n, resolved } : n));
	persist();
}

/**
 * Permanently delete a note and every reply beneath it. Removing the record also removes its
 * text and history from the file, so this cannot be undone. Refused while the note is resolved.
 */
function removeNote(id: string) {
	if (isResolved(id) || !isOwnNote(id)) return;
	notes = removeThread(notes, id);
	persist();
}

/**
 * Hide a note and every reply beneath it. Hidden notes stay in the file. Refused while the note is
 * resolved, matching delete. Unknown ids are a no-op.
 */
function hideNote(id: string) {
	if (isResolved(id)) return;
	const thread = threadIds(notes, id);
	notes = notes.map((n) => (thread.has(n.id) ? { ...n, hidden: true } : n));
	persist();
}

/** Un-hide a note and every reply beneath it. Unknown ids are a no-op. */
function restoreNote(id: string) {
	const thread = threadIds(notes, id);
	notes = notes.map((n) => {
		if (!thread.has(n.id) || !n.hidden) return n;
		const { hidden: _hidden, ...rest } = n;
		return rest;
	});
	persist();
}

/** Drop all notes (e.g. on workspace reset). Does NOT persist by default. */
function clear() {
	notes = [];
	snapshot = new Map();
	activeDocId = null;
}

export const notesStore = {
	/** Notes shown in the pane, pins and reports. Hidden notes are excluded (see allNotes). */
	get notes() {
		return visibleOnly();
	},
	/** Every note, including hidden ones. Used by the Hidden view and the saved file. */
	get allNotes() {
		return notes;
	},
	/** Every note, hidden or not. Share and the "has notes" checks use this: hidden notes still travel in the file. */
	get count() {
		return notes.length;
	},
	/** Notes in the default view (unresolved and resolved, no hidden). Drives the visible Notes badge. */
	get visibleCount() {
		return visibleOnly().length;
	},
	get activeDocId() {
		return activeDocId;
	},
	bindDocument,
	addNote,
	addNoteForCell,
	addNoteForRange,
	replaceNotesForRange,
	notesTouchingRange,
	addNoteForRows,
	addReply,
	rowNotesTouching,
	notesForRowIndex,
	notesForCell,
	notesForColumn,
	updateNote,
	canEditNote,
	isOwnNote,
	recordExportHistory,
	adoptImportedNotes,
	getEditMode: () => editMode,
	setEditMode,
	setColor,
	setResolved,
	removeNote,
	hideNote,
	restoreNote,
	clear,
	getStoredAuthorName,
	setStoredAuthorName,
	getDefaultNoteColor,
	setDefaultNoteColor,
	getNoteSort,
	setNoteSort
};
