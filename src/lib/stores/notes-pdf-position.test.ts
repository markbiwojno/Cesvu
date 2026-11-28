/**
 * A note pinned in the visual PDF viewer carries the exact page + click
 * position, alongside its (approximate) text offset. These tests cover the
 * store half of that: the position is saved on the note, persisted with the
 * document, and restored when the document is reopened.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { workspace } from './workspace.svelte.js';
import { notesStore } from './notesStore.svelte.js';
import { createDocument, getDocument } from './contract-store.svelte.js';

const pos = { page: 4, xFrac: 0.31, yFrac: 0.62 };

describe('PDF pin position on notes', () => {
	beforeEach(() => {
		workspace.closeDocument();
	});

	it('stores the position on the note\u2019s anchor', () => {
		const note = notesStore.addNote(120, '', 'document', pos);
		expect(note.anchor).toEqual({ kind: 'prose', offset: 120, pdf: pos });
		expect(note.createdInLens).toBe('document');
	});

	it('leaves the anchor exactly as before when no position is given', () => {
		const note = notesStore.addNote(120, '', 'contract');
		expect(note.anchor).toEqual({ kind: 'prose', offset: 120 });
		expect('pdf' in note.anchor).toBe(false);
	});

	it('persists the position with the document and restores it on reopen', async () => {
		const doc = await createDocument({
			name: 'a.pdf',
			sourceType: 'pdf',
			text: 'some extracted text',
			rawContent: null
		});
		await notesStore.bindDocument(doc.id);
		notesStore.addNote(10, 'with position', 'document', pos);
		notesStore.addNote(11, 'without position', 'document');

		// persist() is fire-and-forget — give the store a tick to write.
		await new Promise((r) => setTimeout(r, 20));
		const saved = (await getDocument(doc.id))!.annotations;
		const withPos = saved.find((a) => a.body === 'with position')!;
		const without = saved.find((a) => a.body === 'without position')!;
		expect(withPos.anchor).toEqual({ kind: 'prose', offset: 10, pdf: pos });
		expect(without.anchor).toEqual({ kind: 'prose', offset: 11 });

		// Close, then reopen: the position comes back.
		workspace.closeDocument();
		expect(notesStore.count).toBe(0);
		await notesStore.bindDocument(doc.id);
		const restored = notesStore.notes.find((n) => n.body === 'with position')!;
		expect(restored.anchor).toEqual({ kind: 'prose', offset: 10, pdf: pos });
		expect(notesStore.notes.find((n) => n.body === 'without position')!.anchor).toEqual({
			kind: 'prose',
			offset: 11
		});
	});
});
