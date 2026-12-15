/**
 * Decides how a CSV note click should reach its row.
 *
 * Notes store the real file row index (0-based). The table only holds a preview
 * of the file (MAX_DISPLAY_ROWS) or a ~200-row block read from the original
 * bytes, so a note far into a big file is often NOT in the rows on screen.
 */
export type NoteJumpAction =
	/** The row is in the rows on screen: scroll to it. */
	| 'in-view'
	/** A filter hides the row: clear it, then try again. */
	| 'clear-filter'
	/** The row is in the preview but a file block is showing: leave the block, then try again. */
	| 'close-block'
	/** The row is beyond the preview: load a block around it from the file. */
	| 'open-block'
	/** The row is beyond the preview but the file index is still building: wait. */
	| 'wait-index'
	/** Old note without a usable row index: fall back to treating it as a display position. */
	| 'legacy';

export interface NoteJumpInput {
	/** True when the row was found in the rows currently on screen. */
	foundInRows: boolean;
	filterActive: boolean;
	/** The file holds more rows than the preview. */
	fileCapped: boolean;
	indexReady: boolean;
	/** A file block is currently shown instead of the preview. */
	blockOpen: boolean;
	/** 0-based file row index stored on the note. */
	rowIndex: number;
	/** Number of rows in the preview buffer. */
	previewRows: number;
}

export function resolveNoteJump(i: NoteJumpInput): NoteJumpAction {
	if (i.foundInRows) return 'in-view';
	if (i.filterActive) return 'clear-filter';
	if (i.fileCapped) {
		if (i.rowIndex < i.previewRows) return i.blockOpen ? 'close-block' : 'legacy';
		return i.indexReady ? 'open-block' : 'wait-index';
	}
	return 'legacy';
}
