/**
 * Source fingerprint: a share written WITHOUT the source file still carries the
 * original file's SHA-256, so a recipient can verify their own copy; the
 * fingerprint survives a re-share, and attaching a source stores its bytes.
 */

import { describe, it, expect } from 'vitest';
import {
	createDocument,
	exportAsCesvu,
	importFromCesvu,
	getSourceFingerprint,
	attachSourceBytes,
	getDocument
} from './contract-store.svelte.js';
import { sha256Hex, matchSource } from '$lib/export/source-match.js';

const CSV = new TextEncoder().encode('a,b\n1,2\n3,4\n');

function blobToFile(blob: Blob, name: string): File {
	return new File([blob], name, { type: blob.type });
}

describe('source fingerprint in .cesvu exports', () => {
	it('writes the hash even when the source is excluded, and import exposes it', async () => {
		const doc = await createDocument({
			name: 'data.csv',
			sourceType: 'csv',
			text: '',
			rawContent: CSV
		});
		const { blob } = await exportAsCesvu(doc.id); // source excluded
		const imported = await importFromCesvu(blobToFile(blob, 'd_cesvu.zip'));

		expect(imported.rawContent).toBeNull();
		const fp = await getSourceFingerprint(imported.id);
		expect(fp?.sha256).toBe(await sha256Hex(CSV));
		expect(fp?.size).toBe(CSV.length);
		expect(fp?.name).toBe('data.csv');
	}, 20_000);

	it('keeps the fingerprint when an import without source is shared again', async () => {
		const doc = await createDocument({
			name: 'data.csv',
			sourceType: 'csv',
			text: '',
			rawContent: CSV
		});
		const first = await exportAsCesvu(doc.id);
		const imported = await importFromCesvu(blobToFile(first.blob, 'one_cesvu.zip'));
		const second = await exportAsCesvu(imported.id);
		const again = await importFromCesvu(blobToFile(second.blob, 'two_cesvu.zip'));

		const fp = await getSourceFingerprint(again.id);
		expect(fp?.sha256).toBe(await sha256Hex(CSV));
	}, 20_000);

	it('has no fingerprint for txt exports without bytes', async () => {
		const doc = await createDocument({ name: 'a.txt', sourceType: 'txt', text: 'hi' });
		const { blob } = await exportAsCesvu(doc.id);
		const imported = await importFromCesvu(blobToFile(blob, 'a_cesvu.zip'));
		expect(await getSourceFingerprint(imported.id)).toBeNull();
	}, 20_000);

	it('attaching a source stores the bytes and the same file then verifies', async () => {
		const doc = await createDocument({
			name: 'data.csv',
			sourceType: 'csv',
			text: '',
			rawContent: CSV
		});
		const { blob } = await exportAsCesvu(doc.id);
		const imported = await importFromCesvu(blobToFile(blob, 'x_cesvu.zip'));

		const fp = await getSourceFingerprint(imported.id);
		const verdict = matchSource(fp, { sha256: await sha256Hex(CSV), name: 'data.csv' }, 'csv');
		expect(verdict).toBe('match');

		await attachSourceBytes(imported.id, CSV);
		const stored = await getDocument(imported.id);
		expect(stored?.rawContent).toBeInstanceOf(Uint8Array);
		expect((stored?.rawContent as Uint8Array).length).toBe(CSV.length);
	}, 20_000);
});
