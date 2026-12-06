/**
 * src/lib/report/auto/panel-state.ts - what the Automated Report Generator panel tells the
 * modal footer, so the footer can show the same Generate button the other reports have.
 */

export interface AutoPanelState {
	/** True when the selected report can be generated now (ready, or confirmed). */
	canGenerate: boolean;
	/** True while a PDF is being made. */
	generating: boolean;
	/** Make and download the selected report. */
	generate: () => Promise<void>;
}

export const IDLE_PANEL_STATE: AutoPanelState = {
	canGenerate: false,
	generating: false,
	generate: async () => {}
};
