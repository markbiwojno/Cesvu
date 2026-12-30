/**
 * Layout for the note pins on ONE cell that has several notes.
 *
 * Instead of stacking every pin on the same spot (which hides all but the top
 * number), the pins sit side by side from the cell's top-left corner:
 *  - up to MAX_PINS_ALL notes: every note gets its own numbered pin;
 *  - more than that: the first (MAX_PINS_ALL - 1) get a pin and the rest are
 *    folded into one "+N" pin.
 */
import type { NoteColor } from '$lib/stores/note-colors.js';

export interface CellPin {
	id: string;
	/** Pin colour; undefined = default yellow. */
	color?: NoteColor;
	/** 1-based number the note has in the Notes pane (top-level notes only; replies show 0). */
	num: number;
	/** True for a reply: drawn darker, with no number on the pin. */
	isReply?: boolean;
}

export interface PlannedPin {
	kind: 'note' | 'more';
	/** Text on the pin: the note number, "+N", or nothing for a reply. */
	label: string;
	/** Note to focus when the pin is clicked (the first hidden note for "more"). */
	id: string;
	/** Horizontal offset (px) from the cell's left padding edge. */
	left: number;
	title: string;
	/** Every note on the cell, in pane order. Only set on the "+N" pin, which opens a popover listing them all. */
	all?: CellPin[];
	/** True for a reply pin: drawn darker. */
	isReply?: boolean;
}

export const MAX_PINS_ALL = 3;
/** Distance between pin origins. A pin is at least 14px wide; the gap keeps two-digit numbers clear. */
export const PIN_STEP = 20;
const PIN_START = 2;

export function planCellPins(pins: CellPin[]): PlannedPin[] {
	if (pins.length === 0) return [];
	const shown = pins.length <= MAX_PINS_ALL ? pins : pins.slice(0, MAX_PINS_ALL - 1);
	const out: PlannedPin[] = shown.map((p, i) => ({
		kind: 'note',
		label: p.isReply ? '' : String(p.num),
		id: p.id,
		left: PIN_START + i * PIN_STEP,
		title: p.isReply ? 'Reply' : `Note #${p.num} in pane`,
		isReply: !!p.isReply
	}));
	if (pins.length > shown.length) {
		const hidden = pins.slice(shown.length);
		out.push({
			kind: 'more',
			label: `+${hidden.length}`,
			id: hidden[0].id,
			left: PIN_START + shown.length * PIN_STEP,
			title: `${hidden.length} more note${hidden.length === 1 ? '' : 's'}: #${hidden.map((h) => h.num).join(', #')} (click to list all)`,
			all: pins
		});
	}
	return out;
}
