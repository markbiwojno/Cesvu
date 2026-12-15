/**
 * src/lib/export/cesvu-zip-stream.ts — non-blocking, cancellable builder for the
 * `_cesvu.zip` archive. Produces the SAME archive layout as `buildCesvuZip`
 * (manifest.json + README.txt + optional source/<file>) but:
 *
 *   - feeds fflate's streaming `Zip` in ~1 MB chunks and yields to the event
 *     loop between slices, so the page keeps painting (spinner/progress bar);
 *   - STORES (no deflate) a source file that is already compressed (pdf, xlsx,
 *     docx, images, zips…), which skips the dominant CPU cost for ~0 size loss;
 *   - uses a fast deflate level for very large compressible sources (CSV/TXT);
 *   - reports progress and honours an AbortSignal;
 *   - returns a Blob assembled from the output chunks (no giant contiguous
 *     buffer, and no extra full copy of the archive).
 */

import { Zip, ZipDeflate, ZipPassThrough, strToU8 } from 'fflate';
import {
	CesvuManifestSchema,
	MANIFEST_ENTRY,
	README_ENTRY,
	README_TEXT,
	SOURCE_DIR,
	FIXED_ZIP_MTIME,
	type CesvuManifest
} from './cesvu-zip-export.js';

const CHUNK_BYTES = 1024 * 1024;
/** Max time to hold the main thread before yielding to paint. */
const SLICE_MS = 12;
/** Sources above this get the fastest deflate level. */
const FAST_LEVEL_BYTES = 64 * 1024 * 1024;

/** Extensions whose payload is already compressed — deflating them wastes CPU. */
const INCOMPRESSIBLE =
	/\.(pdf|xlsx|xlsm|xlsb|docx|pptx|odt|ods|zip|gz|7z|rar|png|jpe?g|gif|webp|heic|mp3|mp4|mov)$/i;

export function isIncompressibleSource(filename: string): boolean {
	return INCOMPRESSIBLE.test(filename);
}

export interface ZipProgress {
	doneBytes: number;
	totalBytes: number;
	/** Name of the entry currently being packaged. */
	entry: string;
}

export interface StreamZipOptions {
	onProgress?: (p: ZipProgress) => void;
	signal?: AbortSignal;
}

function abortError(): Error {
	const e = new Error('Export cancelled');
	e.name = 'AbortError';
	return e;
}

const yieldToUI = () => new Promise<void>((r) => setTimeout(r, 0));

export async function buildCesvuZipStream(
	manifest: CesvuManifest,
	source: { bytes: Uint8Array; filename: string } | null,
	opts: StreamZipOptions = {}
): Promise<Blob> {
	const { onProgress, signal } = opts;
	const validated = CesvuManifestSchema.parse(manifest);

	const entries: { name: string; data: Uint8Array; store: boolean; fast: boolean }[] = [
		{ name: MANIFEST_ENTRY, data: strToU8(JSON.stringify(validated, null, 2)), store: false, fast: false },
		{ name: README_ENTRY, data: strToU8(README_TEXT), store: false, fast: false }
	];
	if (source) {
		entries.push({
			name: `${SOURCE_DIR}${source.filename}`,
			data: source.bytes,
			store: isIncompressibleSource(source.filename),
			fast: source.bytes.length > FAST_LEVEL_BYTES
		});
	}
	const totalBytes = entries.reduce((n, e) => n + e.data.length, 0);

	const chunks: Uint8Array[] = [];
	let failure: Error | null = null;
	const zip = new Zip((err, chunk) => {
		if (err) failure = err;
		else chunks.push(chunk);
	});

	let doneBytes = 0;
	let sliceStart = performance.now();
	try {
		for (const e of entries) {
			const file = e.store ? new ZipPassThrough(e.name) : new ZipDeflate(e.name, { level: e.fast ? 1 : 6 });
			file.mtime = FIXED_ZIP_MTIME;
			zip.add(file);
			let off = 0;
			do {
				if (signal?.aborted) throw abortError();
				if (failure) throw failure;
				const end = Math.min(off + CHUNK_BYTES, e.data.length);
				file.push(e.data.subarray(off, end), end >= e.data.length);
				doneBytes += end - off;
				off = end;
				onProgress?.({ doneBytes, totalBytes, entry: e.name });
				if (performance.now() - sliceStart > SLICE_MS) {
					await yieldToUI();
					sliceStart = performance.now();
				}
			} while (off < e.data.length);
		}
		if (signal?.aborted) throw abortError();
		zip.end();
		if (failure) throw failure;
	} catch (err) {
		zip.terminate();
		chunks.length = 0;
		throw err;
	}
	return new Blob(chunks as BlobPart[], { type: 'application/zip' });
}
