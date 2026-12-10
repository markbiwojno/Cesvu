/**
 * src/lib/report/text-context.ts - shared by the Playbook Search and Key Facts reports: one page
 * of text, where a hit sits, and the sentence around it.
 */

/** One page of text. `page` is null when the document has no pages (a Word or text file). */
export interface PageInput {
	page: number | null;
	text: string;
}

/** A page with fewer non-space characters than this is counted as having no readable text. */
export const MIN_READABLE_CHARS = 25;

/** True when at least one page has readable text. A scan or an image has none. */
export function hasReadableText(pages: PageInput[]): boolean {
	return pages.some((p) => p.text.trim().length >= MIN_READABLE_CHARS);
}

/**
 * The text that locks a text-search report (Key Facts, Playbook Search) when there is nothing to
 * search, or undefined when the report can run. A locked picker row shows this instead of its description.
 */
export function noTextHint(fileType: string | undefined, pages: PageInput[]): string | undefined {
	if (hasReadableText(pages)) return undefined;
	return fileType === 'pdf'
		? 'This PDF has no readable text (it may be scanned images), so there is nothing to search.'
		: 'This document has no text to search.';
}

export const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim();

/**
 * True when the character at `i` ends a sentence or line. A "." or ":" only counts when whitespace
 * (or the end) follows, so "$1,250.50", "2.5%" and "10:30" stay in one piece.
 */
function isBreakAt(t: string, i: number): boolean {
	const c = t[i];
	if (c === '\n' || c === ';' || c === '!' || c === '?') return true;
	if (c === '.' || c === ':') {
		const n = t[i + 1];
		return n === undefined || /\s/.test(n);
	}
	return false;
}

/** The sentence around [start, end), cut at about 140 characters either side. */
export function contextAround(text: string, start: number, end: number): string {
	const LOOK = 140;
	const aMin = Math.max(0, start - LOOK);
	let a = start;
	while (a > aMin && !isBreakAt(text, a - 1)) a--;
	const bMax = Math.min(text.length, end + LOOK);
	let b = end;
	while (b < bMax && !isBreakAt(text, b)) b++;
	if (b < text.length && text[b] !== '\n' && isBreakAt(text, b)) b++;
	const cutFront = a === aMin && a > 0 && !isBreakAt(text, a - 1);
	const cutBack = b === bMax && b < text.length && !isBreakAt(text, b - 1);
	return (cutFront ? '...' : '') + collapse(text.slice(a, b)) + (cutBack ? '...' : '');
}

/** "Page 4", or "Paragraph 12" for a document without pages. */
export function locationOf(page: PageInput, offset: number): string {
	if (page.page !== null) return 'Page ' + page.page;
	let paragraphs = 1;
	for (let i = 0; i < offset && i < page.text.length; i++) if (page.text[i] === '\n') paragraphs++;
	return 'Paragraph ' + paragraphs;
}
