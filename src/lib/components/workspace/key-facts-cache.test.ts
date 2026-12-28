import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StructuredText } from '../../types.js';
import { getKeyFacts } from './key-facts-cache.js';

const here = dirname(fileURLToPath(import.meta.url));

function doc(pages: Array<{ pageNumber: number; text: string }>): StructuredText {
	return { text: pages.map((p) => p.text).join('\n'), pageCount: pages.length, pages };
}

describe('getKeyFacts cache', () => {
	it('returns the same result object for the same parsed document', () => {
		const d = doc([{ pageNumber: 1, text: 'Pay $5 on March 14, 2023 at 5%.' }]);
		expect(getKeyFacts(d)).toBe(getKeyFacts(d));
	});

	it('rescans a different document object', () => {
		const a = doc([{ pageNumber: 1, text: 'Pay $5 on March 14, 2023.' }]);
		const b = doc([{ pageNumber: 1, text: 'Only words here, nothing else at all.' }]);
		expect(getKeyFacts(a)).not.toBe(getKeyFacts(b));
		expect(getKeyFacts(b).kinds.every((k) => k.total === 0)).toBe(true);
	});

	it('maps pageNumber to the page each fact is found on', () => {
		const d = doc([
			{ pageNumber: 1, text: 'Nothing here, only words for this page at all.' },
			{ pageNumber: 2, text: 'The fee is $1,250.50 due now.' }
		]);
		const money = getKeyFacts(d).kinds.find((k) => k.kind === 'money')!;
		expect(money.facts[0].page).toBe(2);
	});

	it('does not touch browser storage', () => {
		const src = readFileSync(join(here, 'key-facts-cache.ts'), 'utf8');
		expect(src).not.toMatch(/localStorage|sessionStorage|indexedDB|IDB/);
	});
});
