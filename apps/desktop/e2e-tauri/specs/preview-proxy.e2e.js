import { $, browser, expect } from '@wdio/globals';
import { apriChat, azzeraChat, campo, invocaApp, perTesto } from '../aiuti.js';
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

// #244 — il proxy dell'anteprima e l'ambiguità IPv4/IPv6 di «localhost». Il bug: la famiglia
// loopback veniva fissata all'avvio, ma ogni dev-server sceglie la sua (Astro/node moderni spesso
// SOLO ::1, altri SOLO 127.0.0.1) → «connection refused» sull'app reale. Il fix ri-sonda la
// famiglia a ogni aggancio. Qui la prova è diretta: due upstream, ciascuno legato a UNA SOLA
// famiglia, e l'anteprima deve raggiungerli entrambi passando da http://localhost:<porta>.

const PORT_V6 = 4571;
const PORT_V4 = 4572;
const TITOLO = 'Prova dell’anteprima';
const SCREENSHOT_DIR = resolve(import.meta.dirname, '../../../../screenshot-app-test');

/** Upstream di prova legato a un solo indirizzo (quindi a una sola famiglia). */
function serve(marker, port, host) {
	return new Promise((ok, ko) => {
		const s = createServer((_req, res) => {
			res.writeHead(200, { 'content-type': 'text/html' });
			res.end(`<!doctype html><h1>${marker}</h1>`);
		});
		s.once('error', ko);
		s.listen(port, host, () => ok(s));
	});
}

describe('Anteprima — proxy e famiglie loopback (#244)', () => {
	let srv6;
	let srv4;

	before(async () => {
		srv6 = await serve('famiglia-ipv6', PORT_V6, '::1');
		srv4 = await serve('famiglia-ipv4', PORT_V4, '127.0.0.1');
	});

	after(() => {
		srv6?.close();
		srv4?.close();
	});

	/** Apre http://localhost:<porta> nell'anteprima e verifica che il contenuto arrivi davvero. */
	async function apriEVerifica(port, marker, screenshot) {
		// la pagina spenta (porting, passo 3): «Apri un indirizzo» apre il campo; senza un sito le scelte stanno dietro
		// «Mostrare lo stesso un sito della cartella»
		await browser.execute(() => {
			const altri = document.querySelector('#palco [data-spento-altri][aria-expanded="false"]');
			if (altri) altri.click();
			if (!document.querySelector('#indirizzo-anteprima'))
				[...document.querySelectorAll('#palco .spento__scelta')]
					.find((b) => b.textContent.includes('Apri un indirizzo'))
					?.click();
		});
		const urlInput = await $('#indirizzo-anteprima');
		await urlInput.waitForDisplayed({ timeout: 10_000 });
		await urlInput.setValue(`http://localhost:${port}`);
		await (await perTesto('#palco button', 'Apri')).click();

		const iframe = await $('iframe[title^="La pagina, com"]');
		await iframe.waitForExist({ timeout: 15_000 });
		await browser.switchFrame(iframe);
		const h1 = await $('h1');
		await h1.waitForExist({ timeout: 15_000 });
		await expect(h1).toHaveText(marker);
		await browser.switchFrame(null);

		mkdirSync(SCREENSHOT_DIR, { recursive: true });
		await browser.saveScreenshot(resolve(SCREENSHOT_DIR, screenshot));
	}

	/**
	 * Il palco esiste solo in una chat cominciata (la home è il cartello): si prepara una chat con un messaggio,
	 * la si apre dall'elenco e si sceglie l'Anteprima (vuota: indirizzo, cartella…).
	 *
	 * La chat si apre dall'elenco, come farebbe una persona, e non ci si affida a quella che l'app sceglie all'avvio. Dopo
	 * `azzeraChat` l'app ricaricata crea la sua «Nuova chat» e la ricorda (`reasonance-ultima-chat`, #287); se lo fa prima
	 * che la prova salvi la sua, al ricaricamento si riapre la «Nuova chat», cioè la casa, senza «La pagina». Chi arriva
	 * prima dipende dal carico della macchina: misurato il 23/12/2026, la casa in 2 giri su 6.
	 */
	async function vaiAllAnteprima({ prepara = true } = {}) {
		if (prepara) {
			await azzeraChat();
			const ora = Date.now();
			await invocaApp('archivio_salva_chat', {
				chat: {
					id: 'e2e-anteprima',
					title: TITOLO,
					createdAt: ora,
					updatedAt: ora,
					messages: [
						{
							id: 'u1',
							role: 'user',
							at: ora,
							blocks: [
								{ kind: 'text', id: 't1', role: 'user', sentences: ['Mostrami il sito'], draft: '' }
							]
						}
					]
				}
			});
			await browser.refresh();
		}
		await campo();
		await apriChat(TITOLO);
		// il risultato sta accanto alla conversazione (design system, porting passo 2): la sua vista «La pagina»
		await (await perTesto('#palco [role="tab"]', 'La pagina', { timeout: 15_000 })).click();
	}

	it('raggiunge via «localhost» un upstream SOLO-IPv6', async () => {
		await vaiAllAnteprima();
		await apriEVerifica(PORT_V6, 'famiglia-ipv6', 'preview-ipv6.png');
	});

	it('raggiunge via «localhost» un upstream SOLO-IPv4', async () => {
		// Una volta agganciato un indirizzo non c'è UI per cambiarlo: app fresca per la seconda famiglia (la chat
		// preparata resta nell'archivio di prova, e si riapre dall'elenco).
		await browser.reloadSession();
		await vaiAllAnteprima({ prepara: false });
		await apriEVerifica(PORT_V4, 'famiglia-ipv4', 'preview-ipv4.png');
	});
});
