/**
 * src/lib/report/generate-report.ts — main-thread helper that spawns
 * report-worker.ts, sends it a build request, and resolves with the
 * finished PDF bytes. Mirrors parseExcelInWorker()'s protocol shape in
 * excel.ts.
 */

import { newId } from '$lib/utils/id.js';
import type {
	ReportBuildRequest,
	ReportProgress,
	ColumnVisualBuildRequest,
	CellCommentaryBuildRequest,
	DuplicationBuildRequest,
	OutlierBuildRequest,
	BenfordBuildRequest,
	TextAnalysisBuildRequest,
	ContractBuildRequest,
	PlaybookBuildRequest,
	KeyFactsBuildRequest,
	DocumentNotesBuildRequest
} from './report-worker.js';
export type { ReportProgress } from './report-worker.js';
export type {
	ColumnVisualBuildRequest,
	CellCommentaryBuildRequest,
	DuplicationBuildRequest,
	OutlierBuildRequest,
	BenfordBuildRequest,
	TextAnalysisBuildRequest,
	ContractBuildRequest,
	PlaybookBuildRequest,
	KeyFactsBuildRequest,
	DocumentNotesBuildRequest
} from './report-worker.js';
export type { Fuzziness } from './playbook-phrases.js';
export type { FactKind } from './key-facts-patterns.js';
export type { ContractNoteInput } from './contract-report.js';
export type { DocumentNoteInput } from './document-notes-report.js';
export type { DocumentSegment, NoteListEntry, PdfTagPlacementMode } from './pdf-writer.js';
export type { ColumnVisualInput, ReportTableSection } from './pdf-writer.js';

export interface GenerateReportResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	landscape: boolean;
	groupCount: number;
	warnings: string[];
	sha256Full: string;
}

export interface GenerateReportHandle {
	promise: Promise<GenerateReportResult>;
	/** Terminates the worker immediately; the promise never resolves/rejects after this. */
	cancel: () => void;
}

/**
 * Run a Summary Report build in a Web Worker. Returns immediately with a
 * `{ promise, cancel }` handle so the caller (the modal) can show live
 * progress via `onProgress` and let the user abort a long build on a big
 * sheet instead of being stuck looking at a spinner with no way out.
 *
 * `request.fileBytes` is copied (`slice(0)`) before being transferred — we
 * transfer the COPY, never the caller's own buffer, so the caller's
 * `workspace.file.rawContent` is never neutered by the transfer (req. #4's
 * "send rawContent.slice(0), never transfer the original buffer").
 */
export function generateReport(
	request: ReportBuildRequest,
	onProgress?: (progress: ReportProgress) => void
): GenerateReportHandle {
	let worker: Worker;
	try {
		worker = new Worker(new URL('./report-worker.ts', import.meta.url), { type: 'module' });
	} catch (err) {
		// Surface a spawn failure as a rejected promise instead of leaving the
		// caller's 'generating' UI hanging forever with no feedback.
		return {
			promise: Promise.reject(
				err instanceof Error ? err : new Error('Failed to start the report worker')
			),
			cancel: () => {}
		};
	}

	const id = newId('report');
	let cancelled = false;
	const cleanup = () => worker.terminate();

	const promise = new Promise<GenerateReportResult>((resolve, reject) => {
		worker.onmessage = (event: MessageEvent) => {
			const msg = event.data;
			if (!msg || msg.id !== id || cancelled) return;
			switch (msg.type) {
				case 'progress':
					onProgress?.({ stage: msg.stage, processed: msg.processed, total: msg.total });
					break;
				case 'done':
					cleanup();
					resolve({
						pdfBytes: msg.pdfBytes,
						replacedCharacterCount: msg.replacedCharacterCount,
						landscape: msg.landscape,
						groupCount: msg.groupCount,
						warnings: msg.warnings,
						sha256Full: msg.sha256Full
					});
					break;
				case 'error':
					cleanup();
					reject(new Error(msg.message ?? 'Report generation failed'));
					break;
			}
		};
		worker.onerror = (e) => {
			if (cancelled) return;
			cleanup();
			reject(new Error(e.message ?? 'Report worker crashed'));
		};

		// Copy the bytes (slice(0)) before transferring — the ORIGINAL
		// ArrayBuffer backing workspace.file.rawContent must stay usable by
		// the rest of the app (export, re-share, etc.) after this call.
		const copy = request.fileBytes.slice(0);
		worker.postMessage({ type: 'build', id, request: { ...request, fileBytes: copy } }, [copy]);
	});

	return {
		promise,
		cancel: () => {
			cancelled = true;
			cleanup();
		}
	};
}

export interface GenerateColumnVisualResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	sha256Full: string;
}

export interface GenerateColumnVisualHandle {
	promise: Promise<GenerateColumnVisualResult>;
	cancel: () => void;
}

/**
 * Run a "Column Visual Analysis" PDF build in a Web Worker. The chart PNGs
 * in `request.columns` must already be rendered (column-chart-renderer.ts,
 * main-thread only — vega-embed needs a DOM) before calling this; the
 * worker here only lays out, draws, and saves the PDF, same `{ promise,
 * cancel }` + progress-callback shape as {@link generateReport}.
 */
export function generateColumnVisualReport(
	request: ColumnVisualBuildRequest,
	onProgress?: (progress: ReportProgress) => void
): GenerateColumnVisualHandle {
	let worker: Worker;
	try {
		worker = new Worker(new URL('./report-worker.ts', import.meta.url), { type: 'module' });
	} catch (err) {
		return {
			promise: Promise.reject(
				err instanceof Error ? err : new Error('Failed to start the report worker')
			),
			cancel: () => {}
		};
	}

	const id = newId('report');
	let cancelled = false;
	const cleanup = () => worker.terminate();

	const promise = new Promise<GenerateColumnVisualResult>((resolve, reject) => {
		worker.onmessage = (event: MessageEvent) => {
			const msg = event.data;
			if (!msg || msg.id !== id || cancelled) return;
			switch (msg.type) {
				case 'progress':
					onProgress?.({ stage: msg.stage, processed: msg.processed, total: msg.total });
					break;
				case 'done':
					cleanup();
					resolve({
						pdfBytes: msg.pdfBytes,
						replacedCharacterCount: msg.replacedCharacterCount,
						sha256Full: msg.sha256Full
					});
					break;
				case 'error':
					cleanup();
					reject(new Error(msg.message ?? 'Report generation failed'));
					break;
			}
		};
		worker.onerror = (e) => {
			if (cancelled) return;
			cleanup();
			reject(new Error(e.message ?? 'Report worker crashed'));
		};

		// Same copy-before-transfer rule as generateReport() — fileBytes here
		// is only used for the footer's SHA-256 hash, but it's still the
		// caller's buffer, so we never transfer the original.
		const copy = request.fileBytes.slice(0);
		worker.postMessage(
			{ type: 'build-column-visual', id, request: { ...request, fileBytes: copy } },
			[copy]
		);
	});

	return {
		promise,
		cancel: () => {
			cancelled = true;
			cleanup();
		}
	};
}

export interface GenerateCellCommentaryResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	sha256Full: string;
}

export interface GenerateCellCommentaryHandle {
	promise: Promise<GenerateCellCommentaryResult>;
	cancel: () => void;
}

/**
 * Run "Cell Commentary Report" build in a Web Worker. The table
 * section (notes + cell content + row numbers, newest-first) is already
 * built by the caller via cell-commentary-report.ts's pure helpers — the
 * worker only lays out, draws, and saves the PDF. Same `{ promise, cancel }`
 * + progress-callback shape as the other two report types.
 */
export function generateCellCommentaryReport(
	request: CellCommentaryBuildRequest,
	onProgress?: (progress: ReportProgress) => void
): GenerateCellCommentaryHandle {
	let worker: Worker;
	try {
		worker = new Worker(new URL('./report-worker.ts', import.meta.url), { type: 'module' });
	} catch (err) {
		return {
			promise: Promise.reject(
				err instanceof Error ? err : new Error('Failed to start the report worker')
			),
			cancel: () => {}
		};
	}

	const id = newId('report');
	let cancelled = false;
	const cleanup = () => worker.terminate();

	const promise = new Promise<GenerateCellCommentaryResult>((resolve, reject) => {
		worker.onmessage = (event: MessageEvent) => {
			const msg = event.data;
			if (!msg || msg.id !== id || cancelled) return;
			switch (msg.type) {
				case 'progress':
					onProgress?.({ stage: msg.stage, processed: msg.processed, total: msg.total });
					break;
				case 'done':
					cleanup();
					resolve({
						pdfBytes: msg.pdfBytes,
						replacedCharacterCount: msg.replacedCharacterCount,
						sha256Full: msg.sha256Full
					});
					break;
				case 'error':
					cleanup();
					reject(new Error(msg.message ?? 'Report generation failed'));
					break;
			}
		};
		worker.onerror = (e) => {
			if (cancelled) return;
			cleanup();
			reject(new Error(e.message ?? 'Report worker crashed'));
		};

		const copy = request.fileBytes.slice(0);
		worker.postMessage(
			{ type: 'build-cell-commentary', id, request: { ...request, fileBytes: copy } },
			[copy]
		);
	});

	return {
		promise,
		cancel: () => {
			cancelled = true;
			cleanup();
		}
	};
}

export interface GenerateDuplicationResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	groupCount: number;
	duplicateRowCount: number;
	sha256Full: string;
}

export interface GenerateDuplicationHandle {
	promise: Promise<GenerateDuplicationResult>;
	cancel: () => void;
}

/**
 * Run the "Data Duplication Report" build in a Web Worker. Unlike the
 * Column Visual / Cell Commentary reports, this one re-parses the ORIGINAL
 * file itself inside the worker (same reparseSource()/buildRows() pipeline
 * as the Summary Report) — duplicate detection must see every row. Same
 * `{ promise, cancel }` + progress-callback shape as the other three.
 */
export function generateDuplicationReport(
	request: DuplicationBuildRequest,
	onProgress?: (progress: ReportProgress) => void
): GenerateDuplicationHandle {
	let worker: Worker;
	try {
		worker = new Worker(new URL('./report-worker.ts', import.meta.url), { type: 'module' });
	} catch (err) {
		return {
			promise: Promise.reject(
				err instanceof Error ? err : new Error('Failed to start the report worker')
			),
			cancel: () => {}
		};
	}

	const id = newId('report');
	let cancelled = false;
	const cleanup = () => worker.terminate();

	const promise = new Promise<GenerateDuplicationResult>((resolve, reject) => {
		worker.onmessage = (event: MessageEvent) => {
			const msg = event.data;
			if (!msg || msg.id !== id || cancelled) return;
			switch (msg.type) {
				case 'progress':
					onProgress?.({ stage: msg.stage, processed: msg.processed, total: msg.total });
					break;
				case 'done':
					cleanup();
					resolve({
						pdfBytes: msg.pdfBytes,
						replacedCharacterCount: msg.replacedCharacterCount,
						groupCount: msg.groupCount,
						duplicateRowCount: msg.duplicateRowCount,
						sha256Full: msg.sha256Full
					});
					break;
				case 'error':
					cleanup();
					reject(new Error(msg.message ?? 'Report generation failed'));
					break;
			}
		};
		worker.onerror = (e) => {
			if (cancelled) return;
			cleanup();
			reject(new Error(e.message ?? 'Report worker crashed'));
		};

		// Copy the bytes (slice(0)) before transferring — the ORIGINAL
		// ArrayBuffer backing workspace.file.rawContent must stay usable by
		// the rest of the app after this call.
		const copy = request.fileBytes.slice(0);
		worker.postMessage(
			{ type: 'build-duplication', id, request: { ...request, fileBytes: copy } },
			[copy]
		);
	});

	return {
		promise,
		cancel: () => {
			cancelled = true;
			cleanup();
		}
	};
}

export interface GenerateOutlierResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	columnsAnalyzed: number;
	totalOutlierCount: number;
	sha256Full: string;
}

export interface GenerateOutlierHandle {
	promise: Promise<GenerateOutlierResult>;
	cancel: () => void;
}

/**
 * Run the "Data Outlier Analysis" report build in a Web Worker. Same
 * re-parse-the-ORIGINAL-file division of labor and `{ promise, cancel }` +
 * progress-callback shape as the Duplication Report.
 */
export function generateOutlierReport(
	request: OutlierBuildRequest,
	onProgress?: (progress: ReportProgress) => void
): GenerateOutlierHandle {
	let worker: Worker;
	try {
		worker = new Worker(new URL('./report-worker.ts', import.meta.url), { type: 'module' });
	} catch (err) {
		return {
			promise: Promise.reject(
				err instanceof Error ? err : new Error('Failed to start the report worker')
			),
			cancel: () => {}
		};
	}

	const id = newId('report');
	let cancelled = false;
	const cleanup = () => worker.terminate();

	const promise = new Promise<GenerateOutlierResult>((resolve, reject) => {
		worker.onmessage = (event: MessageEvent) => {
			const msg = event.data;
			if (!msg || msg.id !== id || cancelled) return;
			switch (msg.type) {
				case 'progress':
					onProgress?.({ stage: msg.stage, processed: msg.processed, total: msg.total });
					break;
				case 'done':
					cleanup();
					resolve({
						pdfBytes: msg.pdfBytes,
						replacedCharacterCount: msg.replacedCharacterCount,
						columnsAnalyzed: msg.columnsAnalyzed,
						totalOutlierCount: msg.totalOutlierCount,
						sha256Full: msg.sha256Full
					});
					break;
				case 'error':
					cleanup();
					reject(new Error(msg.message ?? 'Report generation failed'));
					break;
			}
		};
		worker.onerror = (e) => {
			if (cancelled) return;
			cleanup();
			reject(new Error(e.message ?? 'Report worker crashed'));
		};

		const copy = request.fileBytes.slice(0);
		worker.postMessage(
			{ type: 'build-outlier', id, request: { ...request, fileBytes: copy } },
			[copy]
		);
	});

	return {
		promise,
		cancel: () => {
			cancelled = true;
			cleanup();
		}
	};
}

export interface GenerateBenfordResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	columnsAnalyzed: number;
	columnsTested: number;
	sha256Full: string;
}

export interface GenerateBenfordHandle {
	promise: Promise<GenerateBenfordResult>;
	cancel: () => void;
}

/**
 * Run the "Benford's Law Analysis" build in a Web Worker. Same
 * `{ promise, cancel }` + progress-callback shape as the Outlier report.
 */
export function generateBenfordReport(
	request: BenfordBuildRequest,
	onProgress?: (progress: ReportProgress) => void
): GenerateBenfordHandle {
	let worker: Worker;
	try {
		worker = new Worker(new URL('./report-worker.ts', import.meta.url), { type: 'module' });
	} catch (err) {
		return {
			promise: Promise.reject(
				err instanceof Error ? err : new Error('Failed to start the report worker')
			),
			cancel: () => {}
		};
	}

	const id = newId('report');
	let cancelled = false;
	const cleanup = () => worker.terminate();

	const promise = new Promise<GenerateBenfordResult>((resolve, reject) => {
		worker.onmessage = (event: MessageEvent) => {
			const msg = event.data;
			if (!msg || msg.id !== id || cancelled) return;
			switch (msg.type) {
				case 'progress':
					onProgress?.({ stage: msg.stage, processed: msg.processed, total: msg.total });
					break;
				case 'done':
					cleanup();
					resolve({
						pdfBytes: msg.pdfBytes,
						replacedCharacterCount: msg.replacedCharacterCount,
						columnsAnalyzed: msg.columnsAnalyzed,
						columnsTested: msg.columnsTested,
						sha256Full: msg.sha256Full
					});
					break;
				case 'error':
					cleanup();
					reject(new Error(msg.message ?? 'Report generation failed'));
					break;
			}
		};
		worker.onerror = (e) => {
			if (cancelled) return;
			cleanup();
			reject(new Error(e.message ?? 'Report worker crashed'));
		};

		const copy = request.fileBytes.slice(0);
		worker.postMessage(
			{ type: 'build-benford', id, request: { ...request, fileBytes: copy } },
			[copy]
		);
	});

	return {
		promise,
		cancel: () => {
			cancelled = true;
			cleanup();
		}
	};
}

export interface GenerateTextAnalysisResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	columnsAnalyzed: number;
	descriptionsAnalyzed: number;
	sha256Full: string;
}

export interface GenerateTextAnalysisHandle {
	promise: Promise<GenerateTextAnalysisResult>;
	cancel: () => void;
}

/**
 * Run the "Text Column Analysis" build in a Web Worker. Same
 * `{ promise, cancel }` + progress-callback shape as the Outlier report.
 */
export function generateTextAnalysisReport(
	request: TextAnalysisBuildRequest,
	onProgress?: (progress: ReportProgress) => void
): GenerateTextAnalysisHandle {
	let worker: Worker;
	try {
		worker = new Worker(new URL('./report-worker.ts', import.meta.url), { type: 'module' });
	} catch (err) {
		return {
			promise: Promise.reject(
				err instanceof Error ? err : new Error('Failed to start the report worker')
			),
			cancel: () => {}
		};
	}

	const id = newId('report');
	let cancelled = false;
	const cleanup = () => worker.terminate();

	const promise = new Promise<GenerateTextAnalysisResult>((resolve, reject) => {
		worker.onmessage = (event: MessageEvent) => {
			const msg = event.data;
			if (!msg || msg.id !== id || cancelled) return;
			switch (msg.type) {
				case 'progress':
					onProgress?.({ stage: msg.stage, processed: msg.processed, total: msg.total });
					break;
				case 'done':
					cleanup();
					resolve({
						pdfBytes: msg.pdfBytes,
						replacedCharacterCount: msg.replacedCharacterCount,
						columnsAnalyzed: msg.columnsAnalyzed,
						descriptionsAnalyzed: msg.descriptionsAnalyzed,
						sha256Full: msg.sha256Full
					});
					break;
				case 'error':
					cleanup();
					reject(new Error(msg.message ?? 'Report generation failed'));
					break;
			}
		};
		worker.onerror = (e) => {
			if (cancelled) return;
			cleanup();
			reject(new Error(e.message ?? 'Report worker crashed'));
		};

		const copy = request.fileBytes.slice(0);
		worker.postMessage(
			{ type: 'build-text-analysis', id, request: { ...request, fileBytes: copy } },
			[copy]
		);
	});

	return {
		promise,
		cancel: () => {
			cancelled = true;
			cleanup();
		}
	};
}

export interface GenerateContractResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	clauseCount: number;
	sha256Full: string;
}

export interface GenerateContractHandle {
	promise: Promise<GenerateContractResult>;
	cancel: () => void;
}

/**
 * Run the "Contract Risk Report" build in a Web Worker. The ContractProfile
 * is already fully computed (no DOM, no model call needed) — the worker
 * only builds the table sections + lays out, draws, and saves the PDF, same
 * `{ promise, cancel }` + progress-callback shape as the other report types.
 */
export function generateContractReport(
	request: ContractBuildRequest,
	onProgress?: (progress: ReportProgress) => void
): GenerateContractHandle {
	let worker: Worker;
	try {
		worker = new Worker(new URL('./report-worker.ts', import.meta.url), { type: 'module' });
	} catch (err) {
		return {
			promise: Promise.reject(
				err instanceof Error ? err : new Error('Failed to start the report worker')
			),
			cancel: () => {}
		};
	}

	const id = newId('report');
	let cancelled = false;
	const cleanup = () => worker.terminate();

	const promise = new Promise<GenerateContractResult>((resolve, reject) => {
		worker.onmessage = (event: MessageEvent) => {
			const msg = event.data;
			if (!msg || msg.id !== id || cancelled) return;
			switch (msg.type) {
				case 'progress':
					onProgress?.({ stage: msg.stage, processed: msg.processed, total: msg.total });
					break;
				case 'done':
					cleanup();
					resolve({
						pdfBytes: msg.pdfBytes,
						replacedCharacterCount: msg.replacedCharacterCount,
						clauseCount: msg.clauseCount,
						sha256Full: msg.sha256Full
					});
					break;
				case 'error':
					cleanup();
					reject(new Error(msg.message ?? 'Report generation failed'));
					break;
			}
		};
		worker.onerror = (e) => {
			if (cancelled) return;
			cleanup();
			reject(new Error(e.message ?? 'Report worker crashed'));
		};

		const copy = request.fileBytes.slice(0);
		worker.postMessage(
			{ type: 'build-contract', id, request: { ...request, fileBytes: copy } },
			[copy]
		);
	});

	return {
		promise,
		cancel: () => {
			cancelled = true;
			cleanup();
		}
	};
}

export interface GeneratePlaybookResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	notPresentAlerts: number;
	presentAlerts: number;
	sha256Full: string;
}

export interface GeneratePlaybookHandle {
	promise: Promise<GeneratePlaybookResult>;
	cancel: () => void;
}

/**
 * Run the "Playbook Search" build in a Web Worker: search the document text for the user's two
 * phrase lists, then lay out and draw the PDF. Same `{ promise, cancel }` shape as the others.
 */
export function generatePlaybookReport(
	request: PlaybookBuildRequest,
	onProgress?: (progress: ReportProgress) => void
): GeneratePlaybookHandle {
	let worker: Worker;
	try {
		worker = new Worker(new URL('./report-worker.ts', import.meta.url), { type: 'module' });
	} catch (err) {
		return {
			promise: Promise.reject(err instanceof Error ? err : new Error('Failed to start the report worker')),
			cancel: () => {}
		};
	}

	const id = newId('report');
	let cancelled = false;
	const cleanup = () => worker.terminate();

	const promise = new Promise<GeneratePlaybookResult>((resolve, reject) => {
		worker.onmessage = (event: MessageEvent) => {
			const msg = event.data;
			if (!msg || msg.id !== id || cancelled) return;
			switch (msg.type) {
				case 'progress':
					onProgress?.({ stage: msg.stage, processed: msg.processed, total: msg.total });
					break;
				case 'done':
					cleanup();
					resolve({
						pdfBytes: msg.pdfBytes,
						replacedCharacterCount: msg.replacedCharacterCount,
						notPresentAlerts: msg.notPresentAlerts,
						presentAlerts: msg.presentAlerts,
						sha256Full: msg.sha256Full
					});
					break;
				case 'error':
					cleanup();
					reject(new Error(msg.message ?? 'Report generation failed'));
					break;
			}
		};
		worker.onerror = (e) => {
			if (cancelled) return;
			cleanup();
			reject(new Error(e.message ?? 'Report worker crashed'));
		};

		const copy = request.fileBytes.slice(0);
		worker.postMessage({ type: 'build-playbook', id, request: { ...request, fileBytes: copy } }, [copy]);
	});

	return {
		promise,
		cancel: () => {
			cancelled = true;
			cleanup();
		}
	};
}

export interface GenerateKeyFactsResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	factCount: number;
	sha256Full: string;
}

export interface GenerateKeyFactsHandle {
	promise: Promise<GenerateKeyFactsResult>;
	cancel: () => void;
}

/**
 * Run the "Key Facts Report" build in a Web Worker: find dates, amounts, percentages and durations
 * in the document text, then lay out and draw the PDF. Same `{ promise, cancel }` shape as the others.
 */
export function generateKeyFactsReport(
	request: KeyFactsBuildRequest,
	onProgress?: (progress: ReportProgress) => void
): GenerateKeyFactsHandle {
	let worker: Worker;
	try {
		worker = new Worker(new URL('./report-worker.ts', import.meta.url), { type: 'module' });
	} catch (err) {
		return {
			promise: Promise.reject(err instanceof Error ? err : new Error('Failed to start the report worker')),
			cancel: () => {}
		};
	}

	const id = newId('report');
	let cancelled = false;
	const cleanup = () => worker.terminate();

	const promise = new Promise<GenerateKeyFactsResult>((resolve, reject) => {
		worker.onmessage = (event: MessageEvent) => {
			const msg = event.data;
			if (!msg || msg.id !== id || cancelled) return;
			switch (msg.type) {
				case 'progress':
					onProgress?.({ stage: msg.stage, processed: msg.processed, total: msg.total });
					break;
				case 'done':
					cleanup();
					resolve({
						pdfBytes: msg.pdfBytes,
						replacedCharacterCount: msg.replacedCharacterCount,
						factCount: msg.factCount,
						sha256Full: msg.sha256Full
					});
					break;
				case 'error':
					cleanup();
					reject(new Error(msg.message ?? 'Report generation failed'));
					break;
			}
		};
		worker.onerror = (e) => {
			if (cancelled) return;
			cleanup();
			reject(new Error(e.message ?? 'Report worker crashed'));
		};

		const copy = request.fileBytes.slice(0);
		worker.postMessage({ type: 'build-key-facts', id, request: { ...request, fileBytes: copy } }, [copy]);
	});

	return {
		promise,
		cancel: () => {
			cancelled = true;
			cleanup();
		}
	};
}

export interface GenerateDocumentNotesResult {
	pdfBytes: Uint8Array;
	replacedCharacterCount: number;
	sha256Full: string;
	/** Set when the original-pages PDF overlay couldn't be used and a text-only reflow was produced. */
	fallback?: 'reflow';
}

export interface GenerateDocumentNotesHandle {
	promise: Promise<GenerateDocumentNotesResult>;
	cancel: () => void;
}

/**
 * Run "Document Notes Report" build in a Web Worker. The table section
 * (Page (approx.)/Excerpt/Note, in reading order) is already built by the
 * caller via document-notes-report.ts's pure helpers — the worker only
 * lays out, draws, and saves the PDF. Same `{ promise, cancel }` +
 * progress-callback shape as the other report types.
 */
export function generateDocumentNotesReport(
	request: DocumentNotesBuildRequest,
	onProgress?: (progress: ReportProgress) => void
): GenerateDocumentNotesHandle {
	let worker: Worker;
	try {
		worker = new Worker(new URL('./report-worker.ts', import.meta.url), { type: 'module' });
	} catch (err) {
		return {
			promise: Promise.reject(
				err instanceof Error ? err : new Error('Failed to start the report worker')
			),
			cancel: () => {}
		};
	}

	const id = newId('report');
	let cancelled = false;
	const cleanup = () => worker.terminate();

	const promise = new Promise<GenerateDocumentNotesResult>((resolve, reject) => {
		worker.onmessage = (event: MessageEvent) => {
			const msg = event.data;
			if (!msg || msg.id !== id || cancelled) return;
			switch (msg.type) {
				case 'progress':
					onProgress?.({ stage: msg.stage, processed: msg.processed, total: msg.total });
					break;
				case 'done':
					cleanup();
					resolve({
						pdfBytes: msg.pdfBytes,
						replacedCharacterCount: msg.replacedCharacterCount,
						sha256Full: msg.sha256Full,
						fallback: msg.fallback
					});
					break;
				case 'error':
					cleanup();
					reject(new Error(msg.message ?? 'Report generation failed'));
					break;
			}
		};
		worker.onerror = (e) => {
			if (cancelled) return;
			cleanup();
			reject(new Error(e.message ?? 'Report worker crashed'));
		};

		const copy = request.fileBytes.slice(0);
		worker.postMessage(
			{ type: 'build-document-notes', id, request: { ...request, fileBytes: copy } },
			[copy]
		);
	});

	return {
		promise,
		cancel: () => {
			cancelled = true;
			cleanup();
		}
	};
}

