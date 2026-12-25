import { test, expect, afterEach, vi } from 'vitest';
import type {
	Adapter,
	AgentEvent,
	AgentEventListener,
	MidTurnMessage,
	MidTurnMode,
	MidTurnOutcome,
	SendOptions,
	WithdrawOutcome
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
	interruzioni: Array<{ dropQueued?: boolean | undefined; sendNow?: string | undefined }> = [];
	/** I messaggi che la CLI ha in fila e non ha ancora letto, nell'ordine (come la fila di Claude Code). */
	coda: string[] = [];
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
	async interrupt(_sid: string, o?: { dropQueued?: boolean; sendNow?: string }): Promise<void> {
		this.interruzioni.push({ dropQueued: o?.dropQueued, sendNow: o?.sendNow });
		// «Ferma» con `cancel_queued`: la CLI toglie dalla fila ciò che non ha letto, e lo dice
		if (o?.dropQueued)
			for (const id of this.coda.splice(0))
				this.manda(ev('message', { messageId: id, state: 'cancelled' }));
		// «Ferma e manda ora» con `send_now`: la CLI ferma il turno e comincia lei il messaggio, gli altri restano in fila
		if (o?.sendNow && this.coda.includes(o.sendNow)) {
			this.coda = this.coda.filter((x) => x !== o.sendNow);
			this.manda(fine('cancelled'));
			this.manda(ev('message', { messageId: o.sendNow, state: 'started' }));
		}
	}
	async stop(): Promise<void> {}
	/** La CLI ha dichiarato la sua fila (`system/init`): finché no, `midTurn` dice `after-turn` come l'adattatore vero. */
	fila = true;
	midTurn(): MidTurnMode {
		return this.fila ? this.modo : 'after-turn';
	}
	/** Se c'è, `steer` aspetta questa promessa prima di rispondere (la riga è in volo verso la CLI), e se `steerErrore` lo rifiuta (l'app-server non ha risposto). */
	steerAttende: Promise<void> | undefined;
	steerErrore: Error | undefined;
	async steer(m: MidTurnMessage): Promise<MidTurnOutcome> {
		this.steers.push(m);
		if (this.esito === 'queued') this.coda.push(m.messageId);
		if (this.steerAttende) await this.steerAttende;
		if (this.steerErrore) {
			this.coda = this.coda.filter((x) => x !== m.messageId);
			throw this.steerErrore;
		}
		return this.esito;
	}
	/** Se non è `undefined`, risponde sempre questo (il tempo scaduto, il processo chiuso). */
	esitoRitiro: WithdrawOutcome | undefined;
	/** La CLI non risponde al ritiro: la richiesta resta aperta finché non arriva un evento o il processo finisce. */
	ritiraSenzaEvento = false;
	/** La richiesta di ritiro non arriva alla CLI: il lato Rust la rifiuta. */
	withdrawRifiuta = false;
	async withdraw(_sid: string, id: string): Promise<WithdrawOutcome> {
		this.ritirati.push(id);
		if (this.withdrawRifiuta) throw new Error('rust_agent_non_accetta_input');
		if (this.ritiraSenzaEvento) return new Promise<WithdrawOutcome>(() => {});
		const esito = this.esitoRitiro ?? (this.togliDallaFila ? 'removed' : 'taken');
		// la CLI dice com'è andata, come negli eventi della sua fila
		if (esito === 'removed') {
			await Promise.resolve();
			this.coda = this.coda.filter((x) => x !== id);
			this.manda(ev('message', { messageId: id, state: 'cancelled' }));
		}
		return esito;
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
	agganci: ConstructorParameters<typeof Turno>[1] = {},
	extra: Partial<ConstructorParameters<typeof Turno>[0]> = {}
) {
	const trasporto = new Trasporto();
	trasporto.modo = modo;
	trasporto.esito = modo === 'immediate' ? 'taken' : 'queued';
	const turno = new Turno(
		{
			adapter: trasporto,
			chatKey: 'ab12cd34-0000-4000-8000-000000000001',
			modelSel: { channel: 'subscription', model: 'opus' },
			projectDir: '/progetti/officina',
			...extra
		},
		agganci
	);
	stacca = turno.ascolta();
	return { turno, trasporto };
}

/** Un turno che lavora: la domanda è partita, l'AI ha fatto un passo. */
async function allavoro(
	modo: MidTurnMode = 'next-step',
	agganci?: ConstructorParameters<typeof Turno>[1],
	extra?: Partial<ConstructorParameters<typeof Turno>[0]>
) {
	const x = nuovo(modo, agganci, extra);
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
	expect(turno.messaggiInAttesa.find((a) => a.id === id)?.stato).toBe('ritiro');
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
	// dal gesto: il campo non dice mai che nessuno lavora. La CLI ferma il turno e comincia lei il messaggio (send_now)
	expect(trasporto.interruzioni).toEqual([{ sendNow: primo }]);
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
	const dopoIlPassaggio = vi.fn((_dal?: number) => new Promise<void>((ok) => (sfumati = ok)));
	const dopoLEsito = vi.fn(() => Promise.resolve());
	const { turno, trasporto } = await allavoro('next-step', { dopoIlPassaggio, dopoLEsito });
	await turno.invia('Cambia piano.');
	const prima = performance.now();
	await turno.mandaOra(idDi({ turno, trasporto }));
	await attesa();
	const dopo = performance.now();
	// il messaggio e il passo stanno sfumando: il turno nuovo non è ancora cominciato, e il campo è ancora al lavoro
	expect(dopoIlPassaggio).toHaveBeenCalledTimes(1);
	// il turno nuovo aspetta solo ciò che manca ai due fade: gli si dice da quando stanno sfumando (dal clic, o dalla chiusura del turno fermato), non quando la CLI ha risposto
	const dal = dopoIlPassaggio.mock.calls[0]![0]!;
	expect(dal).toBeGreaterThanOrEqual(prima);
	expect(dal).toBeLessThanOrEqual(dopo);
	expect(dopoLEsito, 'non aspetta l’esito').not.toHaveBeenCalled();
	expect(turno.streaming).toBe(false);
	expect(turno.inPassaggio).toBe(true);
	// il turno nuovo lo comincia la CLI, non la chat: nessun secondo invio
	expect(trasporto.inviati).toHaveLength(1);
	sfumati?.();
	await attesa();
	await attesa();
	expect(turno.messages.filter((m) => m.role === 'user').at(-1)?.blocks[0]).toMatchObject({
		sentences: ['Cambia piano.']
	});
	expect(trasporto.inviati, 'la chat non rimanda niente').toHaveLength(1);
	expect(turno.streaming).toBe(true);
	expect(turno.inPassaggio).toBe(false);
});

test('«Ferma e manda ora»: l’esito di quel turno è segnato, perché l’annuncio sia uno solo («Fermato dopo N secondi. Il tuo messaggio parte ora.»)', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Cambia piano.');
	await turno.mandaOra(idDi({ turno, trasporto }));
	await attesa();
	const fermata = turno.messages.find((m) => m.role === 'assistant')!;
	expect(turno.fermatoPerMandaOra(fermata.id)).toBe(true);
	expect(turno.fermatoPerMandaOra(undefined)).toBe(false);
});

// ── Il limite d'uso con un messaggio in fila (#396, giudizio dell'app 3) ──

test('il turno finisce con l’errore (il limite d’uso) e Claude ha un messaggio in fila: l’errore è un’interruzione come «Ferma», la CLI lo toglie, e torna nel campo senza prendere il fuoco (una scheda sola)', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Già che ci sei, metti il numero.');
	// il limite: la CLI chiude il turno con un errore
	trasporto.manda(ev('error', { message: 'Claude AI usage limit reached|1', fatal: true }));
	trasporto.manda(fine('error'));
	await attesa();
	expect(turno.streaming).toBe(false);
	expect(turno.messaggiInAttesa).toHaveLength(0);
	expect(composerDraft.text).toBe('Già che ci sei, metti il numero.');
	expect(composerDraft.avviso).toBe(
		'Un errore ha fermato Claude. Il messaggio in attesa è tornato nel campo.'
	);
	// il fuoco resta alla scheda dell'errore: il campo non lo prende
	expect(composerDraft.senzaFuoco).toBe(true);
	// la strada è quella di «Ferma»: interrupt con cancel_queued, e il ritorno lo dice la CLI (`cancelled`)
	expect(trasporto.interruzioni).toEqual([{ dropQueued: true }]);
	const schede = () =>
		turno.messages.flatMap((m) => m.blocks.filter((b) => b.kind === 'error')).length;
	expect(schede(), 'una scheda sola').toBe(1);
	// e la persona non sente «Messaggio ritirato»
	expect(annunci(turno)).not.toContain('Messaggio ritirato. È di nuovo nel campo.');
});

test('il limite d’uso e la CLI aveva già cominciato il messaggio (`started` prima della nostra interruzione): è letto, il turno si apre e si ferma subito, e il testo non torna nel campo', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Già cominciato.');
	const id = idDi({ turno, trasporto });
	trasporto.coda = []; // la CLI lo ha già tolto dalla fila per cominciarlo: la nostra interruzione non trova niente da svuotare
	trasporto.manda(ev('error', { message: 'Claude AI usage limit reached|1', fatal: true }));
	trasporto.manda(fine('error'));
	trasporto.manda(preso(id));
	await attesa();
	await attesa();
	expect(composerDraft.text).toBe('');
	// il suo turno è aperto, e fermato subito
	expect(turno.messages.filter((m) => m.role === 'user').at(-1)?.blocks[0]).toMatchObject({
		sentences: ['Già cominciato.']
	});
	expect(trasporto.interruzioni.length).toBeGreaterThanOrEqual(2);
});

// ── «Ferma» ──

test('«Ferma» con messaggi in attesa: ferma anche la fila, niente parte da solo, e tornano nel campo in ordine, con l’avviso, quando la CLI dice che li ha tolti (voci 9, 17)', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Primo.');
	await turno.invia('Secondo.');
	await turno.ferma();
	expect(trasporto.interruzioni).toEqual([{ dropQueued: true }]);
	// la CLI li ha tolti (`cancelled`, uno per messaggio): sono tornati nel campo, in ordine, senza aspettare la fine del turno
	expect(turno.messaggiInAttesa).toHaveLength(0);
	expect(composerDraft.text).toBe('Primo.\n\nSecondo.');
	expect(composerDraft.avviso).toBe(
		'Hai fermato Claude. I 2 messaggi in attesa sono tornati nel campo.'
	);
	trasporto.manda(fine('cancelled'));
	expect(turno.streaming).toBe(false);
	expect(trasporto.inviati, 'nessun messaggio è partito da solo').toHaveLength(1);
	expect(annunci(turno)).toContain('I 2 messaggi in attesa sono tornati nel campo.');
	expect(turno.messages.at(-1)).toMatchObject({ role: 'assistant', fermata: true });
});

test('«Ferma» chiede sempre di svuotare la fila: nessun messaggio scritto un attimo prima parte da solo', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.ferma();
	expect(trasporto.interruzioni).toEqual([{ dropQueued: true }]);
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

test('se la CLI non lo comincia, nessun tempo lo decide: resta in attesa, la chat non lo ritira e non lo rimanda (un messaggio consegnato alla CLI non si rimanda mai)', async () => {
	vi.useFakeTimers();
	const { turno, trasporto } = await allavoro();
	await turno.invia('Poi anche questo.');
	const id = idDi({ turno, trasporto });
	trasporto.manda(fine());
	await vi.advanceTimersByTimeAsync(3_600_000);
	expect(trasporto.ritirati).toEqual([]);
	expect(trasporto.inviati).toHaveLength(1);
	expect(turno.messaggiInAttesa.map((a) => [a.id, a.stato])).toEqual([[id, 'attesa']]);
	// quando la CLI lo comincia, è il turno di adesso
	trasporto.manda(preso(id));
	await vi.advanceTimersByTimeAsync(50);
	expect(turno.streaming).toBe(true);
	expect(turno.messaggiInAttesa).toHaveLength(0);
	expect(trasporto.inviati, 'la chat non ha mandato niente').toHaveLength(1);
});

test('la fine del processo: ciò che la CLI aveva in fila non lo leggerà mai, e torna nel campo con la frase di un errore (è l’unico momento in cui un messaggio non confermato torna da solo)', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Poi anche questo.');
	const id = idDi({ turno, trasporto });
	trasporto.manda(ev('error', { message: 'Il processo di Claude è terminato.' }));
	trasporto.manda(fine('error'));
	trasporto.manda(ev('message', { messageId: id, state: 'cancelled', motivo: 'processo-chiuso' }));
	await attesa();
	expect(turno.messaggiInAttesa).toHaveLength(0);
	expect(composerDraft.text).toBe('Poi anche questo.');
	expect(composerDraft.avviso).toBe(
		'Un errore ha fermato Claude. Il messaggio in attesa è tornato nel campo.'
	);
});

// ── «Ferma e manda ora» ──

test('«Ferma e manda ora» con Claude: send_now, la CLI ferma il turno e comincia lei il messaggio scelto; gli altri restano in fila com’erano, senza rinvii (voce 16)', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Cambia piano.');
	await turno.invia('E poi questo.');
	const primo = idDi({ turno, trasporto }, 0);
	const secondoId = idDi({ turno, trasporto }, 1);
	await turno.mandaOra(primo);
	// «Ferma e manda ora» è `interrupt` con `send_now` sul messaggio: non svuota la fila e non rimanda niente
	expect(trasporto.interruzioni).toEqual([{ sendNow: primo }]);
	await attesa();
	expect(turno.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
	expect(turno.messages[1]).toMatchObject({ fermata: true });
	expect(turno.messages[2]!.blocks[0]).toMatchObject({ sentences: ['Cambia piano.'] });
	// «Fermato dopo N secondi.» e poi che il messaggio parte: un annuncio solo
	expect(annunci(turno).some((a) => /^Fermato.*\. Il tuo messaggio parte ora\.$/.test(a))).toBe(
		true
	);
	// l'altro è ancora nella fila della CLI, con lo stesso id, sotto il turno nuovo: nessuno steer in più
	expect(turno.messaggiInAttesa.map((a) => [a.id, a.testo])).toEqual([
		[secondoId, 'E poi questo.']
	]);
	expect(turno.messaggiInAttesa[0]!.turno).toBe(turno.messages[2]!.id);
	expect(trasporto.steers).toHaveLength(2);
	expect(trasporto.inviati, 'la chat non manda niente').toHaveLength(1);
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
	// la CLI di un messaggio per volta si ferma da sola (non ha una fila da svuotare: `dropQueued` lo ignora)
	expect(trasporto.interruzioni).toEqual([{ dropQueued: true }]);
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
	expect(trasporto.interruzioni).toEqual([{ dropQueued: true }]);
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

// ── Il secondo giro di correzioni (#396, ricontrollo del giudice e revisione del codice): le corse fra la fila, la CLI e i gesti ──
// Ogni prova nasce da un incrocio che la revisione ha trovato leggendo il codice; tutte cadono su `39cd413`.

test('A · «Ritira» e la lettura si incrociano: un messaggio, una sola copia nella risposta, in tutti e due gli ordini', async () => {
	// la CLI dice `started` e poi il ritiro torna «già letto»
	const x = await allavoro();
	await x.turno.invia('Una volta sola.');
	x.trasporto.esitoRitiro = 'taken';
	x.turno.ritira(idDi(x));
	x.trasporto.manda(preso(idDi(x)));
	await attesa();
	await attesa();
	expect(blocchiPresi(x.turno).map((b) => b.testo)).toEqual(['Una volta sola.']);
	expect(x.turno.messaggiInAttesa).toHaveLength(0);
	// e nell'ordine inverso: l'esito del ritiro arriva, poi `started`
	const y = await allavoro();
	await y.turno.invia('Anche questa una volta sola.');
	y.trasporto.esitoRitiro = 'taken';
	const id = idDi(y);
	y.turno.ritira(id);
	await attesa();
	y.trasporto.manda(preso(id));
	await attesa();
	await attesa();
	expect(blocchiPresi(y.turno).map((b) => b.testo)).toEqual(['Anche questa una volta sola.']);
	// e se `started` arriva due volte (o dopo che il messaggio è salito), niente cambia
	y.trasporto.manda(preso(id));
	await attesa();
	expect(blocchiPresi(y.turno)).toHaveLength(1);
});

test('B · «Ritira» e il processo si è chiuso: il messaggio non si dà per letto, torna nel campo con la frase di un errore (lo dice la fine del processo, non un tempo)', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Il processo è uscito.');
	// la CLI non risponde al ritiro: nessuna risposta, il messaggio aspetta con i comandi spenti
	trasporto.esitoRitiro = 'closed';
	trasporto.ritiraSenzaEvento = true;
	const id = idDi({ turno, trasporto });
	turno.ritira(id);
	await attesa();
	expect(turno.messaggiInAttesa.map((a) => [a.id, a.stato])).toEqual([[id, 'ritiro']]);
	// il processo finisce: l'adattatore dice che non lo leggerà mai
	trasporto.manda(ev('message', { messageId: id, state: 'cancelled', motivo: 'processo-chiuso' }));
	await attesa();
	expect(blocchiPresi(turno)).toHaveLength(0);
	expect(turno.messaggiInAttesa).toHaveLength(0);
	expect(composerDraft.text).toBe('Il processo è uscito.');
	expect(composerDraft.avviso).toBe(
		'Un errore ha fermato Claude. Il messaggio in attesa è tornato nel campo.'
	);
	expect(annunci(turno).join(' ')).not.toContain('già letto');
});

test('B · «Ritira» senza risposta: nessun tempo decide, il messaggio aspetta con i comandi spenti finché la CLI dice `cancelled` o `started`, o il processo finisce', async () => {
	vi.useFakeTimers();
	const { turno, trasporto } = await allavoro();
	await turno.invia('Nessuna risposta.');
	trasporto.ritiraSenzaEvento = true;
	const id = idDi({ turno, trasporto });
	turno.ritira(id);
	await vi.advanceTimersByTimeAsync(3_600_000);
	// un'ora dopo non è letto, non è tolto, non è tornato: sta com'era, con i comandi spenti (`ritiro`)
	expect(blocchiPresi(turno)).toHaveLength(0);
	expect(turno.messaggiInAttesa.map((a) => [a.id, a.stato])).toEqual([[id, 'ritiro']]);
	expect(composerDraft.text).toBe('');
	// il turno finisce senza che la CLI dica niente di lui: neanche la fine del turno lo decide
	trasporto.manda(fine());
	await vi.advanceTimersByTimeAsync(3_600_000);
	expect(turno.messaggiInAttesa.map((a) => [a.id, a.stato])).toEqual([[id, 'ritiro']]);
	expect(trasporto.inviati, 'niente è stato rimandato').toHaveLength(1);
	// la CLI lo toglie: torna nel campo
	trasporto.manda(ev('message', { messageId: id, state: 'cancelled' }));
	await vi.advanceTimersByTimeAsync(5);
	expect(turno.messaggiInAttesa).toHaveLength(0);
	expect(composerDraft.text).toBe('Nessuna risposta.');
});

test('C · «Ferma e manda ora» a turno finito: il messaggio parte come turno nuovo, niente passaggio che blocca, e la fila resta usabile', async () => {
	let finito: (() => void) | undefined;
	// dopo la fine del turno il primo messaggio aspetta l'esito (800 ms in cui la schermata lo tiene)
	const { turno, trasporto } = await allavoro('after-turn', {
		dopoLEsito: () => new Promise<void>((ok) => (finito = ok))
	});
	await turno.invia('Primo.');
	await turno.invia('Secondo.');
	trasporto.manda(fine());
	await attesa();
	expect(turno.streaming).toBe(false);
	// i pulsanti sono ancora accesi: «Ferma e manda ora» sul secondo
	const secondo = turno.messaggiInAttesa.find((a) => a.testo === 'Secondo.')!;
	await turno.mandaOra(secondo.id);
	await attesa();
	await attesa();
	// niente da fermare: nessuna interruzione, nessun passaggio, e il secondo è il turno nuovo
	expect(trasporto.interruzioni).toEqual([]);
	expect(turno.inPassaggio).toBe(false);
	expect(trasporto.inviati.at(-1)?.prompt).toBe('Secondo.');
	expect(turno.streaming).toBe(true);
	// il primo, che aspettava l'esito, parte dopo di lui come messaggio di un turno già in corso: non si perde e non è nascosto
	finito?.();
	await attesa();
	await attesa();
	const nascosti = turno.messaggiInAttesa.filter((a) => a.nascosto);
	expect(nascosti).toEqual([]);
	expect([
		...turno.messaggiInAttesa.map((a) => a.testo),
		...trasporto.inviati.map((i) => i.prompt)
	]).toContain('Primo.');
	// la fila resta usabile: un messaggio scritto adesso entra come un altro
	await turno.invia('Terzo.');
	expect(turno.messaggiInAttesa.map((a) => a.testo)).toContain('Terzo.');
});

test('D · «Ferma e manda ora» su un messaggio che la CLI aveva già letto: niente blocco, vale come il ritiro tardivo, e ciò che si scrive dopo non si perde', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Già letto.');
	const id = idDi({ turno, trasporto });
	// la CLI lo ha già letto (`started` in viaggio) ma la chat non lo sa ancora: «Ferma e manda ora» parte lo stesso
	trasporto.coda = [];
	await turno.mandaOra(id);
	expect(turno.inPassaggio).toBe(true);
	// nel passaggio la persona scrive altro: aspetta il turno nuovo, e non si vede
	await turno.invia('Scritto nel passaggio.');
	expect(turno.messaggiInAttesa.find((a) => a.testo === 'Scritto nel passaggio.')?.nascosto).toBe(
		true
	);
	// la CLI aveva già letto il messaggio: niente turno nuovo, il campo non resta «al lavoro»
	trasporto.manda(preso(id));
	expect(turno.inPassaggio).toBe(false);
	expect(composerDraft.avviso).toBe('Claude ha già letto il tuo messaggio.');
	expect(annunci(turno)).toContain('Claude ha già letto il tuo messaggio. Resta nella chat.');
	await attesa();
	// il turno si chiude fermato: ciò che si era scritto non si perde, parte come dopo «Ferma»
	trasporto.manda(fine('cancelled'));
	await attesa();
	await attesa();
	expect(blocchiPresi(turno).map((b) => b.testo)).toEqual(['Già letto.']);
	expect(turno.messaggiInAttesa.filter((a) => a.nascosto)).toEqual([]);
	expect(trasporto.inviati.at(-1)?.prompt).toBe('Scritto nel passaggio.');
});

test('D · «Ferma e manda ora» e il messaggio scelto non c’è più in attesa a fine turno: il passaggio si chiude e ciò che si è scritto parte', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Scelto.');
	await turno.mandaOra(idDi({ turno, trasporto }));
	await turno.invia('Dopo.');
	// la persona ritira il messaggio scelto (o la CLI lo toglie): non c'è più niente da mandare
	turno.ritira(idDi({ turno, trasporto }, 0));
	await attesa();
	trasporto.manda(fine('cancelled'));
	await attesa();
	await attesa();
	expect(turno.inPassaggio).toBe(false);
	expect(turno.messaggiInAttesa.filter((a) => a.nascosto)).toEqual([]);
});

test('E · «Ferma» prima di `system/init`: i messaggi che la chat teneva non vanno più alla fila di Claude, e tornano nel campo', async () => {
	const x = nuovo();
	x.trasporto.fila = false;
	await x.turno.invia('Prima domanda.');
	// la CLI non ha ancora detto che cosa sa fare: i messaggi li tiene la chat
	await x.turno.invia('Secondo messaggio.');
	expect(x.turno.messaggiInAttesa.map((a) => a.chi)).toEqual(['chat']);
	await x.turno.ferma();
	// adesso arriva `system/init`: niente deve andare sullo stdin di Claude
	x.trasporto.fila = true;
	x.trasporto.manda(ev('model', { model: 'claude-haiku-5' }));
	await attesa();
	expect(x.trasporto.steers, 'nessun messaggio alla fila dopo «Ferma»').toEqual([]);
	x.trasporto.manda(fine('cancelled'));
	await attesa();
	expect(x.turno.messaggiInAttesa).toHaveLength(0);
	expect(composerDraft.text).toBe('Secondo messaggio.');
	expect(composerDraft.avviso).toBe(
		'Hai fermato Claude. Il messaggio in attesa è tornato nel campo.'
	);
});

test('E · «Ferma» mentre la riga è ancora in volo verso Claude: non si dice «tornato nel campo» finché la CLI non lo ha davvero tolto', async () => {
	let arrivata: (() => void) | undefined;
	const { turno, trasporto } = await allavoro();
	trasporto.steerAttende = new Promise<void>((ok) => (arrivata = ok));
	void turno.invia('In volo.');
	await attesa();
	expect(turno.messaggiInAttesa[0]).toMatchObject({ chi: 'cli', inVolo: true });
	// la riga non è ancora arrivata alla CLI: l'interruzione, che la precede, non trova niente da svuotare
	const idInVolo = trasporto.steers[0]!.messageId;
	trasporto.coda = [];
	await turno.ferma();
	trasporto.manda(fine('cancelled'));
	await attesa();
	// la riga non è ancora arrivata: il messaggio non è tornato (potrebbe essere già in fila)
	expect(composerDraft.text).toBe('');
	expect(annunci(turno).join(' ')).not.toContain('tornato nel campo');
	expect(turno.messaggiInAttesa[0]).toMatchObject({ stato: 'ritiro', ritiroPerche: 'ferma' });
	// la riga arriva dopo l'interruzione: la CLI lo ha in fila, e si toglie davvero prima di dirlo tornato
	trasporto.coda.push(idInVolo);
	arrivata?.();
	await attesa();
	await attesa();
	await attesa();
	expect(trasporto.ritirati).toEqual([idInVolo]);
	expect(turno.messaggiInAttesa).toHaveLength(0);
	expect(composerDraft.text).toBe('In volo.');
	expect(composerDraft.avviso).toBe(
		'Hai fermato Claude. Il messaggio in attesa è tornato nel campo.'
	);
});

test('E · «Ferma» e Claude lo aveva già letto mentre la riga era in volo: è letto, non «tornato nel campo»', async () => {
	let arrivata: (() => void) | undefined;
	const { turno, trasporto } = await allavoro();
	trasporto.steerAttende = new Promise<void>((ok) => (arrivata = ok));
	void turno.invia('Già arrivato.');
	await attesa();
	const id = turno.messaggiInAttesa[0]!.id;
	// la CLI lo aveva già letto: non è più in fila, e l'interruzione non lo toglie
	trasporto.coda = [];
	await turno.ferma();
	trasporto.manda(fine('cancelled'));
	await attesa();
	trasporto.manda(preso(id));
	arrivata?.();
	await attesa();
	await attesa();
	expect(composerDraft.text, 'non torna nel campo').toBe('');
	expect(annunci(turno).join(' ')).not.toContain('tornato nel campo');
	expect(
		blocchiPresi(turno).map((b) => b.testo).length +
			turno.messages.filter((m) => m.role === 'user').length
	).toBeGreaterThan(1);
});

test('F · Codex: lo steer rifiutato dall’app-server non dà il messaggio per preso: torna nel campo con la frase di un errore; e finché non risponde il messaggio resta nella lista, nascosto (nessun tempo lo decide)', async () => {
	vi.useFakeTimers();
	const { turno, trasporto } = await allavoro('immediate');
	let rifiuta: ((e: Error) => void) | undefined;
	trasporto.steerAttende = new Promise<void>((_ok, no) => (rifiuta = no));
	void turno.invia('Senza risposta.');
	await vi.advanceTimersByTimeAsync(3_600_000);
	// un'ora dopo: ancora lì, nascosto, né letto né tornato
	expect(turno.messaggiInAttesa.map((a) => [a.testo, a.stato, a.nascosto])).toEqual([
		['Senza risposta.', 'attesa', true]
	]);
	expect(composerDraft.text).toBe('');
	rifiuta?.(new Error('turn/steer: -32600'));
	await vi.advanceTimersByTimeAsync(5);
	expect(blocchiPresi(turno)).toHaveLength(0);
	expect(turno.messaggiInAttesa).toHaveLength(0);
	expect(composerDraft.text).toBe('Senza risposta.');
	expect(composerDraft.avviso).toBe(
		'Un errore ha fermato Claude. Il messaggio in attesa è tornato nel campo.'.replace(
			'Claude',
			turno.ai.nome
		)
	);
});

test('G · la schermata si smonta mentre un messaggio sta per partire (dopo la fine del turno): non parte, e resta salvato con la chat', async () => {
	let finito: (() => void) | undefined;
	const salvati: string[][] = [];
	const trasporto = new Trasporto();
	trasporto.modo = 'after-turn';
	const turno = new Turno(
		{
			adapter: trasporto,
			chatKey: 'ab12cd34-0000-4000-8000-000000000002',
			modelSel: { channel: 'subscription', model: 'opus' },
			projectDir: '/progetti/officina',
			onAttese: (_chat, t) => salvati.push(t.map((x) => x.testo))
		},
		{ dopoLEsito: () => new Promise<void>((ok) => (finito = ok)) }
	);
	const smonta = turno.ascolta();
	await turno.invia('Fai una pagina.');
	trasporto.manda(ev('model', { model: 'claude-haiku-5' }));
	await turno.invia('Quello in fila.');
	trasporto.manda(fine());
	await attesa();
	// il messaggio sta per partire: la schermata aspetta l'esito
	expect(finito).toBeDefined();
	smonta();
	finito?.();
	await attesa();
	await attesa();
	expect(trasporto.inviati.map((i) => i.prompt)).toEqual(['Fai una pagina.']);
	expect(turno.messages.filter((m) => m.role === 'user')).toHaveLength(1);
	// il testo resta salvato con la chat (tornerà nel campo quando la si riapre)
	expect(salvati.at(-1)).toEqual(['Quello in fila.']);
});

test('seconda revisione, 4 · la chat è stata lasciata con un ritiro in corso: quando il processo si ferma la sua risposta non scrive nel campo di un’altra chat, né nella bozza', async () => {
	const x = await allavoro();
	const rimessi: string[][] = [];
	const trasporto = x.trasporto;
	void rimessi;
	await x.turno.invia('Lo ritiro e poi cambio chat.');
	trasporto.ritiraSenzaEvento = true;
	x.turno.ritira(idDi(x));
	await attesa();
	stacca?.();
	stacca = undefined;
	// il processo di questa chat si ferma: ciò che era in fila non si leggerà mai. La chat non c'è più: niente scrive, il messaggio resta salvato con lei
	trasporto.manda(
		ev('message', {
			messageId: trasporto.steers[0]!.messageId,
			state: 'cancelled',
			motivo: 'processo-chiuso'
		})
	);
	await attesa();
	await attesa();
	expect(composerDraft.text, 'il campo di un’altra chat non riceve niente').toBe('');
	expect(composerDraft.avviso).toBe('');
});

test('seconda revisione, 6 · Codex: lo steer è in volo quando la persona ferma: se la risposta è «nessun turno» il messaggio torna nel campo, non parte da solo come turno nuovo', async () => {
	let risposta: (() => void) | undefined;
	const { turno, trasporto } = await allavoro('immediate');
	trasporto.steerAttende = new Promise<void>((ok) => (risposta = ok));
	trasporto.esito = 'no-turn';
	void turno.invia('Un attimo prima di Ferma.');
	await attesa();
	await turno.ferma();
	trasporto.manda(fine('cancelled'));
	risposta?.();
	await attesa();
	await attesa();
	expect(trasporto.inviati, 'nessun turno nuovo partito da solo').toHaveLength(1);
	expect(composerDraft.text).toBe('Un attimo prima di Ferma.');
	expect(composerDraft.avviso).toBe(
		'Hai fermato Claude. Il messaggio in attesa è tornato nel campo.'.replace(
			'Claude',
			turno.ai.nome
		)
	);
});

test('seconda revisione, 7 · Claude fa una domanda e c’è un messaggio in fila: la CLI lo toglie (non passa davanti alla domanda), e torna nel campo con la sola frase del ritorno', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Aggiorna anche il README.');
	await turno.ferma(); // la domanda interrompe come «Ferma»: stessa strada
	expect(trasporto.interruzioni).toEqual([{ dropQueued: true }]);
	expect(composerDraft.text).toBe('Aggiorna anche il README.');
});

test('seconda revisione, 9 · il testo che torna nel campo è già nella bozza della sua chat nello stesso passo, prima che il campo si muova', async () => {
	const bozze: string[][] = [];
	const trasporto = new Trasporto();
	const turno = new Turno({
		adapter: trasporto,
		chatKey: 'ab12cd34-0000-4000-8000-000000000003',
		modelSel: { channel: 'subscription', model: 'opus' },
		projectDir: '/progetti/officina',
		onRestituisci: (_chat: string, t: { testo: string }[]) => bozze.push(t.map((x) => x.testo))
	} as ConstructorParameters<typeof Turno>[0]);
	stacca = turno.ascolta();
	await turno.invia('Fai una pagina.');
	trasporto.manda(ev('model', { model: 'claude-haiku-5' }));
	await turno.invia('Ci ripenso.');
	turno.ritira(turno.messaggiInAttesa[0]!.id);
	await attesa();
	// la bozza della chat l'ha ricevuta subito (stesso passo del ritorno), senza aspettare il movimento del campo
	expect(bozze).toEqual([['Ci ripenso.']]);
});

// ── Quarto giro (terza revisione, 63bac54) ──

test('terza revisione, 1 · «Ferma» con due messaggi in attesa: la CLI li toglie uno per uno e il campo prende il primo prima che arrivi il secondo: tornano insieme, nell’ordine, e la frase li conta', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Primo.');
	await turno.invia('Secondo.');
	const [a, b] = turno.messaggiInAttesa.map((x) => x.id);
	trasporto.coda = []; // l'interruzione non dice niente: gli eventi li mandiamo noi, uno alla volta
	await turno.ferma();
	trasporto.manda(ev('message', { messageId: a!, state: 'cancelled' }));
	// il campo (il suo effetto) prende ciò che c'è prima che arrivi la riga del secondo
	composerDraft.set('');
	trasporto.manda(ev('message', { messageId: b!, state: 'cancelled' }));
	expect(composerDraft.text).toBe('Primo.\n\nSecondo.');
	expect(composerDraft.avviso).toBe(
		'Hai fermato Claude. I 2 messaggi in attesa sono tornati nel campo.'
	);
});

test('terza revisione, 2 · la CLI comincia da sola un messaggio in fila e mentre il movimento non è finito la persona manda un altro: non apre un secondo turno, va in fila', async () => {
	let sfumato: (() => void) | undefined;
	const { turno, trasporto } = await allavoro('next-step', {
		dopoLEsito: () => new Promise<void>((ok) => (sfumato = ok))
	});
	await turno.invia('Già in fila.');
	const id = idDi({ turno, trasporto });
	trasporto.manda(fine());
	trasporto.manda(preso(id)); // la CLI lo comincia da sola
	await attesa();
	expect(sfumato).toBeDefined();
	await turno.invia('Scritto durante il movimento.');
	// nessun turno nuovo accanto a quello della CLI: il messaggio è andato in fila, con il suo id
	expect(trasporto.inviati).toHaveLength(1);
	expect(trasporto.steers.map((x) => x.prompt)).toContain('Scritto durante il movimento.');
	sfumato?.();
	await attesa();
	await attesa();
	expect(turno.messages.filter((m) => m.role === 'user')).toHaveLength(2);
	expect(turno.messaggiInAttesa.map((a) => a.testo)).toEqual(['Scritto durante il movimento.']);
});

test('terza revisione, 3 · «Ferma» durante il passaggio di «Ferma e manda ora»: ferma davvero, il turno che sta per aprirsi si apre e si ferma', async () => {
	let sfumato: (() => void) | undefined;
	const { turno, trasporto } = await allavoro('next-step', {
		dopoIlPassaggio: () => new Promise<void>((ok) => (sfumato = ok))
	});
	await turno.invia('Cambia piano.');
	await turno.mandaOra(idDi({ turno, trasporto }));
	expect(turno.inPassaggio).toBe(true);
	expect(turno.streaming).toBe(false);
	// il campo mostra «Ferma» (il passaggio non è finito): premerlo vuol dire fermare
	const prima = trasporto.interruzioni.length;
	await turno.ferma();
	expect(trasporto.interruzioni.length).toBeGreaterThan(prima);
	expect(trasporto.interruzioni.at(-1)).toMatchObject({ dropQueued: true });
	sfumato?.();
	await attesa();
	await attesa();
	// la CLI lo aveva già cominciato: il turno si è aperto, e si è fermato subito
	expect(trasporto.interruzioni.length).toBeGreaterThan(prima + 1);
	expect(turno.inPassaggio).toBe(false);
});

test('terza revisione, 5 · la CLI ha ancora messaggi in fila a turno finito e la persona manda un altro: va in fila anche lui, non apre un turno normale accanto', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('X, in fila.');
	trasporto.manda(fine());
	expect(turno.streaming).toBe(false);
	await turno.invia('Y, subito dopo.');
	expect(trasporto.inviati, 'nessun turno nuovo mentre X è in fila').toHaveLength(1);
	expect(trasporto.steers.map((x) => x.prompt)).toEqual(['X, in fila.', 'Y, subito dopo.']);
	expect(turno.messaggiInAttesa.map((a) => a.testo)).toEqual(['X, in fila.', 'Y, subito dopo.']);
});

// ── Quinto giro (quarta revisione, 063dc6b) ──

const CHIAVE = 'ab12cd34-0000-4000-8000-000000000001';

test('quinto giro, 2 · due messaggi con lo stesso testo («ok») sono due: quello che aspetta il movimento resta salvato anche se un «ok» è già nella chat', async () => {
	const salvati: Array<{ chat: string; attese: { id: string; testo: string }[] }> = [];
	let sfumato: (() => void) | undefined;
	const { turno, trasporto } = await allavoro(
		'next-step',
		{ dopoLEsito: () => new Promise<void>((ok) => (sfumato = ok)) },
		{ onAttese: (chat, attese) => salvati.push({ chat, attese: attese.map((a) => ({ ...a })) }) }
	);
	await turno.invia('ok');
	const primo = idDi({ turno, trasporto });
	trasporto.manda(preso(primo)); // letto a metà turno: è nella chat
	await attesa();
	expect(blocchiPresi(turno).map((b) => b.testo)).toEqual(['ok']);
	await turno.invia('ok');
	const secondo = turno.messaggiInAttesa.at(-1)!.id;
	expect(secondo).not.toBe(primo);
	turno.salvaLeAttese(); // la schermata lo fa a ogni cambio della lista
	expect(salvati.at(-1)).toEqual({ chat: CHIAVE, attese: [{ id: secondo, testo: 'ok' }] });
	trasporto.manda(fine());
	trasporto.manda(preso(secondo)); // la CLI lo comincia da sola: aspetta il movimento
	await attesa();
	expect(sfumato).toBeDefined();
	// il testo è uguale a quello già nella chat, il messaggio no: se la chat si chiudesse adesso tornerebbe nel campo
	expect(salvati.at(-1)).toEqual({ chat: CHIAVE, attese: [{ id: secondo, testo: 'ok' }] });
});

test('quinto giro, 2 · lasciare la chat con un messaggio che aspetta e un altro uguale già nella lista: tutti e due restano salvati, ciascuno con il suo id', async () => {
	const salvati: Array<{ id: string; testo: string }[]> = [];
	const { turno } = await allavoro(
		'next-step',
		{},
		{ onAttese: (_chat, attese) => salvati.push(attese.map((a) => ({ ...a }))) }
	);
	await turno.invia('ok');
	await turno.invia('ok');
	const ids = turno.messaggiInAttesa.map((a) => a.id);
	expect(new Set(ids).size).toBe(2);
	turno.salvaLeAttese();
	expect(salvati.at(-1)).toEqual(ids.map((id) => ({ id, testo: 'ok' })));
	stacca?.();
	stacca = undefined;
	expect(salvati.at(-1)).toEqual(ids.map((id) => ({ id, testo: 'ok' })));
});

test('quinto giro, 4 · il turno salva le attese della sua chat, quella con cui è nato: qualunque chat sia diventata la «corrente» quando lo smontaggio gira', async () => {
	let corrente = CHIAVE;
	const visti: Array<{ chat: string; testi: string[]; porta: string }> = [];
	const trasporto = new Trasporto();
	const props = {
		adapter: trasporto,
		get chatKey() {
			return corrente;
		},
		modelSel: { channel: 'subscription' as const, model: 'opus' },
		projectDir: '/progetti/officina',
		onAttese: (chat: string, attese: { testo: string }[]) =>
			visti.push({ chat, testi: attese.map((a) => a.testo), porta: corrente }),
		onRestituisci: (chat: string, tornati: { testo: string }[]) =>
			visti.push({ chat, testi: tornati.map((a) => a.testo), porta: corrente })
	} as ConstructorParameters<typeof Turno>[0];
	const turno = new Turno(props);
	stacca = turno.ascolta();
	await turno.invia('Fai una pagina.');
	trasporto.manda(ev('model', { model: 'claude-haiku-5' }));
	await turno.invia('Aspetto.');
	// la persona passa a un'altra chat: chi monta il turno ha già un'altra chiave quando lo smontaggio gira
	corrente = 'ab12cd34-0000-4000-8000-0000000000ff';
	turno.salvaLeAttese();
	stacca?.();
	stacca = undefined;
	await attesa();
	expect(visti.length).toBeGreaterThan(0);
	expect(visti.every((v) => v.chat === CHIAVE)).toBe(true);
	expect(visti.at(-1)).toMatchObject({ chat: CHIAVE, testi: ['Aspetto.'] });
});

test('quinto giro, 3 · la chat è lasciata appena la CLI ha cominciato il messaggio (e un secondo con lei): non tornano nel campo come «in attesa», sono nella storia', async () => {
	let sfumato: (() => void) | undefined;
	const salvati: Array<{ id: string; testo: string }[]> = [];
	const restituiti: string[][] = [];
	const { turno, trasporto } = await allavoro(
		'next-step',
		{ dopoLEsito: () => new Promise<void>((ok) => (sfumato = ok)) },
		{
			onAttese: (_chat, attese) => salvati.push(attese.map((a) => ({ ...a }))),
			onRestituisci: (_chat, tornati) => restituiti.push(tornati.map((a) => a.testo))
		}
	);
	await turno.invia('Primo.');
	await turno.invia('Secondo.');
	await turno.invia('Terzo, che la CLI non ha cominciato.');
	const [a, b] = turno.messaggiInAttesa.map((x) => x.id);
	turno.salvaLeAttese();
	trasporto.manda(fine());
	trasporto.manda(preso(a!)); // la CLI comincia il primo da sola: la schermata aspetta il movimento
	trasporto.manda(preso(b!)); // e legge il secondo: la riga è tenuta fino all'apertura del turno
	await attesa();
	expect(sfumato).toBeDefined();
	expect(salvati.at(-1)?.map((x) => x.testo)).toContain('Primo.');
	// la persona cambia chat in questo momento
	stacca?.();
	stacca = undefined;
	await attesa();
	const domande = turno.messages.filter((m) => m.role === 'user').map((m) => m.daId ?? '');
	expect(domande).toContain(a);
	expect(blocchiPresi(turno).map((x) => x.testo)).toEqual(['Secondo.']);
	// salvato con la chat resta solo ciò che la CLI non ha cominciato
	expect(salvati.at(-1)?.map((x) => x.testo)).toEqual(['Terzo, che la CLI non ha cominciato.']);
	sfumato?.();
	await attesa();
	await attesa();
	expect(salvati.at(-1)?.map((x) => x.testo)).toEqual(['Terzo, che la CLI non ha cominciato.']);
	expect(restituiti.flat()).not.toContain('Primo.');
	expect(restituiti.flat()).not.toContain('Secondo.');
	expect(turno.messages.at(-1)).toMatchObject({ role: 'assistant', lasciata: true });
});

test('quinto giro, 3 · un messaggio consegnato alla CLI che non ha ancora detto di averlo cominciato resta salvato: lo decide la fine del processo', async () => {
	const salvati: Array<{ id: string; testo: string }[]> = [];
	const { turno, trasporto } = await allavoro(
		'next-step',
		{},
		{ onAttese: (_chat, attese) => salvati.push(attese.map((a) => ({ ...a }))) }
	);
	let rispondi: (() => void) | undefined;
	trasporto.steerAttende = new Promise<void>((ok) => (rispondi = ok));
	void turno.invia('La CLI lo sta ricevendo.');
	await attesa();
	turno.salvaLeAttese();
	stacca?.();
	stacca = undefined;
	expect(salvati.at(-1)?.map((x) => x.testo)).toEqual(['La CLI lo sta ricevendo.']);
	rispondi?.();
	await attesa();
	expect(salvati.at(-1)?.map((x) => x.testo)).toEqual(['La CLI lo sta ricevendo.']);
});

test('quinto giro, 1 · un messaggio scritto mentre parte il primo turno di una chat nuova resta della chat e parte con il turno: la chat non resta ferma', async () => {
	let cartellaPronta: ((d: string) => void) | undefined;
	const { turno, trasporto } = nuovo(
		'next-step',
		{},
		{
			projectDir: undefined,
			onEnsureProject: () => new Promise<string | undefined>((ok) => (cartellaPronta = ok))
		}
	);
	const primo = turno.invia('Fai una pagina.');
	await attesa();
	expect(turno.streaming).toBe(true);
	expect(trasporto.inviati).toHaveLength(0); // la cartella non c'è ancora: il processo non è partito
	await turno.invia('Scrivo mentre parte.');
	// niente processo, niente fila della CLI: il messaggio è della chat (non «in fila» a una CLI che non c'è)
	expect(turno.messaggiInAttesa).toHaveLength(1);
	expect(turno.messaggiInAttesa[0]).toMatchObject({ chi: 'chat', stato: 'attesa' });
	expect(trasporto.steers).toHaveLength(0);
	cartellaPronta?.('/progetti/officina');
	await primo;
	expect(trasporto.inviati).toHaveLength(1);
	// `system/init`: la CLI ha detto che cosa sa fare, e il messaggio le si dà
	trasporto.manda(ev('model', { model: 'claude-haiku-5' }));
	await attesa();
	expect(trasporto.steers.map((s) => s.prompt)).toEqual(['Scrivo mentre parte.']);
	const id = turno.messaggiInAttesa[0]!.id;
	// la CLI finisce il turno, comincia il messaggio in fila: la chat va avanti
	trasporto.manda(fine());
	trasporto.manda(preso(id));
	await attesa();
	await attesa();
	expect(turno.messaggiInAttesa).toHaveLength(0);
	expect(
		turno.messages.filter((m) => m.role === 'user').map((m) => m.blocks[0]?.kind)
	).toHaveLength(2);
});

test('quinto giro, 1 · lo stesso, ma la CLI non dice niente della sua fila e il primo turno finisce: il messaggio non resta fermo, parte come turno suo', async () => {
	let cartellaPronta: ((d: string) => void) | undefined;
	const { turno, trasporto } = nuovo(
		'next-step',
		{},
		{
			projectDir: undefined,
			onEnsureProject: () => new Promise<string | undefined>((ok) => (cartellaPronta = ok))
		}
	);
	trasporto.fila = false;
	const primo = turno.invia('Fai una pagina.');
	await attesa();
	await turno.invia('Scrivo mentre parte.');
	cartellaPronta?.('/progetti/officina');
	await primo;
	trasporto.manda(fine());
	await attesa();
	await attesa();
	await attesa();
	expect(trasporto.inviati.map((i) => i.prompt)).toEqual([
		'Fai una pagina.',
		'Scrivo mentre parte.'
	]);
	expect(turno.messaggiInAttesa.filter((a) => a.stato !== 'presa')).toHaveLength(0);
});

test('quinto giro, 1 · «Ferma e manda ora» premuto mentre parte il primo turno: il messaggio scelto resta e parte appena il turno è fermato (non torna nel campo)', async () => {
	let cartellaPronta: ((d: string) => void) | undefined;
	const { turno, trasporto } = nuovo(
		'next-step',
		{},
		{
			projectDir: undefined,
			onEnsureProject: () => new Promise<string | undefined>((ok) => (cartellaPronta = ok))
		}
	);
	const primo = turno.invia('Fai una pagina.');
	await attesa();
	await turno.invia('Cambia piano.');
	await turno.mandaOra(turno.messaggiInAttesa[0]!.id);
	// il processo non c'è: niente da fermare adesso, e il campo è al lavoro per il passaggio
	expect(trasporto.interruzioni).toHaveLength(0);
	expect(turno.inPassaggio).toBe(true);
	cartellaPronta?.('/progetti/officina');
	await primo;
	await attesa();
	// il processo è partito e subito fermato; il messaggio scelto non è tornato nel campo, e il passaggio dura finché il suo turno non comincia
	expect(trasporto.interruzioni).toHaveLength(1);
	expect(turno.messaggiInAttesa.map((a) => a.stato)).toEqual(['parte']);
	expect(turno.inPassaggio).toBe(true);
	expect(composerDraft.text).toBe('');
	trasporto.manda(fine('cancelled'));
	await attesa();
	await attesa();
	await attesa();
	expect(trasporto.inviati.map((i) => i.prompt)).toEqual(['Fai una pagina.', 'Cambia piano.']);
	expect(turno.inPassaggio).toBe(false);
});

test('quinto giro, 1 · «Ferma» semplice dopo «Ferma e manda ora» mentre parte il primo turno: nemmeno il messaggio scelto parte', async () => {
	let cartellaPronta: ((d: string) => void) | undefined;
	const { turno, trasporto } = nuovo(
		'next-step',
		{},
		{
			projectDir: undefined,
			onEnsureProject: () => new Promise<string | undefined>((ok) => (cartellaPronta = ok))
		}
	);
	const primo = turno.invia('Fai una pagina.');
	await attesa();
	await turno.invia('Cambia piano.');
	await turno.mandaOra(turno.messaggiInAttesa[0]!.id);
	await turno.ferma();
	cartellaPronta?.('/progetti/officina');
	await primo;
	await attesa();
	trasporto.manda(fine('cancelled'));
	await attesa();
	await attesa();
	expect(trasporto.inviati.map((i) => i.prompt)).toEqual(['Fai una pagina.']);
	expect(composerDraft.text).toBe('Cambia piano.');
});

// ── Sesto giro (quinta revisione, 5eab0bb) ──

test('sesto giro, 4 · scelta un’altra AI mentre Claude lavora, il messaggio scritto dopo non va nella fila di Claude: lo tiene la chat («Parte quando Claude ha finito») e parte con l’AI scelta', async () => {
	const { turno, trasporto } = await allavoro();
	turno.scegliModello('cli:codex:gpt-5.5');
	expect(turno.passaggio?.stato).toBe('dopo-turno');
	// l'invito del campo e le parole dicono che cosa succede: aspetta la fine del lavoro di chi sta lavorando
	expect(turno.modoMentreLavora).toBe('after-turn');
	await turno.invia('Continua tu.');
	expect(trasporto.steers, 'nessun messaggio nella fila della CLI che lavora').toHaveLength(0);
	expect(turno.messaggiInAttesa).toHaveLength(1);
	expect(turno.messaggiInAttesa[0]).toMatchObject({ chi: 'chat', stato: 'attesa' });
	expect(annunci(turno)).toContain('In attesa. Parte quando Claude ha finito.');
	// il turno finisce: il messaggio parte con l'AI scelta (il passaggio di #345)
	trasporto.manda(fine());
	await attesa();
	await attesa();
	await attesa();
	expect(trasporto.inviati).toHaveLength(2);
	expect(trasporto.inviati[1]).toMatchObject({ channel: 'cli', cli: 'codex' });
	expect(trasporto.inviati[1]!.prompt).toContain('Continua tu.');
	expect(turno.messaggiInAttesa).toHaveLength(0);
});

test('sesto giro, 4 · tornata l’AI che lavora (stessa scelta di prima), ciò che si scrive è di nuovo per lei: va nella sua fila', async () => {
	const { turno, trasporto } = await allavoro();
	turno.scegliModello('cli:codex:gpt-5.5');
	turno.scegliModello('sub:opus');
	expect(turno.passaggio).toBeNull();
	expect(turno.modoMentreLavora).toBe('next-step');
	await turno.invia('Anche questo.');
	expect(trasporto.steers.map((x) => x.prompt)).toEqual(['Anche questo.']);
});

test('sesto giro, 3 · la richiesta di ritiro che il lato Rust rifiuta: il messaggio torna «in attesa» con «Ritira» di nuovo usabile, e un messaggio nuovo non si mette in fila dietro un ritiro che non c’è più', async () => {
	const { turno, trasporto } = await allavoro();
	await turno.invia('Metti il telefono.');
	const id = idDi({ turno, trasporto });
	trasporto.withdrawRifiuta = true;
	turno.ritira(id);
	await attesa();
	await attesa();
	expect(turno.messaggiInAttesa).toHaveLength(1);
	expect(turno.messaggiInAttesa[0]).toMatchObject({ id, stato: 'attesa', chi: 'cli' });
	expect(turno.messaggiInAttesa[0]!.ritiroPerche).toBeUndefined();
	// «Ritira» si può rifare, e questa volta la CLI risponde
	trasporto.withdrawRifiuta = false;
	turno.ritira(id);
	await attesa();
	await attesa();
	expect(composerDraft.text).toBe('Metti il telefono.');
	expect(turno.messaggiInAttesa).toHaveLength(0);
});

test('sesto giro, 1 · la scrittura del file della chat fallisce mentre parte la richiesta di un’altra AI: ciò che si è scritto intanto torna nel campo dopo la richiesta, nell’ordine; niente resta «in attesa» senza un turno', async () => {
	let scrive: ((ok: boolean) => void) | undefined;
	const { turno, trasporto } = nuovo(
		'next-step',
		{},
		{
			scriviFile: () =>
				new Promise<string>((ok, no) => {
					scrive = (bene) => (bene ? ok('chat.md') : no(new Error('il disco non scrive')));
				})
		}
	);
	const prima = turno.invia('Fai una pagina.');
	await attesa();
	scrive?.(true); // (la scrittura di un'altra AI non c'è ancora: la chat comincia con Claude)
	await prima;
	trasporto.manda(ev('model', { model: 'claude-haiku-5' }));
	trasporto.manda(fine());
	await attesa();
	// la persona sceglie Codex a turno finito: la chat si prepara (scrive il file), poi la richiesta
	turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	scrive?.(true);
	await attesa();
	await attesa();
	const secondo = turno.invia('Continua con Codex.');
	await attesa();
	// il file della chat si riscrive prima che parta la richiesta: nel frattempo la persona scrive ancora
	await turno.invia('E scrivi anche questo.');
	expect(turno.messaggiInAttesa).toHaveLength(1);
	expect(turno.messaggiInAttesa[0]).toMatchObject({ chi: 'chat', stato: 'attesa' });
	scrive?.(false);
	await secondo;
	await attesa();
	expect(turno.streaming).toBe(false);
	expect(turno.messaggiInAttesa, 'nessuno resta in attesa senza un turno').toHaveLength(0);
	expect(composerDraft.text).toBe('Continua con Codex.\n\nE scrivi anche questo.');
	expect(trasporto.inviati.map((i) => i.prompt)).toEqual(['Fai una pagina.']);
});

test('sesto giro · «Ferma» premuto mentre la richiesta aspetta il file della chat per l’AI nuova: la ferma appena parte (con la sessione di un turno di prima, non solo alla prima richiesta)', async () => {
	let scrive: ((ok: boolean) => void) | undefined;
	const { turno, trasporto } = nuovo(
		'next-step',
		{},
		{
			scriviFile: () =>
				new Promise<string>((ok, no) => {
					scrive = (bene) => (bene ? ok('chat.md') : no(new Error('il disco non scrive')));
				})
		}
	);
	const prima = turno.invia('Fai una pagina.');
	await attesa();
	scrive?.(true);
	await prima;
	trasporto.manda(ev('model', { model: 'claude-haiku-5' }));
	trasporto.manda(fine());
	await attesa();
	turno.scegliModello('cli:codex:gpt-5.5');
	await attesa();
	scrive?.(true);
	await attesa();
	await attesa();
	// la richiesta per l'AI nuova aspetta di riscrivere il file; «Ferma» arriva adesso
	const seconda = turno.invia('Continua con Codex.');
	await attesa();
	await turno.ferma();
	expect(trasporto.interruzioni, 'non c’è ancora un turno da fermare').toHaveLength(0);
	scrive?.(true);
	await seconda;
	await attesa();
	// il turno è partito e subito fermato
	expect(trasporto.inviati).toHaveLength(2);
	expect(trasporto.interruzioni.length).toBeGreaterThanOrEqual(1);
});
