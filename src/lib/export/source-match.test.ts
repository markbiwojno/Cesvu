import { describe, it, expect } from 'vitest';
import {
	matchSource,
	sha256Hex,
	canAttachSource,
	fileFitsSourceType
} from './source-match.js';

const fp = { sha256: 'ABC123', size: 10, name: 'data.csv' };

describe('sha256Hex', () => {
	it('hashes known input', async () => {
		const h = await sha256Hex(new TextEncoder().encode('abc'));
		expect(h).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
	});
});

describe('canAttachSource', () => {
	it('allows csv and excel only', () => {
		expect(canAttachSource('csv')).toBe(true);
		expect(canAttachSource('excel')).toBe(true);
		expect(canAttachSource('pdf')).toBe(false);
		expect(canAttachSource('docx')).toBe(false);
		expect(canAttachSource('txt')).toBe(false);
	});
});

describe('fileFitsSourceType', () => {
	it('checks extensions', () => {
		expect(fileFitsSourceType('a.CSV', 'csv')).toBe(true);
		expect(fileFitsSourceType('a.xlsx', 'excel')).toBe(true);
		expect(fileFitsSourceType('a.pdf', 'csv')).toBe(false);
		expect(fileFitsSourceType('noext', 'excel')).toBe(false);
	});
});

describe('matchSource', () => {
	it('match: hashes equal (case-insensitive)', () => {
		expect(matchSource(fp, { sha256: 'abc123', name: 'x.csv' }, 'csv')).toBe('match');
	});
	it('mismatch: hashes differ', () => {
		expect(matchSource(fp, { sha256: 'zzz', name: 'x.csv' }, 'csv')).toBe('mismatch');
	});
	it('unverifiable: no fingerprint', () => {
		expect(matchSource(null, { sha256: 'abc', name: 'x.xlsx' }, 'excel')).toBe('unverifiable');
		expect(
			matchSource({ sha256: null, size: null, name: null }, { sha256: 'abc', name: 'x.xlsx' }, 'excel')
		).toBe('unverifiable');
	});
	it('wrong-type: extension does not fit, even with a matching hash', () => {
		expect(matchSource(fp, { sha256: 'abc123', name: 'x.pdf' }, 'csv')).toBe('wrong-type');
	});
});
