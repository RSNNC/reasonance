import { browser, expect } from '@wdio/globals';
import { invocaApp } from '../aiuti.js';

// #269 — la cattura dell'anteprima per gli occhi dell'agente (`pilot_capture`, #249) RITAGLIA davvero sul riquadro che le si
// dà: il PNG che arriva al modello ha la misura del riquadro, non quella della finestra intera (chat compresa). Il dubbio
// della issue era se `ritaglio_in_px` e `misura_ridotta` girassero davvero: su Linux sì (`pilot_vision::nativo::elabora`);
// sono «codice mai usato» solo su Windows e macOS, dove la cattura non esiste ancora e il comando lo dice. Qui lo si
// guarda sull'app vera (WebKitGTK, display virtuale), senza AI: nessun messaggio speso.
const png = (b64) => Buffer.from(b64, 'base64');
/** Larghezza e altezza dall'intestazione IHDR di un PNG. */
const misura = (b) => ({ w: b.readUInt32BE(16), h: b.readUInt32BE(20) });

describe('Reasonance — la cattura dell’anteprima ritaglia sul riquadro (#269)', () => {
	it('un riquadro piccolo dà un PNG di quella misura, non della finestra intera', async () => {
		const finestra = await browser.execute(() => ({
			l: window.innerWidth,
			a: window.innerHeight
		}));
		expect(finestra.l).toBeGreaterThan(600);
		const riquadro = { x: 120, y: 90, width: 400, height: 300, dpr: 1 };
		const dati = png(await invocaApp('pilot_capture', { riquadro }));
		expect(dati.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a'); // è un PNG
		expect(misura(dati)).toEqual({ w: 400, h: 300 });
		// la finestra intera sarebbe un'altra misura: il ritaglio c'è stato
		expect(misura(dati).w).toBeLessThan(finestra.l);
	});

	it('un riquadro che esce dalla finestra si ferma al bordo (niente righe fuori)', async () => {
		const finestra = await browser.execute(() => ({
			l: window.innerWidth,
			a: window.innerHeight
		}));
		const riquadro = { x: finestra.l - 100, y: finestra.a - 50, width: 400, height: 400, dpr: 1 };
		const dati = png(await invocaApp('pilot_capture', { riquadro }));
		expect(misura(dati)).toEqual({ w: 100, h: 50 });
	});

	it('un riquadro tutto fuori dalla finestra dice che non c’è niente da catturare', async () => {
		await expect(
			invocaApp('pilot_capture', {
				riquadro: { x: 99999, y: 0, width: 100, height: 100, dpr: 1 }
			})
		).rejects.toThrow(/outside the captured area/);
	});
});
