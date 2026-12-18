/**
 * API pubblica del modulo anteprima (FR3.9 / FR3.9a). `createPreviewStore` è la factory usata
 * dalla shell e dall'harness.
 */
import { PreviewStore } from './previewStore.svelte';

export { PreviewStore };
export type { PreviewSource } from './previewStore.svelte';
export { previewBridgeSource } from './edit-bridge';
export {
	PREVIEW_CMD,
	PREVIEW_EVT,
	PREVIEW_PART_EVENT,
	PREVIEW_PARTS_SYNC_EVENT,
	PREVIEW_RIPORTA_EVENT,
	PREVIEW_RICARICA_EVENT,
	PREVIEW_STATO_EVENT,
	PREVIEW_PRONTA_EVENT,
	PREVIEW_DOVE_EVENT,
	PREVIEW_AZIONE_EVENT,
	isPreviewEvent,
	readPreviewTheme
} from './messages';
export type {
	ElementContext,
	PreviewMode,
	PreviewEvent,
	PreviewTheme,
	PreviewPartPayload,
	PreviewPartsSyncPayload,
	PreviewStatoPayload,
	PreviewDovePayload,
	PreviewAzionePayload
} from './messages';
export { buildEditPrompt } from './prompt';
export { createTauriPreviewServer } from './preview-server';
export type { PreviewServerBridge } from './preview-server';
export { detectLocalUrl } from './detectServer';

export function createPreviewStore(): PreviewStore {
	return new PreviewStore();
}
