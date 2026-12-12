import { test, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * `capturePreview` (#249, fetta 2). Testiamo la GLUE: fallback onesto e forma degli argomenti
 * passati al comando Rust. La cattura vera (webkit → cairo) è provata dallo spike e verificata in un
 * run headed: non è simulabile in vitest, e fingerla qui sarebbe un verde vuoto.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

let inTauriVal = true;
vi.mock('../src/lib/transport/cli', () => ({ inTauri: () => inTauriVal }));

const { capturePreview } = await import('../src/lib/preview/capture');

function fakeIframe(rect: Partial<DOMRect>): HTMLIFrameElement {
	return {
		getBoundingClientRect: () => ({ x: 0, y: 0, width: 0, height: 0, ...rect }) as DOMRect
	} as HTMLIFrameElement;
}

beforeEach(() => {
	invoke.mockReset();
	invoke.mockResolvedValue('BASE64PNG');
	inTauriVal = true;
	// `window` esiste già (vitest gira in chromium) ed è di sola lettura: si stubba solo il DPR.
	Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
});
afterEach(() => vi.clearAllMocks());

test('browser-dev (niente Tauri) → null onesto, nessuna invoke', async () => {
	inTauriVal = false;
	expect(await capturePreview(fakeIframe({ width: 800, height: 600 }))).toBeNull();
	expect(invoke).not.toHaveBeenCalled();
});

test('iframe assente → null', async () => {
	expect(await capturePreview(undefined)).toBeNull();
	expect(invoke).not.toHaveBeenCalled();
});

test('pannello di area nulla → null (niente da catturare)', async () => {
	expect(await capturePreview(fakeIframe({ width: 0, height: 0 }))).toBeNull();
	expect(invoke).not.toHaveBeenCalled();
});

test('passa riquadro + dpr al comando e ritorna il PNG', async () => {
	const png = await capturePreview(fakeIframe({ x: 10, y: 20, width: 800, height: 600 }));
	expect(png).toBe('BASE64PNG');
	expect(invoke).toHaveBeenCalledWith('pilot_capture', {
		riquadro: { x: 10, y: 20, width: 800, height: 600, dpr: 2 }
	});
});
