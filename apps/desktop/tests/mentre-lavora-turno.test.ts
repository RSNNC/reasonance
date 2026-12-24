import { test, expect, afterEach, vi } from 'vitest';
import type {
	Adapter,
	AgentEvent,
	AgentEventListener,
	MidTurnMessage,
	MidTurnMode,
	MidTurnOutcome,
	SendOptions
} from '@reasonance/transport-contract';
import { Turno } from '../src/lib/chat/turno.svelte';
import { composerDraft } from '../src/lib/chat/composerDraft.svelte';
import { flattenHistory } from '../src/lib/chat/resumeHistory';
import { fileDellaChat } from '../src/lib/chat/fileChat';
import { notaDelPassaggio } from '../src/lib/chat/passaggio';
import { preferences } from '../src/lib/preferences.svelte';
import type { PresoUiBlock, UiMessage } from '../src/lib/chat/types';

// #396, scrivere mentre l'AI lavora: la logica del turno. Un trasporto finto che sa quello che sanno le CLI provate dal vivo il 24/12/2026: Claude Code
// tiene i messaggi in fila e dice quando li legge (`message` `queued`, `started`, `cancelled`), Codex li fa entrare subito (`turn/steer`), le altre CLI ne
// prendono uno per volta. Ogni prova dice a quale decisione del disegno risponde (`parole-definitive`, le voci tra parentesi).

class Trasporto implements Adapter {
	modo: MidTurnMode = 'next-step';
	inviati: SendOptions[] = [];
	steers: MidTurnMessage[] = [];
	ritirati: string[] = [];
	interruzioni: Array<{ dropQueued?: boolean | undefined }> = [];
	/** Che cosa risponde `steer`. */
	esito: MidTurnOutcome = 'queued';
	/** Se `withdraw` toglie il messaggio dalla fila (no = la CLI lo aveva già preso). */
	togliDallaFila = true;
	#ascolto: AgentEventListener | undefined;
	#sessioni = 0;
	async send(o: SendOptions): Promise<string> {
		this.inviati.push(o);
		return o.sessionId ?? `claude-${++this.#sessioni}`;
	}
	async interrupt(_sid: string, o?: { dropQueued?: boolean }): Promise<void> {
		this.interruzioni.push({ dropQueued: o?.dropQueued });
	}
	async stop(): Promise<void> {}
	midTurn(): MidTurnMode {
		return this.modo;
	}
	async steer(m: MidTurnMessage): Promise<MidTurnOutcome> {
		this.steers.push(m);
		return this.esito;
	}
	async withdraw(_sid: string, id: string): Promise<boolean> {
		this.ritirati.push(id);
		return this.togliDallaFila;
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
const SID = 'claude-1';
const ev = <T extends AgentEvent['type']>(type: T, resto: Record<string, unknown>) =>
	({ type, id: `e${++n}`, sessionId: SID, ...resto }) as unknown as AgentEvent;
const testo = (t: string) =>
	ev('text', { role: 'assistant', blockId: `b${n}`, text: t, done: true });
const passo = (file: string) => [
	ev('tool_use', {
		toolUseId: `t${n}`,
		toolName: 'Write',
		input: { file_path: file, content: 'x' }
	}),
	ev('tool_result', { toolUseId: `t${n}`, output: 'ok', isError: false })
];
const fine = (status: 'ok' | 'error' | 'cancelled' = 'ok') => ev('done', { status });
const preso = (messageId: string) => ev('message', { messageId, state: 'started' });
const attesa = () => new Promise((r) => setTimeout(r, 0));

let stacca: (() => void) | undefined;
afterEach(() => {
	stacca?.();
	stacca = undefined;
	composerDraft.set('');
	preferences.setUltimaAi('');
	vi.useRealTimers();
});

function nuovo(
	modo: MidTurnMode = 'next-step',
	agganci: ConstructorParameters<typeof Turno>[1] = {}
) {
	const trasporto = new Trasporto();
	trasporto.modo = modo;
	trasporto.esito = modo === 'immediate' ? 'taken' : 'queued';
	const turno = new Turno(
		{
			adapter: trasporto,
			chatKey: 'ab12cd34-0000-4000-8000-000000000001',
			modelSel: { channel: 'subscription', model: 'opus' },
			projectDir: '/progetti/officina'
		},
		agganci
	);
	stacca = turno.ascolta();
	return { turno, trasporto };
}

/** Un turno che lavora: la domanda è partita, l'AI ha fatto un passo. */
async function allavoro(
	modo: MidTurnMode = 'next-step',
	agganci?: ConstructorParameters<typeof Turno>[1]
) {
	const x = nuovo(modo, agganci);
	await x.turno.invia('Fai una pagina per la ciclofficina');
	// `system/init` è arrivato: la CLI ha detto che cosa sa fare con la sua fila (o che non lo sa)
	x.trasporto.manda(ev('model', { model: 'claude-haiku-5' }));
	for (const e of passo('/progetti/officina/index.html')) x.trasporto.manda(e);
	return x;
}
const idDi = (x: ReturnType<typeof nuovo>, k = 0) => x.turno.messaggiInAttesa[k]!.id;
const blocchiPresi = (turno: Turno): PresoUiBlock[] =>
	turno.messages.flatMap((m) => m.blocks.filter((b): b is PresoUiBlock => b.kind === 'preso'));
const annunci = (turno: Turno) => turno.annunci.map((a) => a.testo);

// ── Claude Code: il messaggio aspetta nel turno, e l'AI lo legge appena finisce il passo ──

test('mentre Claude lavora il messaggio non apre un turno: va alla CLI col suo id e aspetta, in attesa (voci 1, 11)', async () => {
	const { turno, trasporto } = await allavoro();
	expect(turno.streaming).toBe(true);
	await turno.invia('Già che ci sei, metti anche il numero di telefono in alto.');
	// un solo turno: nessun secondo `send`, il messaggio è nella fila della CLI
	expect(trasporto.inviati).toHaveLength(1);
	expect(trasporto.steers).toHaveLength(1);
	expect(trasporto.steers[0]).toMatchObject({
		sessionId: SID,
		prompt: 'Già che ci sei, metti anche il numero di telefono in alto.'
	});
	expect(trasporto.steers[0]!.messageId).toMatch(/^[0-9a-f-]{36}$/);
	// in attesa, dentro il turno in corso (la chat lo mette sotto la sua domanda); non è ancora nella storia
	expect(turno.messaggiInAttesa).toHaveLength(1);
	expect(turno.messaggiInAttesa[0]).toMatchObject({ chi: 'cli', stato: 'attesa' });
	expect(turno.messaggiInAttesa[0]!.turno).toBe(turno.messages[0]!.id);
	expect(turno.messages.filter((m) => m.role === 'user')).toHaveLength(1);
	expect(annunci(turno)).toContain('In attesa. Claude lo legge appena finisce il passo in corso.');
});

test('l’AI lo legge: sale nella risposta nel punto in cui è entrato, dopo ciò che aveva fatto e prima di ciò che fa dopo (voce 12)', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Già che ci sei, metti anche il numero di telefono in alto.');
	trasporto.manda(preso(idDi({ turno, trasporto })));
	// la presa è un gesto: la riga sfuma, poi il messaggio sale (il blocco c'è già, nascosto); intanto non è più «in attesa» per nessun altro conto
	expect(turno.messaggiInAttesa.map((a) => a.stato)).toEqual(['presa']);
	expect(turno.presiInAttesaDiSalire).toHaveLength(1);
	await attesa();
	expect(turno.messaggiInAttesa).toHaveLength(0);
	expect(turno.presiInAttesaDiSalire).toHaveLength(0);
	// l'AI continua col messaggio in mano
	for (const e of passo('/progetti/officina/index.html')) trasporto.manda(e);
	trasporto.manda(testo('Fatto: il numero è in alto.'));
	trasporto.manda(fine());
	const risposta = turno.messages.at(-1)!;
	const tipi = risposta.blocks.map((b) => b.kind);
	// passo, messaggio preso, passo, testo
	expect(tipi).toEqual(['tool_use', 'tool_result', 'preso', 'tool_use', 'tool_result', 'text']);
	expect(blocchiPresi(turno)[0]).toMatchObject({
		testo: 'Già che ci sei, metti anche il numero di telefono in alto.'
	});
	// una sola risposta, un solo esito: il messaggio non ha aperto un turno
	expect(turno.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
	await attesa();
	expect(annunci(turno)).toContain('Claude ha letto il tuo messaggio.');
});

test('più messaggi in attesa: in ordine, ognuno col suo stato; letti insieme si dicono con un annuncio solo (voci 11, 12)', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Primo.');
	await turno.invia('Secondo.');
	await turno.invia('Terzo.');
	expect(turno.messaggiInAttesa.map((a) => a.testo)).toEqual(['Primo.', 'Secondo.', 'Terzo.']);
	expect(trasporto.steers.map((s) => s.prompt)).toEqual(['Primo.', 'Secondo.', 'Terzo.']);
	expect(annunci(turno)).toContain(
		'In attesa. Claude lo legge appena finisce il passo in corso. I messaggi in attesa sono 3.'
	);
	// l'AI li prende tutti allo stesso passo
	for (const a of [...turno.messaggiInAttesa]) trasporto.manda(preso(a.id));
	await attesa();
	expect(blocchiPresi(turno).map((b) => b.testo)).toEqual(['Primo.', 'Secondo.', 'Terzo.']);
	expect(annunci(turno).filter((a) => /ha letto/.test(a))).toEqual([
		'Claude ha letto i tuoi 3 messaggi.'
	]);
});

test('gli allegati e le parti indicate vanno con il messaggio, e restano con lui nella storia', async () => {
	const { turno, trasporto } = await allavoro();
	const immagine = { mediaType: 'image/png', data: 'AAAA' };
	await turno.invia('Metti il numero accanto al titolo, come in questa foto.', [immagine], [], {
		parti: { nomi: ['il titolo'], contesto: '[Parte: h1]\n', immagini: [] }
	});
	expect(trasporto.steers[0]).toMatchObject({
		prompt: '[Parte: h1]\nMetti il numero accanto al titolo, come in questa foto.',
		images: [immagine]
	});
	trasporto.manda(preso(idDi({ turno, trasporto })));
	const blocchi = turno.messages.at(-1)!.blocks;
	expect(blocchi.map((b) => b.kind)).toEqual(['tool_use', 'tool_result', 'preso', 'image']);
	expect(blocchiPresi(turno)[0]!.parti).toEqual(['il titolo']);
});

// ── «Ritira» ──

test('«Ritira»: torna nel campo prima di ciò che c’è già, con gli allegati; la CLI lo toglie dalla fila (voci 7, 14)', async () => {
	const { turno, trasporto } = await allavoro();
	const immagine = { mediaType: 'image/png', data: 'AAAA' };
	await turno.invia('Già che ci sei, metti il numero.', [immagine], []);
	const id = idDi({ turno, trasporto });
	turno.ritira(id);
	await attesa();
	expect(trasporto.ritirati).toEqual([id]);
	expect(turno.messaggiInAttesa).toHaveLength(0);
	expect(composerDraft.text).toBe('Già che ci sei, metti il numero.');
	expect(composerDraft.images).toEqual([immagine]);
	expect(composerDraft.prima, 'prima di ciò che c’è già nel campo').toBe(true);
	expect(composerDraft.avviso, 'Ritira non ha un avviso sotto il campo').toBe('');
	expect(annunci(turno)).toContain('Messaggio ritirato. È di nuovo nel campo.');
	// non è nella storia: l'AI non l'ha letto
	expect(blocchiPresi(turno)).toHaveLength(0);
});

test('«Ritira» arrivato un attimo dopo che la CLI l’aveva letto: non si ritira, resta nella chat come letto, NON torna nel campo, e una frase sotto il campo lo dice (#396, giudizio dell’app 5)', async () => {
	const { turno, trasporto } = await allavoro();
	trasporto.togliDallaFila = false;
	await turno.invia('Troppo tardi.');
	turno.ritira(idDi({ turno, trasporto }));
	await attesa();
	await attesa();
	expect(blocchiPresi(turno).map((b) => b.testo)).toEqual(['Troppo tardi.']);
	// il testo non torna nel campo (chi ha ritirato lo manderebbe due volte), e il campo dice perché
	expect(composerDraft.text).toBe('');
	expect(composerDraft.avviso).toBe('Claude ha già letto il tuo messaggio.');
	expect(composerDraft.soloAvviso).toBe(true);
	// una sola frase al lettore di schermo: la sua, non «Messaggio ritirato» né «ha letto il tuo messaggio»
	expect(annunci(turno)).toContain('Claude ha già letto il tuo messaggio. Resta nella chat.');
	expect(annunci(turno)).not.toContain('Messaggio ritirato. È di nuovo nel campo.');
	expect(annunci(turno)).not.toContain('Claude ha letto il tuo messaggio.');
});

test('«Ritira» con la CLI che risponde: finché non risponde il messaggio sta lì coi comandi spenti, e se l’ha tolto il testo torna nel campo (#396)', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Lo ritiro.');
	const id = idDi({ turno, trasporto });
	turno.ritira(id);
	// la richiesta alla CLI è partita; il messaggio non è ancora tornato nel campo
	expect(turno.messaggiInAttesa.find((a) => a.id === id)?.stato).toBe('ritira');
	expect(composerDraft.text).toBe('');
	await attesa();
	expect(trasporto.ritirati).toEqual([id]);
	expect(turno.messaggiInAttesa).toHaveLength(0);
	expect(composerDraft.text).toBe('Lo ritiro.');
	expect(annunci(turno)).toContain('Messaggio ritirato. È di nuovo nel campo.');
});

// ── «Ferma e manda ora»: il passaggio (#396, giudizio dell'app 1) ──

test('«Ferma e manda ora»: dal turno fermato a quello nuovo il campo resta «al lavoro» (inPassaggio), e ciò che si scrive intanto aspetta il turno nuovo, nascosto', async () => {
	let sfumati: (() => void) | undefined;
	const { turno, trasporto } = await allavoro('next-step', {
		dopoIlPassaggio: () => new Promise<void>((ok) => (sfumati = ok))
	});
	await turno.invia('Cambia piano.');
	await turno.invia('E poi questo.');
	const primo = idDi({ turno, trasporto }, 0);
	expect(turno.inPassaggio).toBe(false);
	await turno.mandaOra(primo);
	// dal gesto: il campo non dice mai che nessuno lavora
	expect(turno.inPassaggio).toBe(true);
	trasporto.manda(fine('cancelled'));
	expect(turno.streaming, 'il turno fermato è chiuso').toBe(false);
	expect(turno.inPassaggio, 'ma il campo è ancora al lavoro').toBe(true);
	// ciò che si scrive adesso non apre un turno: aspetta quello nuovo, e finché non c'è non si vede (non starebbe sopra l'esito)
	await turno.invia('Un terzo, nel passaggio.');
	expect(trasporto.inviati.filter((i) => i.prompt === 'Un terzo, nel passaggio.')).toHaveLength(0);
	const terzo = turno.messaggiInAttesa.find((a) => a.testo === 'Un terzo, nel passaggio.');
	expect(terzo).toMatchObject({ nascosto: true });
	expect(terzo?.dopoFerma, 'non parte come turno suo').toBeUndefined();
	sfumati?.();
	await attesa();
	await attesa();
	// il turno nuovo è cominciato: il passaggio è finito, chi aspettava sta sotto di lui e si vede
	expect(turno.streaming).toBe(true);
	expect(turno.inPassaggio).toBe(false);
	expect(turno.passaggioDomanda).toBe(turno.messages.at(-1)!.id);
	expect(turno.messaggiInAttesa.every((a) => !a.nascosto)).toBe(true);
	expect(turno.messaggiInAttesa.every((a) => a.turno === turno.messages.at(-1)!.id)).toBe(true);
	expect(turno.messaggiInAttesa.map((a) => a.testo).sort()).toEqual([
		'E poi questo.',
		'Un terzo, nel passaggio.'
	]);
});

test('«Ferma e manda ora»: il turno nuovo non aspetta l’esito di quello fermato, solo che il passo e il messaggio abbiano sfumato (dopoIlPassaggio)', async () => {
	let sfumati: (() => void) | undefined;
	const dopoIlPassaggio = vi.fn(() => new Promise<void>((ok) => (sfumati = ok)));
	const dopoLEsito = vi.fn(() => Promise.resolve());
	const { turno, trasporto } = await allavoro('next-step', { dopoIlPassaggio, dopoLEsito });
	await turno.invia('Cambia piano.');
	await turno.mandaOra(idDi({ turno, trasporto }));
	trasporto.manda(fine('cancelled'));
	await attesa();
	// il messaggio e il passo stanno sfumando: il turno nuovo non è ancora cominciato, e il campo è ancora al lavoro
	expect(dopoIlPassaggio).toHaveBeenCalledTimes(1);
	expect(dopoLEsito, 'non aspetta l’esito').not.toHaveBeenCalled();
	expect(turno.streaming).toBe(false);
	expect(turno.inPassaggio).toBe(true);
	expect(trasporto.inviati).toHaveLength(1);
	sfumati?.();
	await attesa();
	await attesa();
	expect(trasporto.inviati.at(-1)?.prompt).toBe('Cambia piano.');
	expect(turno.streaming).toBe(true);
	expect(turno.inPassaggio).toBe(false);
});

test('«Ferma e manda ora»: l’esito di quel turno è segnato, perché l’annuncio sia uno solo («Fermato dopo N secondi. Il tuo messaggio parte ora.»)', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Cambia piano.');
	await turno.mandaOra(idDi({ turno, trasporto }));
	trasporto.manda(fine('cancelled'));
	await attesa();
	const fermata = turno.messages.find((m) => m.role === 'assistant')!;
	expect(turno.fermatoPerMandaOra(fermata.id)).toBe(true);
	expect(turno.fermatoPerMandaOra(undefined)).toBe(false);
});

// ── Il limite d'uso con un messaggio in fila (#396, giudizio dell'app 3) ──

test('il turno finisce con l’errore (il limite d’uso) e Claude ha un messaggio in fila: torna nel campo senza prendere il fuoco, e il turno che la CLI comincia da sola con lui non si mostra (una scheda sola)', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Già che ci sei, metti il numero.');
	// il limite: la CLI chiude il turno con un errore
	trasporto.manda(ev('error', { message: 'Claude AI usage limit reached|1', fatal: true }));
	trasporto.manda(fine('error'));
	expect(turno.streaming).toBe(false);
	expect(turno.messaggiInAttesa).toHaveLength(0);
	expect(composerDraft.text).toBe('Già che ci sei, metti il numero.');
	expect(composerDraft.avviso).toBe(
		'Un errore ha fermato Claude. Il messaggio in attesa è tornato nel campo.'
	);
	// il fuoco resta alla scheda dell'errore: il campo non lo prende
	expect(composerDraft.senzaFuoco).toBe(true);
	expect(trasporto.interruzioni).toEqual([{ dropQueued: true }]);
	// la CLI aveva già cominciato da sola il turno di quel messaggio: la nostra interruzione lo chiude con un altro errore, che non è di nessuno
	const schede = () =>
		turno.messages.flatMap((m) => m.blocks.filter((b) => b.kind === 'error')).length;
	const prima = schede();
	trasporto.manda(ev('error', { message: 'Interrupted by user', fatal: true }));
	trasporto.manda(fine('error'));
	expect(schede(), 'nessuna seconda scheda d’errore').toBe(prima);
	// e il nome della persona non sente «Messaggio ritirato»
	expect(annunci(turno)).not.toContain('Messaggio ritirato. È di nuovo nel campo.');
});

// ── «Ferma» ──

test('«Ferma» con messaggi in attesa: ferma anche la fila, niente parte da solo, tornano nel campo in ordine con l’avviso (voci 9, 17)', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Primo.');
	await turno.invia('Secondo.');
	await turno.ferma();
	expect(trasporto.interruzioni).toEqual([{ dropQueued: true }]);
	trasporto.manda(fine('cancelled'));
	expect(turno.streaming).toBe(false);
	expect(turno.messaggiInAttesa).toHaveLength(0);
	expect(trasporto.inviati, 'nessun messaggio è partito da solo').toHaveLength(1);
	expect(composerDraft.text).toBe('Primo.\n\nSecondo.');
	expect(composerDraft.avviso).toBe(
		'Hai fermato Claude. I 2 messaggi in attesa sono tornati nel campo.'
	);
	expect(annunci(turno)).toContain('I 2 messaggi in attesa sono tornati nel campo.');
	expect(turno.messages.at(-1)).toMatchObject({ role: 'assistant', fermata: true });
});

test('«Ferma» senza messaggi in attesa non chiede di svuotare la fila (non si usa ciò che non serve)', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.ferma();
	expect(trasporto.interruzioni).toEqual([{ dropQueued: false }]);
});

test('un errore ferma il turno: i messaggi in attesa tornano nel campo con la frase dell’errore (voce 10)', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Una cosa.');
	trasporto.manda(ev('error', { message: 'API Error: 529 overloaded' }));
	trasporto.manda(fine('error'));
	expect(composerDraft.text).toBe('Una cosa.');
	expect(composerDraft.avviso).toBe(
		'Un errore ha fermato Claude. Il messaggio in attesa è tornato nel campo.'
	);
	// la CLI non deve farlo partire da sola: la fila si svuota
	expect(trasporto.interruzioni).toEqual([{ dropQueued: true }]);
	expect(annunci(turno)).toContain(
		'Un errore ha fermato Claude. Il messaggio in attesa è tornato nel campo.'
	);
});

test('scritto dopo «Ferma», mentre il turno si chiude: non torna nel campo, parte appena il turno è chiuso', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.ferma();
	await turno.invia('Poi fai questo.');
	// la CLI non lo riceve a metà di un turno che si sta chiudendo
	expect(trasporto.steers).toHaveLength(0);
	expect(turno.messaggiInAttesa[0]).toMatchObject({ chi: 'chat', dopoFerma: true });
	trasporto.manda(fine('cancelled'));
	await attesa();
	expect(composerDraft.text).toBe('');
	expect(trasporto.inviati.at(-1)?.prompt).toBe('Poi fai questo.');
	expect(turno.streaming).toBe(true);
});

// ── L'AI finisce senza aver preso il messaggio ──

test('finisce senza altri passi: Claude Code comincia da sola il turno del messaggio, e la chat lo mostra come turno nuovo (voce 15)', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Poi anche questo.');
	const id = idDi({ turno, trasporto });
	trasporto.manda(testo('Fatto.'));
	trasporto.manda(fine());
	expect(turno.streaming).toBe(false);
	// il messaggio aspetta ancora: la CLI sta per cominciarlo
	expect(turno.messaggiInAttesa).toHaveLength(1);
	trasporto.manda(preso(id));
	await attesa();
	expect(turno.streaming).toBe(true);
	expect(turno.messaggiInAttesa).toHaveLength(0);
	expect(turno.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
	expect(trasporto.inviati, 'la chat non manda niente: lo ha già la CLI').toHaveLength(1);
	// ciò che la CLI dice dopo è la risposta del turno nuovo
	trasporto.manda(testo('Eccolo.'));
	trasporto.manda(fine());
	expect(turno.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
	expect(turno.messages[2]!.blocks[0]).toMatchObject({
		kind: 'text',
		role: 'user',
		sentences: ['Poi anche questo.']
	});
	expect(annunci(turno)).toContain('Il tuo messaggio in attesa parte ora.');
});

test('se la CLI non lo comincia entro il tempo, la chat lo ritira dalla fila e lo manda lei', async () => {
	vi.useFakeTimers();
	const { turno, trasporto } = await allavoro();
	await turno.invia('Poi anche questo.');
	const id = idDi({ turno, trasporto });
	trasporto.manda(fine());
	await vi.advanceTimersByTimeAsync(Turno.ATTESA_PARTENZA + 10);
	expect(trasporto.ritirati).toEqual([id]);
	expect(trasporto.inviati.at(-1)?.prompt).toBe('Poi anche questo.');
	expect(turno.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
});

test('se la CLI l’aveva già cominciato quando la chat lo ritira, non lo manda due volte', async () => {
	vi.useFakeTimers();
	const { turno, trasporto } = await allavoro();
	await turno.invia('Poi anche questo.');
	trasporto.togliDallaFila = false;
	trasporto.manda(fine());
	await vi.advanceTimersByTimeAsync(Turno.ATTESA_PARTENZA + 10);
	expect(trasporto.inviati).toHaveLength(1);
});

// ── «Ferma e manda ora» ──

test('«Ferma e manda ora» con Claude: il turno si chiude «Fermato», il messaggio scelto parte come turno nuovo, gli altri aspettano dentro il turno nuovo (voce 16)', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Cambia piano.');
	await turno.invia('E poi questo.');
	const primo = idDi({ turno, trasporto }, 0);
	await turno.mandaOra(primo);
	// ferma anche la fila: il messaggio scelto non parte da dov'è, ma come turno nuovo
	expect(trasporto.interruzioni).toEqual([{ dropQueued: true }]);
	expect(turno.messaggiInAttesa.find((a) => a.id === primo)?.stato).toBe('parte');
	trasporto.manda(fine('cancelled'));
	await attesa();
	expect(turno.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
	expect(turno.messages[1]).toMatchObject({ fermata: true });
	expect(trasporto.inviati.at(-1)?.prompt).toBe('Cambia piano.');
	// «Fermato dopo N secondi.» e poi che il messaggio parte: un annuncio solo
	expect(annunci(turno).some((a) => /^Fermato.*\. Il tuo messaggio parte ora\.$/.test(a))).toBe(
		true
	);
	// l'altro aspetta il turno nuovo: la CLI lo prende con un id nuovo (quello di prima è stato svuotato dalla fila)
	expect(turno.messaggiInAttesa.map((a) => a.testo)).toEqual(['E poi questo.']);
	expect(turno.messaggiInAttesa[0]!.turno).toBe(turno.messages[2]!.id);
	expect(trasporto.steers.at(-1)).toMatchObject({ prompt: 'E poi questo.' });
	expect(trasporto.steers.at(-1)!.messageId).not.toBe(trasporto.steers[1]!.messageId);
});

// ── Codex: entra subito ──

test('Codex: il messaggio entra subito nel lavoro; non c’è un’attesa da mostrare né da ritirare (voci 3, 13)', async () => {
	const { turno, trasporto } = await allavoro('immediate');
	await turno.invia('Cambia piano.');
	expect(trasporto.steers).toHaveLength(1);
	expect(turno.messaggiInAttesa).toHaveLength(0);
	expect(blocchiPresi(turno)).toMatchObject([{ testo: 'Cambia piano.', subito: true }]);
	expect(annunci(turno)).toContain(
		'Claude ha letto subito il tuo messaggio, senza interrompere il lavoro.'
	);
	expect(trasporto.inviati, 'nessun turno nuovo').toHaveLength(1);
});

test('Codex: il turno era appena finito (nessun turno a cui darlo): il messaggio è un turno nuovo', async () => {
	const { turno, trasporto } = await allavoro('immediate');
	trasporto.esito = 'no-turn';
	// il turno finisce proprio mentre la persona manda: `steer` risponde «nessun turno»
	const invio = turno.invia('Cambia piano.');
	trasporto.manda(fine());
	await invio;
	await attesa();
	expect(trasporto.inviati.at(-1)?.prompt).toBe('Cambia piano.');
	expect(turno.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
});

// ── Le altre CLI: un messaggio per volta ──

test('le CLI di un messaggio per volta: il messaggio aspetta nella chat e parte quando l’AI ha finito (voci 3, 15)', async () => {
	const { turno, trasporto } = await allavoro('after-turn');
	await turno.invia('Poi anche questo.');
	await turno.invia('E questo.');
	expect(trasporto.steers, 'niente alla CLI').toHaveLength(0);
	expect(turno.messaggiInAttesa.map((a) => ({ t: a.testo, chi: a.chi }))).toEqual([
		{ t: 'Poi anche questo.', chi: 'chat' },
		{ t: 'E questo.', chi: 'chat' }
	]);
	expect(annunci(turno)).toContain('In attesa. Parte quando Claude ha finito.');
	trasporto.manda(testo('Fatto.'));
	trasporto.manda(fine());
	await attesa();
	// il primo parte da solo come turno nuovo; il secondo aspetta quel turno
	expect(trasporto.inviati.at(-1)?.prompt).toBe('Poi anche questo.');
	expect(turno.messaggiInAttesa.map((a) => a.testo)).toEqual(['E questo.']);
	expect(turno.messaggiInAttesa[0]!.turno).toBe(turno.messages.at(-1)!.id);
	expect(annunci(turno)).toContain('Il primo dei 2 messaggi in attesa parte ora.');
	// finito anche il secondo turno, parte l'ultimo
	trasporto.manda(fine());
	await attesa();
	expect(trasporto.inviati.at(-1)?.prompt).toBe('E questo.');
});

test('le CLI di un messaggio per volta, «Ferma e manda ora»: il messaggio scelto parte subito a turno fermato, gli altri aspettano il turno nuovo', async () => {
	const { turno, trasporto } = await allavoro('after-turn');
	await turno.invia('Cambia piano.');
	await turno.invia('E poi questo.');
	await turno.mandaOra(idDi({ turno, trasporto }, 1)); // il secondo, non il primo
	// la CLI di un messaggio per volta si ferma da sola, senza svuotare nessuna fila (non ce n'è una)
	expect(trasporto.interruzioni).toEqual([{ dropQueued: false }]);
	trasporto.manda(fine('cancelled'));
	await attesa();
	expect(trasporto.inviati.at(-1)?.prompt).toBe('E poi questo.');
	expect(turno.messaggiInAttesa.map((a) => a.testo)).toEqual(['Cambia piano.']);
	expect(turno.messaggiInAttesa[0]!.turno).toBe(turno.messages.at(-1)!.id);
	expect(annunci(turno).some((a) => /^Fermato.*\. Il tuo messaggio parte ora\.$/.test(a))).toBe(
		true
	);
});

test('le CLI di un messaggio per volta: «Ferma» li rimette nel campo, niente parte da solo', async () => {
	const { turno, trasporto } = await allavoro('after-turn');
	await turno.invia('Uno.');
	await turno.invia('Due.');
	await turno.ferma();
	expect(trasporto.interruzioni).toEqual([{ dropQueued: false }]);
	trasporto.manda(fine('cancelled'));
	await attesa();
	expect(trasporto.inviati).toHaveLength(1);
	expect(composerDraft.text).toBe('Uno.\n\nDue.');
});

test('la chat tiene il messaggio finché il processo non c’è: appena il turno è partito lo dà alla CLI che lo sa prendere', async () => {
	const trasporto = new Trasporto();
	let sblocca!: () => void;
	const partenza = new Promise<void>((r) => (sblocca = r));
	const send = trasporto.send.bind(trasporto);
	trasporto.send = async (o) => {
		await partenza; // l'invio sta partendo: la CLI non c'è ancora
		return send(o);
	};
	const turno = new Turno({
		adapter: trasporto,
		modelSel: { channel: 'subscription', model: 'opus' },
		projectDir: '/progetti/officina'
	});
	stacca = turno.ascolta();
	const primo = turno.invia('Fai una pagina.');
	await attesa();
	await turno.invia('Anzi, fanne due.');
	expect(trasporto.steers, 'la CLI non c’è ancora').toHaveLength(0);
	expect(turno.messaggiInAttesa[0]).toMatchObject({ chi: 'chat' });
	sblocca();
	await primo;
	await attesa();
	expect(trasporto.steers.map((s) => s.prompt)).toEqual(['Anzi, fanne due.']);
	expect(turno.messaggiInAttesa[0]).toMatchObject({ chi: 'cli' });
});

test('scritto prima che la CLI dica che cosa sa fare (`system/init`): nessuno passa avanti, e tutti vanno alla fila nell’ordine in cui sono stati scritti', async () => {
	const { turno, trasporto } = nuovo('after-turn');
	await turno.invia('Fai una pagina.');
	// il processo c'è, ma non ha ancora dichiarato la sua fila
	await turno.invia('Uno.');
	trasporto.modo = 'next-step';
	await turno.invia('Due.');
	expect(trasporto.steers, 'nessuno alla CLI finché non si sa').toHaveLength(0);
	expect(turno.messaggiInAttesa.map((a) => [a.testo, a.chi])).toEqual([
		['Uno.', 'chat'],
		['Due.', 'chat']
	]);
	// `system/init` dice il modello (e le sue capacità): da qui la fila è della CLI
	trasporto.manda(ev('model', { model: 'claude-haiku-5' }));
	await attesa();
	expect(trasporto.steers.map((s) => s.prompt)).toEqual(['Uno.', 'Due.']);
	expect(turno.messaggiInAttesa.map((a) => a.chi)).toEqual(['cli', 'cli']);
	// una CLI che non la dichiara: restano nella chat e partono alla fine
	const senza = nuovo('after-turn');
	await senza.turno.invia('Fai una pagina.');
	await senza.turno.invia('Uno.');
	senza.trasporto.manda(ev('model', { model: 'claude-haiku-5' }));
	await attesa();
	expect(senza.trasporto.steers).toHaveLength(0);
	expect(senza.turno.messaggiInAttesa[0]).toMatchObject({ chi: 'chat' });
});

// ── La storia, il file della chat e l'AI di dopo ──

test('il messaggio preso sta nella storia nel punto in cui è entrato: cronologia, file della chat e nota all’AI di dopo', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Metti il numero di telefono.');
	trasporto.manda(preso(idDi({ turno, trasporto })));
	trasporto.manda(testo('Fatto.'));
	trasporto.manda(fine());
	const messaggi: UiMessage[] = JSON.parse(JSON.stringify(turno.messages));
	// la cronologia di testo (canale API) alterna: la domanda e il messaggio dell'utente stanno insieme, poi la risposta
	expect(flattenHistory(messaggi)).toEqual([
		{ role: 'user', text: 'Fai una pagina per la ciclofficina\n\nMetti il numero di telefono.' },
		{ role: 'assistant', text: 'Fatto.' }
	]);
	// il file della chat: dopo la risposta, con le sue parole, sotto «Tu»
	const file = fileDellaChat(messaggi, {
		titolo: 'Officina',
		cartella: 'Ciclofficina',
		chi: () => 'Claude',
		cambio: () => null
	});
	expect(file.indexOf('Metti il numero di telefono.')).toBeGreaterThan(file.indexOf('Fatto.'));
	expect(file).toMatch(/## .*Tu\n\nMetti il numero di telefono\./);
	// l'AI che arriva dopo lo legge come un messaggio dell'utente, non come parole di Claude
	const nota = notaDelPassaggio(messaggi, {
		da: 0,
		per: 'Codex',
		chi: () => 'Claude',
		file: undefined
	});
	expect(nota).toContain(
		'[Historical user message, written while the reply above was in progress]\nMetti il numero di telefono.'
	);
	expect(nota).not.toContain('[Historical reply by Claude]\nMetti il numero');
});
