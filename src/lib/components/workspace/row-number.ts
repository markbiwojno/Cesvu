/**
 * src/lib/components/workspace/row-number.ts — the row number shown to the user.
 *
 * Every parsed row carries `__rowIdx__` (0-based position in the file, header excluded), so the
 * number stays the same however the table is sorted, filtered or sliced. Rows without the stamp
 * fall back to their position in the list.
 */
export function fileRowNumber(row: Record<string, unknown> | null | undefined, position: number): number {
	const idx = row?.__rowIdx__;
	return typeof idx === 'number' && Number.isFinite(idx) ? idx + 1 : position + 1;
}

export function selectedFileRowIdx(sel: { type: string; data?: unknown } | null | undefined): number | null {
	if (!sel) return null;
	const d = sel.data as { rowData?: Record<string, unknown>; rowOrigIdx?: number | null } | undefined;
	if (sel.type === 'row') {
		const i = d?.rowData?.__rowIdx__;
		return typeof i === 'number' ? i : null;
	}
	if (sel.type === 'cell') return typeof d?.rowOrigIdx === 'number' ? d.rowOrigIdx : null;
	return null;
}


/** Like selectedFileRowIdx, but only for a selection made on the given sheet (every sheet numbers its rows from 0). */
export function selectedSheetRowIdx(
	sel: { type: string; data?: unknown } | null | undefined,
	sheetName: string | undefined
): number | null {
	if (!sel) return null;
	const d = sel.data as { sheet?: string } | undefined;
	if (d?.sheet !== sheetName) return null;
	return selectedFileRowIdx(sel);
}
