/**
 * date-expand.ts - the double-click "show full date and time" behaviour of the Excel view.
 *
 * A date cell whose number format hides the time (e.g. m/d/yy) shows only the date; the loaders
 * keep the full `MM/DD/YYYY HH:MM:SS` text in `Sheet.fullValues`. These pure helpers decide what a
 * cell shows and how the expanded state changes, so the viewer component stays thin and the rules
 * can be unit tested.
 */

/** The cell that is currently showing its full value: the row's stable original index + column. */
export interface ExpandedCell {
	row: number;
	col: string;
}

/** The full date-time text for a cell, or undefined when it has nothing hidden. */
export function fullValueFor(
	fullValues: Record<string, string>[] | undefined,
	row: number,
	col: string
): string | undefined {
	return fullValues?.[row]?.[col];
}

/** True when `expanded` points at this cell. */
export function isExpanded(expanded: ExpandedCell | null, row: number, col: string): boolean {
	return expanded !== null && expanded.row === row && expanded.col === col;
}

/** What the cell shows: the full value while expanded (and one exists), otherwise the shown text. */
export function cellText(shown: unknown, full: string | undefined, expanded: boolean): string {
	if (expanded && full !== undefined) return full;
	return shown === null || shown === undefined ? '' : String(shown);
}

/**
 * The expanded state after a double-click on a cell: toggles when the cell has a full value,
 * and leaves the state alone when it has none.
 */
export function toggleExpanded(
	expanded: ExpandedCell | null,
	row: number,
	col: string,
	full: string | undefined
): ExpandedCell | null {
	if (full === undefined) return expanded;
	return isExpanded(expanded, row, col) ? null : { row, col };
}

/**
 * What the right-click menu should COPY for a row: the full date-time for the expanded cell when
 * it is in this row, so Copy / Copy row match the screen. Undefined when nothing is expanded here.
 */
export function copyOverridesFor(
	expanded: ExpandedCell | null,
	fullValues: Record<string, string>[] | undefined,
	row: number
): Record<string, string> | undefined {
	if (expanded === null || expanded.row !== row) return undefined;
	const full = fullValueFor(fullValues, row, expanded.col);
	return full === undefined ? undefined : { [expanded.col]: full };
}

/** The expanded state after a single click on a cell: any other cell collapses it. */
export function afterClick(expanded: ExpandedCell | null, row: number, col: string): ExpandedCell | null {
	return isExpanded(expanded, row, col) ? expanded : null;
}
