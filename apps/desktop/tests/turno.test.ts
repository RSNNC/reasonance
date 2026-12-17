import { test, expect, afterEach } from 'vitest';
import type {
	Adapter,
	AgentEvent,
	AgentEventListener,
	SendOptions
} from '@reasonance/transport-contract';
import { Turno } from '../src/lib/chat/turno.svelte';
import { ui } from '../src/lib/lavoro/stato.svelte';
import { startupState } from '../src/lib/transport/startupState.svelte';
import type { UiMessage } from '../src/lib/chat/types';

// Il turno della conversazione, provato senza la schermata (porting, passo 0): la logica uscita da `Conversazione.svelte`
// si guida da sola, con un trasporto finto che risponde a comando. Le prove dei componenti (chat-interaction,
// block-streaming, panel-races, ripristino-risposta…) restano: provano che la schermata la usa allo stesso modo.

class TrasportoFinto implements Adapter {
	inviati: SendOptions[] = [];
	interrotti: string[] = [];
	fermati: string[] = [];
	#ascolto: AgentEventListener | undefined;
	#sblocca: (() => void) | undefined;
	/** `lento`: l'invio aspetta `parti()` prima di dare l'id della sessione (la CLI che sta partendo). */
	constructor(private lento = false) {}
	async send(o: SendOptions): Promise<string> {
		this.inviati.push(o);
		if (this.lento) await new Promise<void>((r) => (this.#sblocca = r));
		return o.sessionId ?? 'sess-1';
	}
	parti(): void {
		this.#sblocca?.();
	}
	async interrupt(sid: string): Promise<void> {
		this.interrotti.push(sid);
	}
	async stop(sid: string): Promise<void> {
		this.fermati.push(sid);
	}
	onEvent(l: AgentEventListener) {
		this.#ascolto = l;
		return () => (this.#ascolto = undefined);
	}
	manda(e: AgentEvent): void {
		this.#ascolto?.(e);
	}
}

let n = 0;
const testo = (t: string, done = true, blockId = 'b1'): AgentEvent => ({
	type: 'text',
	id: `e${++n}`,
	sessionId: 'sess-1',
	role: 'assistant',
	blockId,
	text: t,
	done
});
const fine = (): AgentEvent => ({ type: 'done', id: `e${++n}`, sessionId: 'sess-1', status: 'ok' });
const errore = (message: string, code?: string): AgentEvent => ({
	type: 'error',
	id: `e${++n}`,
	sessionId: 'sess-1',
	message,
	...(code ? { code } : {})
});
const attesa = () => new Promise((r) => setTimeout(r, 0));
const testoDi = (m: UiMessage | undefined) =>
	m?.blocks.flatMap((b) => (b.kind === 'text' ? [b.sentences.join(''), b.draft] : [])).join('');

let stacca: (() => void) | undefined;
afterEach(() => {
	stacca?.();
	stacca = undefined;
});

function nuovo(o: { lento?: boolean; persisti?: UiMessage[][] } = {}) {
	const trasporto = new TrasportoFinto(o.lento);
	const turno = new Turno({
		adapter: trasporto,
		chatKey: 'chat-prova',
		onPersist: (m) => o.persisti?.push(m)
	});
	stacca = turno.ascolta();
	return { turno, trasporto };
}

test('l’invio mette la domanda, accende il lavoro, e la risposta arriva a frasi', async () => {
	const persisti: UiMessage[][] = [];
	const { turno, trasporto } = nuovo({ persisti });
	await turno.invia('Fai una pagina');
	expect(turno.streaming).toBe(true);
	expect(turno.messages.map((m) => m.role)).toEqual(['user']);
	expect(trasporto.inviati[0]!.prompt).toBe('Fai una pagina');
	expect(persisti.length).toBeGreaterThan(0);

	trasporto.manda(testo('Comincio. ', false));
	trasporto.manda(testo('Ecco la pagina.'));
	trasporto.manda(fine());
	expect(turno.streaming).toBe(false);
	expect(turno.turnStatus).toBe('Risposta completata.');
	expect(testoDi(turno.messages[1])).toBe('Comincio. Ecco la pagina.');
	// a fine turno la chat si salva con la risposta e la sua durata
	const salvata = persisti.at(-1)!;
	expect(salvata.map((m) => m.role)).toEqual(['user', 'assistant']);
	expect(salvata[1]!.durata).toBeGreaterThanOrEqual(0);
});

test('in pausa gli eventi aspettano; ripresa, arrivano tutti nell’ordine', async () => {
	const { turno, trasporto } = nuovo();
	await turno.invia('ciao');
	turno.pausa();
	trasporto.manda(testo('Primo. ', false));
	trasporto.manda(testo('Secondo.'));
	expect(turno.messages).toHaveLength(1);
	turno.pausa();
	expect(testoDi(turno.messages[1])).toBe('Primo. Secondo.');
});

test('«Ferma» interrompe il turno e lascia viva la sessione; gli errori dell’interruzione non contano', async () => {
	const persisti: UiMessage[][] = [];
	const { turno, trasporto } = nuovo({ persisti });
	await turno.invia('ciao');
	trasporto.manda(testo('Comincio. ', false));
	await turno.ferma();
	expect(trasporto.interrotti).toEqual(['sess-1']);
	expect(turno.turnStatus).toBe('Interrompo…');
	trasporto.manda(errore('aborted'));
	trasporto.manda(fine());
	expect(turno.streaming).toBe(false);
	expect(turno.turnStatus).toBe('Interrotto.');
	expect(turno.messages.flatMap((m) => m.blocks).some((b) => b.kind === 'error')).toBe(false);
	expect(trasporto.fermati).toEqual([]);
	// la risposta ricorda che l'ha fermata la persona (il turno dice «Fermato»), anche nella chat salvata
	expect(turno.messages[1]!.fermata).toBe(true);
	expect(persisti.at(-1)![1]!.fermata).toBe(true);
});

test('«Ferma» prima che l’AI scriva: c’è comunque la risposta vuota con il segno «fermata»', async () => {
	const persisti: UiMessage[][] = [];
	const { turno, trasporto } = nuovo({ persisti });
	await turno.invia('ciao');
	await turno.ferma();
	trasporto.manda(fine());
	expect(turno.streaming).toBe(false);
	expect(turno.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
	expect(turno.messages[1]!.blocks).toEqual([]);
	expect(turno.messages[1]!.fermata).toBe(true);
	expect(persisti.at(-1)![1]!.fermata).toBe(true);
});

test('«Ferma» mentre la CLI sta ancora partendo: il turno si ferma appena c’è l’id della sessione', async () => {
	const { turno, trasporto } = nuovo({ lento: true });
	const invio = turno.invia('ciao');
	await attesa();
	await turno.ferma();
	expect(trasporto.interrotti).toEqual([]);
	expect(turno.turnStatus).toBe('Interrompo…');
	trasporto.parti();
	await invio;
	expect(trasporto.interrotti).toEqual(['sess-1']);
});

test('l’avvio fallito sblocca l’interfaccia e mostra l’errore vero', async () => {
	const trasporto = new TrasportoFinto();
	trasporto.send = async () => {
		throw 'claude: command not found';
	};
	const turno = new Turno({ adapter: trasporto });
	stacca = turno.ascolta();
	await turno.invia('ciao');
	expect(turno.streaming).toBe(false);
	expect(turno.turnStatus).toBe('Non sono riuscito a portare a termine la tua richiesta.');
	const err = turno.messages[1]!.blocks[0]!;
	expect(err.kind === 'error' && err.message).toBe('claude: command not found');
});

test('«Rifai» rimanda l’ultima domanda come turno nuovo, ma non mentre si lavora', async () => {
	const { turno, trasporto } = nuovo();
	await turno.invia('Fai una pagina');
	turno.rifai(); // lavora ancora: niente
	expect(trasporto.inviati).toHaveLength(1);
	trasporto.manda(testo('Fatto.'));
	trasporto.manda(fine());
	turno.rifai();
	await attesa();
	expect(trasporto.inviati).toHaveLength(2);
	expect(trasporto.inviati[1]!.prompt).toBe('Fai una pagina');
	expect(trasporto.inviati[1]!.sessionId).toBe('sess-1');
});

test('il primo invio chiede il nome della cartella; annullato, la domanda non parte', async () => {
	const trasporto = new TrasportoFinto();
	const nomi: string[] = [];
	const turno = new Turno(
		{ adapter: trasporto, onEnsureProject: async () => '/progetti/x' },
		{
			chiediNome: async (p) => {
				nomi.push(p);
				return null;
			}
		}
	);
	stacca = turno.ascolta();
	await turno.invia('Una pagina per il negozio');
	expect(nomi).toEqual(['Una pagina per il negozio']);
	expect(turno.messages).toHaveLength(0);
	expect(trasporto.inviati).toHaveLength(0);
});

test('il cambio di modello si annuncia con il nome della scelta', () => {
	const turno = new Turno({
		adapter: new TrasportoFinto(),
		initialMessages: [
			{ id: 'a', role: 'user', scelta: 'sub:sonnet', blocks: [] },
			{ id: 'b', role: 'assistant', blocks: [] },
			{ id: 'c', role: 'user', scelta: 'sub:default', blocks: [] }
		]
	});
	expect(turno.cambioDiModello(0)).toBeNull();
	expect(turno.cambioDiModello(2)?.frase).toBe('Da qui il modello lo sceglie');
});

// #417, giudizio M3: il livello scelto con un modello che il modello nuovo non ha torna al livello di serie senza che la persona lo scelga, e la riga della
// chat («Da qui risponde …») lo dice, con il livello di serie che la CLI dice per il modello nuovo; se la CLI non lo dice, la riga è quella di prima.
test('il livello scelto che il modello nuovo non ha: la riga «Da qui risponde» dice il livello di serie, solo se la CLI lo dice', async () => {
	startupState.setModelli('claude', [
		{
			id: 'opus',
			nome: 'Opus 5.5',
			descrizione: null,
			livelli: ['low', 'medium', 'high', 'xhigh', 'max'],
			livello_predefinito: 'high'
		},
		{
			id: 'sonnet',
			nome: 'Sonnet 5.5',
			descrizione: null,
			livelli: ['low', 'medium', 'high', 'max'],
			livello_predefinito: 'medium'
		},
		{ id: 'haiku', nome: 'Haiku 4.5', descrizione: null }
	]);
	const { turno, trasporto } = conLaScelta({ channel: 'subscription', model: 'opus' });
	turno.scegliLivello('xhigh');
	await turno.invia('uno');
	trasporto.manda(testo('ecco'));
	trasporto.manda(fine());
	expect(turno.messages[0]).toMatchObject({ livello: 'xhigh' });
	// Sonnet non ha «Molto alto»: la domanda parte col livello di serie di Sonnet, e la riga lo dice
	turno.scegliModello('sub:sonnet');
	await turno.invia('due');
	trasporto.manda(testo('ecco'));
	trasporto.manda(fine());
	const domandaDue = turno.messages.findLast((m) => m.role === 'user')!;
	expect(domandaDue.livello).toBeUndefined();
	expect(domandaDue.livelloDiSerie).toBe('medium');
	const riga = turno.cambioDiModello(turno.messages.indexOf(domandaDue));
	expect(riga).toMatchObject({ chi: 'Sonnet 5.5', livello: 'Medio' });
	expect(riga?.annuncio).toBe(
		'Da qui risponde Sonnet 5.5, con il suo livello di ragionamento predefinito (Medio).'
	);
	// un cambio che non perde il livello non ha niente da dire; Haiku non ha livelli e la CLI non dice quello di serie: la riga di prima
	turno.scegliModello('sub:haiku');
	await turno.invia('tre');
	trasporto.manda(testo('ecco'));
	trasporto.manda(fine());
	const domandaTre = turno.messages.findLast((m) => m.role === 'user')!;
	expect(turno.cambioDiModello(turno.messages.indexOf(domandaTre))).toMatchObject({
		chi: 'Haiku 4.5',
		annuncio: 'Da qui risponde Haiku 4.5.'
	});
	startupState.setModelli('claude', []);
});

test('le chat di prima della #350 ricevono la scelta salvata, e gli id si riassegnano', () => {
	const turno = new Turno({
		adapter: new TrasportoFinto(),
		modelSel: { channel: 'subscription', model: 'sonnet' },
		initialMessages: [
			{
				id: 'x',
				role: 'user',
				blocks: [{ kind: 'text', id: 'x', role: 'user', sentences: ['a'], draft: '' }]
			},
			{ id: 'x', role: 'assistant', blocks: [] }
		]
	});
	expect(turno.messages.map((m) => m.scelta)).toEqual(['sub:sonnet', 'sub:sonnet']);
	expect(new Set(turno.messages.map((m) => m.id)).size).toBe(2);
	expect(turno.aiFissa).toBe(true);
});

test('lasciando la chat la sua CLI si spegne, e l’Attività non resta con i suoi messaggi', async () => {
	const { turno, trasporto } = nuovo();
	await turno.invia('ciao');
	ui.messaggi = turno.messages;
	stacca!();
	stacca = undefined;
	expect(trasporto.fermati).toEqual(['sess-1']);
	expect(ui.messaggi).toEqual([]);
	expect(ui.agenteLavora).toBe(false);
});

// #382: lasciare una chat mentre l'AI lavora ferma la sua AI (#99, #308), ma la risposta arrivata fin lì non si perde:
// si salva con il suo segno, e tornandoci si legge, dice che si è fermata perché si è cambiato chat e offre «Riprova».
test('lasciando la chat mentre lavora, la risposta a metà si salva col segno «lasciata»', async () => {
	const persisti: UiMessage[][] = [];
	const { turno, trasporto } = nuovo({ persisti });
	await turno.invia('Un lavoro lungo');
	trasporto.manda(testo('Comincio a scrivere. ', false));
	trasporto.manda(testo('E poi', false, 'b2'));
	stacca!();
	stacca = undefined;
	expect(trasporto.fermati).toEqual(['sess-1']);
	const salvata = persisti.at(-1)!;
	expect(salvata.map((m) => m.role)).toEqual(['user', 'assistant']);
	expect(testoDi(salvata[1])).toContain('Comincio a scrivere.');
	expect(testoDi(salvata[1])).toContain('E poi'); // anche la frase non finita
	expect(salvata[1]!.fermata).toBe(true);
	expect(salvata[1]!.lasciata).toBe(true);
	expect(salvata[1]!.durata).toBeGreaterThanOrEqual(0);
	expect(turno.streaming).toBe(false);
});

test('lasciando la chat prima che l’AI scriva, c’è comunque la risposta vuota che dice che si è fermata', async () => {
	const persisti: UiMessage[][] = [];
	const { turno } = nuovo({ persisti });
	await turno.invia('ciao');
	stacca!();
	stacca = undefined;
	const salvata = persisti.at(-1)!;
	expect(salvata.map((m) => m.role)).toEqual(['user', 'assistant']);
	expect(salvata[1]!.blocks).toEqual([]);
	expect(salvata[1]!.lasciata).toBe(true);
});

test('una chat finita non porta il segno «lasciata»: lasciarla non cambia niente', async () => {
	const persisti: UiMessage[][] = [];
	const { turno, trasporto } = nuovo({ persisti });
	await turno.invia('ciao');
	trasporto.manda(testo('Fatto.'));
	trasporto.manda(fine());
	const prima = persisti.length;
	stacca!();
	stacca = undefined;
	expect(persisti.length).toBe(prima);
	expect(persisti.at(-1)![1]!.lasciata).toBeUndefined();
	expect(persisti.at(-1)![1]!.fermata).toBeUndefined();
});

test('lasciando la chat mentre la CLI sta partendo, partita si spegne e nessuno ascolta più', async () => {
	const persisti: UiMessage[][] = [];
	const { turno, trasporto } = nuovo({ lento: true, persisti });
	const invio = turno.invia('ciao');
	await attesa();
	stacca!();
	stacca = undefined;
	expect(trasporto.fermati).toEqual([]); // il processo non c'è ancora
	trasporto.parti();
	await invio;
	expect(trasporto.fermati).toEqual(['sess-1']); // adesso c'è, e si spegne
	expect(persisti.at(-1)![1]!.lasciata).toBe(true);
});

// #202: con «Automatico» sceglie la CLI, e la persona non ha altro modo di sapere chi risponde. La CLI lo dice appena
// comincia il turno: il turno lo ricorda subito (non a risposta finita) e lo tiene finché ne arriva un altro.
const modello = (m: string): AgentEvent => ({
	type: 'model',
	id: `e${++n}`,
	sessionId: 'sess-1',
	model: m
});

function conLaScelta(modelSel: import('../src/lib/chat/modelSelection').ModelSelection) {
	const trasporto = new TrasportoFinto();
	const turno = new Turno({ adapter: trasporto, chatKey: 'chat-modello', modelSel });
	stacca = turno.ascolta();
	return { turno, trasporto };
}

test('Automatico: il modello che risponde si sa appena la CLI lo dice, prima della risposta, e resta', async () => {
	const { turno, trasporto } = conLaScelta({ channel: 'subscription', model: 'default' });
	await turno.invia('Chi mi risponde?');
	expect(turno.modelloAutomatico).toBe('');
	trasporto.manda(modello('claude-opus-5-5'));
	expect(turno.streaming).toBe(true); // il turno è ancora in corso: nessuna risposta finita
	expect(turno.modelloAutomatico).toBe('Opus 5.5');
	trasporto.manda(testo('Ecco.'));
	trasporto.manda(fine());
	expect(turno.modelloAutomatico).toBe('Opus 5.5');
	// il turno dopo lo decide ancora la CLI: finché non lo dice, resta l'ultimo; quando lo dice, cambia
	await turno.invia('E adesso?');
	trasporto.manda(modello('claude-sonnet-5-5'));
	expect(turno.modelloAutomatico).toBe('Sonnet 5.5');
});

// RSNNC/reasonance#2, il proprietario 14/12/2026: con Codex «Automatico» è il primo modello del suo elenco (la ricetta dice
// `automatic: "first-listed"`), passato col flag, e la chat dice subito chi risponde: Codex non lo dice nei suoi eventi, e un
// Codex vecchio o un `model =` nelle sue impostazioni faceva rispondere un modello vecchio.
test('Codex, Automatico: passa il primo modello del suo elenco e la chat lo dice', async () => {
	startupState.setModelli('codex', [
		{ id: 'gpt-6.3-astra', nome: 'GPT-6.3 Astra', descrizione: null },
		{ id: 'gpt-6.2-sol', nome: 'GPT-6.2 Sol', descrizione: null }
	]);
	const { turno, trasporto } = conLaScelta({ channel: 'cli', cli: 'codex', model: 'default' });
	await turno.invia('Chi mi risponde?');
	expect(trasporto.inviati.at(-1)!.model).toBe('gpt-6.3-astra');
	expect(turno.modelloAutomatico).toBe('GPT-6.3 Astra');
	trasporto.manda(testo('Ecco.'));
	trasporto.manda(fine());
	expect(turno.messages.at(-1)!.modello).toBe('gpt-6.3-astra');
	// un modello scelto a mano passa com'è
	const a_mano = conLaScelta({ channel: 'cli', cli: 'codex', model: 'gpt-6.2-sol' });
	await a_mano.turno.invia('ciao');
	expect(a_mano.trasporto.inviati.at(-1)!.model).toBe('gpt-6.2-sol');
	// senza elenco (la CLI non l'ha ancora detto) decide Codex, come prima
	startupState.setModelli('codex', []);
	const senza = conLaScelta({ channel: 'cli', cli: 'codex', model: 'default' });
	await senza.turno.invia('ciao');
	expect(senza.trasporto.inviati.at(-1)!.model ?? 'default').toBe('default');
	expect(senza.turno.modelloAutomatico).toBe('');
});

test('Claude, Automatico: nessun flag, decide la CLI come prima', async () => {
	startupState.setModelli('claude', [{ id: 'opus', nome: 'Opus 5.5', descrizione: null }]);
	const { turno, trasporto } = conLaScelta({ channel: 'subscription', model: 'default' });
	await turno.invia('ciao');
	expect(trasporto.inviati.at(-1)!.model ?? 'default').toBe('default');
});

test('un modello scelto a mano non si ripete: «ora risponde» è solo di Automatico', async () => {
	const { turno, trasporto } = conLaScelta({ channel: 'subscription', model: 'opus' });
	await turno.invia('ciao');
	trasporto.manda(modello('claude-opus-5-5'));
	expect(turno.modelloInUso).toBe('Opus 5.5');
	expect(turno.modelloAutomatico).toBe('');
});

test('una chat ripresa ricorda il modello che ha risposto per ultimo', () => {
	const turno = new Turno({
		adapter: new TrasportoFinto(),
		chatKey: 'chat-ripresa',
		modelSel: { channel: 'cli', cli: 'codex', model: 'default' },
		initialMessages: [
			{ id: 'a', role: 'user', blocks: [] },
			{ id: 'b', role: 'assistant', blocks: [], modello: 'claude-opus-5-5' },
			{ id: 'c', role: 'user', blocks: [] },
			{ id: 'd', role: 'assistant', blocks: [], modello: 'claude-sonnet-5-5' }
		]
	});
	expect(turno.modelloAutomatico).toBe('Sonnet 5.5');
});
