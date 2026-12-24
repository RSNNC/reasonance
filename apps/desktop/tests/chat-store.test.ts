import { test, expect, beforeEach } from 'vitest';
import { ChatStore } from '../src/lib/chat/chatStore.svelte';
import type { UiMessage } from '../src/lib/chat/types';

beforeEach(() => localStorage.clear());

test('newChat crea e seleziona; ensureCurrent non duplica', () => {
	const s = new ChatStore();
	expect(s.chats).toHaveLength(0);
	const c = s.newChat();
	expect(s.currentId).toBe(c.id);
	expect(s.chats).toHaveLength(1);
	const cur = s.ensureCurrent();
	expect(cur.id).toBe(c.id);
	expect(s.chats).toHaveLength(1);
});

test('titolo dal primo messaggio (normalizzato) e non sovrascrive un titolo già impostato', () => {
	const s = new ChatStore();
	const c = s.newChat();
	s.setTitleFromFirstMessage(c.id, '  Ciao   Claude  ');
	expect(s.current?.title).toBe('Ciao Claude');
	s.setTitleFromFirstMessage(c.id, 'qualcos altro');
	expect(s.current?.title).toBe('Ciao Claude');
});

test('renameChat: cambia il titolo (normalizzato); vuoto o uguale = no-op', () => {
	const s = new ChatStore();
	const c = s.newChat();
	s.setTitleFromFirstMessage(c.id, 'Vecchio');
	s.renameChat(c.id, '  Nuovo   Nome  ');
	expect(s.current?.title).toBe('Nuovo Nome');
	const at = s.current?.updatedAt;
	s.renameChat(c.id, '   '); // vuoto → nessun cambio
	expect(s.current?.title).toBe('Nuovo Nome');
	s.renameChat(c.id, 'Nuovo Nome'); // identico → no touch
	expect(s.current?.updatedAt).toBe(at);
});

test('#196 setDraft: persiste la bozza per-chat, la azzera col vuoto, senza toccare updatedAt', () => {
	const s = new ChatStore();
	const c = s.newChat();
	const at = c.updatedAt;
	s.setDraft(c.id, 'ciao a metà');
	expect(s.current?.draft).toBe('ciao a metà');
	// Digitare NON deve riordinare la sidebar (updatedAt invariato).
	expect(s.current?.updatedAt).toBe(at);
	// Ricaricata da localStorage: la bozza sopravvive (anche a un riavvio).
	expect(new ChatStore().current?.draft).toBe('ciao a metà');
	// Vuoto → nessuna bozza (non sporca lo storage con stringhe vuote).
	s.setDraft(c.id, '');
	expect(s.current?.draft).toBeUndefined();
	expect(new ChatStore().current?.draft).toBeUndefined();
});

test('select cambia la chat corrente', () => {
	const s = new ChatStore();
	const a = s.newChat();
	const b = s.newChat();
	expect(s.currentId).toBe(b.id);
	s.select(a.id);
	expect(s.currentId).toBe(a.id);
});

test('deleteChat: rimuove la chat, sceglie la vicina come corrente e persiste', () => {
	const s = new ChatStore();
	const a = s.newChat();
	const b = s.newChat();
	const c = s.newChat(); // ordine (unshift): [c, b, a], corrente = c
	expect(s.chats.map((x) => x.id)).toEqual([c.id, b.id, a.id]);
	expect(s.currentId).toBe(c.id);

	// Elimina la CORRENTE (c) → passa alla vicina (b, che ora è in cima).
	s.deleteChat(c.id);
	expect(s.chats.map((x) => x.id)).toEqual([b.id, a.id]);
	expect(s.currentId).toBe(b.id);

	// Persistenza: una nuova istanza rilegge la lista senza c.
	const reloaded = new ChatStore();
	expect(reloaded.chats.map((x) => x.id)).toEqual([b.id, a.id]);

	// Elimina una NON corrente (a) → la corrente (b) resta.
	s.deleteChat(a.id);
	expect(s.currentId).toBe(b.id);

	// Elimina l'ultima → nessuna corrente.
	s.deleteChat(b.id);
	expect(s.chats).toHaveLength(0);
	expect(s.currentId).toBeNull();

	// Id inesistente → no-op.
	s.deleteChat('mai-esistito');
	expect(s.chats).toHaveLength(0);
});

test('persistenza: una nuova istanza rilegge chat, sessionId, cartella e messaggi da localStorage', () => {
	const msgs: UiMessage[] = [{ id: 'm1', role: 'user', blocks: [] }];
	const s1 = new ChatStore();
	const c = s1.newChat();
	s1.setTitleFromFirstMessage(c.id, 'Persistimi');
	s1.setSessionId(c.id, 'sess-xyz');
	s1.setProjectDir(c.id, '/dati/reasonance/projects/Persistimi');
	s1.setMessages(c.id, msgs);

	const s2 = new ChatStore();
	const r = s2.chats.find((x) => x.id === c.id);
	expect(r?.title).toBe('Persistimi');
	expect(r?.sessionId).toBe('sess-xyz');
	expect(r?.projectDir).toBe('/dati/reasonance/projects/Persistimi');
	expect(r?.messages).toHaveLength(1);
});

test('setProjectDir registra la cartella una sola volta (no touch inutili)', () => {
	const s = new ChatStore();
	const c = s.newChat();
	s.setProjectDir(c.id, '/p/uno');
	expect(s.chats.find((x) => x.id === c.id)?.projectDir).toBe('/p/uno');
	const before = s.chats.find((x) => x.id === c.id)?.updatedAt;
	s.setProjectDir(c.id, '/p/uno'); // stesso valore → nessun aggiornamento
	expect(s.chats.find((x) => x.id === c.id)?.updatedAt).toBe(before);
});

test('#350 setModelSel: il modello della chat cambia e si salva; lo stesso non tocca niente', async () => {
	const s = new ChatStore();
	const c = s.newChat();
	s.setModelSel(c.id, { channel: 'subscription', model: 'opus' });
	expect(s.current?.modelSel).toEqual({ channel: 'subscription', model: 'opus' });
	s.setModelSel(c.id, { channel: 'subscription', model: 'sonnet' });
	expect(s.current?.modelSel).toEqual({ channel: 'subscription', model: 'sonnet' });
	const prima = s.current?.updatedAt;
	await new Promise((r) => setTimeout(r, 5));
	s.setModelSel(c.id, { channel: 'subscription', model: 'sonnet' });
	expect(s.current?.updatedAt).toBe(prima);
});

// #287: ricaricando l'app si torna alla chat in cui si era, non alla più recente.
test('#287 la chat aperta si ricorda: al ricaricamento è quella, non la più recente', () => {
	const s = new ChatStore();
	const a = s.newChat();
	const b = s.newChat(); // la più recente
	s.select(a.id);
	const dopo = new ChatStore(); // le chat tornano da localStorage, come al ricaricamento
	expect(dopo.chats.map((c) => c.id)).toEqual([b.id, a.id]);
	expect(dopo.currentId).toBe(a.id);
});

test('#287 una chat che non c’è più (eliminata, o il primo avvio) non rompe: si riparte dalla più recente', () => {
	const s = new ChatStore();
	const a = s.newChat();
	const b = s.newChat();
	s.select(a.id);
	s.deleteChat(a.id); // la chat aperta se ne va: la vicina diventa quella ricordata
	expect(s.currentId).toBe(b.id);
	expect(new ChatStore().currentId).toBe(b.id);
	localStorage.setItem('reasonance-ultima-chat', 'non-esiste');
	expect(new ChatStore().currentId).toBe(b.id);
	localStorage.clear();
	expect(new ChatStore().chats).toHaveLength(0); // niente chat, niente chat aperta
});

// #345, revisione del codice (1): una chat di prima (una `sessionId`, niente `sessioni`) che passa a un'altra AI non perde la sessione della prima AI.
test('#345 una chat di prima che passa a un’altra AI: la sessione della prima AI resta, con fin dove ha visto la chat', () => {
	const s = new ChatStore();
	const c = s.newChat();
	const domanda = (id: string, scelta?: string): UiMessage => ({
		id,
		role: 'user',
		blocks: [],
		...(scelta ? { scelta } : {})
	});
	const risposta = (id: string, scelta?: string): UiMessage => ({
		id,
		role: 'assistant',
		blocks: [],
		...(scelta ? { scelta } : {})
	});
	s.setSessionId(c.id, 'claude-vecchia'); // com'era prima del #345: nessuna `sessioni`
	// la chat di prima ha due messaggi; con l'AI nuova arriva la domanda con la sua scelta
	s.setMessages(c.id, [domanda('a'), risposta('b'), domanda('c', 'cli:codex:gpt-5.5')]);
	s.setSessioneAi(c.id, 'cli:codex', { sessionId: 'codex-1', visto: 2 });
	const dopo = s.chats.find((x) => x.id === c.id)!;
	expect(dopo.sessioni).toEqual({
		sub: { sessionId: 'claude-vecchia', visto: 1 },
		'cli:codex': { sessionId: 'codex-1', visto: 2 }
	});
	// lo specchio segue l'AI che ha parlato adesso
	expect(dopo.sessionId).toBe('codex-1');
	// riaperta da un'altra vita dell'app, la chat ha ancora le due sessioni
	expect(new ChatStore().chats.find((x) => x.id === c.id)?.sessioni).toEqual(dopo.sessioni);
});

test('#345 una chat di prima che resta con la sua AI: nessuna sessione inventata', () => {
	const s = new ChatStore();
	const c = s.newChat();
	s.setSessionId(c.id, 'claude-vecchia');
	s.setMessages(c.id, [{ id: 'a', role: 'user', blocks: [] }]);
	s.setSessioneAi(c.id, 'sub', { sessionId: 'claude-nuova', visto: 1 });
	expect(s.chats.find((x) => x.id === c.id)?.sessioni).toEqual({
		sub: { sessionId: 'claude-nuova', visto: 1 }
	});
});
