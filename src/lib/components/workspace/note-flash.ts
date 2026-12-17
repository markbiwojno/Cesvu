/**
 * Short-lived "flash" flag for the Row Details pane: when a note's cell is selected, its tiles show
 * a diagonal stripe pattern for FLASH_MS. The pattern (not just colour) is the cue, so it works
 * for colour-blind users. Re-triggering restarts the timer.
 */
export const FLASH_MS = 500;

export interface Flasher {
	trigger(key: string): void;
	cancel(): void;
}

export function createFlasher(set: (key: string | null) => void, ms: number = FLASH_MS): Flasher {
	let timer: ReturnType<typeof setTimeout> | null = null;
	const cancel = () => {
		if (timer !== null) clearTimeout(timer);
		timer = null;
		set(null);
	};
	return {
		trigger(key) {
			if (timer !== null) clearTimeout(timer);
			set(key);
			timer = setTimeout(() => {
				timer = null;
				set(null);
			}, ms);
		},
		cancel
	};
}