/**
 * Pin colours for notes in the CSV/Excel views. A note with no colour is the
 * default yellow; green and red are the user-selectable alternatives.
 */
export type NoteColor = 'green' | 'red';

export const NOTE_COLORS: readonly NoteColor[] = ['green', 'red'];

export interface NotePalette {
	bg: string;
	fg: string;
	/** Dark outline for the prose-lens pin shapes. */
	edge: string;
}

export const DEFAULT_PALETTE: NotePalette = { bg: '#fbbf24', fg: '#111827', edge: '#78350f' };

const PALETTES: Record<NoteColor, NotePalette> = {
	green: { bg: '#22c55e', fg: '#ffffff', edge: '#14532d' },
	red: { bg: '#ef4444', fg: '#ffffff', edge: '#7f1d1d' }
};

/** The palette for a coloured note, or undefined for a default (yellow) note. Used by reports. */
export function explicitPalette(color: NoteColor | undefined): NotePalette | undefined {
	return color ? PALETTES[color] : undefined;
}

/** Narrow an untrusted value (e.g. from a file) to a NoteColor. */
export function parseNoteColor(v: unknown): NoteColor | undefined {
	return v === 'green' || v === 'red' ? v : undefined;
}

export function notePalette(color: NoteColor | undefined): NotePalette {
	return color ? PALETTES[color] : DEFAULT_PALETTE;
}

/** Pin tone: a note colour, or grey once the note is resolved. */
export type PinTone = NoteColor | 'grey';

/** Muted grey for resolved notes. Same shape as the coloured pins. */
const GREY_PALETTE: NotePalette = { bg: '#9ca3af', fg: '#111827', edge: '#4b5563' };

/** Tone a pin is drawn in: grey once resolved, otherwise the note's colour (undefined = default yellow). */
export function pinToneOf(note: { color?: NoteColor; resolved?: boolean }): PinTone | undefined {
	return note.resolved ? 'grey' : note.color;
}

/** Inline style that sets the pin colour variables read by the pin CSS. */
export function pinStyle(tone: PinTone | undefined): string {
	if (!tone) return '';
	const p = tone === 'grey' ? GREY_PALETTE : PALETTES[tone];
	return `--pin-bg: ${p.bg}; --pin-fg: ${p.fg}; --pin-edge: ${p.edge};`;
}

/** Colour choices as picker values; yellow is the default (no stored colour). */
export type SwatchColor = 'yellow' | NoteColor;

/** The two colours a note is NOT currently, in fixed order yellow, green, red. */
export function swatchOptions(current: NoteColor | undefined): SwatchColor[] {
	const all: SwatchColor[] = ['yellow', 'green', 'red'];
	return all.filter((c) => c !== (current ?? 'yellow'));
}
