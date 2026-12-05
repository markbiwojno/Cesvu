/**
* src/lib/report/text-clean.ts — tidy and split free-text description cells
* (Text Column Analysis).
*
* Description columns are rarely prose. Many cells are lists of offerings
* separated by commas, double spaces, " - ", slashes or "&"; others are a
* sentence or two. This module turns one raw cell into a list of short
* "offerings" and a stream of lowercase tokens, and reports the data-quality
* quirks a reader would want to know about (broken characters, stray
* brackets). It does no spelling correction — see text-spelling.ts.
*
* Splitting is deliberately conservative: a bare "and" is NOT a separator,
* so "Window and door installation" stays one offering.
*/

/** Separators, tried together: punctuation, bullets, runs of 2+ spaces,
*  "word- word" / " - " dashes, " & ", letter/letter slashes, and a sentence
*  break (period, space, capital). */
const SEPARATOR = new RegExp(
	[
		'[,;|\\n\\r\\t\\u2022\\u00B7\\u25AA\\u25CF\\uFFFD]+',
		'\\s{2,}',
		'[-\\u2013\\u2014]\\s+',
		'\\s&\\s',
		'(?<=\\p{L})\\s*\\/\\s*(?=\\p{L})',
		'\\.\\s+(?=[A-Z])'
	].join('|'),
	'u'
);

/** Lead-ins that are not part of an offering ("including paint"). */
const LEAD_IN = /^(?:and|or|including|includes|include|to include|such as|etc)\b[\s:,]*/i;

/** Pieces that mean "and so on". */
const FILLER_PIECE = /^(?:etc|ect|etc\.|and more|more)$/i;

/** True when the text has a replacement character or common mojibake. */
export function hasBrokenCharacters(text: string): boolean {
	return text.includes('\uFFFD') || /\u00C3[\u0080-\u00BF]|\u00E2\u20AC/.test(text);
}

/** True when ( [ { are not matched by ) ] } (an unclosed bracket). */
export function hasUnbalancedBrackets(text: string): boolean {
	const count = (re: RegExp) => (text.match(re) ?? []).length;
	return (
		count(/\(/g) !== count(/\)/g) ||
		count(/\[/g) !== count(/\]/g) ||
		count(/\{/g) !== count(/\}/g)
	);
}

/** Trim one piece: outer quotes/punctuation, unmatched brackets, inner runs. */
function tidyPiece(piece: string): string {
	let s = piece.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
	s = s.replace(/^[\s"'\u201C\u201D\u2018\u2019:.*\-\u2013\u2014]+/, '');
	s = s.replace(/[\s"'\u201C\u201D\u2018\u2019:.*\-\u2013\u2014]+$/, '');
	if (hasUnbalancedBrackets(s)) s = s.replace(/[()\[\]{}]/g, ' ').replace(/\s+/g, ' ').trim();
	return s;
}

/**
* Split one cell into offerings, in order. Pieces with fewer than two
* letters, "etc" and similar fillers are dropped. Never returns empty strings.
*/
export function splitOfferings(raw: string): string[] {
	const out: string[] = [];
	for (const part of raw.replace(/\u00A0/g, ' ').split(SEPARATOR)) {
		if (!part) continue;
		let s = tidyPiece(part);
		s = s.replace(LEAD_IN, '').trim();
		s = tidyPiece(s);
		if (FILLER_PIECE.test(s)) continue;
		if ((s.match(/\p{L}/gu) ?? []).length < 2) continue;
		out.push(s);
	}
	return out;
}

/** Lowercase word tokens (letters, with inner apostrophes). Digits-only runs are skipped. */
export function tokenize(text: string): string[] {
	const m = text.toLowerCase().match(/\p{L}(?:[\p{L}'\u2019]*\p{L})?/gu);
	return m ? m.map((w) => w.replace(/['\u2019]s$/, '').replace(/['\u2019]/g, '')) : [];
}

/**
* A light stemmer so word forms count together: remodel / remodeling /
* remodels, install / installation / installed. The stem is only a grouping
* key — reports show the most common surface form. Not a linguistic stemmer.
*/
export function stemWord(input: string): string {
	let w = input.toLowerCase().replace(/['\u2019]/g, '');
	if (w.length <= 3) return w;
	if (w.endsWith('ies') && w.length > 4) w = w.slice(0, -3) + 'y';
	else if (w.endsWith('sses')) w = w.slice(0, -2);
	else if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
	let stripped = false;
	for (const suffix of ['ation', 'ing', 'ed']) {
		if (w.endsWith(suffix) && w.length - suffix.length >= 3) {
			w = w.slice(0, -suffix.length);
			stripped = true;
			break;
		}
	}
	if (stripped && w.length > 3 && w[w.length - 1] === w[w.length - 2] && !'lsz'.includes(w[w.length - 1])) {
		w = w.slice(0, -1);
	}
	if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
	return w;
}