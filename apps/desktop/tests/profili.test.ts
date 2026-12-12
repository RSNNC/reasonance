import { afterAll, beforeEach, expect, test, vi } from 'vitest';

// Gli account della stessa AI (#373): ciò che l'interfaccia sa degli account. Il lato Rust (`profili.rs`, `cli_profili`,
// `cli_account`, `cli_access`) qui è un finto che risponde a mano; che cosa fa davvero lo provano `profili.rs` e la prova
// dell'app vera (`e2e-tauri/specs/account.e2e.js`).

(globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};

const chiamate: { cmd: string; args?: Record<string, unknown> }[] = [];
type Risposta = (args: Record<string, unknown>) => unknown | Promise<unknown>;
const risposte: Record<string, Risposta> = {};
vi.mock('@tauri-apps/api/core', () => ({
	invoke: (cmd: string, args?: Record<string, unknown>) => {
		chiamate.push({ cmd, ...(args ? { args } : {}) });
		const r = risposte[cmd];
		return r ? Promise.resolve().then(() => r(args ?? {})) : Promise.resolve(null);
	},
	Channel: class {}
}));

const { Profili } = await import('../src/lib/transport/profili.svelte');
const { startupState } = await import('../src/lib/transport/startupState.svelte');

const sonda = (cli: 'claude' | 'codex', ready: boolean) =>
	startupState.setCliProbe({
		cli,
		detect: { installed: true, path: '/usr/bin/x', version: '1.0.0' },
		ready
	});

let p = new Profili();
beforeEach(() => {
	localStorage.removeItem('reasonance-account-noti');
	startupState.segnaNonInUso('claude', null);
	startupState.segnaNonInUso('codex', null);
	chiamate.length = 0;
	for (const k of Object.keys(risposte)) delete risposte[k];
	p = new Profili();
	sonda('claude', true);
	sonda('codex', true);
});

const DUE = {
	base: null,
	profili: [
		{ id: 'p-2f9a1c00', nome: null, numero: 2 },
		{ id: 'p-8d03be00', nome: null, numero: 3 }
	]
};
const chi = (email: string, plan: string) => ({ email, plan, organization: null });

test('solo Claude e Codex hanno account: lo dicono le loro ricette, le altre quattro no', () => {
	expect(p.cliConProfili(['claude', 'antigravity', 'qwen', 'codex', 'opencode', 'qoder'])).toEqual([
		'claude',
		'codex'
	]);
	for (const cli of ['antigravity', 'qwen', 'opencode', 'qoder'] as const) {
		expect(p.haProfili(cli)).toBe(false);
	}
});

test("con un account solo l'account non si nomina: niente cambia nel menu né nella chat", async () => {
	risposte['cli_profili'] = () => ({ base: null, profili: [] });
	risposte['cli_account'] = () => chi('marta@casa.it', 'pro');
	await p.carica('claude');
	expect(p.conti('claude')).toHaveLength(1);
	expect(p.piuDiUno('claude')).toBe(false);
	expect(p.nomeSeServe('claude', undefined)).toBeUndefined();
});

test("quello di sempre prende l'indirizzo che dice Claude; Codex non lo dice, e si chiama «Account del computer»", async () => {
	risposte['cli_profili'] = (a) => (a['cli'] === 'claude' ? DUE : { base: null, profili: [] });
	risposte['cli_account'] = () => chi('marta@casa.it', 'pro');
	risposte['cli_access'] = () => ({ ready: false, detail: 'not logged in' });
	await p.carica('claude');
	await p.carica('codex');
	const [base] = p.conti('claude');
	expect(base).toMatchObject({
		id: null,
		base: true,
		nome: 'marta@casa.it',
		piano: 'Pro',
		nota: 'Abbonamento Pro · già collegato sul computer',
		stato: 'pronto'
	});
	// Codex non dice chi è: nessun cli_account, nessuna lettura dei suoi file
	expect(p.conti('codex')[0]).toMatchObject({
		nome: 'Account del computer',
		email: null,
		nota: 'già collegato sul computer'
	});
	expect(
		chiamate.filter((c) => c.cmd === 'cli_account').every((c) => c.args?.['cli'] === 'claude')
	).toBe(true);
});

test("gli aggiunti: l'indirizzo dove si sa, il numero di serie dove no, «Serve l'accesso.» se manca", async () => {
	risposte['cli_profili'] = () => DUE;
	risposte['cli_access'] = (a) =>
		a['profile'] === 'p-2f9a1c00'
			? { ready: true, detail: null }
			: { ready: false, detail: 'not logged in' };
	risposte['cli_account'] = (a) =>
		a['profile'] === 'p-2f9a1c00' ? chi('lavoro@studio.it', 'max') : chi('marta@casa.it', 'pro');
	await p.carica('claude');
	const conti = p.conti('claude');
	expect(conti.map((c) => c.nome)).toEqual(['marta@casa.it', 'lavoro@studio.it', 'Account 3']);
	expect(conti[1]!.nota).toBe('Abbonamento Max · aggiunto qui');
	expect(conti[2]).toMatchObject({ stato: 'accesso', nota: "Serve l'accesso.", email: null });
	expect(p.piuDiUno('claude')).toBe(true);
	expect(p.alcunoPronto('claude')).toBe(true);
	// l'account chiesto è quello giusto: una chiamata per account, con il suo id
	const accessi = chiamate.filter((c) => c.cmd === 'cli_access').map((c) => c.args?.['profile']);
	expect(accessi).toEqual(['p-2f9a1c00', 'p-8d03be00']);
});

test("lo stesso account collegato due volte (F22): l'indirizzo di un altro account si riconosce, senza badare alle maiuscole", async () => {
	risposte['cli_profili'] = () => DUE;
	risposte['cli_access'] = () => ({ ready: true, detail: null });
	risposte['cli_account'] = (a) =>
		a['profile'] === 'p-2f9a1c00'
			? chi('Marta@Casa.it', 'pro')
			: a['profile'] === 'p-8d03be00'
				? chi('studio@rossi.it', 'pro')
				: chi('marta@casa.it', 'pro');
	await p.carica('claude');
	// lavoro (p-2f9a1c00) ha l'indirizzo di quello di sempre: è un doppione, e dice chi lo aveva già
	expect(p.doppione('claude', 'p-2f9a1c00')).toEqual({
		email: 'Marta@Casa.it',
		nome: 'marta@casa.it',
		scelto: null
	});
	// un indirizzo che nessun altro ha, no; né l'account di sempre contro se stesso
	expect(p.doppione('claude', 'p-8d03be00')).toBeNull();
	expect(p.doppione('claude', 'p-0000aaaa')).toBeNull();
	// con un nome scelto l'altro account lo dice
	await p.rinomina('claude', null, 'Casa');
	expect(p.doppione('claude', 'p-2f9a1c00')).toMatchObject({ nome: 'Casa', scelto: 'Casa' });
});

// ── ricollegare un account che c'è già (F22, P20): il login nella sua cartella può essere di un altro ──
const LAVORO = 'p-2f9a1c00';
const UNO_LAVORO = { base: null, profili: [{ id: LAVORO, nome: null, numero: 2 }] };
/** Lavoro@studio.it c'è, pronto e ricordato; poi il suo login diventa quello che dice `dopo` (la pagina d'accesso ha usato il browser). */
async function lavoroPoiLogin(dopo: string | null, base = 'marta@casa.it') {
	let login = 'lavoro@studio.it';
	risposte['cli_profili'] = () => UNO_LAVORO;
	risposte['cli_access'] = () => ({ ready: true, detail: null });
	risposte['cli_account'] = (a) => (a['profile'] ? chi(login, 'max') : chi(base, 'pro'));
	await p.carica('claude');
	expect(p.conto('claude', LAVORO)).toMatchObject({ nome: 'lavoro@studio.it', stato: 'pronto' });
	if (dopo) login = dopo;
	return () => p.dopoCollegamento('claude', LAVORO);
}

test("ricollegato con l'indirizzo di un altro account: resta «Serve l'accesso.», col suo nome, e Reasonance non lo usa", async () => {
	const ricollega = await lavoroPoiLogin('marta@casa.it');
	chiamate.length = 0;
	await ricollega();
	expect(p.conto('claude', LAVORO)).toMatchObject({
		nome: 'lavoro@studio.it',
		stato: 'accesso',
		nota: "Serve l'accesso. È collegato con marta@casa.it, che c'è già.",
		piano: null
	});
	expect(p.bloccato('claude', LAVORO)).toBe(true);
	expect(p.rifiuto('claude', LAVORO)).toMatchObject({
		tipo: 'doppio',
		email: 'marta@casa.it',
		con: null
	});
	expect(p.doppione('claude', LAVORO)).toEqual({
		email: 'marta@casa.it',
		nome: 'marta@casa.it',
		scelto: null
	});
	// non conta come pronto per nessuno: né per il menu, né per il cancello d'avvio
	expect(p.alcunoPronto('claude')).toBe(true); // quello di sempre
	expect(p.conti('claude').filter((c) => c.nome === 'marta@casa.it')).toHaveLength(1);
	// i suoi modelli non si chiedono: con il login di marta sarebbero quelli di marta
	expect(chiamate.some((c) => c.cmd === 'cli_models' && c.args?.['profile'] === LAVORO)).toBe(
		false
	);
	// l'indirizzo nuovo non si ricorda: dopo il riavvio la riga si chiama ancora lavoro@studio.it
	expect(localStorage.getItem('reasonance-account-noti') ?? '').toContain('lavoro@studio.it');
});

test("e vale a ogni controllo, anche all'avvio dopo: il login sbagliato resta nella cartella ma l'account non torna «pronto»", async () => {
	const ricollega = await lavoroPoiLogin('marta@casa.it');
	await ricollega();
	const dopo = new Profili(); // il giorno dopo: un'altra istanza, la cartella ha ancora il login di marta
	await dopo.carica('claude');
	expect(dopo.conto('claude', LAVORO)).toMatchObject({
		nome: 'lavoro@studio.it',
		stato: 'accesso'
	});
	expect(dopo.bloccato('claude', LAVORO)).toBe(true);
	expect(dopo.conti('claude').filter((c) => c.nome === 'marta@casa.it')).toHaveLength(1);
});

test("un nuovo Collega con l'account giusto lo rimette in uso (il login sbagliato si sovrascrive)", async () => {
	let login = 'marta@casa.it';
	risposte['cli_profili'] = () => UNO_LAVORO;
	risposte['cli_access'] = () => ({ ready: true, detail: null });
	risposte['cli_account'] = (a) => (a['profile'] ? chi(login, 'max') : chi('marta@casa.it', 'pro'));
	// prima ricordato come lavoro, poi con il login di marta
	localStorage.setItem(
		'reasonance-account-noti',
		JSON.stringify({ [`claude|${LAVORO}`]: chi('lavoro@studio.it', 'max') })
	);
	p = new Profili();
	await p.carica('claude');
	expect(p.bloccato('claude', LAVORO)).toBe(true);
	login = 'lavoro@studio.it';
	await p.dopoCollegamento('claude', LAVORO);
	expect(p.bloccato('claude', LAVORO)).toBe(false);
	expect(p.rifiuto('claude', LAVORO)).toBeUndefined();
	expect(p.conto('claude', LAVORO)).toMatchObject({
		nome: 'lavoro@studio.it',
		stato: 'pronto',
		piano: 'Max'
	});
});

test("un indirizzo che non è quello di prima e non è di un altro account: si chiede, e finché non si risponde l'account non si usa", async () => {
	const ricollega = await lavoroPoiLogin('nuovo@altro.it');
	chiamate.length = 0;
	await ricollega();
	expect(p.rifiuto('claude', LAVORO)).toMatchObject({
		tipo: 'diverso',
		email: 'nuovo@altro.it',
		era: 'lavoro@studio.it'
	});
	expect(p.diverso('claude', LAVORO)).toEqual({
		email: 'nuovo@altro.it',
		era: 'lavoro@studio.it',
		nome: 'lavoro@studio.it',
		scelto: null
	});
	expect(p.doppione('claude', LAVORO)).toBeNull(); // non è di un altro account
	// il suo nome non cambia in silenzio, e non lo si usa
	expect(p.conto('claude', LAVORO)).toMatchObject({ nome: 'lavoro@studio.it', stato: 'accesso' });
	expect(p.bloccato('claude', LAVORO)).toBe(true);
	expect(chiamate.some((c) => c.cmd === 'cli_models' && c.args?.['profile'] === LAVORO)).toBe(
		false
	);
	// e al riavvio resta com'era: la domanda non si dimentica rispondendo con un riavvio
	const dopo = new Profili();
	await dopo.carica('claude');
	expect(dopo.conto('claude', LAVORO)).toMatchObject({
		nome: 'lavoro@studio.it',
		stato: 'accesso'
	});
});

test("«Usa nuovo@altro.it»: la persona conferma, l'indirizzo nuovo diventa quello dell'account e i suoi modelli si chiedono", async () => {
	const ricollega = await lavoroPoiLogin('nuovo@altro.it');
	await ricollega();
	risposte['cli_models'] = () => [{ id: 'opus', nome: 'Opus', descrizione: null }];
	await p.accetta('claude', LAVORO);
	expect(p.bloccato('claude', LAVORO)).toBe(false);
	expect(p.conto('claude', LAVORO)).toMatchObject({
		nome: 'nuovo@altro.it',
		stato: 'pronto',
		piano: 'Max'
	});
	expect(localStorage.getItem('reasonance-account-noti') ?? '').toContain('nuovo@altro.it');
	await vi.waitFor(() =>
		expect(chiamate.some((c) => c.cmd === 'cli_models' && c.args?.['profile'] === LAVORO)).toBe(
			true
		)
	);
	// al riavvio è lo stesso, e non chiede più
	const dopo = new Profili();
	await dopo.carica('claude');
	expect(dopo.conto('claude', LAVORO)).toMatchObject({ nome: 'nuovo@altro.it', stato: 'pronto' });
});

test('un doppione non si può confermare: sarebbe lo stesso account due volte', async () => {
	const ricollega = await lavoroPoiLogin('marta@casa.it');
	await ricollega();
	await p.accetta('claude', LAVORO);
	expect(p.bloccato('claude', LAVORO)).toBe(true);
	expect(p.conto('claude', LAVORO)).toMatchObject({ stato: 'accesso' });
});

test('con un nome scelto resta il nome scelto; stesso indirizzo (o senza indirizzo) non si rifiuta mai', async () => {
	const ricollega = await lavoroPoiLogin('nuovo@altro.it');
	await p.rinomina('claude', LAVORO, 'Lavoro');
	await ricollega();
	expect(p.diverso('claude', LAVORO)).toMatchObject({
		nome: 'Lavoro',
		scelto: 'Lavoro',
		era: 'lavoro@studio.it'
	});
	expect(p.conto('claude', LAVORO)).toMatchObject({ nome: 'Lavoro', stato: 'accesso' });
	// lo stesso indirizzo di prima, con le maiuscole diverse: va bene
	risposte['cli_account'] = (a) =>
		a['profile'] ? chi('Lavoro@Studio.it', 'max') : chi('marta@casa.it', 'pro');
	await p.dopoCollegamento('claude', LAVORO);
	expect(p.bloccato('claude', LAVORO)).toBe(false);
	expect(p.conto('claude', LAVORO)).toMatchObject({ stato: 'pronto' });
	// la CLI non dice chi è: non si può dire, e l'account vale ciò che si sapeva
	risposte['cli_account'] = () => null;
	await p.dopoCollegamento('claude', LAVORO);
	expect(p.conto('claude', LAVORO)).toMatchObject({ stato: 'pronto' });
});

test('togliere un account rifiutato toglie anche il rifiuto', async () => {
	const ricollega = await lavoroPoiLogin('marta@casa.it');
	await ricollega();
	risposte['cli_profilo_togli'] = () => null;
	await p.rimuovi('claude', LAVORO);
	expect(p.rifiuto('claude', LAVORO)).toBeUndefined();
	expect(p.bloccato('claude', LAVORO)).toBe(false);
});

test("Codex non dice chi è: un account di Codex non si rifiuta mai per l'indirizzo", async () => {
	risposte['cli_profili'] = () => UNO_LAVORO;
	risposte['cli_access'] = () => ({ ready: true, detail: null });
	await p.carica('codex');
	await p.dopoCollegamento('codex', LAVORO);
	expect(p.bloccato('codex', LAVORO)).toBe(false);
	expect(chiamate.some((c) => c.cmd === 'cli_account')).toBe(false);
});

test('lo stesso account due volte: se la CLI non dice chi è (Codex) non si può dire, e non si inventa', async () => {
	risposte['cli_profili'] = () => ({
		base: null,
		profili: [{ id: 'p-2f9a1c00', nome: null, numero: 2 }]
	});
	risposte['cli_access'] = () => ({ ready: true, detail: null });
	await p.carica('codex');
	expect(p.doppione('codex', 'p-2f9a1c00')).toBeNull();
});

// ── l'account di sempre come gli altri (F22, P21, terzo giudizio): una regola sola ──
// Il difetto: il controllo «l'indirizzo è di un altro account» valeva solo per gli account aggiunti. Ricollegando quello di sempre (la cartella
// di serie della CLI) con il browser su un altro account già presente, nascevano due righe uguali, l'indirizzo di prima spariva e le chat
// passavano in silenzio a un altro abbonamento. Qui la stessa regola si prova per i DUE tipi di account e per le TRE letture di chi è l'account
// (fine di Collega, avvio, «Ricontrolla»), con gli stessi due esiti (indirizzo di un altro account; indirizzo che non è quello di prima).
const MARTA = 'marta@casa.it';
const LAV = 'lavoro@studio.it';
const NUOVO = 'nuovo@altro.it';
type Chi = 'base' | 'aggiunto';
type Lettura = 'fine di Collega' | "all'avvio" | 'a ogni «Ricontrolla»';
const ID: Record<Chi, string | null> = { base: null, aggiunto: LAVORO };
const ERA: Record<Chi, string> = { base: MARTA, aggiunto: LAV };
const ALTRO: Record<Chi, string> = { base: LAV, aggiunto: MARTA };

/** Marta (di sempre) e lavoro@studio.it (aggiunto) sono collegati e ricordati; il login di `chi` poi diventa `dopo`. */
async function dueAccountPoiLogin(chi_: Chi, dopo: string) {
	const login: Record<Chi, string> = { base: MARTA, aggiunto: LAV };
	risposte['cli_profili'] = () => UNO_LAVORO;
	risposte['cli_access'] = () => ({ ready: true, detail: null });
	risposte['cli_account'] = (a) =>
		a['profile'] ? chi(login.aggiunto, 'max') : chi(login.base, 'pro');
	await p.carica('claude');
	expect(p.conto('claude', null)).toMatchObject({ nome: MARTA, stato: 'pronto' });
	expect(p.conto('claude', LAVORO)).toMatchObject({ nome: LAV, stato: 'pronto' });
	login[chi_] = dopo;
	return {
		/** Il login torna quello giusto (la persona ha cambiato il browser). */
		giusto: () => (login[chi_] = ERA[chi_]),
		leggi: async (come: Lettura) => {
			if (come === 'fine di Collega') await p.dopoCollegamento('claude', ID[chi_]);
			else {
				if (come === "all'avvio") {
					p = new Profili(); // un'altra istanza: la cartella ha ancora il login sbagliato, la memoria è quella di prima
					sonda('claude', true);
				}
				await p.carica('claude');
			}
		}
	};
}
const pronto = (chi_: Chi): boolean =>
	chi_ === 'base' ? startupState.cliReady('claude') : p.conto('claude', LAVORO)?.stato === 'pronto';

for (const quale of ['base', 'aggiunto'] as const)
	for (const lettura of ['fine di Collega', "all'avvio", 'a ogni «Ricontrolla»'] as const) {
		const altro: Chi = quale === 'base' ? 'aggiunto' : 'base';
		const chiTesto = quale === 'base' ? "l'account di sempre" : 'un account aggiunto';

		test(`${chiTesto}, ${lettura}: l'indirizzo è di un altro account ⇒ resta «Serve l'accesso.» e non si usa`, async () => {
			const x = await dueAccountPoiLogin(quale, ALTRO[quale]);
			chiamate.length = 0;
			await x.leggi(lettura);
			expect(p.rifiuto('claude', ID[quale])).toMatchObject({
				tipo: 'doppio',
				email: ALTRO[quale],
				con: ID[altro]
			});
			expect(p.bloccato('claude', ID[quale])).toBe(true);
			// la riga resta com'era (il suo nome, il suo indirizzo) e dice perché
			expect(p.conto('claude', ID[quale])).toMatchObject({
				nome: ERA[quale],
				email: ERA[quale],
				stato: 'accesso',
				piano: null,
				nota: `Serve l'accesso. È collegato con ${ALTRO[quale]}, che c'è già.`
			});
			expect(pronto(quale)).toBe(false);
			// niente doppione: una riga per indirizzo, e l'altro account NON resta bloccato per colpa sua
			const nomi = p.conti('claude').map((c) => c.nome);
			expect(new Set(nomi).size).toBe(nomi.length);
			expect(p.bloccato('claude', ID[altro])).toBe(false);
			expect(pronto(altro)).toBe(true);
			// l'indirizzo sbagliato non si ricorda: il giorno dopo l'account si chiama ancora come prima
			expect(localStorage.getItem('reasonance-account-noti') ?? '').toContain(ERA[quale]);
			expect(p.doppione('claude', ID[quale])).toMatchObject({ email: ALTRO[quale] });
			expect(p.diverso('claude', ID[quale])).toBeNull();
			// le chat con questo account non partono (turno.svelte.ts guarda `bloccato`) e i suoi modelli non si chiedono
			expect(
				chiamate.filter(
					(c) => c.cmd === 'cli_models' && c.args?.['profile'] === (ID[quale] ?? undefined)
				)
			).toHaveLength(0);
		});

		test(`${chiTesto}, ${lettura}: l'indirizzo non è quello di prima e non è di nessuno ⇒ si chiede, e finché non si risponde non si usa`, async () => {
			const x = await dueAccountPoiLogin(quale, NUOVO);
			await x.leggi(lettura);
			expect(p.rifiuto('claude', ID[quale])).toMatchObject({
				tipo: 'diverso',
				email: NUOVO,
				era: ERA[quale]
			});
			expect(p.bloccato('claude', ID[quale])).toBe(true);
			expect(p.conto('claude', ID[quale])).toMatchObject({
				nome: ERA[quale],
				stato: 'accesso',
				nota: `Serve l'accesso. È collegato con ${NUOVO}, ma era ${ERA[quale]}.`
			});
			expect(pronto(quale)).toBe(false);
			expect(pronto(altro)).toBe(true);
			// «Usa nuovo@altro.it»: l'indirizzo nuovo diventa quello dell'account
			expect(await p.accetta('claude', ID[quale])).toBe(true);
			expect(p.bloccato('claude', ID[quale])).toBe(false);
			expect(p.conto('claude', ID[quale])).toMatchObject({ nome: NUOVO, stato: 'pronto' });
			expect(pronto(quale)).toBe(true);
		});

		test(`${chiTesto}, ${lettura}: rifatto l'accesso con l'account giusto torna in uso`, async () => {
			const x = await dueAccountPoiLogin(quale, ALTRO[quale]);
			await x.leggi(lettura);
			expect(p.bloccato('claude', ID[quale])).toBe(true);
			x.giusto();
			await x.leggi('fine di Collega');
			expect(p.bloccato('claude', ID[quale])).toBe(false);
			expect(p.conto('claude', ID[quale])).toMatchObject({
				nome: ERA[quale],
				stato: 'pronto',
				nota: expect.not.stringContaining('È collegato con')
			});
			expect(pronto(quale)).toBe(true);
		});
	}

test('se poi la CLI non risponde a «chi è» (una lettura che scade), un account fermato resta fermato: vale ciò che si sapeva', async () => {
	for (const quale of ['base', 'aggiunto'] as const) {
		p = new Profili();
		localStorage.removeItem('reasonance-account-noti');
		startupState.segnaNonInUso('claude', null);
		sonda('claude', true);
		const x = await dueAccountPoiLogin(quale, ALTRO[quale]);
		await x.leggi('fine di Collega');
		expect(p.bloccato('claude', ID[quale])).toBe(true);
		// la CLI non dice chi è (timeout): l'account non torna in uso da sé
		risposte['cli_account'] = () => null;
		await p.carica('claude');
		expect(p.bloccato('claude', ID[quale])).toBe(true);
	}
});

test("l'account di sempre fermato: la sonda dice «non pronta» a tutta l'app, ma la CLI resta pronta per chi guarda com'è uscita", async () => {
	const x = await dueAccountPoiLogin('base', LAV);
	await x.leggi('fine di Collega');
	expect(startupState.cliReady('claude')).toBe(false);
	expect(startupState.cliProntaGrezza('claude')).toBe(true);
	expect(startupState.clis['claude']).toMatchObject({ ready: false });
	expect(p.alcunoPronto('claude')).toBe(true); // lavoro@studio.it: l'AI si offre lo stesso
	// una sonda nuova (un «Ricontrolla») non lo rimette in uso da sola: lo decide chi ha letto chi è
	sonda('claude', true);
	expect(startupState.cliReady('claude')).toBe(false);
	// rifatto l'accesso giusto, torna
	x.giusto();
	await x.leggi('a ogni «Ricontrolla»');
	expect(startupState.cliReady('claude')).toBe(true);
});

test('con un solo account (solo quello di sempre) non si giudica niente: chi cambia login dal terminale non si trova fermato', async () => {
	let login = MARTA;
	risposte['cli_profili'] = () => ({ base: null, profili: [] });
	risposte['cli_account'] = () => chi(login, 'pro');
	await p.carica('claude');
	expect(p.conto('claude', null)).toMatchObject({ nome: MARTA, stato: 'pronto' });
	login = NUOVO; // `claude /login` nel terminale, con un altro account
	await p.carica('claude');
	expect(p.bloccato('claude', null)).toBe(false);
	expect(p.rifiuto('claude', null)).toBeUndefined();
	expect(p.conto('claude', null)).toMatchObject({ nome: NUOVO, stato: 'pronto' });
	expect(startupState.cliReady('claude')).toBe(true);
});

test("appena c'è un secondo account, anche quello di sempre si giudica come gli altri", async () => {
	let login = MARTA;
	risposte['cli_profili'] = () => ({ base: null, profili: [] });
	risposte['cli_account'] = () => chi(login, 'pro');
	await p.carica('claude');
	login = NUOVO;
	risposte['cli_profili'] = () => UNO_LAVORO;
	risposte['cli_access'] = () => ({ ready: true, detail: null });
	risposte['cli_account'] = (a) => (a['profile'] ? chi(LAV, 'max') : chi(login, 'pro'));
	await p.carica('claude'); // la memoria di quello di sempre è marta, il login dice nuovo: con due account si chiede
	expect(p.rifiuto('claude', null)).toMatchObject({ tipo: 'diverso', era: MARTA });
});

test("una memoria sporca di prima (due account che ricordano lo stesso indirizzo): si ferma quello di sempre, l'altro resta in uso", async () => {
	localStorage.setItem(
		'reasonance-account-noti',
		JSON.stringify({ 'claude|': chi(LAV, 'max'), [`claude|${LAVORO}`]: chi(LAV, 'max') })
	);
	p = new Profili();
	risposte['cli_profili'] = () => UNO_LAVORO;
	risposte['cli_access'] = () => ({ ready: true, detail: null });
	risposte['cli_account'] = (a) => (a['profile'] ? chi(LAV, 'max') : chi(LAV, 'max'));
	await p.carica('claude');
	expect(p.rifiuto('claude', null)).toMatchObject({ tipo: 'doppio', con: LAVORO });
	expect(p.bloccato('claude', LAVORO)).toBe(false);
	expect(p.conto('claude', LAVORO)).toMatchObject({ stato: 'pronto' });
	// e a ogni lettura dopo, lo stesso (non si scambiano i ruoli)
	await p.carica('claude');
	expect(p.bloccato('claude', null)).toBe(true);
	expect(p.bloccato('claude', LAVORO)).toBe(false);
});

test('un account fermato per doppione resta il proprietario del SUO indirizzo: aggiungerlo di nuovo non dà due righe uguali (giudizio-373-quater)', async () => {
	// lavoro@studio.it (aggiunto) era pronto e ricordato; il suo login finisce per sbaglio su marta@casa.it, e si ferma
	const SECONDO = 'p-8d03be00';
	let elenco: typeof UNO_LAVORO = UNO_LAVORO;
	const login: Record<string, string> = { '': MARTA, [LAVORO]: LAV };
	risposte['cli_profili'] = () => elenco;
	risposte['cli_access'] = () => ({ ready: true, detail: null });
	risposte['cli_account'] = (a) => chi(login[(a['profile'] as string) ?? ''] ?? MARTA, 'pro');
	await p.carica('claude');
	expect(p.conto('claude', LAVORO)).toMatchObject({ stato: 'pronto' });
	login[LAVORO] = MARTA;
	await p.dopoCollegamento('claude', LAVORO);
	expect(p.rifiuto('claude', LAVORO)).toMatchObject({ tipo: 'doppio', email: MARTA, con: null });
	// la persona, pensando che l'account sia rotto, aggiunge di nuovo lavoro@studio.it
	elenco = { base: null, profili: [...UNO_LAVORO.profili, { id: SECONDO, nome: null, numero: 3 }] };
	login[SECONDO] = LAV;
	await p.carica('claude');
	// è un doppione del vecchio account: una sola riga utilizzabile con quell'indirizzo, e il vecchio non perde il suo
	expect(p.rifiuto('claude', SECONDO)).toMatchObject({ tipo: 'doppio', email: LAV, con: LAVORO });
	expect(p.bloccato('claude', SECONDO)).toBe(true);
	expect(p.conti('claude').filter((c) => c.nome === LAV)).toHaveLength(1);
});

test("«Usa …» non vale se nel frattempo l'indirizzo è diventato di un altro account: sarebbe lo stesso account due volte", async () => {
	const login: Record<Chi, string> = { base: NUOVO, aggiunto: NUOVO };
	risposte['cli_profili'] = () => UNO_LAVORO;
	risposte['cli_access'] = () => ({ ready: true, detail: null });
	risposte['cli_account'] = (a) => chi(a['profile'] ? login.aggiunto : login.base, 'pro');
	localStorage.setItem(
		'reasonance-account-noti',
		JSON.stringify({ 'claude|': chi(MARTA, 'pro'), [`claude|${LAVORO}`]: chi(LAV, 'max') })
	);
	p = new Profili();
	await p.carica('claude');
	expect(p.rifiuto('claude', null)).toMatchObject({ tipo: 'diverso' });
	expect(p.rifiuto('claude', LAVORO)).toMatchObject({ tipo: 'diverso' });
	expect(await p.accetta('claude', LAVORO)).toBe(true); // il primo che conferma
	expect(await p.accetta('claude', null)).toBe(false); // l'altro non può: nuovo@altro.it è già di lavoro
	expect(p.rifiuto('claude', null)).toMatchObject({ tipo: 'doppio', email: NUOVO, con: LAVORO });
	expect(p.bloccato('claude', null)).toBe(true);
});

test('«Usa …» per quello di sempre: i suoi modelli si chiedono, senza un account', async () => {
	const x = await dueAccountPoiLogin('base', NUOVO);
	await x.leggi('fine di Collega');
	chiamate.length = 0;
	risposte['cli_models'] = () => [{ id: 'opus', nome: 'Opus', descrizione: null }];
	expect(await p.accetta('claude', null)).toBe(true);
	await Promise.resolve();
	await new Promise((ok) => setTimeout(ok, 0));
	expect(chiamate.some((c) => c.cmd === 'cli_models' && !c.args?.['profile'])).toBe(true);
});

test('chi aspetta il primo controllo degli account lo ritrova finito, e una CLI che non risponde non ferma per sempre', async () => {
	p.aspettaControllo('claude');
	let finito = false;
	let rispondi: () => void = () => {};
	risposte['cli_profili'] = () => new Promise((ok) => (rispondi = () => ok(UNO_LAVORO)));
	risposte['cli_access'] = () => ({ ready: true, detail: null });
	risposte['cli_account'] = () => chi(MARTA, 'pro');
	const attesa = p.controlloFinito('claude', 5000).then(() => (finito = true));
	const carico = p.carica('claude');
	await new Promise((ok) => setTimeout(ok, 20));
	expect(finito).toBe(false); // il controllo non è finito: la chat aspetta
	rispondi();
	await carico;
	await attesa;
	expect(finito).toBe(true);
	// una CLI che non risponde: dopo il massimo si va avanti con ciò che si sapeva
	p.aspettaControllo('claude');
	const t0 = Date.now();
	await p.controlloFinito('claude', 60);
	expect(Date.now() - t0).toBeGreaterThanOrEqual(50);
	// chi non ha chiesto di aspettare non aspetta
	const t1 = Date.now();
	await p.controlloFinito('codex', 5000);
	expect(Date.now() - t1).toBeLessThan(40);
});

test("il nome scelto vince sull'indirizzo, che passa nella nota; il numero di serie non cambia se se ne toglie un altro", async () => {
	risposte['cli_profili'] = () => ({
		base: 'Casa',
		profili: [
			{ id: 'p-2f9a1c00', nome: 'Studio', numero: 2 },
			{ id: 'p-8d03be00', nome: null, numero: 3 }
		]
	});
	risposte['cli_access'] = () => ({ ready: false, detail: null });
	risposte['cli_account'] = () => chi('marta@casa.it', 'pro');
	await p.carica('claude');
	expect(p.conti('claude')[0]).toMatchObject({
		nome: 'Casa',
		nota: 'marta@casa.it · Abbonamento Pro · già collegato sul computer'
	});
	// togliendo l'«Studio» l'«Account 3» resta «Account 3» (prima diventava «Account 2»)
	risposte['cli_profilo_togli'] = () => null;
	await p.rimuovi('claude', 'p-2f9a1c00');
	expect(p.conti('claude').map((c) => c.nome)).toEqual(['Casa', 'Account 3']);
});

test('i nomi: non vuoto, non uguale a quello di un altro (senza badare alle maiuscole), uguale a se stesso va bene', async () => {
	risposte['cli_profili'] = () => DUE;
	risposte['cli_access'] = () => ({ ready: true, detail: null });
	risposte['cli_account'] = (a) =>
		chi(a['profile'] === 'p-2f9a1c00' ? 'lavoro@studio.it' : 'marta@casa.it', 'pro');
	await p.carica('claude');
	expect(p.controllaNome('claude', 'p-2f9a1c00', '   ')).toBe('Scrivi un nome per questo account.');
	expect(p.controllaNome('claude', 'p-2f9a1c00', 'MARTA@casa.it')).toBe(
		'Un altro account si chiama già così.'
	);
	expect(p.controllaNome('claude', 'p-2f9a1c00', 'lavoro@studio.it')).toBeNull();
	expect(p.controllaNome('claude', 'p-2f9a1c00', 'Studio')).toBeNull();
	await expect(p.rinomina('claude', 'p-2f9a1c00', 'marta@casa.it')).rejects.toThrow('già così');
	expect(chiamate.some((c) => c.cmd === 'cli_profilo_nome')).toBe(false);
});

test('rinominare manda il nome ripulito e quello di sempre non porta un id', async () => {
	risposte['cli_profili'] = () => ({
		base: null,
		profili: [{ id: 'p-2f9a1c00', nome: null, numero: 2 }]
	});
	risposte['cli_access'] = () => ({ ready: true, detail: null });
	risposte['cli_account'] = () => null;
	risposte['cli_profilo_nome'] = () => null;
	await p.carica('claude');
	await p.rinomina('claude', null, '  Casa  ');
	await p.rinomina('claude', 'p-2f9a1c00', 'Studio');
	const nomi = chiamate.filter((c) => c.cmd === 'cli_profilo_nome');
	expect(nomi[0]!.args).toEqual({ cli: 'claude', nome: 'Casa' });
	expect(nomi[1]!.args).toEqual({ cli: 'claude', profile: 'p-2f9a1c00', nome: 'Studio' });
	expect(p.conti('claude').map((c) => c.nome)).toEqual(['Casa', 'Studio']);
});

test("aggiungere: l'account nasce subito e senza accesso; se non si prepara lo dice e lo scrive nel registro", async () => {
	risposte['cli_profili'] = () => ({ base: null, profili: [] });
	risposte['cli_account'] = () => chi('marta@casa.it', 'pro');
	await p.carica('claude');
	risposte['cli_profilo_nuovo'] = () => ({ id: 'p-0123abcd', nome: null, numero: 2 });
	const id = await p.aggiungi('claude');
	expect(id).toBe('p-0123abcd');
	expect(p.conti('claude').map((c) => [c.nome, c.stato])).toEqual([
		['marta@casa.it', 'pronto'],
		['Account 2', 'accesso']
	]);
	expect(p.nonPreparato['claude']).toBeUndefined();
	risposte['cli_profilo_nuovo'] = () =>
		Promise.reject('non riesco a preparare la cartella: Permission denied');
	await expect(p.aggiungi('claude')).rejects.toThrow('Permission denied');
	expect(p.conti('claude')).toHaveLength(2); // niente account a metà
	expect(typeof p.nonPreparato['claude']).toBe('number');
	// riprovare e riuscire toglie l'errore
	risposte['cli_profilo_nuovo'] = () => ({ id: 'p-0123abce', nome: null, numero: 3 });
	await p.aggiungi('claude');
	expect(p.nonPreparato['claude']).toBeUndefined();
});

test("dopo «Collega» l'account esce dall'attesa e prende il suo nome; i suoi modelli si chiedono nella sua cartella", async () => {
	risposte['cli_profili'] = () => ({
		base: null,
		profili: [{ id: 'p-0123abcd', nome: null, numero: 2 }]
	});
	risposte['cli_access'] = (a) =>
		a['profile'] ? { ready: false, detail: null } : { ready: true, detail: null };
	risposte['cli_account'] = (a) =>
		a['profile'] ? chi('nuovo@studio.it', 'max') : chi('marta@casa.it', 'pro');
	risposte['cli_models'] = () => [{ id: 'opus', nome: 'Opus', descrizione: null }];
	await p.carica('claude');
	expect(p.conto('claude', 'p-0123abcd')).toMatchObject({ nome: 'Account 2', stato: 'accesso' });
	risposte['cli_access'] = () => ({ ready: true, detail: null });
	await p.dopoCollegamento('claude', 'p-0123abcd');
	expect(p.conto('claude', 'p-0123abcd')).toMatchObject({
		nome: 'nuovo@studio.it',
		stato: 'pronto',
		piano: 'Max'
	});
	await vi.waitFor(() =>
		expect(
			chiamate.some((c) => c.cmd === 'cli_models' && c.args?.['profile'] === 'p-0123abcd')
		).toBe(true)
	);
	expect(startupState.modelli['claude@p-0123abcd']).toEqual([
		{ id: 'opus', nome: 'Opus', descrizione: null }
	]);
});

test("una chat col suo account tolto: l'elenco dice che non c'è più (ma finché non è letto, non si sa)", async () => {
	expect(p.esiste('claude', 'p-0123abcd')).toBe(false); // elenco non letto: `elenchi` vuoto
	expect(p.elenchi['claude']).toBeUndefined();
	risposte['cli_profili'] = () => ({
		base: null,
		profili: [{ id: 'p-0123abcd', nome: null, numero: 2 }]
	});
	risposte['cli_access'] = () => ({ ready: true, detail: null });
	await p.carica('claude');
	expect(p.esiste('claude', 'p-0123abcd')).toBe(true);
	expect(p.esiste('claude', undefined)).toBe(true); // quello di sempre c'è sempre
	risposte['cli_profilo_togli'] = () => null;
	await p.rimuovi('claude', 'p-0123abcd');
	expect(p.esiste('claude', 'p-0123abcd')).toBe(false);
});

test("un account che perde l'accesso a metà chat è «da collegare»; quello di sempre non cambia", async () => {
	risposte['cli_profili'] = () => ({
		base: null,
		profili: [{ id: 'p-0123abcd', nome: null, numero: 2 }]
	});
	risposte['cli_access'] = () => ({ ready: true, detail: null });
	risposte['cli_account'] = () => null;
	await p.carica('claude');
	p.segnaAccessoPerso('claude', 'p-0123abcd');
	expect(p.conti('claude').map((c) => c.stato)).toEqual(['pronto', 'accesso']);
});

test("un account che perde l'accesso non cambia nome: l'indirizzo si ricorda, anche dopo il riavvio", async () => {
	risposte['cli_profili'] = () => ({
		base: null,
		profili: [{ id: 'p-0123abcd', nome: null, numero: 2 }]
	});
	risposte['cli_access'] = () => ({ ready: true, detail: null });
	risposte['cli_account'] = (a) =>
		a['profile'] ? chi('lavoro@studio.it', 'max') : chi('marta@casa.it', 'pro');
	await p.carica('claude');
	expect(p.conto('claude', 'p-0123abcd')).toMatchObject({ nome: 'lavoro@studio.it', piano: 'Max' });
	p.segnaAccessoPerso('claude', 'p-0123abcd');
	// senza accesso: il nome resta, la nota dice che serve l'accesso, l'abbonamento non si dice più
	expect(p.conto('claude', 'p-0123abcd')).toMatchObject({
		nome: 'lavoro@studio.it',
		stato: 'accesso',
		nota: "Serve l'accesso.",
		piano: null
	});
	// dopo il riavvio (un'altra istanza, la CLI non risponde più «chi sono») il nome è quello di prima
	risposte['cli_access'] = () => ({ ready: false, detail: 'not logged in' });
	const dopo = new Profili();
	await dopo.carica('claude');
	expect(dopo.conto('claude', 'p-0123abcd')).toMatchObject({
		nome: 'lavoro@studio.it',
		stato: 'accesso'
	});
	// un account tolto non lascia il suo indirizzo
	risposte['cli_profilo_togli'] = () => null;
	await dopo.rimuovi('claude', 'p-0123abcd');
	expect(localStorage.getItem('reasonance-account-noti') ?? '').not.toContain('lavoro@studio.it');
});

test('senza Tauri o per una CLI senza account non si chiede niente', async () => {
	await p.carica('qwen');
	await p.carica('antigravity');
	expect(chiamate).toEqual([]);
	expect(p.conti('qwen')).toEqual([]);
});

// questa prova finge di essere dentro Tauri: finita, la pagina torna com'era (il segno `__TAURI_INTERNALS__` e le chiavi di
// localStorage non devono restare alle prove dopo di lei)
afterAll(() => {
	delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
	delete (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
	localStorage.removeItem('reasonance-account-noti');
});
