import { $, browser, expect } from '@wdio/globals';
import { campo } from '../aiuti.js';

// Regressione #125: i bordi per ridimensionare la finestra (interfaccia/BordiFinestra.svelte) non devono coprire i
// comandi della finestra. Verifica sull'app reale, via elementFromPoint, che l'angolo del pulsante Chiudi appartenga al
// pulsante (non a un `.edge`) e che il ridimensionamento resti afferrabile dove non ci sono comandi.
describe('Reasonance — barra del titolo: i comandi della finestra non sono coperti dai bordi (#125)', () => {
	it('l’angolo del pulsante Chiudi appartiene al pulsante, non a un bordo', async () => {
		await campo();
		const hit = await browser.execute(() => {
			const btn = document.querySelector('.barra-titolo button[data-chiudi]');
			if (!btn) return { error: 'pulsante Chiudi non trovato' };
			const rc = btn.getBoundingClientRect();
			// Vicino all'angolo in alto a destra del pulsante (dove vive `.ne`).
			const el = document.elementFromPoint(Math.floor(rc.right - 3), Math.floor(rc.top + 3));
			return {
				insideClose: !!(el && el.closest && el.closest('.barra-titolo button[data-chiudi]')),
				hitClass: el ? String(el.className?.baseVal ?? el.className ?? el.tagName) : null
			};
		});
		expect(hit.error).toBeUndefined();
		expect(hit.insideClose).toBe(true); // se false → un `.edge` copre il pulsante (bug #125)
	});

	it('il ridimensionamento resta afferrabile nell’angolo in basso a destra (nessun comando lì)', async () => {
		await campo();
		const res = await browser.execute(() => {
			const el = document.elementFromPoint(window.innerWidth - 3, window.innerHeight - 3);
			return { isEdge: !!(el && String(el.className || '').includes('edge')) };
		});
		expect(res.isEdge).toBe(true);
	});

	it('la parte vuota della barra si trascina (è essa stessa una zona di trascinamento)', async () => {
		await campo();
		const res = await browser.execute(() => {
			const tb = document.querySelector('.barra-titolo');
			const rc = tb.getBoundingClientRect();
			// Fra il marchio a sinistra e le Impostazioni a destra non c'è niente: deve essere la barra, trascinabile. Il
			// segno `data-tauri-drag-region` non si eredita, quindi lo deve avere l'elemento colpito.
			const el = document.elementFromPoint(
				Math.floor(rc.left + rc.width * 0.72),
				Math.floor(rc.top + rc.height * 0.75)
			);
			return {
				draggable: !!(el && el.hasAttribute && el.hasAttribute('data-tauri-drag-region')),
				hit: el ? String(el.className || el.tagName) : null
			};
		});
		expect(res.draggable).toBe(true);
	});
});
