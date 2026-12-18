import { $, browser, expect } from '@wdio/globals';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { apriChat, azzeraChat, invocaApp, perTesto } from '../aiuti.js';

// #418 «la chat più grande» (design system `percorso-v1.8.25`) nell'app vera: la larghezza della chat scelta con il confine e il
// risultato nascosto con Ctrl B restano dopo un riavvio (la finestra ricaricata legge `localStorage` prima del primo disegno), la
// misura segue il testo (è in rem), e il confine si muove con la tastiera. Non serve un'AI: la chat è una chat già salvata.
// #423 (`percorso-v1.8.26`): il confine c'è anche nella casa, la prima cosa che si vede aprendo l'app; il secondo gruppo lo prova
// con il WebKit vero: da fermo si vede, la tastiera, il mouse vero (anche sopra la miniatura di una tessera: il trascinamento del
// sistema non lo interrompe), e la chat non salta dalla casa al lavoro. Le foto sono in `screenshot-app-test/confine-423/`.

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

// ── Il confine nella casa (#423) ─────────────────────────────────────────────────────────────────────────────────────────────

const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/confine-423');
const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function foto(nome) {
	mkdirSync(FOTO, { recursive: true });
	await pausa(500);
	await browser.saveScreenshot(resolve(FOTO, `${nome}.png`));
}
const scena = () => browser.execute(() => document.documentElement.dataset.scena);
/** «I tuoi progetti» dal menu del progetto: la casa coi progetti (Ctrl N, dal #426, resta nel progetto). */
async function aiProgetti() {
	await (await $('.testata__progetto')).click();
	await (await perTesto('#menu-progetto .menu__voce b', 'I tuoi progetti')).click();
}
const confinePosto = () =>
	browser.execute(() => {
		const r = document.querySelector('[data-confine]').getBoundingClientRect();
		return { x: r.x, y: r.y, w: r.width, h: r.height };
	});
const larghezzaCorpo = () =>
	browser.execute(() => document.querySelector('.app__corpo').clientWidth);
const rem = () =>
	browser.execute(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
const settimana = Date.now() - 3 * 24 * 3600 * 1000;
// una cartella vera, perché la chat del progetto si apra senza errori
const CARTELLA_DEL_PROGETTO = resolve(
	mkdtempSync(resolve(tmpdir(), 'reasonance-colonne-casa-')),
	'ricette'
);
mkdirSync(CARTELLA_DEL_PROGETTO, { recursive: true });
/** Un progetto con una chat già fatta: la casa ha la sua tessera. */
const chatDelProgetto = () => ({
	...chatSalvata(),
	id: 'e2e-colonne-casa',
	title: 'Chat del progetto per la casa',
	createdAt: settimana,
	updatedAt: settimana,
	projectDir: CARTELLA_DEL_PROGETTO
});
/** Il mouse vero, con le azioni di WebDriver: preme sul confine (all'altezza `y`, o a metà), aspetta, si sposta di `dx` in `passi` passi. */
async function trascina(dx, passi, y) {
	const c = await confinePosto();
	const x0 = Math.round(c.x + c.w / 2);
	const y0 = Math.round(y ?? c.y + c.h / 2);
	// WebDriver non muove il puntatore fuori dalla finestra: un gesto che andrebbe oltre si ferma al bordo (come fa la mano)
	const larga = await browser.execute(() => window.innerWidth);
	dx = Math.max(2 - x0, Math.min(larga - 2 - x0, dx));
	const azioni = browser
		.action('pointer', { parameters: { pointerType: 'mouse' } })
		.move({ x: x0, y: y0 })
		.down()
		.pause(250);
	for (let i = 1; i <= passi; i++)
		azioni.move({ x: Math.round(x0 + (dx * i) / passi), y: y0, duration: 16 });
	await azioni.up().perform();
	await pausa(300);
}

describe('Il confine nella casa (#423)', () => {
	let serie;
	before(async () => {
		await azzeraChat();
		await invocaApp('archivio_salva_chat', { chat: chatDelProgetto() });
		await browser.refresh();
		await $('.conversazione__testa').waitForDisplayed({ timeout: 20_000 });
		// la casa coi progetti: l'archivio ha la chat del progetto, che si apre da sé; Ctrl N resterebbe nel progetto (#426),
		// «I tuoi progetti» del menu del progetto porta alla casa
		if ((await scena()) !== 'casa') await aiProgetti();
		await browser.waitUntil(async () => (await scena()) === 'casa', {
			timeout: 15_000,
			timeoutMsg: 'l’app non è nella casa'
		});
		await $('[data-confine]').waitForDisplayed({
			timeout: 20_000,
			timeoutMsg: 'nella casa non c’è il confine (#423)'
		});
		serie = await larghezzaChat();
	});

	it('nella casa il confine si vede da fermo, ha il suo nome, e «Mostra solo la chat» non c’è', async () => {
		const segni = await browser.execute(() => {
			const c = document.querySelector('[data-confine]');
			const r = getComputedStyle(c, '::before');
			const p = getComputedStyle(c, '::after');
			return {
				controlla: c.getAttribute('aria-controls'),
				nome: c.getAttribute('aria-label'),
				riga: [r.width, r.backgroundColor],
				pastiglia: [p.width, p.height, p.backgroundColor],
				nascondi: document.querySelectorAll('[data-nascondi-risultato]').length
			};
		});
		expect(segni.controlla).toBe('casa-inizio');
		expect(segni.nome).toBe('Larghezza della chat');
		expect(segni.riga[0]).toBe('1px');
		expect(segni.riga[1]).not.toBe('rgba(0, 0, 0, 0)');
		expect(segni.pastiglia.slice(0, 2)).toEqual(['6px', '56px']);
		expect(segni.nascondi).toBe(0);
		await foto('casa-confine-a-riposo');
	});

	it('con la tastiera: frecce, Fine lascia ai progetti 26 rem, Home 17 rem; Invio e Ctrl B non nascondono niente; il doppio clic torna alla misura di serie', async () => {
		await browser.execute(() => document.querySelector('[data-confine]').focus());
		await browser.keys(['ArrowRight']);
		await browser.waitUntil(
			async () => Math.abs((await larghezzaChat()) - (serie + (await larghezzaCorpo()) * 0.05)) < 2,
			{
				timeout: 5000,
				timeoutMsg: 'la freccia non ha mosso il confine nella casa'
			}
		);
		await browser.keys(['End']);
		const finestra = await larghezzaCorpo();
		const r = await rem();
		await browser.waitUntil(
			async () => Math.abs((await larghezzaChat()) - (finestra - 26 * r)) < 2,
			{
				timeout: 5000,
				timeoutMsg: 'Fine non ha lasciato ai progetti 26 rem'
			}
		);
		await foto('casa-confine-al-limite-destro');
		await browser.keys(['Home']);
		await browser.waitUntil(async () => Math.abs((await larghezzaChat()) - 17 * r) < 2, {
			timeout: 5000
		});
		await browser.keys(['Enter']);
		await browser.keys(['Control', 'b']);
		await pausa(500);
		expect(await nascosto()).toBe(false);
		expect(await memoria('reasonance-risultato')).toBeNull();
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

	it('col mouse vero il confine si trascina nei due versi, anche con la miniatura di una tessera che finisce sotto il punto premuto', async () => {
		// la miniatura di una tessera è un'immagine (il disegno ha un link): è ciò che il WebKit vero trascina da sé. Qui sta nella prima tessera
		await browser.execute(() => {
			const figura = document.querySelector('.casa__progetti .tessera__figura');
			const img = document.createElement('img');
			img.alt = '';
			img.src =
				'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="gray"/></svg>';
			img.style.cssText = 'width:100%;height:100%;object-fit:cover';
			figura.replaceChildren(img);
		});
		const prima = await larghezzaChat();
		await trascina(300, 20);
		expect(
			await browser.execute(() =>
				document.querySelector('[data-confine]').hasAttribute('data-preso')
			)
		).toBe(false);
		expect(Math.abs((await larghezzaChat()) - (prima + 300))).toBeLessThan(2);
		// verso sinistra con il primo passo largo, all'altezza della miniatura: stringendo la chat la tessera finisce sotto il punto premuto
		const altezza = await browser.execute(() => {
			const r = document.querySelector('.casa__progetti .tessera__figura').getBoundingClientRect();
			return r.top + r.height / 2;
		});
		await trascina(-150, 5, altezza);
		expect(Math.abs((await larghezzaChat()) - (prima + 150))).toBeLessThan(2);
		await foto('casa-confine-trascinato');
		await trascina(-900, 30);
		expect(Math.abs((await larghezzaChat()) - 17 * (await rem()))).toBeLessThan(2);
		await trascina(2000, 40);
		expect(
			Math.abs((await larghezzaChat()) - ((await larghezzaCorpo()) - 26 * (await rem())))
		).toBeLessThan(2);
		expect(
			await browser.execute(() => document.documentElement.hasAttribute('data-confine-preso'))
		).toBe(false);
	});

	it('la chat non salta dalla casa al lavoro e ritorno, e la casa riaperta ritrova la misura', async () => {
		const scelta = await larghezzaChat();
		// come fa una persona: dalla casa, la tessera del progetto riapre la sua ultima chat
		await $('.casa__progetti .tessera:not(.tessera--apri)').click();
		await $('#palco').waitForDisplayed({ timeout: 20_000 });
		expect(await scena()).toBe('lavoro');
		expect(Math.abs((await larghezzaChat()) - scelta)).toBeLessThan(2);
		await foto('lavoro-stessa-misura');
		await aiProgetti();
		await browser.waitUntil(async () => (await scena()) === 'casa', { timeout: 15_000 });
		expect(Math.abs((await larghezzaChat()) - scelta)).toBeLessThan(2);
		await browser.refresh();
		await $('[data-confine]').waitForDisplayed({ timeout: 20_000 });
		expect(Math.abs((await larghezzaChat()) - scelta)).toBeLessThan(2);
		await foto('casa-riaperta');
	});
});
