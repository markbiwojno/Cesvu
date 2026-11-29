/**
 * src/lib/report/pdf-layout.ts — pure text-wrapping / column-width helpers
 * for the report PDF writer.
 *
 * Kept separate from pdf-writer.ts (which also does the actual pdf-lib
 * drawing) so the wrapping/width math — the part most worth unit-testing in
 * isolation — doesn't require a PDFFont/pdf-lib instance to exercise.
 */

/** Minimal surface of a pdf-lib PDFFont needed for measurement. */
export interface MeasurableFont {
	widthOfTextAtSize(text: string, size: number): number;
}

/**
 * Wrap `text` into lines that each fit within `maxWidth` at `size`, using
 * word-boundary breaks. A single "word" longer than `maxWidth` is hard-split
 * at the character level (never silently overflows or gets dropped).
 * Returns at least one line (possibly empty) for empty input.
 */
export function wrapText(
	text: string,
	font: MeasurableFont,
	size: number,
	maxWidth: number
): string[] {
	if (text === '') return [''];
	const lines: string[] = [];
	for (const paragraph of text.split('\n')) {
		lines.push(...wrapParagraph(paragraph, font, size, maxWidth));
	}
	return lines;
}

function wrapParagraph(
	paragraph: string,
	font: MeasurableFont,
	size: number,
	maxWidth: number
): string[] {
	if (paragraph === '') return [''];
	const lines: string[] = [];
	let current = '';

	// Settle `current` onto `lines` + return the leftover tail when it no
	// longer fits as a single piece (used both for "line is full" and for
	// "this one word alone is wider than the line").
	const flushOverflow = (text: string): string => {
		if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
		const pieces = hardSplit(text, font, size, maxWidth);
		lines.push(...pieces.slice(0, -1));
		return pieces[pieces.length - 1] ?? '';
	};

	for (const word of paragraph.split(' ')) {
		const candidate = current === '' ? word : `${current} ${word}`;
		if (current !== '' && font.widthOfTextAtSize(candidate, size) > maxWidth) {
			// Adding `word` would overflow the current line — flush it as-is,
			// then start a new line with `word` (hard-splitting if even the
			// lone word is too wide).
			lines.push(current);
			current = flushOverflow(word);
		} else {
			current = flushOverflow(candidate);
		}
	}
	lines.push(current);
	return lines;
}

/** Hard character-level split for a single token wider than maxWidth. */
function hardSplit(word: string, font: MeasurableFont, size: number, maxWidth: number): string[] {
	const pieces: string[] = [];
	let chunk = '';
	for (const ch of word) {
		const candidate = chunk + ch;
		if (chunk !== '' && font.widthOfTextAtSize(candidate, size) > maxWidth) {
			pieces.push(chunk);
			chunk = ch;
		} else {
			chunk = candidate;
		}
	}
	pieces.push(chunk);
	return pieces;
}

export interface ColumnWidthInput {
	header: string;
	/** A sample of cell display strings — capped by the caller for perf. */
	sampleValues: string[];
}

export interface ColumnWidthOptions {
	minWidth: number;
	maxWidth: number;
	headerFont: MeasurableFont;
	headerSize: number;
	cellFont: MeasurableFont;
	cellSize: number;
	padding: number;
}

/**
 * Compute a natural (pre-shrink) width per column from header + a sample of
 * cell text, clamped to [minWidth, maxWidth]. Does NOT guarantee the total
 * fits the page — see {@link shrinkColumnsToFit} for that pass.
 */
export function computeColumnWidths(
	columns: ColumnWidthInput[],
	opts: ColumnWidthOptions
): number[] {
	return columns.map(({ header, sampleValues }) => {
		let widest = opts.headerFont.widthOfTextAtSize(header, opts.headerSize);
		for (const v of sampleValues) {
			const w = opts.cellFont.widthOfTextAtSize(v, opts.cellSize);
			if (w > widest) widest = w;
		}
		const natural = widest + opts.padding * 2;
		return Math.min(opts.maxWidth, Math.max(opts.minWidth, natural));
	});
}

/**
 * If the sum of `widths` exceeds `availableWidth`, shrink every column
 * proportionally (never below `minWidth`) so the total fits. Columns that
 * would otherwise want less than minWidth stay at minWidth; the remaining
 * budget is distributed proportionally among the rest. Returns the widths
 * unchanged if they already fit.
 */
export function shrinkColumnsToFit(
	widths: number[],
	availableWidth: number,
	minWidth: number
): number[] {
	const total = widths.reduce((a, b) => a + b, 0);
	if (total <= availableWidth || widths.length === 0) return widths;

	// Everyone starts pinned at minWidth; distribute the remaining budget
	// proportionally to each column's "want" above the floor.
	const floorTotal = minWidth * widths.length;
	const budgetAboveFloor = Math.max(0, availableWidth - floorTotal);
	const wantAboveFloor = widths.map((w) => Math.max(0, w - minWidth));
	const wantTotal = wantAboveFloor.reduce((a, b) => a + b, 0);

	if (wantTotal === 0 || floorTotal >= availableWidth) {
		// Degenerate case (too many columns even at the floor) — fall back to
		// a flat equal share rather than violating the floor silently.
		const equal = availableWidth / widths.length;
		return widths.map(() => equal);
	}

	return widths.map((w, i) => minWidth + (wantAboveFloor[i] / wantTotal) * budgetAboveFloor);
}

/**
 * Characters a long, space-free token (a filename, a URL) may be broken
 * AFTER, in preference to a mid-word cut. A file called
 * "Employment-Sample-Agreement-for-Home-Care-Workers.flat.docx" has no spaces
 * for wrapText() to break on, so without these it would be chopped at an
 * arbitrary character.
 */
const SOFT_BREAK_AFTER = new Set(['-', '_', '.', '/', '\\', '—', '–']);

/** Split a token into pieces that may each sit on their own line: after every soft-break character. */
function softPieces(token: string): string[] {
  const pieces: string[] = [];
  let start = 0;
  for (let i = 0; i < token.length; i++) {
    if (SOFT_BREAK_AFTER.has(token[i])) {
      pieces.push(token.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < token.length) pieces.push(token.slice(start));
  return pieces;
}

/**
 * Wrap a title (or any single heading line) to `maxWidth`. Unlike wrapText()
 * it also breaks long space-free names after '-', '_', '.', '/' so a filename
 * wraps at a natural point; only a piece that is STILL wider than the line is
 * split by character, so nothing can ever overflow the page.
 *
 * `maxLines` caps the result: any text beyond it is dropped and the last line
 * ends in an ellipsis, so a pathological title can't push the whole report
 * off the first page. Always returns at least one line.
 */
export function wrapTitle(
  text: string,
  font: MeasurableFont,
  size: number,
  maxWidth: number,
  maxLines = 3
): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean === '') return [''];
  const width = (s: string) => font.widthOfTextAtSize(s, size);

  // 1. Break into words, then each word into soft pieces; remember which
  //    piece boundaries were spaces so they can be restored when joining.
  const atoms: Array<{ text: string; spaceBefore: boolean }> = [];
  clean.split(' ').forEach((word, w) => {
    softPieces(word).forEach((piece, p) => atoms.push({ text: piece, spaceBefore: w > 0 && p === 0 }));
  });

  // 2. Greedily pack atoms into lines; hard-split any atom wider than a line.
  const lines: string[] = [];
  let current = '';
  const flush = () => {
    if (current !== '') lines.push(current);
    current = '';
  };
  for (const atom of atoms) {
    const joined = current === '' ? atom.text : `${current}${atom.spaceBefore ? ' ' : ''}${atom.text}`;
    if (width(joined) <= maxWidth) {
      current = joined;
      continue;
    }
    flush();
    if (width(atom.text) <= maxWidth) {
      current = atom.text;
      continue;
    }
    let chunk = '';
    for (const ch of atom.text) {
      if (chunk !== '' && width(chunk + ch) > maxWidth) {
        lines.push(chunk);
        chunk = ch;
      } else {
        chunk += ch;
      }
    }
    current = chunk;
  }
  flush();

  if (lines.length <= maxLines) return lines;
  // 3. Too long: keep maxLines lines, ending the last in an ellipsis that fits.
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1];
  while (last.length > 0 && width(`${last}…`) > maxWidth) last = last.slice(0, -1);
  kept[maxLines - 1] = `${last}…`;
  return kept;
}

/**
 * Shorten `text` with a trailing ellipsis so it is no wider than `maxWidth`.
 * Returns it unchanged when it already fits. Used for one-line text (the
 * footer) that must not run into its neighbour.
 */
export function truncateToWidth(
  text: string,
  font: MeasurableFont,
  size: number,
  maxWidth: number
): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let out = text;
  while (out.length > 0 && font.widthOfTextAtSize(`${out}…`, size) > maxWidth) out = out.slice(0, -1);
  return `${out}…`;
}
