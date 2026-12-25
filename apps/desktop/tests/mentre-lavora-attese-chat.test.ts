import { test, expect, beforeEach } from 'vitest';
import { ChatStore } from '../src/lib/chat/chatStore.svelte';
import { ArchivioFinto, Disco } from './aiuti/archivio-finto';

// #396, giudizio dell'app 2 e 3: i messaggi che la persona ha scritto mentre l'AI lavora restano della loro chat. Si salvano con lei finché aspettano; lasciata la chat, o chiusa
// l'app, la CLI si è fermata e non c'è niente che li possa prendere: tornano nella bozza della chat, prima di ciò che c'è già, e la chat si ricorda quanti per dirlo una volta.

beforeEach(() => localStorage.clear());

const salvate = () =>
	JSON.parse(localStorage.getItem('reasonance.chats.v1') ?? '[]') as {
		attese?: { id: string; testo: string }[];
	}[];
/** Messaggi in attesa con il loro id (in chat si riconoscono dall'id, mai dal testo). */
const m = (...testi: string[]) => testi.map((testo, i) => ({ id: `m${i + 1}`, testo }));
const testi = (x?: { testo: string }[]) => x?.map((y) => y.testo);

test('i messaggi in attesa si salvano con la chat, senza toccare l’ora, e spariscono dal file quando non ce ne sono più', () => {
	const s = new ChatStore();
	const c = s.newChat();
	const ora = c.updatedAt;
	s.setAttese(c.id, m('Primo.', 'Secondo.'));
	expect(s.current?.attese).toEqual(m('Primo.', 'Secondo.'));
	expect(s.current?.updatedAt, 'scrivere non riordina la barra').toBe(ora);
	expect(salvate()[0]?.attese).toEqual(m('Primo.', 'Secondo.'));
	s.setAttese(c.id, []);
	expect(s.current?.attese).toBeUndefined();
	expect(salvate()[0]?.attese).toBeUndefined();
});

test('lasciata la chat e poi riaperta: i messaggi tornano nella bozza, prima di ciò che c’è già, e la chat dice quanti', () => {
	const s = new ChatStore();
	const a = s.newChat();
	s.setDraft(a.id, 'Una cosa che stavo scrivendo.');
	s.setAttese(a.id, m('Primo.', 'Secondo.'));
	// «Nuova chat»: si lascia la prima, che resta con i suoi messaggi in attesa
	s.newChat();
	expect(s.chats.find((c) => c.id === a.id)?.attese).toEqual(m('Primo.', 'Secondo.'));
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
	s.setAttese(a.id, m('Aspetto ancora.'));
	s.select(a.id);
	expect(s.current?.attese).toEqual(m('Aspetto ancora.'));
	expect(s.current?.draft).toBeUndefined();
	expect(s.current?.attesaTornata).toBeUndefined();
});

test('l’app si riapre: ciò che aspettava alla chiusura è nella bozza della sua chat', () => {
	const prima = new ChatStore();
	const a = prima.newChat();
	prima.setAttese(a.id, m('Aspettavo.'));
	// chiusura: il file della chat è quello che c'è
	const dopo = new ChatStore();
	expect(dopo.chats.find((c) => c.id === a.id)?.draft).toBe('Aspettavo.');
	expect(dopo.chats.find((c) => c.id === a.id)?.attese).toBeUndefined();
	expect(dopo.chats.find((c) => c.id === a.id)?.attesaTornata).toBe(1);
});

test('eliminata la chat corrente, la vicina che aveva messaggi in attesa li ritrova nella bozza', () => {
	const s = new ChatStore();
	const a = s.newChat();
	s.setAttese(a.id, m('Dalla prima.'));
	const b = s.newChat();
	s.deleteChat(b.id);
	expect(s.currentId).toBe(a.id);
	expect(s.current?.draft).toBe('Dalla prima.');
	expect(s.current?.attesaTornata).toBe(1);
});

test('terza revisione, 4 · l’app si riapre con un messaggio che aspettava: a ogni scrittura sul disco il testo c’è (nelle attese del file della chat, o nella bozza), e alla fine è nella bozza una volta sola', async () => {
	const disco = new Disco();
	const prima = new ChatStore({ archivio: new ArchivioFinto(disco), chats: [] });
	const c = prima.newChat();
	prima.setAttese(c.id, m('Aspettavo.'));
	await prima.inPari();
	// l'app è morta: si riapre sullo stesso disco
	const coperto = () =>
		testi(disco.chats.get(c.id)?.attese)?.includes('Aspettavo.') ||
		(disco.bozze[c.id] ?? '').split('\n\n').includes('Aspettavo.');
	const letti: boolean[] = [];
	disco.dopoScrittura = () => letti.push(coperto());
	const dopo = new ChatStore({ archivio: new ArchivioFinto(disco), chats: disco.leggi() });
	await dopo.inPari();
	expect(letti.length, 'ha scritto qualcosa').toBeGreaterThan(0);
	expect(letti.every(Boolean), 'a nessuna scrittura il testo è da nessuna parte').toBe(true);
	expect(dopo.chats[0]?.draft).toBe('Aspettavo.');
	expect(disco.chats.get(c.id)?.attese).toBeUndefined();
	expect(disco.bozze[c.id]).toBe('Aspettavo.');
});

test('terza revisione, 4 · un messaggio tornato nel campo dal vivo: la bozza è sul disco prima che il file della chat tolga le attese', async () => {
	const disco = new Disco();
	const store = new ChatStore({ archivio: new ArchivioFinto(disco), chats: [] });
	const c = store.newChat();
	store.setAttese(c.id, m('Torno.'));
	await store.inPari();
	const letti: boolean[] = [];
	disco.dopoScrittura = () =>
		letti.push(
			testi(disco.chats.get(c.id)?.attese)?.includes('Torno.') ||
				(disco.bozze[c.id] ?? '').split('\n\n').includes('Torno.')
		);
	store.rimettiNellaBozza(c.id, m('Torno.'));
	store.setAttese(c.id, []);
	await store.inPari();
	expect(letti.length).toBeGreaterThan(0);
	expect(letti.every(Boolean)).toBe(true);
	expect(disco.bozze[c.id]).toBe('Torno.');
	expect(disco.chats.get(c.id)?.attese).toBeUndefined();
});

// ── Quinto giro (quarta revisione, 063dc6b): i messaggi in attesa si riconoscono dal loro id, mai dal testo ──

test('quinto giro, 2 · due messaggi uguali («ok») in attesa tornano tutti e due nel campo, anche se la persona ha già scritto «ok» nella bozza', () => {
	const s = new ChatStore();
	const a = s.newChat();
	s.setDraft(a.id, 'ok');
	s.setAttese(a.id, [
		{ id: 'x1', testo: 'ok' },
		{ id: 'x2', testo: 'ok' }
	]);
	s.newChat();
	s.select(a.id);
	expect(s.current?.draft).toBe('ok\n\nok\n\nok');
	expect(s.current?.attesaTornata).toBe(2);
});

test('quinto giro, 2 · l’app si riapre fra la scrittura della bozza e quella del file: il testo che era già nella bozza non si rimette, uno uguale scritto dalla persona sì', async () => {
	const disco = new Disco();
	const prima = new ChatStore({ archivio: new ArchivioFinto(disco), chats: [] });
	const c = prima.newChat();
	prima.setAttese(c.id, [
		{ id: 'x1', testo: 'ok' },
		{ id: 'x2', testo: 'ok' }
	]);
	await prima.inPari();
	// il primo «ok» torna nel campo; l'app muore dopo la scrittura della bozza e prima di quella del file della chat (senza le attese)
	prima.rimettiNellaBozza(c.id, [{ id: 'x1', testo: 'ok' }]);
	prima.setAttese(c.id, [{ id: 'x2', testo: 'ok' }]);
	await prima.inPari();
	const copiaDisco = new Disco();
	copiaDisco.chats = new Map(
		[...disco.chats].map(([k, v]) => [k, structuredClone({ ...v, attese: v.attese })])
	);
	copiaDisco.bozze = { ...disco.bozze };
	// lo stato di mezzo: la bozza ha già il primo «ok», il file della chat ha ancora tutte e due le attese, il primo con la bozza in cui era stato messo
	const file = copiaDisco.chats.get(c.id)!;
	file.attese = [
		{ id: 'x1', testo: 'ok', nellaBozza: 'ok' },
		{ id: 'x2', testo: 'ok' }
	];
	copiaDisco.bozze[c.id] = 'ok';
	const dopo = new ChatStore({
		archivio: new ArchivioFinto(copiaDisco),
		chats: copiaDisco.leggi()
	});
	await dopo.inPari();
	// uno è già nella bozza (non si rimette), l'altro no: due «ok» in tutto
	expect(dopo.chats[0]?.draft).toBe('ok\n\nok');
	expect(copiaDisco.chats.get(c.id)?.attese).toBeUndefined();
});

test('quinto giro, 2 · i file di prima salvavano solo i testi: si riaprono lo stesso', () => {
	localStorage.setItem(
		'reasonance.chats.v1',
		JSON.stringify([
			{
				id: 'vecchia',
				title: 'Vecchia',
				messages: [],
				createdAt: 1,
				updatedAt: 1,
				attese: ['Primo.', 'Primo.']
			}
		])
	);
	const s = new ChatStore();
	expect(s.chats[0]?.draft).toBe('Primo.\n\nPrimo.');
	expect(s.chats[0]?.attesaTornata).toBe(2);
});
