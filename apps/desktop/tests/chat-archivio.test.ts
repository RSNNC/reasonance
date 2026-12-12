import { test, expect, beforeEach } from 'vitest';
import {
	attesaDelTentativo,
	ChatStore,
	RITARDO_BOZZE_MS,
	type Chat
} from '../src/lib/chat/chatStore.svelte';
import { archivioTauri, CHIAVE_LOCALSTORAGE, type ArchivioChat } from '../src/lib/chat/archivio';
import type { UiMessage } from '../src/lib/chat/types';

// #308 P-03 — lo store sull'archivio su disco: una chat alla volta, in coda per chat, bozze a parte,
// errori detti. E il primo avvio, che porta dentro le chat di localStorage senza perderne una.

beforeEach(() => localStorage.clear());

const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));

function archivioFinto(ritardo = 0) {
	const registro: string[] = [];
	const salvate: Chat[] = [];
	const bozze: Record<string, string>[] = [];
	let errore: Error | null = null;
	/** Le chat che il disco rifiuta (le altre si salvano), e le volte che ci hanno provato. */
	const rotte = new Set<string>();
	const tentativiChat: Record<string, number> = {};
	let erroreBozze: Error | null = null;
	let tentativiBozze = 0;
	let erroreElimina: Error | null = null;
	let tentativiElimina = 0;
	const archivio: ArchivioChat = {
		async salvaChat(c) {
			registro.push(`inizio ${c.id}`);
			tentativiChat[c.id] = (tentativiChat[c.id] ?? 0) + 1;
			await pausa(ritardo);
			if (errore) throw errore;
			if (rotte.has(c.id)) throw new Error(`disco pieno (${c.id})`);
			salvate.push(c);
			registro.push(`fine ${c.id}`);
		},
		async eliminaChat(id) {
			registro.push(`elimina ${id}`);
			tentativiElimina++;
			if (erroreElimina) throw erroreElimina;
		},
		async salvaBozze(b) {
			tentativiBozze++;
			if (erroreBozze) throw erroreBozze;
			bozze.push(b);
		}
	};
	return {
		archivio,
		registro,
		salvate,
		bozze,
		rotte,
		tentativi: {
			chat: (id: string) => tentativiChat[id] ?? 0,
			bozze: () => tentativiBozze,
			elimina: () => tentativiElimina
		},
		fallisci: (e: Error | null) => {
			errore = e;
		},
		fallisciBozze: (e: Error | null) => {
			erroreBozze = e;
		},
		fallisciElimina: (e: Error | null) => {
			erroreElimina = e;
		}
	};
}

test('più modifiche nello stesso giro = un salvataggio solo, con lo stato finale', async () => {
	const f = archivioFinto();
	const s = new ChatStore({ archivio: f.archivio, chats: [] });
	const c = s.newChat();
	s.setTitleFromFirstMessage(c.id, 'Ciao');
	s.setSessionId(c.id, 'sid-1');
	await s.inPari();
	expect(f.salvate).toHaveLength(1);
	expect(f.salvate[0]).toMatchObject({ id: c.id, title: 'Ciao', sessionId: 'sid-1' });
});

test('salvare non ricopia i messaggi: si scrive la copia che la conversazione ha già fatto', async () => {
	// con 240 messaggi ogni copia costava decine di millisecondi, e all'invio i salvataggi sono quattro o cinque
	const f = archivioFinto();
	const s = new ChatStore({ archivio: f.archivio, chats: [] });
	const c = s.newChat();
	await s.inPari();
	const copia: UiMessage[] = [
		{ id: 'm1', role: 'user', blocks: [], at: 1 },
		{ id: 'm2', role: 'assistant', blocks: [], at: 2 }
	];
	s.setMessages(c.id, copia);
	s.setSessionId(c.id, 'sid-3');
	await s.inPari();
	const scritta = f.salvate.at(-1)!;
	expect(scritta.messages, 'gli stessi messaggi, non una copia nuova').toBe(copia);
	expect(scritta).toMatchObject({ id: c.id, sessionId: 'sid-3', title: 'Nuova chat' });
	// il resto è una copia semplice: cambiare la chat dopo non cambia ciò che è stato scritto
	s.renameChat(c.id, 'Dopo');
	expect(scritta.title).toBe('Nuova chat');
});

test('una chat caricata dal disco (senza copia della conversazione) si salva intera', async () => {
	const f = archivioFinto();
	const m: UiMessage = { id: 'v1', role: 'user', blocks: [], at: 1 };
	const s = new ChatStore({
		archivio: f.archivio,
		chats: [{ id: 'c-vecchia', title: 'Vecchia', createdAt: 1, updatedAt: 1, messages: [m] }]
	});
	s.renameChat('c-vecchia', 'Rinominata');
	await s.inPari();
	expect(f.salvate.at(-1)).toMatchObject({ title: 'Rinominata', messages: [{ id: 'v1' }] });
});

test('mentre un salvataggio è in corso, i successivi aspettano e ne parte UNO, col più recente', async () => {
	const f = archivioFinto(40);
	const s = new ChatStore({ archivio: f.archivio, chats: [] });
	const c = s.newChat();
	await pausa(5); // il primo salvataggio è partito
	s.setTitleFromFirstMessage(c.id, 'Primo');
	s.setSessionId(c.id, 'sid-2');
	s.renameChat(c.id, 'Rinominata');
	await s.inPari();
	expect(f.salvate).toHaveLength(2);
	expect(f.salvate[1]).toMatchObject({ title: 'Rinominata', sessionId: 'sid-2' });
	expect(f.registro).toEqual([`inizio ${c.id}`, `fine ${c.id}`, `inizio ${c.id}`, `fine ${c.id}`]);
});

test("eliminare durante un salvataggio: l'eliminazione viene DOPO, e niente riscrive la chat", async () => {
	const f = archivioFinto(40);
	const s = new ChatStore({ archivio: f.archivio, chats: [] });
	const c = s.newChat();
	await pausa(5);
	s.setTitleFromFirstMessage(c.id, 'Da buttare'); // salvataggio in coda…
	s.deleteChat(c.id); // …che non deve più partire
	await s.inPari();
	expect(f.registro).toEqual([`inizio ${c.id}`, `fine ${c.id}`, `elimina ${c.id}`]);
});

test('digitare non riscrive le chat: le bozze si salvano una volta, dopo che chi scrive si ferma', async () => {
	const f = archivioFinto();
	const s = new ChatStore({ archivio: f.archivio, chats: [] });
	const c = s.newChat();
	await s.inPari();
	f.salvate.length = 0;
	for (const testo of ['c', 'ci', 'cia', 'ciao']) s.setDraft(c.id, testo);
	await pausa(RITARDO_BOZZE_MS / 2);
	expect(f.bozze).toHaveLength(0);
	await pausa(RITARDO_BOZZE_MS);
	expect(f.bozze).toEqual([{ [c.id]: 'ciao' }]);
	expect(f.salvate).toHaveLength(0);
});

test('un salvataggio fallito si DICE; il primo che riesce toglie l’avviso', async () => {
	const f = archivioFinto();
	const s = new ChatStore({ archivio: f.archivio, chats: [] });
	f.fallisci(new Error('disco pieno'));
	const c = s.newChat();
	await s.inPari();
	expect(s.erroreSalvataggio).toContain('disco pieno');
	f.fallisci(null);
	s.renameChat(c.id, 'Di nuovo');
	await s.inPari();
	expect(s.erroreSalvataggio).toBeNull();
});

// ── #390 — l'avviso dell'archivio non sparisce e torna, e l'app riprova da sola ─────────────────────────

/** Attese brevi per le prove (di serie 2 s, raddoppia, fino a un minuto). */
const SVELTO = { prima: 15, max: 120 };

/** Aspetta che `cond` sia vera (le prove con i tentativi) senza fidarsi di una pausa fissa. */
async function entro(cond: () => boolean, ms = 3000): Promise<void> {
	const fine = Date.now() + ms;
	while (!cond()) {
		if (Date.now() > fine) throw new Error('la condizione non si è avverata in tempo');
		await pausa(5);
	}
}

test('#390 un salvataggio delle BOZZE riuscito non toglie l’avviso delle CHAT che non si salvano', async () => {
	const f = archivioFinto();
	const s = new ChatStore({ archivio: f.archivio, chats: [], attesaMs: SVELTO });
	f.fallisci(new Error('disco pieno'));
	const c = s.newChat();
	await s.inPari();
	expect(s.erroreSalvataggio).toContain('disco pieno');
	// la persona scrive: le bozze (un file a parte) si salvano bene. Le chat no: l'avviso resta
	s.setDraft(c.id, 'una bozza');
	await s.salvaBozzeOra();
	expect(f.bozze.length).toBe(1);
	expect(s.erroreSalvataggio, 'le chat non sono salvate: l’avviso resta').toContain('disco pieno');
});

test('#390 la chat B che si salva non toglie l’avviso della chat A che non si salva', async () => {
	const f = archivioFinto();
	const s = new ChatStore({
		archivio: f.archivio,
		chats: [],
		attesaMs: { prima: 1000, max: 1000 }
	});
	const a = s.newChat();
	await s.inPari();
	f.rotte.add(a.id);
	s.renameChat(a.id, 'A rotta');
	await s.inPari();
	expect(s.erroreSalvataggio).toContain(a.id);
	const b = s.newChat();
	await s.inPari();
	expect(f.salvate.some((x) => x.id === b.id)).toBe(true);
	expect(s.erroreSalvataggio, 'B è salvata, A no').toContain(a.id);
});

test('#390 le chat che non si salvano si riprovano da sole, e l’avviso se ne va quando sono sul disco', async () => {
	const f = archivioFinto();
	const s = new ChatStore({ archivio: f.archivio, chats: [], attesaMs: SVELTO });
	const c = s.newChat();
	await s.inPari();
	f.rotte.add(c.id);
	s.renameChat(c.id, 'Da salvare');
	await entro(() => s.erroreSalvataggio !== null);
	// nessuno tocca niente: l'app riprova
	await entro(() => f.tentativi.chat(c.id) >= 4);
	expect(s.erroreSalvataggio, 'finché il disco rifiuta, l’avviso resta').not.toBeNull();
	f.rotte.delete(c.id); // il disco è di nuovo buono
	await entro(() => s.erroreSalvataggio === null);
	expect(f.salvate.at(-1)).toMatchObject({ id: c.id, title: 'Da salvare' });
});

test('#390 le bozze che non si salvano hanno il loro avviso e si riprovano da sole', async () => {
	const f = archivioFinto();
	const s = new ChatStore({ archivio: f.archivio, chats: [], attesaMs: SVELTO });
	const c = s.newChat();
	await s.inPari();
	f.fallisciBozze(new Error('bozze: permesso negato'));
	s.setDraft(c.id, 'scrivo');
	await s.salvaBozzeOra();
	expect(s.erroreSalvataggio).toContain('permesso negato');
	// una chat che si salva bene non lo toglie
	s.renameChat(c.id, 'Un altro titolo');
	await s.inPari();
	expect(s.erroreSalvataggio, 'solo le bozze sono salvate male: resta').toContain(
		'permesso negato'
	);
	await entro(() => f.tentativi.bozze() >= 3);
	f.fallisciBozze(null);
	await entro(() => s.erroreSalvataggio === null);
	expect(f.bozze.at(-1)).toEqual({ [c.id]: 'scrivo' });
});

test('#390 anche eliminare una chat che il disco non toglie si riprova, e l’avviso resta finché non è tolta', async () => {
	const f = archivioFinto();
	const s = new ChatStore({ archivio: f.archivio, chats: [], attesaMs: SVELTO });
	const c = s.newChat();
	await s.inPari();
	f.fallisciElimina(new Error('file in uso'));
	s.deleteChat(c.id);
	await entro(() => s.erroreSalvataggio !== null);
	await entro(() => f.tentativi.elimina() >= 3);
	expect(s.erroreSalvataggio).toContain('file in uso');
	f.fallisciElimina(null);
	await entro(() => s.erroreSalvataggio === null);
});

test('#390 l’attesa fra un tentativo e l’altro cresce (raddoppia) e si ferma al massimo', () => {
	expect(
		[0, 1, 2, 3, 4, 5, 6].map((n) => attesaDelTentativo(n, { prima: 2000, max: 60_000 }))
	).toEqual([2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000]);
	expect(attesaDelTentativo(50, { prima: 2000, max: 60_000 })).toBe(60_000);
});

test('#390 chiudere la finestra o spegnere lo store ferma i nuovi tentativi (niente timer orfani)', async () => {
	const f = archivioFinto();
	const s = new ChatStore({ archivio: f.archivio, chats: [], attesaMs: SVELTO });
	const c = s.newChat();
	await s.inPari();
	f.rotte.add(c.id);
	s.renameChat(c.id, 'x');
	await entro(() => f.tentativi.chat(c.id) >= 2);
	s.smetti();
	const fermo = f.tentativi.chat(c.id);
	await pausa(SVELTO.max * 3);
	expect(f.tentativi.chat(c.id)).toBe(fermo);
});

// ── Il primo avvio: la migrazione da localStorage ──────────────────────────────────────────────

const vecchie: Chat[] = [
	{ id: 'a', title: 'Vecchia A', createdAt: 1, updatedAt: 1, messages: [], draft: 'bozza A' },
	{ id: 'b', title: 'Vecchia B', createdAt: 2, updatedAt: 2, messages: [] }
];

/** Un Rust finto: tiene le chat in memoria, come le terrebbe sul disco. */
function rustFinto(opzioni: { perdeLaB?: boolean; caricaRotto?: boolean } = {}) {
	const disco = new Map<string, Chat>();
	const bozze: Record<string, string> = {};
	const chiamate: string[] = [];
	const invoke = async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
		chiamate.push(cmd);
		if (cmd === 'archivio_carica') {
			if (opzioni.caricaRotto) throw new Error('permesso negato');
			return { chats: [...disco.values()], bozze: { ...bozze }, illeggibili: [] } as T;
		}
		if (cmd === 'archivio_migra') {
			for (const c of JSON.parse(args?.json as string) as Chat[]) {
				if (opzioni.perdeLaB && c.id === 'b') continue;
				const { draft, ...resto } = c;
				disco.set(c.id, resto);
				if (draft) bozze[c.id] = draft;
			}
			return { scritte: disco.size, giaPresenti: 0, scartate: 0 } as T;
		}
		throw new Error(`comando inatteso ${cmd}`);
	};
	return { invoke, disco, chiamate };
}

test('primo avvio: le chat di localStorage passano sul disco, con le bozze, e la vecchia voce se ne va', async () => {
	localStorage.setItem(CHIAVE_LOCALSTORAGE, JSON.stringify(vecchie));
	const r = rustFinto();
	const carico = await archivioTauri(r.invoke).carica();
	expect(r.chiamate).toEqual(['archivio_carica', 'archivio_migra', 'archivio_carica']);
	expect(carico.chats.map((c) => c.id)).toEqual(['b', 'a']); // la più nuova in cima
	expect(carico.chats.find((c) => c.id === 'a')?.draft).toBe('bozza A');
	expect(carico.avviso).toBeUndefined();
	expect(localStorage.getItem(CHIAVE_LOCALSTORAGE)).toBeNull();

	// Secondo avvio: niente più da migrare.
	const r2 = await archivioTauri(r.invoke).carica();
	expect(r2.chats).toHaveLength(2);
	expect(r.chiamate.slice(3)).toEqual(['archivio_carica']);
});

test('se dopo la copia ne manca una, la vecchia voce RESTA, la chat si vede lo stesso, e lo si dice', async () => {
	localStorage.setItem(CHIAVE_LOCALSTORAGE, JSON.stringify(vecchie));
	const r = rustFinto({ perdeLaB: true });
	const carico = await archivioTauri(r.invoke).carica();
	expect(localStorage.getItem(CHIAVE_LOCALSTORAGE)).not.toBeNull();
	expect(carico.chats.map((c) => c.id).sort()).toEqual(['a', 'b']);
	expect(carico.avviso).toMatch(/riprovo al prossimo avvio/);
});

test("se l'archivio non si legge, si vedono le chat di localStorage e lo si dice: mai un'app vuota in silenzio", async () => {
	localStorage.setItem(CHIAVE_LOCALSTORAGE, JSON.stringify(vecchie));
	const r = rustFinto({ caricaRotto: true });
	const carico = await archivioTauri(r.invoke).carica();
	expect(carico.chats.map((c) => c.id)).toEqual(['b', 'a']);
	expect(carico.avviso).toMatch(/permesso negato/);
	expect(localStorage.getItem(CHIAVE_LOCALSTORAGE)).not.toBeNull();
});

test('le chat salvate sul disco non portano la bozza: sta in un file suo', async () => {
	const passati: unknown[] = [];
	const archivio = archivioTauri(async <T>(_cmd: string, args?: Record<string, unknown>) => {
		passati.push(args?.chat);
		return undefined as T;
	});
	await archivio.salvaChat({ ...vecchie[0]! });
	expect(passati[0]).not.toHaveProperty('draft');
	expect(passati[0]).toMatchObject({ id: 'a', title: 'Vecchia A' });
});

test('una risposta inattesa dal disco diventa un avviso, non un caricamento che salta (e l’app vuota)', async () => {
	localStorage.setItem(CHIAVE_LOCALSTORAGE, JSON.stringify(vecchie));
	const carico = await archivioTauri(async <T>() => null as T).carica();
	expect(carico.avviso).toMatch(/risposta inattesa/);
	expect(carico.chats.map((c) => c.id)).toEqual(['b', 'a']);
});
