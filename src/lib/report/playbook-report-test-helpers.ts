/** Shared by the Playbook Search report tests: fonts, PDF text reading and a default request. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PlaybookBuildRequest } from './report-worker.js';
import type { PageInput } from './playbook-search.js';

const ab = (b: Buffer): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

let cached: { regular: ArrayBuffer; bold: ArrayBuffer } | null = null;
export function fonts(): { regular: ArrayBuffer; bold: ArrayBuffer } {
	cached ??= {
		regular: ab(readFileSync(join(__dirname, 'fonts/NotoSans-Regular.ttf'))),
		bold: ab(readFileSync(join(__dirname, 'fonts/NotoSans-Bold.ttf')))
	};
	return cached;
}

export async function pdfText(bytes: Uint8Array): Promise<string> {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
	let out = '';
	for (let p = 1; p <= pdf.numPages; p++) {
		out += (await (await pdf.getPage(p)).getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ') + ' ';
	}
	return out.replace(/\s+/g, ' ');
}

/** A real fixture, split on its own "Page N:" markers the way the PDF parser stores pages. */
export function fixturePages(name: string): PageInput[] {
	const raw = readFileSync(join(process.cwd(), 'tests/fixtures/contracts/text', name), 'utf8');
	const parts = raw.split(/^Page (\d+):\r?\n/m);
	const out: PageInput[] = [];
	for (let i = 1; i < parts.length; i += 2) out.push({ page: Number(parts[i]), text: parts[i + 1] });
	return out;
}

export const request = (over: Partial<PlaybookBuildRequest> = {}): PlaybookBuildRequest => ({
	fileName: 'lease.pdf',
	title: 'lease.pdf \u2014 Playbook Search',
	pages: [
		{ page: 1, text: 'This Agreement is governed by the governing law of the State of Delaware.' },
		{ page: 2, text: 'Neither party is liable for Force Majeure events. The Agreement automatically renews each year.' }
	],
	notPresentText: 'Governming law\nForce majeure\nLimitation of liability',
	presentText: 'automatically renews\nunlimited liability',
	fuzziness: 'balanced',
	pageSize: 'Letter',
	generatedAtDisplay: '2026-12-31 09:00',
	fileBytes: new TextEncoder().encode('file bytes').buffer as ArrayBuffer,
	...over
});
