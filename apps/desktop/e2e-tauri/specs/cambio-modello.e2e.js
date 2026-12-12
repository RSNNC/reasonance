import { $, $$, browser, expect } from '@wdio/globals';
import {
	apriChat,
	azzeraChat,
	campo,
	chatInArchivio,
	confermaCartella,
	conClaude,
	modelloNelMenu
} from '../aiuti.js';

// #350 — cambiare modello nella stessa chat, sull'app VERA con Claude vero. Il proprietario, 03/11/2026: «nella cli …
// io posso cambiare i modelli all'interno della stessa chat … Quindi devo poterlo fare anche su reasonance».
//
// Opus → Sonnet: la risposta dopo arriva da Sonnet (lo dice la CLI in `system/init`, salvato sulla risposta) e ricorda
// un dettaglio del primo messaggio, quindi è la stessa conversazione (`set_model` al processo vivo, non una chat
// nuova). Poi la pagina si ricarica (la CLI si spegne, come lasciando la chat) e la chat riprende con Sonnet: prima la
// ripresa di Claude non passava il modello e ripartiva col predefinito.
//
// Consuma tre messaggi brevi dell'abbonamento Claude di chi lo lancia.

const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());

/** Aspetta la risposta numero `n` (contando da 1), fallendo subito se l'agente si ferma con un errore. */
async function risposta(n) {
	await browser.waitUntil(
		async () => {
			if ((await $$('#turni .errore-scheda')).length > 0)
				throw new Error(`l'agente si è fermato: ${await testo(await $('#turni .errore-scheda'))}`);
			const fatte = await $$('#turni .turno__risposta .md');
			return (
				fatte.length >= n &&
				(await $('ol[aria-label="La conversazione"]').getAttribute('aria-busy')) === 'false'
			);
		},
		{ timeout: 120_000, interval: 1000, timeoutMsg: `la risposta ${n} non è arrivata in 120 s` }
	);
	const teste = await $$('#turni .turno .dettaglio');
	const corpi = await $$('#turni .turno__risposta .md');
	return { testa: await testo(teste[n - 1]), corpo: await testo(corpi[n - 1]) };
}

/** Sceglie un modello di Claude da «Chi lavora con te», aperto dall'AI della testata (la chat è già cominciata). */
async function passaA(modello) {
	const tasto = (await $$('.conversazione__dove .testata__scelta'))[1];
	await tasto.waitForClickable({ timeout: 10_000 });
	await tasto.click();
	await (await modelloNelMenu('Claude', modello)).click();
	// riaperto, il menu segna il modello scelto
	await tasto.click();
	await browser.waitUntil(
		async () =>
			(await (await modelloNelMenu('Claude', modello)).getAttribute('aria-checked')) === 'true',
		{ timeout: 5_000, timeoutMsg: `il menu non segna ${modello}` }
	);
	await browser.keys('Escape');
}

async function invia(frase) {
	const c = await campo();
	await c.setValue(frase);
	await (await $('button[aria-label="Invia"]')).click();
}

// ⚠️ Spende messaggi dell'abbonamento Claude di chi la lancia (manda richieste a Claude vero): NON gira di default
// (D21: le prove che spendono messaggi degli account si lanciano solo al passo 6 del porting). Attivazione:
//    REASONANCE_E2E_AGENT=1 pnpm -C apps/desktop test:tauri --spec e2e-tauri/specs/cambio-modello.e2e.js
const conClaudeVera = process.env.REASONANCE_E2E_AGENT ? describe : describe.skip;

conClaudeVera('Cambiare modello nella stessa chat (#350)', () => {
	it('Opus → Sonnet nella stessa conversazione, e la chat riaperta riprende con Sonnet', async () => {
		await azzeraChat();
		await campo();
		await conClaude();

		// Opus, dal menu della frase della home (prima del primo messaggio si sceglie qualunque modello).
		const pillola = (await $$('.conversazione__dove .testata__scelta'))[1];
		await pillola.click();
		await (await modelloNelMenu('Claude', 'Opus')).click();

		await invia('Ricorda la parola in codice «bicicletta-42». Rispondi solo: OK');
		await confermaCartella();
		const prima = await risposta(1);
		expect(prima.testa).toContain('Claude · Opus');

		await passaA('Sonnet');
		await invia('Qual era la parola in codice? Rispondi solo con quella, senza virgolette.');
		const seconda = await risposta(2);
		expect(seconda.testa).toContain('Claude · Sonnet');
		expect(seconda.corpo.toLowerCase()).toContain('bicicletta-42');
		// la prima risposta resta di Opus, e la chat dice dove è cambiato
		expect(await testo((await $$('#turni .turno .dettaglio'))[0])).toContain('Claude · Opus');
		// «Sonnet 5.5» col nome che dice la CLI, «Sonnet» se il suo elenco non è ancora arrivato
		expect(await testo(await $('.evento-riga--modello'))).toMatch(
			/^Da qui risponde Sonnet( \d[\d.]*)?$/
		);

		// Nell'archivio: la chat ricorda Sonnet, ogni risposta il modello che l'ha scritta (detto dalla CLI).
		const [chat] = await chatInArchivio();
		expect(chat.modelSel).toEqual({ channel: 'subscription', model: 'sonnet' });
		const risposte = chat.messages.filter((m) => m.role === 'assistant');
		expect(risposte[0].modello).toMatch(/^claude-opus/);
		expect(risposte[1].modello).toMatch(/^claude-sonnet/);

		// La pagina si ricarica: la CLI si spegne. Riaperta, la chat riprende con Sonnet (`--resume` + `--model`).
		const titolo = chat.title;
		await browser.refresh();
		await campo();
		await apriChat(titolo);
		await (await $$('.conversazione__dove .testata__scelta'))[1].click();
		await browser.waitUntil(
			async () =>
				(await (await modelloNelMenu('Claude', 'Sonnet')).getAttribute('aria-checked')) === 'true',
			{ timeout: 20_000, timeoutMsg: 'la chat riaperta non riprende con Sonnet' }
		);
		await browser.keys('Escape');
		await invia('E la parola in codice al contrario? Rispondi solo con quella.');
		const terza = await risposta(3);
		expect(terza.testa).toContain('Claude · Sonnet');
		const [dopo] = await chatInArchivio();
		expect(dopo.messages.filter((m) => m.role === 'assistant')[2].modello).toMatch(
			/^claude-sonnet/
		);
	});
});
