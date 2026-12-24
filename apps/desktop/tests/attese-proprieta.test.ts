import { test, expect, afterEach, vi } from 'vitest';
import type { Adapter } from '@reasonance/transport-contract';
import { Turno } from '../src/lib/chat/turno.svelte';
import { composerDraft } from '../src/lib/chat/composerDraft.svelte';
import { preferences } from '../src/lib/preferences.svelte';
import { TauriAdapter } from '../src/lib/transport/tauri-adapter';
import { ProcessoClaude, ProcessoCodex } from './aiuti/processi-finti';

// #396, terzo giro: la prova di forza dei messaggi in attesa. Non è un copione: per ogni seme una sequenza a caso di gesti della persona (scrivere, «Ritira», «Ferma», «Ferma e
// manda ora», cambiare chat) e di cose della CLI (leggere lo stdin, finire un passo o il turno, dire una riga, morire), nell'ordine in cui capita, contro il `Turno` vero e, per Claude,
// il vero `TauriAdapter` con un processo finto. Dopo ogni passo, a riposo, valgono queste cose:
//  1. un messaggio sta in un posto solo: o nella chat (letto, una volta), o nella lista dell'attesa, o nella bozza della sua chat (tornato nel campo), o salvato con la chat lasciata;
//     mai perso, mai in due posti;
//  2. la CLI lo esegue al più una volta (un messaggio consegnato alla CLI non si rimanda);
//  3. una chat lasciata non apre turni, e non scrive nel campo di un'altra;
//  4. finito il processo, e a CLI ferma, nessun messaggio resta in attesa e il campo non resta «al lavoro».
// Il seme si stampa a ogni rosso: `VITE_PROPRIETA_SEME=<n> VITE_PROPRIETA_MODO=<modo>` rifà quella corsa sola, con il racconto dei passi.

const SEMI = Number(import.meta.env.VITE_PROPRIETA_SEMI ?? 600);
const SEME_SOLO = import.meta.env.VITE_PROPRIETA_SEME
	? Number(import.meta.env.VITE_PROPRIETA_SEME)
	: undefined;
const MODO_SOLO = import.meta.env.VITE_PROPRIETA_MODO;
// per cercare un solo genere di difetto (un'espressione regolare sul testo della violazione): serve a trovare i semi di un rilievo preciso
const FILTRO = import.meta.env.VITE_PROPRIETA_FILTRO
	? new RegExp(import.meta.env.VITE_PROPRIETA_FILTRO)
	: undefined;

function mulberry32(a: number) {
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

type Modo = 'claude-coda' | 'claude-chat' | 'codex';

afterEach(() => {
	composerDraft.set('');
	preferences.setUltimaAi('');
	vi.useRealTimers();
});

async function corsa(seme: number, modo: Modo, racconta: boolean): Promise<string | null> {
	const caso = mulberry32(seme * 7919 + (modo === 'codex' ? 3 : modo === 'claude-chat' ? 2 : 1));
	const scegli = <T>(l: T[]): T => l[Math.floor(caso() * l.length)]!;
	const traccia: string[] = [];
	vi.useFakeTimers();
	composerDraft.set('');

	const claude = modo === 'codex' ? undefined : new ProcessoClaude();
	if (claude && modo === 'claude-chat') claude.capacita = [];
	const codex = modo === 'codex' ? new ProcessoCodex() : undefined;
	const adapter: Adapter = claude
		? new TauriAdapter({
				bridge: claude,
				newSessionId: () => 'sess-1',
				cli: 'claude',
				displayName: 'Claude',
				midTurn: 'next-step'
			})
		: codex!;

	// quello che la chat (lo store, il campo) farebbe con ciò che il turno gli dice
	const bozza: string[] = [];
	let attese: string[] = [];
	let lasciata = false;
	const violazioni: string[] = [];
	const viola = (v: string) => {
		if (!FILTRO || FILTRO.test(v)) violazioni.push(v);
	};
	const turno = new Turno({
		adapter,
		chatKey: 'ab12cd34-0000-4000-8000-000000000001',
		modelSel: { channel: 'subscription', model: 'opus' },
		projectDir: '/progetti/officina',
		onAttese: (t: string[]) => (attese = t),
		onRestituisci: (t: string[]) => {
			if (lasciata) viola(`scrive nella bozza dopo aver lasciato la chat: ${t}`);
			for (const x of t) if (!bozza.includes(x)) bozza.push(x);
		}
	} as ConstructorParameters<typeof Turno>[0]);
	const stacca = turno.ascolta();
	const mirror = () => {
		// la conversazione specchia la lista nel file della chat finché c'è
		if (!lasciata && !turno.lasciata)
			attese = turno.messaggiInAttesa
				.filter((a) => a.stato !== 'presa' && a.stato !== 'presa-via')
				.map((a) => a.testo);
	};
	const scritti: string[] = [];
	// quando la persona ha fermato (o un errore ha fermato l'AI), e quando ha scritto ogni messaggio: ciò che era stato scritto prima non parte da solo come turno nuovo
	let fermatoAl = -1;
	// «Ferma» premuto e il turno non è ancora chiuso: ciò che si scrive adesso aspetta la chiusura, e un errore che arriva nel frattempo non cambia ciò che la persona ha chiesto
	let fermaAperta = false;
	let passoN = 0;
	const scrittoAl = new Map<string, number>();
	const mandatiOra = new Set<string>();
	let turniVisti = 0;
	let k = 0;
	let turniAlLasciare = 0;
	const turniNuovi = () => (claude ?? codex!).turniNuovi.length;

	const settle = async () => {
		await vi.advanceTimersByTimeAsync(0);
		mirror();
		const t = composerDraft.text;
		if (t) {
			if (lasciata) viola(`il campo di un'altra chat riceve «${t}»`);
			else for (const x of t.split('\n\n')) if (!bozza.includes(x)) bozza.push(x);
			composerDraft.set('');
		}
	};
	const luoghi = (t: string) => {
		const chat = turno.messages
			.flatMap((m) => m.blocks)
			.filter(
				(b) =>
					(b.kind === 'text' && b.role === 'user' && b.sentences.join(' ') === t) ||
					(b.kind === 'preso' && b.testo === t)
			).length;
		const lista = lasciata
			? 0
			: turno.messaggiInAttesa.filter(
					(a) => a.testo === t && a.stato !== 'presa' && a.stato !== 'presa-via'
				).length;
		const campo = bozza.filter((x) => x === t).length;
		const salvato = lasciata ? attese.filter((x) => x === t).length : 0;
		return { chat, lista, campo, salvato, tot: chat + lista + campo + salvato };
	};
	const controlla = (dopo: string, finale = false) => {
		const esec = (claude ?? codex!).esecuzioni;
		for (const t of scritti) {
			const l = luoghi(t);
			if (l.tot !== 1)
				viola(
					`«${t}» è in ${l.tot} posti (chat ${l.chat}, attesa ${l.lista}, campo ${l.campo}, salvato ${l.salvato}) dopo ${dopo}`
				);
			if ((esec.get(t) ?? 0) > 1) viola(`«${t}» è eseguito ${esec.get(t)} volte dopo ${dopo}`);
			void finale;
		}
		if (lasciata && turniNuovi() > turniAlLasciare)
			viola(`una chat lasciata ha aperto un turno dopo ${dopo}`);
		// un turno nuovo che parte da solo con un messaggio scritto prima di «Ferma» (o dell'errore): la persona non l'ha chiesto
		const nuovi = (claude ?? codex!).turniNuovi.slice(turniVisti);
		turniVisti = (claude ?? codex!).turniNuovi.length;
		for (const t of nuovi)
			if (fermatoAl >= 0 && (scrittoAl.get(t) ?? Infinity) < fermatoAl && !mandatiOra.has(t))
				viola(`«${t}» è partito da solo come turno nuovo dopo «Ferma» o un errore (dopo ${dopo})`);
	};
	const vivo = () => (claude ? claude.vivo : codex!.vivo);

	const passi: Array<[string, number, () => Promise<void> | void, () => boolean]> = [
		[
			'scrive',
			6,
			async () => {
				const t = `m${++k}`;
				scritti.push(t);
				scrittoAl.set(t, passoN);
				void turno.invia(t);
			},
			() => !lasciata
		],
		[
			'ritira',
			3,
			() => {
				const a = scegli(turno.messaggiInAttesa.filter((x) => x.stato === 'attesa' && !x.nascosto));
				traccia.push(`   (ritira «${a.testo}» ${a.chi}${a.inVolo ? ' inVolo' : ''})`);
				turno.ritira(a.id);
			},
			() => !lasciata && turno.messaggiInAttesa.some((x) => x.stato === 'attesa' && !x.nascosto)
		],
		[
			'ferma',
			2,
			() => {
				// con un «Ferma e manda ora» già chiesto, un secondo «Ferma» non cambia ciò che la persona ha deciso: quello parte, e ciò che aspetta dietro di lui lo segue
				if (!turno.messaggiInAttesa.some((x) => x.stato === 'parte')) fermatoAl = passoN;
				fermaAperta = true;
				void turno.ferma();
			},
			() => !lasciata && turno.streaming
		],
		[
			'manda ora',
			3,
			() => {
				const a = scegli(turno.messaggiInAttesa.filter((x) => x.stato === 'attesa' && !x.nascosto));
				traccia.push(`   (manda ora «${a.testo}» ${a.chi}${a.inVolo ? ' inVolo' : ''})`);
				// la persona ha chiesto di mandare: ciò che aspettava dietro di lui è legittimamente in fila per il turno nuovo
				mandatiOra.add(a.testo);
				fermatoAl = -1;
				void turno.mandaOra(a.id);
			},
			() => !lasciata && turno.messaggiInAttesa.some((x) => x.stato === 'attesa' && !x.nascosto)
		],
		[
			'lascia la chat',
			1,
			() => {
				mirror();
				lasciata = true;
				turniAlLasciare = turniNuovi();
				stacca();
			},
			() => !lasciata
		]
	];
	if (claude) {
		passi.push(
			['la CLI dichiara', 2, () => claude.init(), () => claude.vivo],
			['la CLI legge lo stdin', 6, () => void claude.leggiStdin(), () => claude.stdin.length > 0],
			[
				'la CLI fa un passo',
				3,
				() => void claude.passo(),
				() => claude.vivo && claude.turnoInCorso
			],
			[
				'la CLI finisce il turno',
				3,
				() => void claude.fine(),
				() => claude.vivo && claude.turnoInCorso
			],
			[
				'la CLI finisce con un errore',
				2,
				() => {
					if (!fermaAperta && !turno.messaggiInAttesa.some((x) => x.stato === 'parte'))
						fermatoAl = passoN;
					claude.fineConErrore();
				},
				() => claude.vivo && claude.turnoInCorso
			],
			['la CLI dice una riga', 7, () => void claude.dici(), () => claude.uscita.length > 0],
			['il processo muore', 1, () => claude.muori(), () => claude.vivo]
		);
	} else {
		passi.push(
			[
				'l’app-server risponde allo steer',
				4,
				() => void codex!.rispondiSteer(),
				() => codex!.steerInVolo.length > 0
			],
			[
				'l’app-server rifiuta lo steer',
				1,
				() => void codex!.rifiutaSteer(),
				() => codex!.steerInVolo.length > 0
			],
			['Codex finisce il turno', 3, () => void codex!.fine(), () => codex!.turnoInCorso],
			[
				'Codex finisce con un errore',
				2,
				() => {
					if (!fermaAperta && !turno.messaggiInAttesa.some((x) => x.stato === 'parte'))
						fermatoAl = passoN;
					codex!.fineConErrore();
				},
				() => codex!.turnoInCorso
			],
			['Codex dice una riga', 6, () => void codex!.dici(), () => codex!.uscita.length > 0],
			['il processo muore', 1, () => codex!.muori(), () => codex!.vivo]
		);
	}

	const lunghezza = 8 + Math.floor(caso() * 22);
	let passo = '';
	try {
		for (let i = 0; i < lunghezza; i++) {
			const possibili = passi.filter(([, , , ok]) => ok());
			if (!possibili.length) break;
			const peso = possibili.reduce((s, p) => s + p[1], 0);
			let r = caso() * peso;
			const [nome, , fai] = possibili.find((p) => (r -= p[1]) < 0) ?? possibili.at(-1)!;
			passo = nome;
			traccia.push(`${i + 1}. ${nome}`);
			passoN = i + 1;
			await fai();
			await settle();
			if (!turno.streaming) fermaAperta = false;
			traccia.push(
				`   → ${turno.streaming ? 'in corso' : 'fermo'}${turno.inPassaggio ? ' (passaggio)' : ''}; lista: ${
					turno.messaggiInAttesa
						.map(
							(x) =>
								`${x.testo}:${x.stato}/${x.chi}${x.inVolo ? '/inVolo' : ''}${x.dopoFerma ? '/dopoFerma' : ''}`
						)
						.join(' ') || '—'
				}; campo: ${bozza.join(' ') || '—'}; turni: ${(claude ?? codex!).turniNuovi.join(' ')}`
			);
			controlla(nome);
			if (violazioni.length) break;
		}
		if (!violazioni.length) {
			// la fine: o il processo muore, o la CLI finisce da sola ciò che ha (a seconda del seme)
			const muore = caso() < 0.5;
			passo = muore ? 'fine: il processo muore' : 'fine: la CLI finisce da sola';
			traccia.push(passo);
			for (let giro = 0; giro < 600; giro++) {
				let fatto = false;
				if (claude) {
					if (claude.leggiStdin()) fatto = true;
					else if (claude.dici()) fatto = true;
					else if (!muore && claude.vivo && claude.turnoInCorso) {
						claude.passo();
						claude.fine();
						fatto = true;
					}
				} else if (codex!.rispondiSteer()) fatto = true;
				else if (codex!.dici()) fatto = true;
				else if (!muore && codex!.turnoInCorso) {
					codex!.fine();
					fatto = true;
				}
				await settle();
				if (!fatto) {
					if (muore && vivo()) {
						(claude ?? codex!).muori();
						continue;
					}
					break;
				}
			}
			// il tempo passa: nessuna decisione deve dipendere da lui
			await vi.advanceTimersByTimeAsync(60_000);
			await settle();
			controlla(passo, true);
			if (!lasciata) {
				const fermi = turno.messaggiInAttesa.filter(
					(a) => a.stato !== 'presa' && a.stato !== 'presa-via'
				);
				if (fermi.length)
					viola(
						`a CLI ferma restano in attesa: ${fermi.map((a) => `«${a.testo}» ${a.stato}/${a.chi}`).join(', ')}`
					);
				if (turno.inPassaggio) viola('il campo resta «al lavoro» (passaggio) a CLI ferma');
				if (turno.streaming) viola('il turno resta in corso a CLI ferma');
			}
		}
	} finally {
		stacca();
		vi.useRealTimers();
	}
	if (!violazioni.length) return null;
	return `${violazioni[0]}${racconta ? `\n${traccia.join('\n')}` : ''}\n   [ultimo passo: ${passo}]`;
}

for (const modo of ['claude-coda', 'claude-chat', 'codex'] as const) {
	test(`prova a proprietà · ${modo}: ogni messaggio finisce in un posto solo, mai perso, mai doppio, nessuno fermo per sempre (${SEMI} semi)`, async () => {
		if (MODO_SOLO && MODO_SOLO !== modo) return;
		const semi =
			SEME_SOLO !== undefined ? [SEME_SOLO] : Array.from({ length: SEMI }, (_, i) => i + 1);
		const rossi: string[] = [];
		for (const seme of semi) {
			const esito = await corsa(seme, modo, SEME_SOLO !== undefined);
			if (esito) rossi.push(`seme ${seme} (${modo}): ${esito}`);
			if (rossi.length >= 12) break;
		}
		if (rossi.length) console.log(rossi.join('\n\n'));
		expect(rossi.map((r) => r.split('\n')[0])).toEqual([]);
	}, 600_000);
}
