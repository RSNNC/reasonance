import { test, expect, afterEach, vi } from 'vitest';
import type {
	Adapter,
	AgentEvent,
	AgentEventListener,
	SendOptions
} from '@reasonance/transport-contract';
import { Turno } from '../src/lib/chat/turno.svelte';
import { conLaD, nomeConModello } from '../src/lib/chat/cambioAi';
import { composerDraft } from '../src/lib/chat/composerDraft.svelte';
import { preferences } from '../src/lib/preferences.svelte';
import { quota } from '../src/lib/transport/quota.svelte';
import type { SessioneAi, SessioniAi } from '../src/lib/chat/sessioniAi';
import type { ModelSelection } from '../src/lib/chat/modelSelection';
import type { UiMessage } from '../src/lib/chat/types';

// #345 — un'altra AI nella stessa chat: la scelta dal menu non apre più una chat nuova; ogni AI ha la sua sessione; l'AI nuova riceve la chat
// fin qui (una scelta fatta da Reasonance) e il file della chat nel progetto; se non riesce, la chat resta com'era. Qui la logica del turno,
// con un trasporto finto che dà un id diverso a ogni AI e un file che si scrive in memoria.

// la cartella del progetto che c'è o no (#426): nel browser `cartellaCe` dice sempre di sì, e la prova decide da qui
const cartelle = vi.hoisted(() => ({
	sparite: new Set<string>(),
	attesa: undefined as Promise<void> | undefined
}));
vi.mock('../src/lib/file/cartella', async (orig) => ({
	...(await orig<typeof import('../src/lib/file/cartella')>()),
	cartellaCe: async (percorso: string) => {
		await cartelle.attesa;
		return !cartelle.sparite.has(percorso);
	}
}));

class Trasporto implements Adapter {
	inviati: SendOptions[] = [];
	fermati: string[] = [];
	rifiuta: ((o: SendOptions) => boolean) | undefined;
	/** La risposta arriva (e finisce) prima che `send` dia l'id della sessione: come una CLI veloce. */
	rispondeSubito: string | undefined;
	/** `send` non risponde finché questa promessa non si scioglie: la richiesta sta partendo. */
	attendiSend: Promise<void> | undefined;
	#n = new Map<string, number>();
	#ascolto: AgentEventListener | undefined;
	async send(o: SendOptions): Promise<string> {
		this.inviati.push(o);
		if (this.attendiSend) await this.attendiSend;
		if (this.rifiuta?.(o)) throw new Error('il programma non parte');
		const chi = o.channel === 'cli' ? o.cli : o.channel === 'api' ? o.provider : 'claude';
		const k = (this.#n.get(String(chi)) ?? 0) + 1;
		this.#n.set(String(chi), k);
		const id = o.sessionId ?? `${chi}-${k}`;
		if (this.rispondeSubito) {
			this.manda(testo(id, this.rispondeSubito));
			this.manda(fine(id));
		}
		return id;
	}
	async interrupt(): Promise<void> {}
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
const testo = (sid: string, t: string): AgentEvent => ({
	type: 'text',
	id: `e${++n}`,
	sessionId: sid,
	role: 'assistant',
	blockId: `b${n}`,
	text: t,
	done: true
});
const fine = (sid: string): AgentEvent => ({
	type: 'done',
	id: `e${++n}`,
	sessionId: sid,
	status: 'ok'
});
const attesa = () => new Promise((r) => setTimeout(r, 0));

let stacca: (() => void) | undefined;
afterEach(() => {
	stacca?.();
	stacca = undefined;
	composerDraft.set('');
	cartelle.sparite.clear();
	cartelle.attesa = undefined;
	quota.azzera();
	preferences.setUltimaAi('');
});

interface Scritto {
	cartella: string;
	nome: string;
	contenuto: string;
}

function nuovo(
	o: {
		modelSel?: ModelSelection;
		sessioni?: SessioniAi;
		sessionId?: string;
		messaggi?: UiMessage[];
		senzaCartella?: boolean;
		/** Una chat antichissima: nessun `modelSel` salvato. */
		senzaModelSel?: boolean;
		agganci?: ConstructorParameters<typeof Turno>[1];
		scriviFile?: (c: string, nome: string, t: string, chiave: string) => Promise<string>;
	} = {}
) {
	const trasporto = new Trasporto();
	const scritti: Scritto[] = [];
	const sessioniSalvate: Record<string, SessioneAi> = {};
	const modelliSalvati: ModelSelection[] = [];
	let nuoveChat = 0;
	const turno = new Turno(
		{
			adapter: trasporto,
			chatKey: 'ab12cd34-0000-4000-8000-000000000001',
			...(o.senzaModelSel
				? {}
				: { modelSel: o.modelSel ?? { channel: 'subscription', model: 'opus' } }),
			...(o.sessioni ? { sessioni: o.sessioni } : {}),
			...(o.sessionId ? { sessionId: o.sessionId } : {}),
			...(o.messaggi ? { initialMessages: o.messaggi } : {}),
			...(o.senzaCartella ? {} : { projectDir: '/progetti/officina' }),
			titolo: () => 'Pagina dell’officina',
			progetto: () => 'Ciclofficina Rossi',
			scriviFile:
				o.scriviFile ??
				(async (cartella, nome, contenuto) => {
					scritti.push({ cartella, nome, contenuto });
					return `.reasonance/chat/${nome}.md`;
				}),
			onSessione: (chiave, s) => (sessioniSalvate[chiave] = s),
			onModelSel: (s) => modelliSalvati.push(s),
			onNuovaChat: () => nuoveChat++
		},
		o.agganci
	);
	stacca = turno.ascolta();
	return {
		turno,
		trasporto,
		scritti,
		sessioniSalvate,
		modelliSalvati,
		nuoveChat: () => nuoveChat
	};
}

/** Una chat con un turno di Claude già fatto (la sua sessione `claude-1`). */
async function conClaude(o: Parameters<typeof nuovo>[0] = {}) {
	const x = nuovo(o);
	await x.turno.invia('Fai una pagina per la ciclofficina');
	x.trasporto.manda(testo('claude-1', 'Ho creato index.html.'));
	x.trasporto.manda(fine('claude-1'));
	return x;
}

test('un’altra AI nella stessa chat: non apre una chat nuova, scrive il file, la testata passa a lei e la riga lo dice', async () => {
	const { turno, trasporto, scritti, nuoveChat } = await conClaude();
	expect(turno.ai.nome).toBe('Claude');
	turno.scegliModello('cli:codex:gpt-5.5');
	expect(turno.passaggio?.stato).toBe('prepara');
	await attesa();
	expect(nuoveChat()).toBe(0);
	// il file della chat è scritto, dentro la cartella del progetto, con tutta la chat fin qui
	expect(scritti).toHaveLength(1);
	expect(scritti[0]).toMatchObject({ cartella: '/progetti/officina' });
	expect(scritti[0]!.nome).toBe('pagina-dell-officina-ab12cd34');
	expect(scritti[0]!.contenuto).toContain('# Pagina dell’officina');
	expect(scritti[0]!.contenuto).toContain('Fai una pagina per la ciclofficina');
	expect(scritti[0]!.contenuto).toContain('Ho creato index.html.');
	// la testata passa a Codex, la riga c'è e dice che l'AI nuova può rileggere la chat intera
	expect(turno.passaggio).toMatchObject({ stato: 'fatto', file: true, ritorno: false });
	expect(turno.ai.nome).toBe('Codex');
	expect(turno.annunci.at(-1)?.testo).toBe(
		'Da qui risponde Codex, gpt-5.5. Riceve le parti principali della chat. Può rileggerla per intero.'
	);
	// la prima richiesta a Codex: la sua sessione parte nuova (mai l'id di Claude), e davanti alla richiesta c'è la chat fin qui
	await turno.invia('Aggiungi il prezzo');
	const a = trasporto.inviati.at(-1)!;
	expect(a).toMatchObject({ channel: 'cli', cli: 'codex' });
	expect(a.sessionId).toBeUndefined();
	expect(a.prompt).toContain('This is not a new request');
	expect(a.prompt).toContain('Fai una pagina per la ciclofficina');
	expect(a.prompt).toContain('[Historical reply by Claude (');
	expect(a.prompt).toContain('`.reasonance/chat/pagina-dell-officina-ab12cd34.md`');
	expect(a.prompt.trimEnd().endsWith('Aggiungi il prezzo')).toBe(true);
	// e l'AI di prima non resta accesa: il suo processo si ferma
	expect(trasporto.fermati).toEqual(['claude-1']);
});

test('la riga si salva sulla domanda: riaprendo la chat resta uguale, con «di nuovo» al ritorno', async () => {
	const { turno, trasporto } = await conClaude();
	turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	await turno.invia('Aggiungi il prezzo');
	const domanda = turno.messages.findLast((m) => m.role === 'user')!;
	expect(domanda.scelta).toBe('cli:codex:gpt-5.5');
	expect(domanda.passaggio).toMatchObject({ file: true });
	expect(domanda.passaggio?.ritorno).toBeUndefined();
	// la riga in fondo lascia il posto a quella della domanda
	expect(turno.passaggio).toBeNull();
	const i = turno.messages.indexOf(domanda);
	expect(turno.cambioDiModello(i)).toMatchObject({
		frase: 'Da qui risponde Codex · gpt-5.5',
		ai: { chi: 'Codex', modello: 'gpt-5.5', ritorno: false, file: true }
	});
	// i nomi sono salvati con la domanda: la riga resta identica anche se l'AI, riaperta la chat, non ha ancora detto i suoi modelli
	expect(domanda.passaggio).toMatchObject({ chi: 'Codex', modello: 'gpt-5.5' });
	const conUnaltroNome = JSON.parse(JSON.stringify(turno.messages)) as UiMessage[];
	conUnaltroNome[turno.messages.indexOf(domanda)]!.passaggio!.modello = 'GPT-5.5 Astra';
	const nominata = new Turno({
		adapter: trasporto,
		modelSel: { channel: 'cli', cli: 'codex', model: 'gpt-5.5' },
		initialMessages: conUnaltroNome
	});
	expect(nominata.cambioDiModello(turno.messages.indexOf(domanda))?.ai?.modello).toBe(
		'GPT-5.5 Astra'
	);
	// una chat riaperta con questi messaggi dice la stessa riga
	const salvati = JSON.parse(JSON.stringify(turno.messages)) as UiMessage[];
	const riaperta = new Turno({
		adapter: trasporto,
		modelSel: { channel: 'cli', cli: 'codex', model: 'gpt-5.5' },
		initialMessages: salvati
	});
	const j = riaperta.messages.findLastIndex((m) => m.role === 'user');
	expect(riaperta.cambioDiModello(j)?.frase).toBe('Da qui risponde Codex · gpt-5.5');
});

test('tornando a Claude riprende la sua sessione e riceve solo ciò che è successo intanto', async () => {
	const { turno, trasporto } = await conClaude();
	turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	await turno.invia('Aggiungi il prezzo');
	const codex = trasporto.inviati.at(-1)!;
	trasporto.manda(testo('codex-1', 'Ho aggiunto src/prezzi.js.'));
	trasporto.manda(fine('codex-1'));
	expect(codex.sessionId).toBeUndefined();
	// il ritorno a Claude: la riga dice «di nuovo», la sua sessione è la sua, e la nota ha solo ciò che è successo da quando l'ha visto
	turno.scegliModello('sub:opus');
	expect(turno.passaggio).toMatchObject({ ritorno: true });
	await attesa();
	await turno.invia('Controlla i prezzi');
	const claude = trasporto.inviati.at(-1)!;
	expect(claude).toMatchObject({ channel: 'subscription', sessionId: 'claude-1' });
	expect(claude.prompt).toContain('You have already worked on this chat');
	expect(claude.prompt).toContain('Aggiungi il prezzo');
	expect(claude.prompt).toContain('Ho aggiunto src/prezzi.js.');
	expect(claude.prompt).not.toContain('Fai una pagina per la ciclofficina');
	expect(turno.cambioDiModello(turno.messages.length - 1)?.ai).toMatchObject({
		ritorno: true,
		chi: 'Claude'
	});
	// e Codex si è fermato (la sua sessione resta sul disco)
	expect(trasporto.fermati).toEqual(['claude-1', 'codex-1']);
	// chi risponde da qui lo dice anche la voce nella storia: la stessa frase della riga
	expect(turno.cambioDiModello(turno.messages.length - 1)?.frase).toBe(
		'Da qui risponde di nuovo Claude · Opus'
	);
});

test('il riavvio: ogni AI riprende la sua sessione, e Codex non riceve mai l’id di Claude', async () => {
	const { turno, trasporto } = await conClaude();
	turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	await turno.invia('Aggiungi il prezzo');
	trasporto.manda(testo('codex-1', 'Fatto.'));
	trasporto.manda(fine('codex-1'));
	const salvati = JSON.parse(JSON.stringify(turno.messages)) as UiMessage[];
	// la chat si riapre (l'app è stata riavviata): le sue sessioni sono quelle che ha ricordato
	const x = nuovo({
		modelSel: { channel: 'cli', cli: 'codex', model: 'gpt-5.5' },
		messaggi: salvati,
		sessioni: {
			sub: { sessionId: 'claude-1', visto: 1 },
			'cli:codex': { sessionId: 'codex-1', visto: 3 }
		}
	});
	await x.turno.invia('Un’altra cosa');
	expect(x.trasporto.inviati.at(-1)).toMatchObject({
		channel: 'cli',
		cli: 'codex',
		sessionId: 'codex-1'
	});
	// una chat in cui Codex non ha mai lavorato: la sua sessione parte nuova, anche se Claude ne ha una
	const y = nuovo({
		messaggi: salvati.slice(0, 2),
		sessioni: { sub: { sessionId: 'claude-1', visto: 1 } }
	});
	y.turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	await y.turno.invia('Prova');
	expect(y.trasporto.inviati.at(-1)!.sessionId).toBeUndefined();
	expect(y.trasporto.inviati.at(-1)).toMatchObject({ channel: 'cli', cli: 'codex' });
});

test('le chat di prima: la sessione di sempre va all’AI del modello salvato, e non c’è niente da passare', async () => {
	const x = nuovo({
		sessionId: 'vecchia-sess',
		modelSel: { channel: 'subscription', model: 'sonnet' },
		messaggi: [
			{
				id: 'a',
				role: 'user',
				blocks: [{ kind: 'text', id: 'a1', role: 'user', sentences: ['ciao'], draft: '' }]
			},
			{
				id: 'b',
				role: 'assistant',
				blocks: [{ kind: 'text', id: 'b1', role: 'assistant', sentences: ['ecco'], draft: '' }]
			}
		]
	});
	await x.turno.invia('e adesso?');
	const a = x.trasporto.inviati.at(-1)!;
	expect(a).toMatchObject({
		channel: 'subscription',
		sessionId: 'vecchia-sess',
		prompt: 'e adesso?'
	});
	// la chat ricorda la sua sessione per AI
	expect(x.sessioniSalvate['sub']).toMatchObject({ sessionId: 'vecchia-sess' });
});

test('durante un turno la scelta vale dopo il turno: la riga lo dice subito, la testata cambia a turno finito', async () => {
	const { turno, trasporto, scritti } = nuovo();
	await turno.invia('Un lavoro lungo');
	turno.scegliModello('cli:codex:gpt-5.5');
	expect(turno.passaggio).toMatchObject({ stato: 'dopo-turno' });
	expect(turno.ai.nome).toBe('Claude');
	expect(scritti).toHaveLength(0);
	expect(turno.annunci.at(-1)?.testo).toBe(
		'Claude finisce la risposta in corso. Con la prossima richiesta Codex riceve la chat e risponde.'
	);
	// il menu mostra già la scelta
	expect(turno.sceltoNelMenu).toBe('cli:codex:gpt-5.5');
	trasporto.manda(testo('claude-1', 'Finito.'));
	trasporto.manda(fine('claude-1'));
	await attesa();
	expect(turno.passaggio).toMatchObject({ stato: 'fatto' });
	expect(turno.ai.nome).toBe('Codex');
	expect(scritti).toHaveLength(1);
});

test('il file non si scrive: la chat resta com’era (anche il modello), la riga dice perché, e «Riprova» ripassa', async () => {
	let riesce = false;
	const scritti: string[] = [];
	const { turno, modelliSalvati } = await conClaude({
		scriviFile: async (_c, nome) => {
			if (!riesce) throw new Error('Permission denied (os error 13)');
			scritti.push(nome);
			return 'x';
		}
	});
	turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	expect(turno.passaggio).toMatchObject({ stato: 'non-riuscito', motivo: 'file' });
	expect(turno.passaggio?.registro).toBeGreaterThan(0);
	expect(turno.ai.nome).toBe('Claude');
	expect(turno.sceltoNelMenu).toBe('sub:opus');
	expect(modelliSalvati.filter((s) => s.channel === 'cli')).toEqual([]);
	expect(turno.annunci.at(-1)?.testo).toBe(
		'Il passaggio a Codex non è riuscito. Non riesco a salvare la chat nella cartella del progetto. La chat resta con Claude.'
	);
	// «Riprova» rifà il passaggio, e questa volta riesce
	riesce = true;
	turno.riprovaIlPassaggio();
	expect(turno.passaggio?.stato).toBe('prepara');
	await attesa();
	expect(turno.passaggio?.stato).toBe('fatto');
	expect(turno.ai.nome).toBe('Codex');
	expect(scritti).toHaveLength(1);
});

test('l’AI nuova non parte: la richiesta torna nel campo, la chat resta con l’AI di prima con la sua sessione, e «Riprova» ripassa', async () => {
	const { turno, trasporto, sessioniSalvate, modelliSalvati } = await conClaude();
	turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	trasporto.rifiuta = (o) => o.cli === 'codex';
	await turno.invia('Aggiungi il prezzo');
	// la domanda non c'è più nella chat: è nel campo, da rimandare
	expect(turno.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
	expect(composerDraft.text).toBe('Aggiungi il prezzo');
	expect(turno.streaming).toBe(false);
	expect(turno.passaggio).toMatchObject({ stato: 'non-riuscito', motivo: 'parte' });
	expect(turno.ai.nome).toBe('Claude');
	expect(turno.annunci.at(-1)?.testo).toBe(
		'Il passaggio a Codex non è riuscito. Il programma si è chiuso appena aperto. La chat resta con Claude.'
	);
	// niente è stato salvato per Codex, e Claude ha ancora la sua sessione
	expect(sessioniSalvate['cli:codex']).toBeUndefined();
	expect(sessioniSalvate['sub']).toMatchObject({ sessionId: 'claude-1' });
	expect(modelliSalvati.filter((s) => s.channel === 'cli')).toEqual([]);
	// una richiesta a Claude, nel frattempo, riprende la sua sessione (il suo processo si era fermato, riparte con --resume)
	await turno.invia('Intanto, un’altra cosa');
	expect(trasporto.inviati.at(-1)).toMatchObject({
		channel: 'subscription',
		sessionId: 'claude-1'
	});
	expect(turno.passaggio).toBeNull();
});

test('senza la cartella di un progetto non c’è il file: la riga lo dice, e l’AI nuova riceve solo la scelta', async () => {
	const { turno, trasporto, scritti } = await conClaude({ senzaCartella: true });
	turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	expect(scritti).toHaveLength(0);
	expect(turno.passaggio).toMatchObject({ stato: 'fatto', file: false });
	expect(turno.annunci.at(-1)?.testo).toBe(
		'Da qui risponde Codex, gpt-5.5. Riceve le parti principali della chat fin qui.'
	);
	await turno.invia('Aggiungi il prezzo');
	const p = trasporto.inviati.at(-1)!.prompt;
	expect(p).toContain('Fai una pagina per la ciclofficina');
	expect(p).not.toContain('.reasonance');
	expect(turno.messages.findLast((m) => m.role === 'user')?.passaggio?.file).toBeUndefined();
});

test('il canale API: il testo c’è già come cronologia, la nota dice chi ha risposto e che cosa è stato fatto; la sessione riparte da lì', async () => {
	const { turno, trasporto, sessioniSalvate } = await conClaude();
	turno.scegliModello('api:openrouter:anthropic/claude-sonnet-4.5');
	await attesa();
	await turno.invia('Dimmi com’è andata');
	const a = trasporto.inviati.at(-1)!;
	expect(a).toMatchObject({ channel: 'api', provider: 'openrouter' });
	expect(a.sessionId).toBeUndefined();
	expect(a.history?.map((h) => h.role)).toEqual(['user', 'assistant']);
	expect(a.history?.[0]?.text).toBe('Fai una pagina per la ciclofficina');
	expect(a.prompt).toContain('already in the history above');
	expect(a.prompt).not.toContain('Fai una pagina per la ciclofficina');
	trasporto.manda(testo('openrouter-1', 'Bene.'));
	trasporto.manda(fine('openrouter-1'));
	// a Claude e di nuovo all'API: la sessione API ha perso ciò che è successo intanto, e riparte da zero con tutto il testo
	turno.scegliModello('sub:opus');
	await attesa();
	await turno.invia('Un ritocco');
	trasporto.manda(testo('claude-1', 'Fatto.'));
	trasporto.manda(fine('claude-1'));
	turno.scegliModello('api:openrouter:anthropic/claude-sonnet-4.5');
	await attesa();
	await turno.invia('Grazie');
	const b = trasporto.inviati.at(-1)!;
	expect(b.sessionId).toBeUndefined();
	expect(b.history!.length).toBeGreaterThanOrEqual(4);
	expect(sessioniSalvate['api:openrouter']).toMatchObject({ sessionId: 'openrouter-2' });
});

test('un altro account della stessa AI è un’altra sessione, come un’altra AI', async () => {
	const { turno, trasporto, nuoveChat } = await conClaude();
	turno.scegliModello('sub@p-2f9a1c00:opus');
	await attesa();
	expect(nuoveChat()).toBe(0);
	expect(turno.passaggio).toMatchObject({ stato: 'fatto' });
	await turno.invia('Con l’altro account');
	const a = trasporto.inviati.at(-1)!;
	expect(a).toMatchObject({ channel: 'subscription', profile: 'p-2f9a1c00' });
	expect(a.sessionId).toBeUndefined();
	expect(a.prompt).toContain('This is not a new request');
});

test('la stessa AI con un altro modello resta com’era: nessun passaggio, la stessa sessione, nessuna nota', async () => {
	const { turno, trasporto } = await conClaude();
	turno.scegliModello('sub:sonnet');
	expect(turno.passaggio).toBeNull();
	await turno.invia('Ancora');
	const a = trasporto.inviati.at(-1)!;
	expect(a).toMatchObject({ sessionId: 'claude-1', prompt: 'Ancora' });
});

test('scegliere un’altra AI e poi tornare a quella di prima senza mandare niente toglie la riga', async () => {
	const { turno } = await conClaude();
	turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	expect(turno.passaggio).not.toBeNull();
	turno.scegliModello('sub:opus');
	expect(turno.passaggio).toBeNull();
	expect(turno.ai.nome).toBe('Claude');
	// chi ascolta lo sente: la riga che esce non è muta (giudizio dell'app, 1)
	expect(turno.annunci.at(-1)?.testo).toBe('Da qui risponde Claude, Opus.');
});

test('la CLI ritirata e l’account tolto restano com’erano: si leggono, e per andare avanti si apre una chat nuova', async () => {
	const { turno, nuoveChat } = nuovo({
		modelSel: { channel: 'cli', cli: 'gemini' as never, model: 'default' },
		messaggi: [
			{
				id: 'a',
				role: 'user',
				blocks: [{ kind: 'text', id: 'a1', role: 'user', sentences: ['ciao'], draft: '' }]
			}
		]
	});
	turno.scegliModello('cli:codex:gpt-5.5');
	expect(nuoveChat()).toBe(1);
	expect(turno.passaggio).toBeNull();
});

test('la risposta che finisce prima che l’invio dia l’id: la stessa AI non riceve la chat da sé stessa al messaggio dopo', async () => {
	const { turno, trasporto } = nuovo();
	trasporto.rispondeSubito = 'Fatto.';
	await turno.invia('Uno');
	expect(turno.streaming).toBe(false);
	await turno.invia('Due');
	const secondo = trasporto.inviati.at(-1)!;
	expect(secondo).toMatchObject({ sessionId: 'claude-1', prompt: 'Due' });
});

// ---------- Correzioni dal giudizio dell'app (#345) ----------

test('tornando senza mandare niente il menu non dice «intanto»: l’AI di prima non ha perso niente; dopo che l’altra ha risposto, sì', async () => {
	const { turno, trasporto } = await conClaude();
	// Claude ha visto tutta la chat: nessuna novità
	expect(turno.aiConNovita).toEqual([]);
	turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	// Codex è scelto ma non ha ancora risposto: Claude non ha perso niente
	expect(turno.aiConNovita).toEqual([]);
	await turno.invia('Aggiungi il prezzo');
	trasporto.manda(testo('codex-1', 'Ho aggiunto src/prezzi.js.'));
	trasporto.manda(fine('codex-1'));
	// Codex ha risposto: Claude, tornando, riceverà ciò che è successo intanto; Codex ha visto tutto
	expect(turno.aiConNovita).toEqual(['sub']);
	expect(turno.aiUsate).toContain('sub');
	expect(turno.aiUsate).toContain('cli:codex');
});

test('il modello in uso è dell’AI che l’ha detto: con un’altra AI il menu non glielo attribuisce, e tornando a quella di prima lo ritrova', async () => {
	const { turno, trasporto } = nuovo({ modelSel: { channel: 'subscription', model: 'default' } });
	await turno.invia('Fai una pagina per la ciclofficina');
	trasporto.manda({ type: 'model', id: 'm1', sessionId: 'claude-1', model: 'claude-opus-4-8' });
	trasporto.manda(testo('claude-1', 'Ho creato index.html.'));
	trasporto.manda(fine('claude-1'));
	const delloro = turno.modelloAutomatico;
	expect(delloro).not.toBe('');
	// un'altra AI, scelta con «Automatico»: il modello di Claude non è suo
	turno.scegliModello('cli:codex:default');
	await attesa();
	expect(turno.ai.nome).toBe('Codex');
	expect(turno.modelloAutomatico).not.toBe(delloro);
	// tornando a Claude senza mandare niente, il suo modello è di nuovo il suo
	turno.scegliModello('sub:default');
	expect(turno.ai.nome).toBe('Claude');
	expect(turno.modelloAutomatico).toBe(delloro);
});

test('il modello scelto per un’AI si ritrova tornando a quell’AI: Opus per Claude, Codex, e di nuovo Claude con Opus e non con Automatico', async () => {
	const { turno, trasporto } = await conClaude();
	turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	await turno.invia('Aggiungi il prezzo');
	trasporto.manda(testo('codex-1', 'Fatto.'));
	trasporto.manda(fine('codex-1'));
	// dal menu si sceglie Claude dalla sua riga: la prima voce è Automatico, ma la chat l'aveva con Opus
	turno.scegliModello('sub:default');
	expect(turno.passaggio).toMatchObject({ a: 'sub:opus', ritorno: true });
	await attesa();
	expect(turno.selectedModelId).toBe('sub:opus');
	// una voce precisa del menu resta quella: non si ritocca ciò che la persona ha scelto
	turno.scegliModello('sub:sonnet');
	await attesa();
	expect(turno.selectedModelId).toBe('sub:sonnet');
});

test('la riga resta com’era dopo la risposta e dopo un riavvio: il nome che diceva alla nascita, non quello che la CLI dice dopo', async () => {
	const { turno, trasporto } = await conClaude();
	turno.scegliModello('cli:codex:default');
	await attesa();
	await turno.invia('Aggiungi il prezzo');
	const domanda = turno.messages.findLast((x) => x.role === 'user')!;
	const alla = domanda.passaggio?.modello;
	expect(alla).toBe('Automatico');
	// Codex, avviato col suo «Automatico», dice il suo modello, in minuscolo come fa la CLI
	trasporto.manda({ type: 'model', id: 'm2', sessionId: 'codex-1', model: 'gpt-6.3-astra' });
	trasporto.manda(testo('codex-1', 'Ho aggiunto src/prezzi.js.'));
	trasporto.manda(fine('codex-1'));
	const i = turno.messages.indexOf(domanda);
	expect(turno.cambioDiModello(i)?.ai?.modello).toBe('Automatico');
	// dopo il riavvio: i messaggi salvati, con la risposta che porta «gpt-6.3-astra», dicono lo stesso
	const salvati = JSON.parse(JSON.stringify(turno.messages)) as UiMessage[];
	expect(salvati.find((x) => x.role === 'assistant' && x.modello === 'gpt-6.3-astra')).toBeTruthy();
	const riaperta = new Turno({
		adapter: trasporto,
		modelSel: { channel: 'cli', cli: 'codex', model: 'default' },
		initialMessages: salvati
	});
	expect(riaperta.cambioDiModello(i)?.ai?.modello).toBe('Automatico');
	expect(riaperta.cambioDiModello(i)?.frase).toBe('Da qui risponde Codex · Automatico');
});

test('il file della chat si dà con la chiave della chat: così, se il titolo cambia, si rinomina il vecchio e non ne resta uno doppio', async () => {
	const chiamate: string[][] = [];
	const { turno } = await conClaude({
		scriviFile: async (cartella, nome, _contenuto, chiave) => {
			chiamate.push([cartella, nome, chiave]);
			return `.reasonance/chat/${nome}.md`;
		}
	});
	turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	expect(chiamate).toHaveLength(1);
	expect(chiamate[0]).toEqual(['/progetti/officina', 'pagina-dell-officina-ab12cd34', 'ab12cd34']);
});

test('«a» davanti a un nome che comincia per vocale diventa «ad»: «Non ho potuto passare la chat ad Antigravity»', async () => {
	const { turno, trasporto } = await conClaude();
	turno.scegliModello('cli:antigravity:default');
	await attesa();
	trasporto.rifiuta = (o) => o.channel === 'cli' && o.cli === 'antigravity';
	await turno.invia('Aggiungi il prezzo');
	expect(turno.passaggio?.stato).toBe('non-riuscito');
	const detto = turno.annunci.at(-1)?.testo ?? '';
	expect(detto).toContain('ad Antigravity');
	expect(detto).not.toContain('a Antigravity');
	// le altre regole: solo davanti a una vocale, solo in italiano
	expect(conLaD('Il passaggio a Antigravity non è riuscito.', 'Antigravity')).toBe(
		'Il passaggio ad Antigravity non è riuscito.'
	);
	expect(conLaD('Passaggio a Codex.', 'Codex')).toBe('Passaggio a Codex.');
	// il segno al posto del nome (la riga lo mette in grassetto) segue lo stesso
	expect(conLaD('Passaggio a {chi}', 'Antigravity', '{chi}')).toBe('Passaggio ad {chi}');
});

test('il modello fra parentesi: «Lumo (Proton)» non ne fa due', () => {
	expect(nomeConModello('Claude', 'Opus 5.5')).toBe('Claude (Opus 5.5)');
	expect(nomeConModello('Lumo (Proton)', 'Apertus 1.5')).toBe('Lumo (Proton, Apertus 1.5)');
});

// ---------- Revisione del codice (#345, `revisione-codice.md`) ----------

const domandaDi = (id: string, testoDellaDomanda: string, scelta?: string): UiMessage => ({
	id,
	role: 'user',
	blocks: [{ kind: 'text', id: `${id}1`, role: 'user', sentences: [testoDellaDomanda], draft: '' }],
	...(scelta ? { scelta } : {})
});
const rispostaDi = (id: string, testoDellaRisposta: string, scelta?: string): UiMessage => ({
	id,
	role: 'assistant',
	blocks: [
		{ kind: 'text', id: `${id}1`, role: 'assistant', sentences: [testoDellaRisposta], draft: '' }
	],
	...(scelta ? { scelta } : {})
});

test('rev 2 · si lascia la chat mentre parte la richiesta del passaggio: la scelta si salva con la chat, e riaprendola la testata è quella della domanda', async () => {
	const x = await conClaude();
	x.turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	let via!: () => void;
	x.trasporto.attendiSend = new Promise<void>((r) => (via = r));
	const invio = x.turno.invia('Aggiungi il prezzo');
	await attesa();
	stacca!(); // la persona cambia chat: la richiesta sta ancora partendo
	via();
	await invio;
	expect(x.modelliSalvati.at(-1)).toMatchObject({ channel: 'cli', cli: 'codex' });
	// anche se il `modelSel` salvato fosse ancora quello di prima, riaprendo la chat vale la scelta dell'ultima domanda
	const salvati = JSON.parse(JSON.stringify(x.turno.messages)) as UiMessage[];
	const riaperta = new Turno({
		adapter: x.trasporto,
		modelSel: { channel: 'subscription', model: 'opus' },
		initialMessages: salvati
	});
	expect(riaperta.selectedModelId).toBe('cli:codex:gpt-5.5');
	expect(riaperta.ai.nome).toBe('Codex');
});

test('rev 2 · si lascia la chat prima che la richiesta parta: la scelta si salva lo stesso', async () => {
	const x = await conClaude();
	x.turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	let via!: () => void;
	cartelle.attesa = new Promise<void>((r) => (via = r));
	const invio = x.turno.invia('Aggiungi il prezzo');
	await attesa();
	stacca!();
	via();
	await invio;
	// la CLI non è partita (nessuno ascolta più), ma la domanda dice Codex: la chat lo ricorda
	expect(x.trasporto.inviati.filter((o) => o.channel === 'cli')).toHaveLength(0);
	expect(x.modelliSalvati.at(-1)).toMatchObject({ channel: 'cli', cli: 'codex' });
});

test('rev 3 · passando a un’AI del canale API la carta «Resta poco» di Claude esce', async () => {
	const x = nuovo();
	await x.turno.invia('ciao');
	x.trasporto.manda({
		type: 'rate_limits',
		id: 'l1',
		sessionId: 'claude-1',
		complete: false,
		windows: [
			{
				kind: 'five_hour',
				usedPercent: 82,
				resetsAt: Math.round((Date.now() + 3 * 3600_000) / 1000),
				status: 'allowed_warning'
			}
		]
	});
	x.trasporto.manda(testo('claude-1', 'Fatto.'));
	x.trasporto.manda(fine('claude-1'));
	expect(x.turno.avvisoQuotaAttivo?.nome).toBe('Claude');
	x.turno.scegliModello('api:openrouter:anthropic/claude-sonnet-4.5');
	await attesa();
	expect(x.turno.ai.nome).not.toBe('Claude');
	expect(x.turno.avvisoQuotaAttivo).toBeUndefined();
});

test('rev 4 · una chat antichissima (niente modello né scelta) riprende con Claude e la sua sessione, anche se l’ultima AI scelta è un’altra', async () => {
	preferences.setUltimaAi('cli:codex:gpt-5.5');
	const x = nuovo({
		senzaModelSel: true,
		sessionId: 'claude-vecchia',
		messaggi: [domandaDi('a', 'ciao'), rispostaDi('b', 'ecco')]
	});
	expect(x.turno.selectedModelId).toBe('sub:default');
	expect(x.turno.ai.nome).toBe('Claude');
	await x.turno.invia('e adesso?');
	const a = x.trasporto.inviati.at(-1)!;
	// come prima del #345: la ripresa di sempre, senza un'AI scelta e senza nota di passaggio
	expect(a.cli).toBeUndefined();
	expect(a).toMatchObject({ sessionId: 'claude-vecchia', prompt: 'e adesso?' });
	expect(x.turno.messages.findLast((m) => m.role === 'user')?.passaggio).toBeUndefined();
});

test('rev 5 · si lascia la chat a metà risposta e si torna: la stessa AI non riceve una nota di passaggio, e il menu non dice «intanto»', async () => {
	const x = await conClaude();
	await x.turno.invia('Un altro lavoro');
	x.trasporto.manda({
		type: 'text',
		id: 'p1',
		sessionId: 'claude-1',
		role: 'assistant',
		blockId: 'bp',
		text: 'Sto lavorando',
		done: false
	});
	stacca!(); // si cambia chat: la risposta a metà si salva, con il segno «lasciata»
	expect(x.turno.aiConNovita).toEqual([]);
	const salvati = JSON.parse(JSON.stringify(x.turno.messages)) as UiMessage[];
	const riaperta = new Turno({
		adapter: x.trasporto,
		chatKey: 'ab12cd34-0000-4000-8000-000000000001',
		modelSel: { channel: 'subscription', model: 'opus' },
		sessioni: x.sessioniSalvate,
		initialMessages: salvati,
		projectDir: '/progetti/officina'
	});
	expect(riaperta.aiConNovita).toEqual([]);
	await riaperta.invia('Continua');
	const b = x.trasporto.inviati.at(-1)!;
	expect(b).toMatchObject({ sessionId: 'claude-1', prompt: 'Continua' });
});

test('rev 6 · due richieste mentre il passaggio prepara la chat (doppio clic, dettatura e Invio) fanno un turno solo; se la seconda dice altro, torna nel campo', async () => {
	let sciogli!: () => void;
	const gate = new Promise<void>((r) => (sciogli = r));
	const x = await conClaude({
		scriviFile: async (_c, nome) => {
			await gate;
			return `.reasonance/chat/${nome}.md`;
		}
	});
	x.turno.scegliModello('cli:codex:gpt-5.5');
	expect(x.turno.passaggio?.stato).toBe('prepara');
	const prima = x.turno.invia('Aggiungi il prezzo');
	const stessa = x.turno.invia('Aggiungi il prezzo');
	const altra = x.turno.invia('Anche il menu');
	sciogli();
	await Promise.all([prima, stessa, altra]);
	expect(x.trasporto.inviati.filter((o) => o.cli === 'codex')).toHaveLength(1);
	expect(x.turno.messages.filter((m) => m.role === 'user')).toHaveLength(2);
	expect(composerDraft.text).toBe('Anche il menu');
});

test('rev 7 · il passaggio non riuscito rimette nel campo anche i documenti allegati e le parti della pagina', async () => {
	const rimesse = vi.fn();
	const x = await conClaude({ agganci: { rimettiLeParti: rimesse } });
	x.turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	x.trasporto.rifiuta = (o) => o.cli === 'codex';
	const doc = {
		kind: 'text' as const,
		name: 'prezzi.txt',
		mediaType: 'text/plain',
		size: 12,
		text: 'pizza 8 euro'
	};
	await x.turno.invia('Metti i prezzi', [], [doc], {
		parti: { nomi: ['Il titolo'], contesto: 'h1.titolo' }
	});
	expect(x.turno.passaggio?.stato).toBe('non-riuscito');
	expect(composerDraft.text).toBe('Metti i prezzi');
	expect(composerDraft.documenti).toEqual([doc]);
	expect(rimesse).toHaveBeenCalledTimes(1);
});

test('rev 8 · la cartella del progetto non c’è più: il file della chat non si scrive e la richiesta dice la cartella sparita, non «Non riesco a salvare la chat»', async () => {
	// a) la cartella sparisce prima della scelta dell'AI: la riga non è «non riuscito», nessun file
	const x = await conClaude();
	cartelle.sparite.add('/progetti/officina');
	x.turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	expect(x.scritti).toHaveLength(0);
	expect(x.turno.passaggio?.stato).toBe('fatto');
	await x.turno.invia('Aggiungi il prezzo');
	const errore = x.turno.messages.at(-1)?.blocks.find((b) => b.kind === 'error');
	expect(errore?.kind === 'error' ? errore.code : undefined).toBe('folder_missing');
	expect(x.trasporto.inviati.filter((o) => o.cli === 'codex')).toHaveLength(0);
	cartelle.sparite.clear();

	// b) sparisce dopo la scelta (il file era già scritto): la richiesta lo vede prima di riscrivere il file
	const y = await conClaude({
		scriviFile: async (cartella, nome) => {
			if (cartelle.sparite.has(cartella)) throw new Error('Permission denied (os error 13)');
			return `.reasonance/chat/${nome}.md`;
		}
	});
	y.turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	expect(y.turno.passaggio?.stato).toBe('fatto');
	cartelle.sparite.add('/progetti/officina');
	await y.turno.invia('Aggiungi il prezzo');
	const errore2 = y.turno.messages.at(-1)?.blocks.find((b) => b.kind === 'error');
	expect(errore2?.kind === 'error' ? errore2.code : undefined).toBe('folder_missing');
	expect(y.turno.passaggio?.stato).not.toBe('non-riuscito');
});

test('settimo giro · scelte d’AI ripetute mentre il passaggio prepara la chat: un solo turno aperto per chat, il messaggio scritto prima aspetta e parte dopo', async () => {
	let sciogli!: () => void;
	const gate = new Promise<void>((r) => (sciogli = r));
	const x = await conClaude({
		scriviFile: async (_c, nome) => {
			await gate;
			return `.reasonance/chat/${nome}.md`;
		}
	});
	const prima = x.trasporto.inviati.length;
	// la persona sceglie Codex e scrive; poi sceglie di nuovo Claude (il passaggio non c'è più) e scrive: questa apre il turno subito
	x.turno.scegliModello('cli:codex:gpt-5.5');
	expect(x.turno.passaggio?.stato).toBe('prepara');
	const primaRichiesta = x.turno.invia('Prima richiesta');
	x.turno.scegliModello('sub:opus');
	expect(x.turno.passaggio).toBeNull();
	await x.turno.invia('Seconda richiesta');
	expect(x.trasporto.inviati.slice(prima).map((o) => o.prompt)).toEqual(['Seconda richiesta']);
	// il file si scrive e la prima richiesta si risveglia: la chat è occupata, e lei aspetta
	sciogli();
	await primaRichiesta;
	await attesa();
	expect(
		x.trasporto.inviati.slice(prima).map((o) => o.prompt),
		'nessun secondo turno aperto'
	).toEqual(['Seconda richiesta']);
	expect(x.turno.messaggiInAttesa.map((a) => a.testo)).toEqual(['Prima richiesta']);
	// il turno finisce, e la richiesta che aspettava parte come turno suo
	x.trasporto.manda(fine('claude-1'));
	await attesa();
	await attesa();
	expect(x.trasporto.inviati.slice(prima).map((o) => o.prompt)).toEqual([
		'Seconda richiesta',
		'Prima richiesta'
	]);
	expect(x.turno.messaggiInAttesa).toHaveLength(0);
});
