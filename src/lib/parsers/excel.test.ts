import { describe, it, expect, vi, afterEach } from 'vitest';
import { parseExcel, isPasswordProtectedError, PASSWORD_PROTECTED_MESSAGE } from './excel.js';

const readMock = vi.hoisted(() => vi.fn());
vi.mock('xlsx', () => ({ read: readMock, utils: {} }));

const file = () => new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])], 'locked.xlsx');

afterEach(() => {
	readMock.mockReset();
	vi.unstubAllGlobals();
});

describe('isPasswordProtectedError', () => {
	it('matches SheetJS password errors, with or without a suffix', () => {
		expect(isPasswordProtectedError(new Error('File is password-protected'))).toBe(true);
		expect(
			isPasswordProtectedError(new Error('File is password-protected: ECMA-376 Extensible'))
		).toBe(true);
	});

	it('ignores unrelated errors', () => {
		expect(isPasswordProtectedError(new Error('Unsupported file'))).toBe(false);
		expect(isPasswordProtectedError(undefined)).toBe(false);
	});
});

describe('parseExcel password handling', () => {
	it('replaces the SheetJS error with a plain message on the main-thread path', async () => {
		// No Worker in the Node test environment, so this exercises the fallback decode.
		readMock.mockImplementationOnce(() => {
			throw new Error('File is password-protected');
		});
		await expect(parseExcel(file())).rejects.toThrow(PASSWORD_PROTECTED_MESSAGE);
	});

	it('rethrows other read errors unchanged', async () => {
		const err = new Error('Corrupt workbook');
		readMock.mockImplementationOnce(() => {
			throw err;
		});
		await expect(parseExcel(file())).rejects.toBe(err);
	});

	it('does not retry an encrypted file on the main thread after a worker error', async () => {
		class FakeWorker {
			onmessage: ((e: { data: unknown }) => void) | null = null;
			onerror: ((e: unknown) => void) | null = null;
			postMessage(data: { id: string }) {
				queueMicrotask(() =>
					this.onmessage?.({
						data: { type: 'error', id: data.id, message: 'File is password-protected' }
					})
				);
			}
			terminate() {}
		}
		vi.stubGlobal('Worker', FakeWorker);

		await expect(parseExcel(file())).rejects.toThrow(PASSWORD_PROTECTED_MESSAGE);
		expect(readMock).not.toHaveBeenCalled();
	});
});
