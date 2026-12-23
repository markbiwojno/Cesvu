import type { SwatchColor } from './note-colors.js';

/** Options in the "Notes as" popup for the colour new notes start with; yellow is the default. */
export const DEFAULT_CHOICES: readonly { value: SwatchColor; label: string }[] = [
	{ value: 'yellow', label: 'Yellow (default)' },
	{ value: 'green', label: 'Green' },
	{ value: 'red', label: 'Red' }
];
