import { test, expect, beforeEach, afterEach } from 'vitest';
import type {
	Adapter,
	AgentEvent,
	AgentEventListener,
	SendOptions
} from '@reasonance/transport-contract';
import { Turno } from '../src/lib/chat/turno.svelte';
import { startupState } from '../src/lib/transport/startupState.svelte';
import { preferences } from '../src/lib/preferences.svelte';
import { buildModelOptions, type ModelSelection } from '../src/lib/chat/modelSelection';
import { ChatStore } from '../src/lib/chat/chatStore.svelte';

// #417 — il livello di ragionamento. Un tester, 14/12/2026: «non vedo modo di selezionare il livello di reasoning». I
// livelli li dice la CLI per ogni modello (niente elenchi scritti nell'app); la chat ricorda il suo, il turno lo porta.

class TrasportoFinto implements Adapter {
	inviati: SendOptions[] = [];
	async send(o: SendOptions): Promise<string> {
		this.inviati.push(o);
		return o.sessionId ?? 'sess-1';
	}
	async interrupt(): Promise<void> {}
	async stop(): Promise<void> {}
	#ascolto: AgentEventListener | undefined;
	onEvent(l: AgentEventListener) {
		this.#ascolto = l;
		return () => (this.#ascolto = undefined);
	}
	manda(e: AgentEvent): void {
		this.#ascolto?.(e);
	}
}

const CINQUE = ['low', 'medium', 'high', 'xhigh', 'max'];

beforeEach(() => {
	localStorage.clear();
	preferences.setUltimoLivello('');
	// come li dice claude 2.1.348: la voce di Automatico (`default`) porta i suoi livelli; Haiku 4.5 non ne ha
	startupState.setModelli('claude', [
		{ id: 'default', nome: 'Default', descrizione: null, livelli: CINQUE, automatico: true },
		{ id: 'opus', nome: 'Opus 5.5', descrizione: null, livelli: CINQUE },
		{ id: 'haiku', nome: 'Haiku 4.5', descrizione: null }
	]);
	// come li dice codex 0.178.0: livelli e livello di serie per modello; Automatico = il primo dell'elenco
	startupState.setModelli('codex', [
		{
			id: 'gpt-6.3-astra',
			nome: 'GPT-6.3 Astra',
			descrizione: null,
			livelli: ['low', 'medium', 'high'],
			livello_predefinito: 'low'
		},
		{ id: 'gpt-6.2-sol', nome: 'GPT-6.2 Sol', descrizione: null, livelli: ['medium', 'max'] }
	]);
	// opencode: livelli per modello, ma con Automatico non si sa quale modello risponde
	startupState.setModelli('opencode', [
		{ id: 'opencode/muse', nome: 'opencode/muse', descrizione: null, livelli: ['low', 'max'] }
	]);
});

let stacca: (() => void) | undefined;
afterEach(() => {
	stacca?.();
	stacca = undefined;
});

// una chat già cominciata: resta con la sua AI e la sua scelta anche se le sonde delle AI non sono passate
const COMINCIATA = [
	{ id: 'a', role: 'user' as const, blocks: [] },
	{ id: 'b', role: 'assistant' as const, blocks: [] }
];

function chat(
	modelSel: ModelSelection,
	extra: { livello?: string; salvati?: string[]; nuova?: boolean } = {}
) {
	const trasporto = new TrasportoFinto();
	const turno = new Turno({
		adapter: trasporto,
		chatKey: 'chat-livello',
		modelSel,
		...(extra.nuova ? {} : { initialMessages: COMINCIATA, sessionId: 'sess-1' }),
		...(extra.livello ? { livello: extra.livello } : {}),
		onLivello: (l) => extra.salvati?.push(l)
	});
	stacca = turno.ascolta();
	return { turno, trasporto };
}

test('i livelli sono quelli che la CLI dice per il modello scelto, e quelli di Automatico', () => {
	expect(startupState.livelliDi('claude', 'opus').livelli).toEqual(CINQUE);
	expect(startupState.livelliDi('claude', 'default').livelli).toEqual(CINQUE);
	expect(startupState.livelliDi('claude', undefined).livelli).toEqual(CINQUE);
	expect(startupState.livelliDi('claude', 'haiku').livelli).toEqual([]);
	// Codex, Automatico = il primo modello del suo elenco, con il suo livello di serie
	expect(startupState.livelliDi('codex', 'default')).toEqual({
		livelli: ['low', 'medium', 'high'],
		predefinito: 'low'
	});
	expect(startupState.livelliDi('codex', 'gpt-6.2-sol').livelli).toEqual(['medium', 'max']);
	// opencode non dice chi risponde con Automatico: nessun livello lì, sì sul modello scelto
	expect(startupState.livelliDi('opencode', 'default').livelli).toEqual([]);
	expect(startupState.livelliDi('opencode', 'opencode/muse').livelli).toEqual(['low', 'max']);
	// una CLI che non ha detto niente
	expect(startupState.livelliDi('qwen', 'default').livelli).toEqual([]);
});

test('la voce di Automatico della CLI non è un modello del menu', () => {
	const opzioni = buildModelOptions({
		subscription: true,
		enabledModels: {},
		modelInfo: {},
		modelli: startupState.modelli
	});
	const diClaude = opzioni.filter((o) => o.selection.channel === 'subscription');
	expect(diClaude.map((o) => o.selection.channel === 'subscription' && o.selection.model)).toEqual([
		'default',
		'opus',
		'haiku'
	]);
});

test('il livello scelto parte col turno, si salva con la chat, e Automatico va anche lui (per tornare indietro)', async () => {
	const salvati: string[] = [];
	const { turno, trasporto } = chat({ channel: 'subscription', model: 'opus' }, { salvati });
	expect(turno.livello).toBe('default');
	expect(turno.livelliDelModello.livelli).toEqual(CINQUE);
	turno.scegliLivello('xhigh');
	expect(turno.livello).toBe('xhigh');
	expect(salvati).toEqual(['xhigh']);
	await turno.invia('Pensa bene');
	expect(trasporto.inviati.at(-1)!.effort).toBe('xhigh');
	// il turno finisce: scrivere mentre l'AI lavora non apre un turno nuovo (#396)
	trasporto.manda({ type: 'done', id: 'fine-1', sessionId: 'sess-1', status: 'ok' });
	turno.scegliLivello('default');
	await turno.invia('Adesso decidi tu');
	expect(trasporto.inviati.at(-1)!.effort).toBe('default');
	// un livello che il modello non ha non si sceglie
	turno.scegliLivello('ultra');
	expect(turno.livello).toBe('default');
	expect(salvati).toEqual(['xhigh', 'default']);
});

test('cambiando modello il livello resta se il modello nuovo lo ha, se no torna Automatico', () => {
	const { turno } = chat({ channel: 'cli', cli: 'codex', model: 'gpt-6.3-astra' });
	turno.scegliLivello('high');
	expect(turno.livello).toBe('high');
	turno.scegliModello('cli:codex:gpt-6.2-sol');
	expect(turno.livelliDelModello.livelli).toEqual(['medium', 'max']);
	expect(turno.livello).toBe('default');
	// tornando al modello di prima, la scelta della chat torna valida
	turno.scegliModello('cli:codex:gpt-6.3-astra');
	expect(turno.livello).toBe('high');
});

test('una chat riaperta riprende il suo livello; una nuova riparte dall’ultimo scelto', () => {
	const riaperta = chat({ channel: 'subscription', model: 'opus' }, { livello: 'max' });
	expect(riaperta.turno.livello).toBe('max');
	preferences.setUltimoLivello('low');
	const nuova = chat({ channel: 'subscription', model: 'opus' }, { nuova: true });
	expect(nuova.turno.livello).toBe('low');
	// una chat già cominciata senza livello salvato resta Automatico: l'ultimo scelto vale solo per le nuove
	expect(chat({ channel: 'subscription', model: 'opus' }).turno.livello).toBe('default');
	// un modello senza livelli: il controllo non c'è e parte Automatico
	const senza = chat({ channel: 'subscription', model: 'haiku' });
	expect(senza.turno.livelliDelModello.livelli).toEqual([]);
	expect(senza.turno.livello).toBe('default');
});

test('le chiavi API non hanno livelli: il turno non ne porta', async () => {
	const { turno, trasporto } = chat({ channel: 'api', provider: 'groq', modelId: 'llama' });
	expect(turno.livelliDelModello.livelli).toEqual([]);
	await turno.invia('ciao');
	expect(trasporto.inviati.at(-1)!.effort).toBeUndefined();
});

test('il livello si salva con la chat e Automatico lo toglie', () => {
	const store = new ChatStore();
	const id = store.newChat().id;
	store.setLivello(id, 'high');
	expect(store.chats.find((c) => c.id === id)!.livello).toBe('high');
	store.setLivello(id, 'default');
	expect('livello' in store.chats.find((c) => c.id === id)!).toBe(false);
});
