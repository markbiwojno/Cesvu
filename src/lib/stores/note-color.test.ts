import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { notesStore } from './notesStore.svelte.js';
import { notePalette, parseNoteColor, pinStyle, pinToneOf, swatchOptions, DEFAULT_PALETTE } from './note-colors.js';
import { planCellPins } from '../components/viewer/pin-stack.js';
import {
	buildCesvuZip,
	parseCesvuZip,
	CESVU_MANIFEST_VERSION,
	type CesvuManifest
} from '../export/cesvu-zip-export.js';

beforeEach(() => notesStore.clear());

describe('note colour helpers', () => {
	it('defaults to yellow with no inline style', () => {
		expect(notePalette(undefined)).toEqual(DEFAULT_PALETTE);
		expect(pinStyle(undefined)).toBe('');
	});

	it('maps green and red to pin CSS variables', () => {
		expect(pinStyle('green')).toContain('--pin-bg: #22c55e');
		expect(pinStyle('red')).toContain('--pin-bg: #ef4444');
	expect(pinStyle('red')).toContain('--pin-edge: #7f1d1d');
	expect(pinStyle('green')).toContain('--pin-edge: #14532d');
	});

	it('only accepts known colours from untrusted input', () => {
		expect(parseNoteColor('green')).toBe('green');
		expect(parseNoteColor('red')).toBe('red');
		expect(parseNoteColor('yellow')).toBeUndefined();
		expect(parseNoteColor(7)).toBeUndefined();
	});
});

describe('swatchOptions', () => {
	it('offers the two other colours in fixed order', () => {
		expect(swatchOptions(undefined)).toEqual(['green', 'red']);
		expect(swatchOptions('green')).toEqual(['yellow', 'red']);
		expect(swatchOptions('red')).toEqual(['yellow', 'green']);
	});
});

describe('any name can recolour', () => {
	const original = notesStore.getStoredAuthorName();
	afterEach(() => notesStore.setStoredAuthorName(original));

	it("recolours a note written under another name", () => {
		notesStore.setStoredAuthorName('Sam');
		const n = notesStore.addNoteForCell('S', 'A', 3, 'Sam wrote this');
		notesStore.setStoredAuthorName('Kim');
		notesStore.setColor(n.id, 'red');
		expect(notesStore.notes.find((x) => x.id === n.id)?.color).toBe('red');
	});
});

describe('notesStore.setColor', () => {
	it('returns a green note to yellow', () => {
		const n = notesStore.addNoteForCell('S', 'A', 1, 'x');
		notesStore.setColor(n.id, 'green');
		notesStore.setColor(n.id, undefined);
		expect(notesStore.notes[0].color).toBeUndefined();
		expect(swatchOptions(notesStore.notes[0].color)).toEqual(['green', 'red']);
	});

	it('sets, changes and clears a note colour', () => {
		const n = notesStore.addNoteForCell('S', 'A', 1, 'x');
		expect(notesStore.notes[0].color).toBeUndefined();
		notesStore.setColor(n.id, 'green');
		expect(notesStore.notes[0].color).toBe('green');
		notesStore.setColor(n.id, 'red');
		expect(notesStore.notes[0].color).toBe('red');
		notesStore.setColor(n.id, undefined);
		expect('color' in notesStore.notes[0]).toBe(false);
	});

	it('colours prose notes too, not just cell and row notes', () => {
		const n = notesStore.addNote(12);
		expect(notesStore.notes.find((x) => x.id === n.id)?.color).toBeUndefined();
		notesStore.setColor(n.id, 'red');
		expect(notesStore.notes.find((x) => x.id === n.id)?.color).toBe('red');
		notesStore.setColor(n.id, undefined);
		expect(notesStore.notes.find((x) => x.id === n.id)?.color).toBeUndefined();
	});

	it('only touches the targeted note', () => {
		const a = notesStore.addNoteForCell('S', 'A', 1, 'a');
		const b = notesStore.addNoteForCell('S', 'A', 2, 'b');
		notesStore.setColor(a.id, 'red');
		// Same-millisecond notes tie-break on id, so look them up by id rather than by position.
		expect(notesStore.notes.find((n) => n.id === a.id)?.color).toBe('red');
		expect(notesStore.notes.find((n) => n.id === b.id)?.color).toBeUndefined();
	});
});

describe('pin planning keeps colours', () => {
	it('carries each note colour into the planned pins', () => {
		const pins = planCellPins([
			{ id: 'a', num: 1, color: 'green' },
			{ id: 'b', num: 2 }
		]);
		expect(pins.map((p) => p.id)).toEqual(['a', 'b']);
		const all = planCellPins([
			{ id: 'a', num: 1, color: 'green' },
			{ id: 'b', num: 2, color: 'red' },
			{ id: 'c', num: 3 },
			{ id: 'd', num: 4, color: 'red' }
		]);
		expect(all[2].all?.map((p) => p.color)).toEqual(['green', 'red', undefined, 'red']);
	});
});

describe('resolved notes are grey', () => {
	it('greys a resolved note whatever its colour', () => {
		expect(pinToneOf({ color: 'red', resolved: true })).toBe('grey');
		expect(pinToneOf({ resolved: true })).toBe('grey');
		expect(pinStyle('grey')).toContain('--pin-bg: #9ca3af');
	});

	it('keeps the note colour while unresolved', () => {
		expect(pinToneOf({ color: 'green' })).toBe('green');
		expect(pinToneOf({})).toBeUndefined();
	});

	it('greys the +N pin only when every note on the cell is resolved', () => {
		const allResolved = planCellPins([
			{ id: 'a', num: 1, color: 'grey' },
			{ id: 'b', num: 2, color: 'grey' },
			{ id: 'c', num: 3, color: 'grey' },
			{ id: 'd', num: 4, color: 'grey' }
		]);
		expect(allResolved[2].kind).toBe('more');
		expect(allResolved[2].tone).toBe('grey');

		const mixed = planCellPins([
			{ id: 'a', num: 1, color: 'grey' },
			{ id: 'b', num: 2, color: 'grey' },
			{ id: 'c', num: 3, color: 'grey' },
			{ id: 'd', num: 4 }
		]);
		expect(mixed[2].tone).toBeUndefined();
	});
});

describe('manifest export', () => {
	function manifestWithNotes(notes: CesvuManifest['notes']): CesvuManifest {
		return {
			cesvuManifestVersion: CESVU_MANIFEST_VERSION,
			exportedAt: new Date().toISOString(),
			document: {
				id: 'd',
				version: 4,
				name: 'a.csv',
				sourceType: 'csv',
				createdAt: 1,
				updatedAt: 1,
				text: '',
				paragraphs: []
			},
			sourceFile: { included: false, path: null, mimeType: null },
			splits: { manual: [], auto: [], mode: 'manual' },
			clauses: [],
			notes,
			profile: null,
			messages: []
		};
	}

	it('keeps note colours through build and parse', () => {
		const zip = buildCesvuZip(
			manifestWithNotes([
				{ id: '1', anchorId: 'x', author: 'me', body: 'a', createdAt: 1, color: 'green' },
				{ id: '2', anchorId: 'y', author: 'me', body: 'b', createdAt: 2 }
			]),
			null
		);
		const { manifest } = parseCesvuZip(zip);
		expect(manifest.notes[0].color).toBe('green');
		expect(manifest.notes[1].color).toBeUndefined();
	});
});

describe('repeated clicks on the same swatch slot', () => {
	beforeEach(() => notesStore.clear());
	it('keeps changing the note colour every time', () => {
		const n = notesStore.addNoteForCell('S', 'A', 1, 'a');
		const seen: (string | undefined)[] = [];
		for (let i = 0; i < 6; i++) {
			const c = swatchOptions(notesStore.notes.find((x) => x.id === n.id)?.color)[0];
			notesStore.setColor(n.id, c === 'yellow' ? undefined : c);
			seen.push(notesStore.notes.find((x) => x.id === n.id)?.color);
		}
		// Slot 0 always offers the first colour the note is NOT, so it flips yellow <-> green forever.
		expect(seen).toEqual(['green', undefined, 'green', undefined, 'green', undefined]);
	});
});

describe('default colour for new notes', () => {
	beforeEach(() => {
		notesStore.clear();
		notesStore.setDefaultNoteColor(undefined);
	});

	it('is yellow (undefined) until the user picks another', () => {
		expect(notesStore.getDefaultNoteColor()).toBeUndefined();
		expect(notesStore.addNoteForCell('S', 'A', 1).color).toBeUndefined();
	});

	it('stamps the chosen colour on new cell, range, row and prose notes only', () => {
		const before = notesStore.addNoteForCell('S', 'A', 1);
		notesStore.setDefaultNoteColor('green');
		expect(notesStore.getDefaultNoteColor()).toBe('green');
		expect(notesStore.addNoteForCell('S', 'A', 2).color).toBe('green');
		expect(notesStore.addNote(5).color).toBe('green');
		expect(notesStore.notes.find((n) => n.id === before.id)?.color).toBeUndefined();
	});

	it('going back to yellow stores no colour on new notes', () => {
		notesStore.setDefaultNoteColor('red');
		notesStore.setDefaultNoteColor(undefined);
		const n = notesStore.addNoteForCell('S', 'A', 3);
		expect('color' in n).toBe(false);
	});
});
