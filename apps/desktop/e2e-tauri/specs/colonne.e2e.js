import { $, browser, expect } from '@wdio/globals';
import { apriChat, azzeraChat, invocaApp } from '../aiuti.js';

// #418 «la chat più grande» (design system `percorso-v1.8.25`) nell'app vera: la larghezza della chat scelta con il confine e il
// risultato nascosto con Ctrl B restano dopo un riavvio (la finestra ricaricata legge `localStorage` prima del primo disegno), la
// misura segue il testo (è in rem), e il confine si muove con la tastiera. Non serve un'AI: la chat è una chat già salvata.

const TITOLO = 'Chat per le colonne';
const chatSalvata = () => ({
	id: 'e2e-colonne',
	title: TITOLO,
	createdAt: 5000,
	updatedAt: 5000,
	messages: [
		{
			id: 'u1',
			role: 'user',
			blocks: [
				{ kind: 'text', id: 't1', role: 'user', sentences: ['Leggi il progetto'], draft: '' }
			]
		},
		{
			id: 'a1',
			role: 'assistant',
			blocks: [
				{
					kind: 'text',
					id: 't2',
					role: 'assistant',
					sentences: ['Ho letto il progetto.'],
					draft: ''
				}
			]
		}
	]
});

const larghezzaChat = () =>
	browser.execute(() =>
		parseFloat(getComputedStyle(document.querySelector('.app__corpo')).gridTemplateColumns)
	);
const nascosto = () =>
	browser.execute(() => document.documentElement.hasAttribute('data-senza-risultato'));
const memoria = (k) => browser.execute((x) => localStorage.getItem(x), k);

describe('Le colonne (#418)', () => {
	before(async () => {
		await azzeraChat();
		await invocaApp('archivio_salva_chat', { chat: chatSalvata() });
		await browser.refresh();
		await apriChat(TITOLO);
		await $('[data-confine]').waitForDisplayed({ timeout: 20_000 });
	});

	it('il confine si sposta con la tastiera e la chat larga resta dopo un riavvio', async () => {
		const serie = await larghezzaChat();
		await browser.execute(() => document.querySelector('[data-confine]').focus());
		await browser.keys(['ArrowRight']);
		await browser.keys(['ArrowRight']);
		await browser.waitUntil(async () => (await larghezzaChat()) > serie + 20, {
			timeout: 5000,
			timeoutMsg: 'il confine non si è mosso con le frecce'
		});
		const scelta = await larghezzaChat();
		expect(await memoria('reasonance-colonna')).not.toBeNull();
		// il riavvio: la finestra si ricarica e la chat torna larga com'era, subito (app.html la legge prima del primo disegno)
		await browser.refresh();
		await $('[data-confine]').waitForDisplayed({ timeout: 20_000 });
		expect(Math.abs((await larghezzaChat()) - scelta)).toBeLessThan(2);
		// il doppio clic (qui `dblclick` del confine) torna alla misura di serie
		await browser.execute(() =>
			document
				.querySelector('[data-confine]')
				.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
		);
		await browser.waitUntil(async () => Math.abs((await larghezzaChat()) - serie) < 2, {
			timeout: 5000
		});
		expect(await memoria('reasonance-colonna')).toBeNull();
	});

	it('Ctrl B nasconde il risultato, e dopo un riavvio resta nascosto; «La pagina» lo riapre', async () => {
		await browser.keys(['Control', 'b']);
		await browser.waitUntil(nascosto, {
			timeout: 5000,
			timeoutMsg: 'Ctrl B non ha nascosto il risultato'
		});
		expect(await memoria('reasonance-risultato')).toBe('nascosto');
		expect(await $('#palco').isDisplayed()).toBe(false);
		await browser.refresh();
		await $('.conversazione__testa').waitForDisplayed({ timeout: 20_000 });
		expect(await nascosto()).toBe(true);
		expect(await $('#palco').isDisplayed()).toBe(false);
		const laPagina = await $('.conversazione__testa [data-apri-anteprima]');
		await laPagina.waitForDisplayed({ timeout: 5000 });
		await laPagina.click();
		await browser.waitUntil(async () => !(await nascosto()), { timeout: 5000 });
		await $('#palco').waitForDisplayed({ timeout: 5000 });
		expect(await memoria('reasonance-risultato')).toBeNull();
	});

	it('la misura è in rem: con il testo più grande la chat larga cresce con lui', async () => {
		await browser.execute(() => document.querySelector('[data-confine]').focus());
		await browser.keys(['ArrowRight']);
		await browser.keys(['ArrowRight']);
		const prima = await larghezzaChat();
		const corpoPrima = await browser.execute(() =>
			parseFloat(getComputedStyle(document.documentElement).fontSize)
		);
		await browser.keys(['Control', '=']);
		await browser.waitUntil(
			async () =>
				(await browser.execute(() =>
					parseFloat(getComputedStyle(document.documentElement).fontSize)
				)) > corpoPrima,
			{ timeout: 5000 }
		);
		const corpoDopo = await browser.execute(() =>
			parseFloat(getComputedStyle(document.documentElement).fontSize)
		);
		const attesa = (prima / corpoPrima) * corpoDopo;
		expect(Math.abs((await larghezzaChat()) - attesa)).toBeLessThan(3);
		await browser.keys(['Control', '0']);
	});
});
