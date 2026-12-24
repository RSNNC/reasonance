import { test, expect, beforeEach } from 'vitest';
import { page } from 'vitest/browser';
import { flushSync } from 'svelte';
import { render } from 'vitest-browser-svelte';
import { assertStreamingState } from '@reasonance/a11y';
import Conversazione from '../src/lib/interfaccia/conversazione/Conversazione.svelte';
import { preferences } from '../src/lib/preferences.svelte';
import { inCoda, campo, invia, registro, turni } from './aiuti/chat';
import type { Adapter, AgentEvent, SendOptions } from '@reasonance/transport-contract';
import type { ModelSelection } from '../src/lib/chat/modelSelection';

beforeEach(async () => {
	await page.viewport(1280, 800);
});

// Il cuore della conversazione: fermare, il modello fisso per chat, le chat riprese, lo scorrimento che segue chi
// legge, i dettagli tecnici, la lettura ad alta voce.

/**
 * Il testo della riga «Da qui risponde …» nella conversazione (#409). Non si cerca con `getByText(/Da qui risponde/)`: la
 * stessa frase la dice anche l'annunciatore (un `<p>` per il lettore di schermo, che resta 10 s), quindi le corrispondenze
 * sono una o due secondo il momento in cui si guarda. Con due, la modalità rigorosa non lascia passare («strict mode
 * violation: … resolved to 2 elements») e l'attesa non finisce finché l'annuncio non si toglie, dopo la fine della prova:
 * nei giri interi a macchina carica era rosso, da solo era verde perché si guardava prima che ci fossero tutte e due.
 */
const rigaDelModello = (): string =>
	registro().querySelector('.evento-riga--modello')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

test('Ferma: interrompe il turno (aria-busy torna false, la domanda è di nuovo pronta, Ferma sparisce)', async () => {
	const { adapter, rilascia } = inCoda();
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	await rilascia(4);
	assertStreamingState(registro(), true);

	await screen.getByRole('button', { name: 'Ferma' }).click();
	await expect
		.element(screen.getByRole('list', { name: 'La conversazione' }))
		.toHaveAttribute('aria-busy', 'false');
	await expect.element(campo(screen)).toBeEnabled();
	await expect.element(screen.getByRole('button', { name: 'Ferma' })).not.toBeInTheDocument();
	await expect.element(screen.getByRole('button', { name: 'Invia' })).toBeInTheDocument();
});

test('Pausa nel passo in corso e Ferma nel campo, solo mentre l’agente risponde; prima c’è la scelta dell’AI nella frase', async () => {
	const { adapter, rilascia } = inCoda();
	const screen = await render(Conversazione, { adapter });

	// Nella casa: l'AI dentro «Lavoriamo in … con …» apre «Chi lavora con te», nessun controllo del turno.
	await expect
		.element(screen.getByRole('button', { name: 'Claude', exact: true }))
		.toHaveAttribute('aria-haspopup', 'dialog');
	await expect.element(screen.getByRole('button', { name: 'Ferma' })).not.toBeInTheDocument();
	await expect.element(screen.getByRole('button', { name: 'Pausa' })).not.toBeInTheDocument();

	await invia(screen, 'ciao');
	await expect.element(screen.getByRole('button', { name: 'Ferma' })).toBeInTheDocument();
	await expect.element(screen.getByRole('button', { name: 'Pausa' })).toBeInTheDocument();
	// Pausa sta nel turno in corso, sotto la domanda; «Ferma» sta nel campo, accanto a «Invia» (#396, percorso-v1.8.46: due «Ferma» uguali erano troppi)
	expect(document.querySelector('.turno[data-vivo] .passo__comandi')?.textContent).toMatch(/Pausa/);
	expect(document.querySelector('.turno[data-vivo] .passo__comandi')?.textContent).not.toMatch(
		/Ferma/
	);
	expect(document.querySelector('.campo__riga .campo__ferma')).not.toBeNull();

	await rilascia();
	await expect.element(screen.getByRole('button', { name: 'Ferma' })).not.toBeInTheDocument();
	await expect.element(screen.getByRole('button', { name: 'Pausa' })).not.toBeInTheDocument();
});

/**
 * Un adapter che risponde come la CLI vera: dice con che modello risponde (`system/init` → evento `model`), scrive una
 * riga e chiude il turno. Registra le opzioni di ogni invio.
 */
function cheRisponde() {
	const inviati: SendOptions[] = [];
	let ascolta: ((e: AgentEvent) => void) | undefined;
	let n = 0;
	const VERI: Record<string, string> = { opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5' };
	const adapter: Adapter = {
		onEvent(l) {
			ascolta = l;
			return () => (ascolta = undefined);
		},
		async send(o) {
			inviati.push(o);
			const sessionId = o.sessionId ?? `cap-${++n}`;
			const k = inviati.length;
			const vero = VERI[o.model ?? ''] ?? 'claude-opus-5-5';
			ascolta?.({ type: 'model', id: `${k}-m`, sessionId, model: vero });
			ascolta?.({
				type: 'text',
				id: `${k}-t`,
				sessionId,
				role: 'assistant',
				blockId: `b${k}`,
				text: 'Fatto.',
				done: true
			});
			ascolta?.({ type: 'done', id: `${k}-d`, sessionId, status: 'ok' });
			return sessionId;
		},
		async stop() {},
		async interrupt() {}
	};
	return { adapter, inviati };
}

test('#350 il modello si cambia nella chat: stessa sessione, il turno dopo porta il modello nuovo', async () => {
	preferences.setChannel('subscription', true);
	const { adapter, inviati } = cheRisponde();
	let salvato: ModelSelection | undefined;
	const screen = await render(Conversazione, { adapter, onModelSel: (s) => (salvato = s) });

	// Prima del 1° messaggio: la pillola dell'AI apre il menu, e si sceglie Opus fra i modelli di Claude.
	await screen.getByRole('button', { name: 'Claude', exact: true }).click();
	await screen.getByRole('radio', { name: 'Opus' }).click();
	await invia(screen, 'ciao');
	expect(inviati[0]).toMatchObject({ prompt: 'ciao', channel: 'subscription', model: 'opus' });
	expect(inviati[0]!.sessionId).toBeUndefined();
	expect(salvato).toEqual({ channel: 'subscription', model: 'opus' });

	// Dopo il primo messaggio l'AI della testata apre ancora il menu, con il modello scelto segnato.
	const tasto = screen.getByRole('button', { name: 'Claude', exact: true });
	await tasto.click();
	await expect
		.element(screen.getByRole('radio', { name: 'Opus' }))
		.toHaveAttribute('aria-checked', 'true');
	await screen.getByRole('radio', { name: 'Sonnet' }).click();
	await tasto.click();
	await expect
		.element(screen.getByRole('radio', { name: 'Sonnet' }))
		.toHaveAttribute('aria-checked', 'true');
	await tasto.click();
	// la scelta si salva subito con la chat: riaperta, riprende da Sonnet
	expect(salvato).toEqual({ channel: 'subscription', model: 'sonnet' });

	// 2° turno: la STESSA sessione, con il modello nuovo (il trasporto lo passa alla CLI viva).
	await invia(screen, 'ancora');
	expect(inviati[1]).toMatchObject({
		prompt: 'ancora',
		sessionId: 'cap-1',
		channel: 'subscription',
		model: 'sonnet'
	});

	// La chat dice dove è cambiato, e ogni risposta ricorda il suo modello (quello vero, detto dalla CLI) nel dettaglio.
	await expect.poll(rigaDelModello).toContain('Da qui risponde Sonnet');
	const dettagli = turni().map((t) => t.querySelector('.dettaglio')?.textContent ?? '');
	expect(dettagli).toHaveLength(2);
	expect(dettagli[0]).toContain('Claude · Opus 5.5');
	expect(dettagli[1]).toContain('Claude · Sonnet 5.5');
	// la riga sta sopra il turno con cui comincia Sonnet
	const ordine = [...registro().children].map((c) => c.className.split(' ')[0]);
	expect(ordine).toEqual(['turno', 'evento-riga', 'turno']);
});

test('#350 Automatico: la riga dice che il modello lo sceglie l’AI', async () => {
	preferences.setChannel('subscription', true);
	const { adapter, inviati } = cheRisponde();
	const screen = await render(Conversazione, { adapter });
	await screen.getByRole('button', { name: 'Claude', exact: true }).click();
	await screen.getByRole('radio', { name: 'Sonnet' }).click();
	await invia(screen, 'ciao');
	await screen.getByRole('button', { name: 'Claude', exact: true }).click();
	await screen.getByRole('radio', { name: 'Automatico' }).click();
	await invia(screen, 'ancora');
	expect(inviati[1]).toMatchObject({ sessionId: 'cap-1', model: 'default' });
	await expect.poll(rigaDelModello).toContain('Da qui il modello lo sceglie Claude');
});

test('#350 chat riaperta: riprende con l’ultimo modello scelto e i messaggi di prima tengono il loro', async () => {
	preferences.setChannel('subscription', true);
	const { adapter, inviati } = cheRisponde();
	const testo = (t: string) => ({
		kind: 'text' as const,
		id: t,
		role: 'user' as const,
		sentences: [t],
		draft: ''
	});
	// una chat di prima della #350: i messaggi non sanno con che modello, e il modello salvato è Opus
	const initialMessages = [
		{ id: 'a', role: 'user' as const, blocks: [testo('prima')] },
		{
			id: 'b',
			role: 'assistant' as const,
			blocks: [{ ...testo('ok'), role: 'assistant' as const }]
		}
	];
	const screen = await render(Conversazione, {
		adapter,
		initialMessages,
		sessionId: 'sess-vecchia',
		modelSel: { channel: 'subscription', model: 'opus' }
	});
	await screen.getByRole('button', { name: 'Claude', exact: true }).click();
	await expect
		.element(screen.getByRole('radio', { name: 'Opus' }))
		.toHaveAttribute('aria-checked', 'true');
	// la risposta di prima resta di Opus anche dopo il cambio
	await screen.getByRole('radio', { name: 'Sonnet' }).click();
	await invia(screen, 'dopo');
	// ripresa per sessione, con il modello nuovo: la CLI riparte con --resume e --model sonnet
	expect(inviati[0]).toMatchObject({
		sessionId: 'sess-vecchia',
		channel: 'subscription',
		model: 'sonnet'
	});
	await expect.poll(rigaDelModello).toContain('Da qui risponde Sonnet');
	const dettagli = turni().map((t) => t.querySelector('.dettaglio')?.textContent ?? '');
	expect(dettagli[0]).toContain('Claude · Opus');
	expect(dettagli[1]).toContain('Claude · Sonnet 5.5');
});

test('chat ripresa: gli id nuovi non collidono con quelli salvati (regressione #97)', async () => {
	const { adapter, rilascia } = inCoda();
	const initialMessages = [
		{
			id: 'm1',
			role: 'user' as const,
			blocks: [
				{ kind: 'text' as const, id: 'm2', role: 'user' as const, sentences: ['prima'], draft: '' }
			]
		}
	];
	const screen = await render(Conversazione, { adapter, initialMessages });
	await invia(screen, 'seconda');
	await rilascia();

	const miei = document.querySelectorAll('.turno__domanda');
	expect(miei.length).toBe(2);
	expect(miei[1]!.textContent).toContain('seconda');
	await expect.element(campo(screen)).toHaveValue('');
});

test('trascrizione salvata CORROTTA (id doppi): il montaggio non esplode e la chat funziona (#97)', async () => {
	const { adapter, rilascia } = inCoda();
	const initialMessages = [
		{
			id: 'm1',
			role: 'user' as const,
			blocks: [
				{ kind: 'text' as const, id: 'm2', role: 'user' as const, sentences: ['prima'], draft: '' }
			]
		},
		{
			id: 'm1',
			role: 'user' as const,
			blocks: [
				{ kind: 'text' as const, id: 'm2', role: 'user' as const, sentences: ['doppia'], draft: '' }
			]
		}
	];
	const screen = await render(Conversazione, { adapter, initialMessages });
	expect(document.querySelectorAll('.turno__domanda').length).toBe(2);

	await invia(screen, 'terza');
	await rilascia();
	expect(document.querySelectorAll('.turno__domanda').length).toBe(3);
	await expect.element(campo(screen)).toHaveValue('');
});

/** Nel test nessun layout dà un'altezza al registro: senza questo non c'è niente da scorrere e il test passerebbe
 *  sempre, anche col difetto. */
function registroCheScorre(): HTMLElement {
	const log = registro();
	log.style.maxHeight = '120px';
	log.style.overflowY = 'auto';
	return log;
}
function scorriA(log: HTMLElement, top: number) {
	log.scrollTop = top;
	log.dispatchEvent(new Event('scroll'));
	flushSync();
}

test('#276 chi sale a rileggere NON viene ributtato in fondo dal pezzo successivo', async () => {
	const { adapter, rilascia } = inCoda();
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	const log = registroCheScorre();
	await rilascia(6);
	// chi sale deve essere davvero lontano dal fondo (oltre la soglia del «sono in fondo»): con l'interfaccia di base
	// i pezzi sono più bassi, e a 120 px d'altezza la chat in cima stava già entro la soglia (47 px)
	log.style.maxHeight = '60px';
	expect(log.scrollHeight - log.clientHeight).toBeGreaterThan(48);

	scorriA(log, 0);
	await rilascia(3);
	expect(log.scrollTop, "l'auto-scroll ha ributtato chi leggeva in fondo (#276)").toBe(0);
});

test('#276 chi resta in coda continua a seguire la risposta da solo', async () => {
	const { adapter, rilascia } = inCoda();
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	const log = registroCheScorre();
	await rilascia(6);
	scorriA(log, log.scrollHeight);
	await rilascia(3);
	expect(log.scrollHeight - log.scrollTop - log.clientHeight).toBeLessThanOrEqual(48);
});

test('#276 inviare un messaggio riporta in coda anche se si stava rileggendo più su', async () => {
	const { adapter, rilascia } = inCoda();
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	const log = registroCheScorre();
	await rilascia();
	scorriA(log, 0);
	expect(log.scrollTop).toBe(0);

	await invia(screen, 'un altro');
	await rilascia(4);
	expect(log.scrollHeight - log.scrollTop - log.clientHeight).toBeLessThanOrEqual(48);
});

test("#276 un evento di scorrimento fra l'invio e il fotogramma non toglie il ritorno in coda (§15, regola 10)", async () => {
	// tornare in fondo si fa al fotogramma, e gli eventi di scorrimento si consegnano prima: uno rimasto indietro (lo
	// scorrimento morbido di chi rileggeva) non deve far credere che stia ancora rileggendo
	const { adapter, rilascia } = inCoda();
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	const log = registroCheScorre();
	await rilascia();

	await campo(screen).fill('un altro');
	document.querySelector<HTMLFormElement>('form.campo')!.requestSubmit();
	scorriA(log, 0); // arriva prima del fotogramma
	await rilascia(4);
	expect(log.scrollHeight - log.scrollTop - log.clientHeight).toBeLessThanOrEqual(48);
});

test('#377 in chat le azioni stanno in UN racconto detto in parole: niente grezzo e niente ragionamento', async () => {
	const { adapter, rilascia } = inCoda();
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	await rilascia();
	const log = registro();
	// un solo dettaglio per la risposta («Che cosa ha fatto»), con dentro l'azione e lo strumento vero…
	expect(log.querySelectorAll('.dettaglio').length).toBe(1);
	await expect
		.element(screen.getByRole('button', { name: 'Che cosa ha fatto' }))
		.toBeInTheDocument();
	expect(log.querySelector('.dettaglio li')?.textContent).toMatch(/README\.md/);
	// …e niente grezzo né ragionamento: chi li vuole apre la storia (#377)
	expect(log.querySelectorAll('details.grezzo').length).toBe(0);
	expect(log.textContent).not.toContain('Ragionamento');
	expect(log.textContent).not.toContain('file_path');
});

/** Cattura le chiamate al TTS: `speak` passa da `invoke('tts_speak')` nel ponte di Tauri. */
function spiaTts() {
	const dette: string[] = [];
	const w = window as unknown as { __TAURI_INTERNALS__?: { invoke?: unknown } };
	const prima = w.__TAURI_INTERNALS__;
	w.__TAURI_INTERNALS__ = {
		invoke: (cmd: string, args: Record<string, unknown>) => {
			if (cmd === 'tts_speak') dette.push(String(args?.text ?? ''));
			return Promise.resolve({ engine: 'neural' });
		}
	};
	return { dette, ripristina: () => (w.__TAURI_INTERNALS__ = prima) };
}

test('#278 in Conversazione, un messaggio SCRITTO non viene letto ad alta voce col tasto spento', async () => {
	const leggiPrima = preferences.readAloud;
	const modoPrima = preferences.dictationMode;
	const tts = spiaTts();
	try {
		preferences.setReadAloud(false);
		preferences.setDictationMode('conversation');
		const { adapter, rilascia } = inCoda();
		const screen = await render(Conversazione, { adapter });
		await invia(screen, 'ciao');
		await rilascia();
		await new Promise((r) => setTimeout(r, 50));
		expect(tts.dette, 'ha letto la risposta con il tasto spento (#278)').toEqual([]);
	} finally {
		tts.ripristina();
		preferences.setReadAloud(leggiPrima);
		preferences.setDictationMode(modoPrima);
	}
});

test('#278 con «Leggi le risposte» acceso la risposta viene letta', async () => {
	const leggiPrima = preferences.readAloud;
	const modoPrima = preferences.dictationMode;
	const tts = spiaTts();
	try {
		preferences.setReadAloud(true);
		preferences.setDictationMode('transcribe');
		const { adapter, rilascia } = inCoda();
		const screen = await render(Conversazione, { adapter });
		await invia(screen, 'ciao');
		await rilascia();
		await new Promise((r) => setTimeout(r, 50));
		expect(tts.dette.length, 'il tasto è acceso e non ha letto nulla').toBeGreaterThan(0);
	} finally {
		tts.ripristina();
		preferences.setReadAloud(leggiPrima);
		preferences.setDictationMode(modoPrima);
	}
});

// Lasciata una chat, la storia non tiene i comandi del ritorno di quella chat: la conversazione li toglie riconoscendoli
// (`ui.ritorno === comandi`). Con lo stato «profondo» erano un proxy, il confronto era sempre falso e restavano lì (Svelte
// lo segnalava con `state_proxy_equality_mismatch`; trovato nel passo 2 del porting).
test('lasciata la chat, i comandi del ritorno della storia se ne vanno con lei', async () => {
	const { ui } = await import('../src/lib/lavoro/stato.svelte');
	const avvisi: string[] = [];
	const warn = console.warn;
	console.warn = (...a: unknown[]) => {
		avvisi.push(a.join(' '));
		warn(...a);
	};
	try {
		const { adapter } = inCoda();
		const screen = await render(Conversazione, { adapter });
		await expect.poll(() => ui.ritorno).not.toBeNull();
		await screen.unmount();
		expect(ui.ritorno).toBeNull();
		expect(avvisi.filter((a) => a.includes('state_proxy_equality_mismatch'))).toEqual([]);
	} finally {
		console.warn = warn;
	}
});
