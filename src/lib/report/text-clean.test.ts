import { describe, it, expect } from 'vitest';
import {
	splitOfferings,
	tokenize,
	stemWord,
	hasBrokenCharacters,
	hasUnbalancedBrackets
} from './text-clean.js';

describe('splitOfferings', () => {
	it('splits on commas and semicolons', () => {
		expect(splitOfferings('Mowing, edging; mulching')).toEqual(['Mowing', 'edging', 'mulching']);
	});

	it('splits on runs of two or more spaces', () => {
		expect(splitOfferings('Mowing   Edging  Mulching')).toEqual(['Mowing', 'Edging', 'Mulching']);
	});

	it('splits on a dash that is followed by a space, in both spacings', () => {
		expect(splitOfferings('Sinks - Taps - Drains')).toEqual(['Sinks', 'Taps', 'Drains']);
		expect(splitOfferings('Dog walking- cat sitting')).toEqual(['Dog walking', 'cat sitting']);
	});

	it('keeps a dash inside a word', () => {
		expect(splitOfferings('state-of-the-art lighting')).toEqual(['state-of-the-art lighting']);
	});

	it('splits on & and on a slash between letters', () => {
		expect(splitOfferings('Paving & sealing')).toEqual(['Paving', 'sealing']);
		expect(splitOfferings('Food/toys')).toEqual(['Food', 'toys']);
	});

	it('does not split on a bare "and"', () => {
		expect(splitOfferings('Tile and grout cleaning')).toEqual(['Tile and grout cleaning']);
	});

	it('splits sentences', () => {
		expect(splitOfferings('We fix fences. We also build decks.')).toEqual([
			'We fix fences',
			'We also build decks'
		]);
	});

	it('drops "etc" fillers and lead-ins', () => {
		expect(splitOfferings('Painting, trim, etc.')).toEqual(['Painting', 'trim']);
		expect(splitOfferings('Painting, including trim')).toEqual(['Painting', 'trim']);
		expect(splitOfferings('Painting, ect')).toEqual(['Painting']);
	});

	it('removes unmatched brackets from a piece', () => {
		for (const piece of splitOfferings('Flooring (oak/pine')) expect(piece).not.toMatch(/[()]/);
	});

	it('treats bullets and a broken character as separators', () => {
		expect(splitOfferings('\u2022 Gutters \u2022 Fascia')).toEqual(['Gutters', 'Fascia']);
		expect(splitOfferings('Gutters\uFFFD Fascia')).toEqual(['Gutters', 'Fascia']);
	});

	it('returns nothing for blank or symbol-only cells', () => {
		expect(splitOfferings('')).toEqual([]);
		expect(splitOfferings('  , ; -  ')).toEqual([]);
	});
});

describe('tokenize', () => {
	it('lowercases, drops possessives and splits on hyphens', () => {
		expect(tokenize("Joe's Pet-care")).toEqual(['joe', 'pet', 'care']);
	});

	it('skips numbers', () => {
		expect(tokenize('24 hour service')).toEqual(['hour', 'service']);
	});
});

describe('stemWord', () => {
	it('groups word forms', () => {
		const same = (...words: string[]) => expect(new Set(words.map(stemWord)).size).toBe(1);
		same('remodel', 'remodeling', 'remodels', 'remodeled');
		same('install', 'installation', 'installing', 'installed', 'installs');
		same('service', 'services');
		same('tile', 'tiles');
		same('battery', 'batteries');
		same('paint', 'painting');
		same('run', 'running');
	});

	it('keeps different words apart', () => {
		expect(stemWord('plumber')).not.toBe(stemWord('plumbing'));
		expect(stemWord('glass')).toBe('glass');
		expect(stemWord('glasses')).toBe('glass');
	});

	it('leaves very short words alone', () => {
		expect(stemWord('bus')).toBe('bus');
	});
});

describe('data-quality checks', () => {
	it('detects broken characters', () => {
		expect(hasBrokenCharacters('Joe\uFFFDs shop')).toBe(true);
		expect(hasBrokenCharacters('Joe\u00C3\u00A9 shop')).toBe(true);
		expect(hasBrokenCharacters('Joe\u2019s shop')).toBe(false);
	});

	it('detects unbalanced brackets', () => {
		expect(hasUnbalancedBrackets('oak (stained')).toBe(true);
		expect(hasUnbalancedBrackets('oak (stained)')).toBe(false);
		expect(hasUnbalancedBrackets('plain')).toBe(false);
	});
});