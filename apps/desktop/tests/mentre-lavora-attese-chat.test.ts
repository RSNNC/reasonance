import { test, expect, beforeEach } from 'vitest';
import { ChatStore } from '../src/lib/chat/chatStore.svelte';

// #396, giudizio dell'app 2 e 3: i messaggi che la persona ha scritto mentre l'AI lavora restano della loro chat. Si salvano con lei finché aspettano; lasciata la chat, o chiusa
// l'app, la CLI si è fermata e non c'è niente che li possa prendere: tornano nella bozza della chat, prima di ciò che c'è già, e la chat si ricorda quanti per dirlo una volta.

beforeEach(() => localStorage.clear());

const salvate = () =>
	JSON.parse(localStorage.getItem('reasonance.chats.v1') ?? '[]') as { attese?: string[] }[];

test('i messaggi in attesa si salvano con la chat, senza toccare l’ora, e spariscono dal file quando non ce ne sono più', () => {
	const s = new ChatStore();
	const c = s.newChat();
	const ora = c.updatedAt;
	s.setAttese(c.id, ['Primo.', 'Secondo.']);
	expect(s.current?.attese).toEqual(['Primo.', 'Secondo.']);
	expect(s.current?.updatedAt, 'scrivere non riordina la barra').toBe(ora);
	expect(salvate()[0]?.attese).toEqual(['Primo.', 'Secondo.']);
	s.setAttese(c.id, []);
	expect(s.current?.attese).toBeUndefined();
	expect(salvate()[0]?.attese).toBeUndefined();
});

test('lasciata la chat e poi riaperta: i messaggi tornano nella bozza, prima di ciò che c’è già, e la chat dice quanti', () => {
	const s = new ChatStore();
	const a = s.newChat();
	s.setDraft(a.id, 'Una cosa che stavo scrivendo.');
	s.setAttese(a.id, ['Primo.', 'Secondo.']);
	// «Nuova chat»: si lascia la prima, che resta con i suoi messaggi in attesa
	s.newChat();
	expect(s.chats.find((c) => c.id === a.id)?.attese).toEqual(['Primo.', 'Secondo.']);
	expect(s.chats.find((c) => c.id === a.id)?.draft).toBe('Una cosa che stavo scrivendo.');
	// si torna alla prima
	s.select(a.id);
	expect(s.current?.draft).toBe('Primo.\n\nSecondo.\n\nUna cosa che stavo scrivendo.');
	expect(s.current?.attese).toBeUndefined();
	expect(s.current?.attesaTornata).toBe(2);
	// la chat lo dice una volta
	s.attesaTornataDetta(a.id);
	expect(s.current?.attesaTornata).toBeUndefined();
});

test('selezionare la chat in cui si è: niente da restituire (i suoi messaggi in attesa sono vivi)', () => {
	const s = new ChatStore();
	const a = s.newChat();
	s.setAttese(a.id, ['Aspetto ancora.']);
	s.select(a.id);
	expect(s.current?.attese).toEqual(['Aspetto ancora.']);
	expect(s.current?.draft).toBeUndefined();
	expect(s.current?.attesaTornata).toBeUndefined();
});

test('l’app si riapre: ciò che aspettava alla chiusura è nella bozza della sua chat', () => {
	const prima = new ChatStore();
	const a = prima.newChat();
	prima.setAttese(a.id, ['Aspettavo.']);
	// chiusura: il file della chat è quello che c'è
	const dopo = new ChatStore();
	expect(dopo.chats.find((c) => c.id === a.id)?.draft).toBe('Aspettavo.');
	expect(dopo.chats.find((c) => c.id === a.id)?.attese).toBeUndefined();
	expect(dopo.chats.find((c) => c.id === a.id)?.attesaTornata).toBe(1);
});

test('eliminata la chat corrente, la vicina che aveva messaggi in attesa li ritrova nella bozza', () => {
	const s = new ChatStore();
	const a = s.newChat();
	s.setAttese(a.id, ['Dalla prima.']);
	const b = s.newChat();
	s.deleteChat(b.id);
	expect(s.currentId).toBe(a.id);
	expect(s.current?.draft).toBe('Dalla prima.');
	expect(s.current?.attesaTornata).toBe(1);
});
