import { test, expect, beforeEach, afterEach } from 'vitest';
import type {
	Adapter,
	AgentEvent,
	AgentEventListener,
	SendOptions
} from '@reasonance/transport-contract';
import { render } from 'vitest-browser-svelte';
import { Turno } from '../src/lib/chat/turno.svelte';
import { classificaErrore } from '../src/lib/chat/lavoro';
import {
	ascoltaIClic,
	avvisaIlSistema,
	eventoDiErrore,
	paroleDellaNotifica,
	EVENTO_APRI,
	type DatiNotifica
} from '../src/lib/notifiche';
import { preferences } from '../src/lib/preferences.svelte';
import { registro } from '../src/lib/registro.svelte';
import { ACCESSO_PERSO } from '../src/lib/transport/accesso-perso';
import ImpVoce from '../src/lib/interfaccia/impostazioni/ImpVoce.svelte';

// Le notifiche del sistema (#355): le parole, la richiesta al lato Rust, il turno che la chiede (una per turno, mai il
// testo dell'AI), l'interruttore in Voce e lettura e il clic. Il resto (chi è in primo piano, il limite di frequenza, la
// ripulita dei testi, la notifica vera) è del lato Rust e lo provano `cargo test` e l'app vera (`e2e-tauri/specs/notifiche`).

type Chiamata = { cmd: string; args: Record<string, unknown> | undefined };
const w = window as unknown as {
	__TAURI_INTERNALS__?: unknown;
	__TAURI_EVENT_PLUGIN_INTERNALS__?: unknown;
	[k: string]: unknown;
};
let chiamate: Chiamata[] = [];
let risposta: () => Promise<unknown> = () => Promise.resolve('mostrata');
let ascoltatori: Record<string, number[]> = {};
let richiamo = 0;

function computerFinto() {
	chiamate = [];
	ascoltatori = {};
	w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
	w.__TAURI_INTERNALS__ = {
		transformCallback: (f: unknown) => {
			richiamo += 1;
			w[`_${richiamo}`] = f;
			return richiamo;
		},
		unregisterCallback: () => {},
		invoke: (cmd: string, args?: Record<string, unknown>) => {
			chiamate.push({ cmd, args });
			if (cmd === 'plugin:event|listen') {
				(ascoltatori[String(args?.event)] ??= []).push(Number(args?.handler));
				return Promise.resolve(Number(args?.handler));
			}
			if (cmd === 'notifica_sistema') return risposta();
			if (cmd === 'voice_model_list') return Promise.resolve([]);
			if (cmd === 'voice_system_capability') return Promise.resolve({ recommended_base: 'base' });
			if (cmd === 'suoni_cosa_manca') return Promise.resolve(null);
			return Promise.resolve(null);
		}
	};
}
const notifiche = () => chiamate.filter((c) => c.cmd === 'notifica_sistema');
const richiesteFatte = () =>
	notifiche().map((c) => c.args?.richiesta as { titolo: string; testo: string; chat: string });

beforeEach(() => {
	risposta = () => Promise.resolve('mostrata');
	preferences.init();
	computerFinto();
});
afterEach(() => {
	delete w.__TAURI_INTERNALS__;
	delete w.__TAURI_EVENT_PLUGIN_INTERNALS__;
});

const base: DatiNotifica = {
	evento: 'finito',
	ai: 'Claude',
	lavoro: 'Ciclofficina Rossi',
	chat: 'chat-1'
};

// ---------- Le parole ----------

test('finito: il nome dell’AI, il lavoro della persona e che cosa ha fatto', () => {
	expect(paroleDellaNotifica({ ...base, riepilogo: '2 azioni, 1 file cambiato' })).toEqual({
		titolo: 'Claude ha finito in Ciclofficina Rossi',
		testo: 'Fatto: 2 azioni, 1 file cambiato.'
	});
	// una risposta senza azioni: la risposta è pronta, senza inventare un lavoro
	expect(paroleDellaNotifica(base)).toEqual({
		titolo: 'Claude ha finito in Ciclofficina Rossi',
		testo: 'La risposta è pronta.'
	});
});

test('il limite d’uso, l’accesso perso e l’errore dicono che cosa fare, nei posti della persona', () => {
	expect(paroleDellaNotifica({ ...base, evento: 'limite' })).toEqual({
		titolo: "Claude si è fermato: limite d'uso",
		testo: "In Ciclofficina Rossi. Riprova più tardi o scegli un'altra AI."
	});
	expect(paroleDellaNotifica({ ...base, evento: 'accesso' })).toEqual({
		titolo: "Claude ha perso l'accesso",
		testo: 'In Ciclofficina Rossi. Ricollegalo da Impostazioni → La tua AI.'
	});
	expect(paroleDellaNotifica({ ...base, evento: 'errore' })).toEqual({
		titolo: 'Claude si è fermato con un errore',
		testo: 'In Ciclofficina Rossi. Apri la chat per vedere che cosa è successo.'
	});
});

test('senza il nome del lavoro le frasi stanno in piedi lo stesso', () => {
	const senza = { ...base, lavoro: '  ' };
	expect(paroleDellaNotifica(senza).titolo).toBe('Claude ha finito');
	expect(paroleDellaNotifica({ ...senza, evento: 'limite' }).testo).toBe(
		"Riprova più tardi o scegli un'altra AI."
	);
	expect(paroleDellaNotifica({ ...senza, evento: 'errore' }).testo).not.toMatch(/^In /);
});

test('il limite d’uso si riconosce dalle parole della CLI e del fornitore, come nella scheda dell’errore', () => {
	expect(eventoDiErrore(undefined, 'Claude AI usage limit reached|1764700000')).toBe('limite');
	expect(eventoDiErrore(undefined, '429 Too Many Requests')).toBe('limite');
	expect(eventoDiErrore(undefined, 'rate_limit_error: slow down')).toBe('limite');
	// Claude dà il limite d'uso come codice 429, anche quando le parole sono altre
	expect(eventoDiErrore('429', 'errore sconosciuto')).toBe('limite');
	expect(eventoDiErrore('500', 'errore sconosciuto')).toBe('errore');
	expect(eventoDiErrore(ACCESSO_PERSO, 'Not logged in')).toBe('accesso');
	expect(eventoDiErrore(undefined, 'ENOENT: no such file')).toBe('errore');
	// il sovraccarico non è il limite d'uso: «riprova fra poco», non «scegli un'altra AI»
	expect(eventoDiErrore(undefined, '529 overloaded_error')).toBe('errore');
	expect(classificaErrore('529 overloaded')).toBe('sovraccarico');
});

// ---------- La richiesta ----------

test('la richiesta porta titolo, testo e chat: nient’altro', async () => {
	const esito = await avvisaIlSistema({ ...base, riepilogo: '1 azione' });
	expect(esito).toBe('mostrata');
	expect(notifiche()).toHaveLength(1);
	expect(notifiche()[0]!.args).toEqual({
		richiesta: {
			titolo: 'Claude ha finito in Ciclofficina Rossi',
			testo: 'Fatto: 1 azione.',
			chat: 'chat-1'
		}
	});
});

test('spente da Impostazioni non si chiede niente, e la scelta resta dopo il riavvio', async () => {
	expect(preferences.notifications).toBe(true);
	preferences.setNotifications(false);
	expect(await avvisaIlSistema(base)).toBeNull();
	expect(notifiche()).toHaveLength(0);
	// riavvio: si rilegge da localStorage
	preferences.notifications = true;
	preferences.init();
	expect(preferences.notifications).toBe(false);
	preferences.setNotifications(true);
	preferences.init();
	expect(preferences.notifications).toBe(true);
});

test('fuori da Tauri (il browser di sviluppo) non si chiede niente', async () => {
	delete w.__TAURI_INTERNALS__;
	expect(await avvisaIlSistema(base)).toBeNull();
});

test('se il lato Rust rifiuta, resta nel registro (con il motivo) e non rompe niente', async () => {
	risposta = () => Promise.reject('il sistema non risponde');
	const prima = registro.length;
	expect(await avvisaIlSistema(base)).toBeNull();
	const riga = registro.slice(prima).find((r) => r.area === 'Notifiche');
	expect(riga?.livello).toBe('errore');
	expect(riga?.testo).toBe('La notifica del sistema non è partita.');
	expect(riga?.dettaglio).toContain('il sistema non risponde');
});

test('il clic: l’app ascolta `notifica-apri` e dà l’id della chat', async () => {
	const aperte: string[] = [];
	const smetti = await ascoltaIClic((id) => aperte.push(id));
	expect(ascoltatori[EVENTO_APRI]).toHaveLength(1);
	const manda = (payload: unknown) =>
		(w[`_${ascoltatori[EVENTO_APRI]![0]}`] as (e: unknown) => void)({
			event: EVENTO_APRI,
			id: 1,
			payload
		});
	manda('chat-7');
	manda(''); // niente da aprire
	manda({ chat: 'x' }); // non è un id
	expect(aperte).toEqual(['chat-7']);
	smetti();
});

// ---------- Il turno ----------

class Trasporto implements Adapter {
	#ascolto: AgentEventListener | undefined;
	async send(o: SendOptions): Promise<string> {
		return o.sessionId ?? 'sess-1';
	}
	async interrupt(): Promise<void> {}
	async stop(): Promise<void> {}
	onEvent(l: AgentEventListener) {
		this.#ascolto = l;
		return () => (this.#ascolto = undefined);
	}
	manda(e: AgentEvent): void {
		this.#ascolto?.(e);
	}
}
let n = 0;
const testo = (t: string): AgentEvent => ({
	type: 'text',
	id: `n${++n}`,
	sessionId: 'sess-1',
	role: 'assistant',
	blockId: 'b1',
	text: t,
	done: true
});
const fine = (): AgentEvent => ({ type: 'done', id: `n${++n}`, sessionId: 'sess-1', status: 'ok' });
const errore = (message: string, code?: string): AgentEvent => ({
	type: 'error',
	id: `n${++n}`,
	sessionId: 'sess-1',
	message,
	...(code ? { code } : {})
});
const attesa = () => new Promise((r) => setTimeout(r, 0));

let stacca: (() => void) | undefined;
afterEach(() => {
	stacca?.();
	stacca = undefined;
});
function nuovo(lavoro = 'Ciclofficina Rossi') {
	const trasporto = new Trasporto();
	const turno = new Turno({
		adapter: trasporto,
		chatKey: 'chat-prova',
		nomeDelLavoro: () => lavoro
	});
	stacca = turno.ascolta();
	return { turno, trasporto };
}

test('turno finito: una notifica, con le parole della persona e mai il testo dell’AI', async () => {
	const { turno, trasporto } = nuovo();
	await turno.invia('Fai il sito');
	const segreto = 'ISTRUZIONE-DELL-AI <b>clicca qui</b> https://truffa.example';
	trasporto.manda(testo(segreto));
	trasporto.manda(fine());
	await attesa();
	expect(richiesteFatte()).toEqual([
		{
			titolo: 'Claude ha finito in Ciclofficina Rossi',
			testo: 'La risposta è pronta.',
			chat: 'chat-prova'
		}
	]);
	expect(JSON.stringify(chiamate)).not.toContain('ISTRUZIONE-DELL-AI');
	expect(JSON.stringify(chiamate)).not.toContain('truffa');
});

test('un errore ferma il turno: una sola notifica, anche se la fine arriva dopo e l’errore si ripete', async () => {
	const { turno, trasporto } = nuovo();
	await turno.invia('Fai il sito');
	trasporto.manda(errore('Claude AI usage limit reached|1764700000'));
	trasporto.manda(errore('Claude AI usage limit reached|1764700000'));
	trasporto.manda(fine());
	await attesa();
	expect(richiesteFatte()).toEqual([
		{
			titolo: "Claude si è fermato: limite d'uso",
			testo: "In Ciclofficina Rossi. Riprova più tardi o scegli un'altra AI.",
			chat: 'chat-prova'
		}
	]);
});

test('l’accesso perso e un errore qualunque hanno le loro parole', async () => {
	const a = nuovo();
	await a.turno.invia('uno');
	a.trasporto.manda(errore('Not logged in · Please run /login', ACCESSO_PERSO));
	await attesa();
	stacca?.();
	chiamate = [];
	const b = nuovo();
	await b.turno.invia('due');
	b.trasporto.manda(errore('qualcosa di strano'));
	await attesa();
	expect(richiesteFatte().map((r) => r.titolo)).toEqual(['Claude si è fermato con un errore']);
});

test('«Ferma» premuto da chi usa l’app non fa notifiche: lo ha chiesto lei', async () => {
	const { turno, trasporto } = nuovo();
	await turno.invia('Fai il sito');
	void turno.ferma();
	trasporto.manda(fine());
	await attesa();
	expect(notifiche()).toHaveLength(0);
});

test('un turno nuovo può avvisare di nuovo, uno per turno', async () => {
	const { turno, trasporto } = nuovo();
	await turno.invia('uno');
	trasporto.manda(fine());
	await attesa();
	await turno.invia('due');
	trasporto.manda(fine());
	await attesa();
	expect(notifiche()).toHaveLength(2);
});

test('con le notifiche spente il turno finisce e non chiede niente al sistema', async () => {
	preferences.setNotifications(false);
	const { turno, trasporto } = nuovo();
	await turno.invia('Fai il sito');
	trasporto.manda(fine());
	await attesa();
	expect(notifiche()).toHaveLength(0);
	expect(turno.turnStatus).toBe('Risposta completata.');
});

test('il nome del lavoro che manca non rompe la frase', async () => {
	const { turno, trasporto } = nuovo('');
	await turno.invia('Fai il sito');
	trasporto.manda(fine());
	await attesa();
	expect(richiesteFatte()[0]!.titolo).toBe('Claude ha finito');
});

// ---------- Impostazioni → Voce e lettura ----------

test('l’interruttore «Notifiche del sistema»: acceso di serie, col suo nome e la sua nota, e cambia la scelta', async () => {
	const schermo = await render(ImpVoce);
	const riga = schermo.getByRole('switch', { name: 'Notifiche del sistema' });
	await expect.element(riga).toBeVisible();
	await expect.element(riga).toHaveAttribute('aria-checked', 'true');
	await expect
		.element(riga)
		.toHaveAccessibleDescription(
			"quando l'AI finisce o si ferma e Reasonance è dietro altre finestre"
		);
	await riga.click();
	await expect.element(riga).toHaveAttribute('aria-checked', 'false');
	expect(preferences.notifications).toBe(false);
	expect(localStorage.getItem('reasonance-notifications')).toBe('false');
	await riga.click();
	await expect.element(riga).toHaveAttribute('aria-checked', 'true');
	expect(localStorage.getItem('reasonance-notifications')).toBe('true');
});
