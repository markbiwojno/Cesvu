/**
 * src/lib/report/playbook-index.ts - the document index and word-level matching rules for Playbook Search.
 *
 * Words of 4 letters or fewer, and anything with a digit, are exact-only at every setting:
 * "term" / "tern" and "lien" / "line" are one edit apart and both real words.
 */

import { damerauLevenshtein } from './text-spelling.js';
import { stemWord } from './text-clean.js';
import { WORD, normalizeWord, type Fuzziness, type PageInput } from './playbook-phrases.js';

export interface Rules {
	/** Edits allowed for a phrase word of this length. */
	maxEdits: (length: number) => number;
	stems: boolean;
	/** A typo must keep the first letter (cuts false matches; typos rarely change it). */
	sameFirstLetter: boolean;
	/** Extra document words a phrase may spread over, beyond its own length. */
	extraSpan: number;
	/** A phrase of 3+ words may miss one word (reported as "possible", never as found). */
	allowMissing: boolean;
}

export const RULES: Record<Fuzziness, Rules> = {
	strict: { maxEdits: () => 0, stems: false, sameFirstLetter: true, extraSpan: 0, allowMissing: false },
	balanced: {
		maxEdits: (n) => (n <= 4 ? 0 : n <= 8 ? 1 : 2),
		stems: true,
		sameFirstLetter: true,
		extraSpan: 3,
		allowMissing: false
	},
	maximum: {
		// Never more than 2 edits: at 3, "identification" matched "indemnification" and would have hidden a missing clause.
		maxEdits: (n) => (n <= 4 ? 0 : n <= 6 ? 1 : 2),
		stems: true,
		sameFirstLetter: false,
		extraSpan: 8,
		allowMissing: true
	}
};

export type WordMatchKind = 'exact' | 'close';

export function wordMatch(phraseWord: string, docWord: string, rules: Rules): WordMatchKind | null {
	if (phraseWord === docWord) return 'exact';
	if (phraseWord.length <= 4 || /\d/.test(phraseWord)) return null;
	if (rules.stems && stemWord(phraseWord) === stemWord(docWord)) return 'close';
	const allowed = rules.maxEdits(phraseWord.length);
	if (allowed === 0 || docWord.length <= 4) return null;
	if (Math.abs(phraseWord.length - docWord.length) > allowed) return null;
	if (rules.sameFirstLetter && phraseWord[0] !== docWord[0]) return null;
	return damerauLevenshtein(phraseWord, docWord, allowed) <= allowed ? 'close' : null;
}

export interface Token {
	w: string;
	start: number;
	end: number;
	/** Index into DocIndex.pages. */
	page: number;
}

export interface DocIndex {
	pages: PageInput[];
	tokens: Token[];
	/** Distinct word -> its positions in `tokens`. */
	vocab: Map<string, number[]>;
}

export function indexDocument(pages: PageInput[]): DocIndex {
	const tokens: Token[] = [];
	const vocab = new Map<string, number[]>();
	pages.forEach((p, pi) => {
		for (const m of p.text.matchAll(WORD)) {
			const w = normalizeWord(m[0]);
			const start = m.index ?? 0;
			const at = tokens.length;
			tokens.push({ w, start, end: start + m[0].length, page: pi });
			const list = vocab.get(w);
			if (list) list.push(at);
			else vocab.set(w, [at]);
		}
	});
	return { pages, tokens, vocab };
}

export interface WordHit {
	idx: number;
	strength: WordMatchKind;
}

/** Finds, once per phrase word, every document word that matches it under the current rules. */
export class WordMatcher {
	private memo = new Map<string, WordHit[]>();
	constructor(
		private doc: DocIndex,
		private rules: Rules
	) {}

	matches(phraseWord: string): WordHit[] {
		const cached = this.memo.get(phraseWord);
		if (cached) return cached;
		const out: WordHit[] = [];
		for (const [docWord, positions] of this.doc.vocab) {
			const s = wordMatch(phraseWord, docWord, this.rules);
			if (s) for (const idx of positions) out.push({ idx, strength: s });
		}
		out.sort((a, b) => a.idx - b.idx);
		this.memo.set(phraseWord, out);
		return out;
	}
}
