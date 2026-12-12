import { test, beforeAll } from 'vitest';
import { page } from 'vitest/browser';
import { previewBridgeSource, PREVIEW_CMD, readPreviewTheme } from '../src/lib/preview';

/**
 * Non è un test: è il banco per GUARDARE la cornice sulla parte indicata (percorso `segnale`: riquadro nell'accento e nome in
 * una linguetta). Si giudica a occhio, non con un `expect`. Lo scatto finisce in `screenshot-app-test/`, fuori da git.
 */
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

beforeAll(() => {
	const s = document.createElement('script');
	s.textContent = previewBridgeSource;
	document.body.appendChild(s);
});

test('scatto: la cornice sul titolo scelto e su un pulsante al passaggio', async () => {
	const sito = document.createElement('div');
	sito.style.cssText =
		'position:absolute;inset:0;background:#f4f4f7;font:16px/1.5 system-ui;padding:24px;';
	sito.innerHTML =
		'<h1 style="margin:0 0 8px">Il mio sito</h1>' +
		'<p style="color:#555;margin:0 0 16px">Una pagina qualunque in anteprima.</p>' +
		'<button data-bersaglio>Prenota</button>';
	document.body.appendChild(sito);

	window.postMessage(
		{ source: PREVIEW_CMD, type: 'preview:theme', theme: readPreviewTheme() },
		'*'
	);
	window.postMessage({ source: PREVIEW_CMD, type: 'preview:setMode', mode: 'select' }, '*');
	await tick();
	(sito.querySelector('h1') as HTMLElement).click();
	(sito.querySelector('[data-bersaglio]') as HTMLElement).dispatchEvent(
		new MouseEvent('mouseover', { bubbles: true })
	);
	await tick();
	await page.screenshot({ path: '../../../screenshot-app-test/cornice-sulla-parte.png' });
});
