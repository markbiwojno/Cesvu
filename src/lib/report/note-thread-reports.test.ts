import { describe, it, expect } from 'vitest';
import {
	buildDocumentNoteRows,
	buildDocumentNoteSection,
	buildNoteListEntries,
	type DocumentNoteInput
} from './document-notes-report.js';
import { buildClauseSection, type ContractNoteInput } from './contract-report.js';
import type { ClauseInstance } from '$lib/lenses/contract/types.js';

const TEXT = 'The quick brown fox jumps over the lazy dog. Another sentence follows here.';

describe('document notes with reply threads', () => {
	const parent: DocumentNoteInput = {
		offset: 10,
		body: 'Check this',
		author: 'You',
		createdAt: 1000,
		replies: [{ body: 'Agreed', author: 'Ann', createdAt: 2000 }]
	};

	it('keeps a reply on its parent row rather than as a row of its own', () => {
		const rows = buildDocumentNoteRows([parent], TEXT, null);
		expect(rows).toHaveLength(1);
		expect(rows[0].replies.map((r) => r.body)).toEqual(['Agreed']);
	});

	it('shows a reply after the note body in the excerpt table', () => {
		const section = buildDocumentNoteSection(buildDocumentNoteRows([parent], TEXT, null));
		const cells = (section.lines[0] as { cells: string[] }).cells;
		expect(cells[cells.length - 1]).toContain('Reply: Ann: Agreed');
	});

	it('lists a reply under its parent in the notes list, with its own author and time', () => {
		const [entry] = buildNoteListEntries([parent]);
		expect(entry.number).toBe(1);
		expect(entry.replies?.[0].body).toBe('Agreed');
		expect(entry.replies?.[0].meta).toContain('Ann');
	});
});

describe('contract report with reply threads', () => {
	const clauses: ClauseInstance[] = [
		{
			id: 'c1',
			number: 1,
			label: 'Confidentiality',
			rawLabel: 'confidentiality',
			risk: 'low',
			description: 'Keeps things secret.',
			startOffset: 0,
			endOffset: 100
		}
	];

	it('prints a reply on the row beneath its note', () => {
		const notes: ContractNoteInput[] = [{ offset: 10, body: 'Negotiate', replies: [{ body: 'Agreed' }] }];
		const section = buildClauseSection(clauses, notes);
		expect(section.lines).toHaveLength(3);
		const replyCells = (section.lines[2] as { cells: string[] }).cells;
		expect(replyCells[1]).toContain('Reply: Agreed');
	});
});
