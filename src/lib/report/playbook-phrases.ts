/**
 * src/lib/report/playbook-phrases.ts - settings, types and list parsing for the Playbook Search report.
 *
 * A reviewer gives two lists of phrases, one per line:
 *   - Alert if Not Present: phrases they expect to find. Each one that is missing is listed.
 *   - Alert if Present: phrases they do not want to see. Each one that is found is listed.
 * Lines starting with # are comments. "a | b" on one line means a or b (synonyms).
 */

export type Fuzziness = 'strict' | 'balanced' | 'maximum';
export const FUZZINESS_LEVELS: Fuzziness[] = ['strict', 'balanced', 'maximum'];
export const DEFAULT_FUZZINESS: Fuzziness = 'balanced';

export const FUZZINESS_LABELS: Record<Fuzziness, string> = {
	strict: 'Strict',
	balanced: 'Balanced',
	maximum: 'Maximum'
};

export const FUZZINESS_HELP: Record<Fuzziness, string> = {
	strict: 'The words exactly as you typed them, next to each other and in order. Case is ignored.',
	balanced: 'Also catches typos, word forms (terminate, terminated) and words in a different order close together.',
	maximum:
		'Casts the widest net: more typos, a wider window, and a phrase of three or more words may miss one word. Those weaker matches are listed as "possible" and never count as found.'
};

/** exact = the same words in order; close = a typo, word form, other order or spacing; possible = one word missing (maximum only). */
export type MatchStrength = 'exact' | 'close' | 'possible';

/** Phrases beyond this many (per list) are ignored. */
export const MAX_PHRASES = 500;
/** Hits listed per phrase; the report also says how many there were in all. */
export const MAX_HITS_PER_PHRASE = 25;
/** A page with fewer characters than this is counted as having no readable text. */
export const MIN_READABLE_CHARS = 25;

/** One page of text. `page` is null when the document has no pages (a Word or text file). */
export interface PageInput {
	page: number | null;
	text: string;
}

export interface PhraseSpec {
	/** The line as the reviewer wrote it (alternatives joined with " | "). */
	label: string;
	/** Each alternative as a list of lowercase words. */
	alternatives: string[][];
}

export interface Hit {
	strength: MatchStrength;
	/** "Page 4", or "Paragraph 12" for a document without pages. */
	location: string;
	page: number | null;
	/** The text that matched, as written in the document. */
	matched: string;
	/** The sentence around it. */
	context: string;
	/** Which synonym matched, when the line had several; empty otherwise. */
	alternative: string;
}

/** present = at least one exact or close hit; possible = only weaker hits; absent = none. */
export type PhraseStatus = 'present' | 'possible' | 'absent';

export interface PhraseResult {
	label: string;
	status: PhraseStatus;
	/** Up to MAX_HITS_PER_PHRASE, in document order. Weaker hits are left out when a stronger one exists. */
	hits: Hit[];
	/** How many hits there were before the cap. */
	totalHits: number;
}

export interface PlaybookSearchResult {
	notPresent: PhraseResult[];
	present: PhraseResult[];
	pageCount: number;
	pagesWithText: number;
	fuzziness: Fuzziness;
}

/** A word: letters and digits, with an inner apostrophe (don't). Hyphens and punctuation separate words. */
export const WORD = /[\p{L}\p{N}]+(?:['\u2019]\p{L}+)?/gu;

export const normalizeWord = (raw: string): string => raw.toLowerCase().replace(/['\u2019]/g, '');

export function wordsOf(text: string): string[] {
	return (text.match(WORD) ?? []).map(normalizeWord);
}

/** Read a list typed into a box: one phrase per line, # for comments, | between synonyms. */
export function parsePhraseList(text: string): PhraseSpec[] {
	const out: PhraseSpec[] = [];
	const seen = new Set<string>();
	for (const rawLine of text.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (line === '' || line.startsWith('#')) continue;
		const parts = line.split('|').map((p) => p.trim()).filter((p) => p !== '');
		const alternatives = parts.map(wordsOf).filter((w) => w.length > 0);
		if (alternatives.length === 0) continue;
		const key = alternatives.map((a) => a.join(' ')).join('|');
		if (seen.has(key)) continue;
		seen.add(key);
		out.push({ label: parts.join(' | '), alternatives });
		if (out.length >= MAX_PHRASES) break;
	}
	return out;
}
