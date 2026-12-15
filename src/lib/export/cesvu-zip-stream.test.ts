import { describe, it, expect } from 'vitest';
import { unzipSync } from 'fflate';
import { buildCesvuZipStream, isIncompressibleSource } from './cesvu-zip-stream.js';
import { buildCesvuZip, parseCesvuZip, CESVU_MANIFEST_VERSION, SOURCE_DIR, type CesvuManifest } from './cesvu-zip-export.js';

function manifestFor(filename: string | null): CesvuManifest {
	return {
		cesvuManifestVersion: CESVU_MANIFEST_VERSION,
		exportedAt: '2026-01-01T00:00:00.000Z',
		document: {
			id: 'doc-1',
			version: 4,
			name: 'notes',
			sourceType: 'txt',
			createdAt: 1,
			updatedAt: 1,
			text: 'hello',
			paragraphs: []
		},
		sourceFile: filename
			? { included: true, path: SOURCE_DIR + filename, mimeType: 'application/octet-stream' }
			: { included: false, path: null, mimeType: null },
		splits: { manual: [], auto: [], mode: 'manual' },
		clauses: [],
		notes: [],
		profile: null,
		messages: []
	};
}

async function bytesOf(blob: Blob): Promise<Uint8Array> {
	return new Uint8Array(await blob.arrayBuffer());
}

describe('buildCesvuZipStream', () => {
	it('round-trips through parseCesvuZip with a stored (pdf) source', async () => {
		const src = new Uint8Array(3 * 1024 * 1024).map((_, i) => (i * 31) & 255);
		const blob = await buildCesvuZipStream(manifestFor('a.pdf'), { bytes: src, filename: 'a.pdf' });
		const parsed = parseCesvuZip(await bytesOf(blob));
		expect(parsed.manifest.document.text).toBe('hello');
		expect(Buffer.compare(Buffer.from(parsed.sourceBytes!), Buffer.from(src))).toBe(0);
	});

	it('round-trips a deflated (csv) source and shrinks it', async () => {
		const src = new TextEncoder().encode('a,b,c\n1,2,3\n'.repeat(200000));
		const blob = await buildCesvuZipStream(manifestFor('a.csv'), { bytes: src, filename: 'a.csv' });
		expect(blob.size).toBeLessThan(src.length / 4);
		const parsed = parseCesvuZip(await bytesOf(blob));
		expect(Buffer.compare(Buffer.from(parsed.sourceBytes!), Buffer.from(src))).toBe(0);
	});

	it('works without a source and matches the sync builder entries', async () => {
		const m = manifestFor(null);
		const a = unzipSync(await bytesOf(await buildCesvuZipStream(m, null)));
		const b = unzipSync(buildCesvuZip(m, null));
		expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
		expect(a['manifest.json']).toEqual(b['manifest.json']);
	});

	it('reports monotonic progress ending at 100%', async () => {
		const src = new Uint8Array(5 * 1024 * 1024);
		const seen: number[] = [];
		let total = 0;
		await buildCesvuZipStream(manifestFor('a.pdf'), { bytes: src, filename: 'a.pdf' }, {
			onProgress: (p) => {
				seen.push(p.doneBytes);
				total = p.totalBytes;
			}
		});
		expect(seen.length).toBeGreaterThan(3);
		expect([...seen].sort((x, y) => x - y)).toEqual(seen);
		expect(seen[seen.length - 1]).toBe(total);
	});

	it('rejects with AbortError when cancelled', async () => {
		const ctl = new AbortController();
		const src = new Uint8Array(8 * 1024 * 1024);
		const p = buildCesvuZipStream(manifestFor('a.pdf'), { bytes: src, filename: 'a.pdf' }, {
			signal: ctl.signal,
			onProgress: () => ctl.abort()
		});
		await expect(p).rejects.toMatchObject({ name: 'AbortError' });
	});

	it('classifies already-compressed sources', () => {
		expect(isIncompressibleSource('x.PDF')).toBe(true);
		expect(isIncompressibleSource('x.xlsx')).toBe(true);
		expect(isIncompressibleSource('x.csv')).toBe(false);
	});
});
