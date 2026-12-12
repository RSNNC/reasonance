import { test, expect, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { MockAdapter } from '@reasonance/transport-contract';
import Conversazione from '../src/lib/interfaccia/conversazione/Conversazione.svelte';
import { fotogramma, invia, registro } from './aiuti/chat';

// 03/11/2026: restare in fondo si fa al massimo una volta per fotogramma. Prima ogni
// evento, per restare in fondo, rileggeva l'altezza della chat e ne rifaceva l'impaginazione: con 240 messaggi, su
// WebKit senza GPU, una risposta che arrivava faceva 5 fotogrammi al secondo.

beforeEach(async () => {
	await page.viewport(1280, 800);
});

/** Conta quante volte si legge l'altezza da scorrere: ogni lettura dopo un cambio rifà l'impaginazione. */
function contaImpaginazioni() {
	const vero = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight')!;
	let n = 0;
	Object.defineProperty(Element.prototype, 'scrollHeight', {
		configurable: true,
		get() {
			n++;
			return vero.get!.call(this);
		}
	});
	return {
		quante: () => n,
		smetti: () => Object.defineProperty(Element.prototype, 'scrollHeight', vero)
	};
}

/**
 * Rilascia gli eventi ognuno nel suo compito, uno dietro l'altro, come arrivano dalla CLI (un messaggio del canale di
 * Tauri, o un timer del MockAdapter, per evento). Eventi rilasciati tutti nello stesso compito non bastano a provare
 * niente: Svelte li raccoglie già da sé, e la chat si impagina una volta sola anche senza la correzione.
 */
async function rilasciaUnoAllaVolta(coda: Array<() => void>): Promise<void> {
	const canale = new MessageChannel();
	await new Promise<void>((fatto) => {
		canale.port1.onmessage = () => {
			coda.shift()!();
			if (!coda.length) fatto();
		};
		for (let i = coda.length; i > 0; i--) canale.port2.postMessage(null);
	});
	canale.port1.close();
	await fotogramma();
	flushSync();
}

test("eventi che arrivano uno dietro l'altro: la chat si impagina una volta per fotogramma, non una per evento", async () => {
	const coda: Array<() => void> = [];
	const adapter = new MockAdapter({ schedule: (fn) => coda.push(fn) });
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'spiegami i landmark');
	flushSync();
	const eventi = coda.length;
	expect(eventi, 'la risposta finta porta più eventi').toBeGreaterThan(5);

	const conta = contaImpaginazioni();
	let fotogrammi = 0;
	let gira = true;
	const giro = () => {
		fotogrammi++;
		if (gira) requestAnimationFrame(giro);
	};
	requestAnimationFrame(giro);
	try {
		await rilasciaUnoAllaVolta(coda);
	} finally {
		conta.smetti();
		gira = false;
	}
	expect(registro().textContent, 'la risposta è tutta a schermo').toContain(
		'Procedo in piccoli passi'
	);
	// per fotogramma: il ritorno in fondo, e l'evento di scorrimento che ne segue
	expect(
		conta.quante(),
		`${eventi} eventi in ${fotogrammi} fotogrammi: al massimo due letture per fotogramma, non una per evento`
	).toBeLessThanOrEqual(2 * fotogrammi);
	expect(fotogrammi, 'gli eventi sono arrivati più fitti dei fotogrammi').toBeLessThan(eventi / 4);
});

test('la chat cresciuta fra il ritorno in fondo e il suo evento di scorrimento continua a seguire la risposta', async () => {
	// tornare in fondo si fa al fotogramma, e l'evento di quello scorrimento arriva al fotogramma dopo: se intanto è
	// arrivato un pezzo grosso (un blocco di codice), la distanza dal fondo supera la soglia senza che nessuno sia salito
	const coda: Array<() => void> = [];
	const adapter = new MockAdapter({ schedule: (fn) => coda.push(fn) });
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	const log = registro();
	log.style.maxHeight = '120px';
	log.style.overflowY = 'auto';
	const distanza = () => log.scrollHeight - log.scrollTop - log.clientHeight;

	for (let i = Math.floor(coda.length / 2); i > 0; i--) coda.shift()!();
	flushSync();
	await fotogramma();
	await fotogramma(); // in fondo, e l'evento del nostro scorrimento consegnato
	expect(distanza(), 'a metà risposta la chat è in fondo').toBeLessThanOrEqual(48);

	while (coda.length) coda.shift()!(); // il resto, tutto prima del fotogramma
	flushSync();
	// il pezzo grosso (un blocco di codice): la risposta finta è corta, e a turno finito il passo in corso lascia il posto
	// all'esito, più basso: la crescita si aggiunge qui, prima del fotogramma
	const blocco = document.createElement('div');
	blocco.style.height = '200px';
	log.lastElementChild!.append(blocco);
	expect(distanza(), 'la chat è cresciuta più della soglia').toBeGreaterThan(48);
	log.dispatchEvent(new Event('scroll')); // l'evento del nostro scorrimento, in ritardo
	await fotogramma();
	flushSync();
	expect(distanza(), 'segue ancora la risposta').toBeLessThanOrEqual(48);
});

// guardia: ciò che aspetta il fotogramma non deve fermare il turno quando i fotogrammi non arrivano
test('a finestra nascosta (requestAnimationFrame fermo) il turno va avanti lo stesso', async () => {
	const coda: Array<() => void> = [];
	const adapter = new MockAdapter({ schedule: (fn) => coda.push(fn) });
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	flushSync();

	const raf = window.requestAnimationFrame;
	window.requestAnimationFrame = () => 0; // come una finestra ridotta a icona: i fotogrammi non arrivano
	try {
		while (coda.length) coda.shift()!();
		await expect
			.poll(() => registro().getAttribute('aria-busy'), {
				timeout: 1000,
				message: 'il turno finisce anche senza fotogrammi (fine, suono, salvataggio)'
			})
			.toBe('false');
		expect(registro().textContent).toContain('Procedo in piccoli passi');
	} finally {
		window.requestAnimationFrame = raf;
	}
});
