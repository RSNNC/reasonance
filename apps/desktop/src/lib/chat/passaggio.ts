/**
 * Che cosa riceve un'AI quando la chat passa a lei (#345): il testo, in inglese, che sta davanti alla prima richiesta dopo il
 * cambio, come la nota del ritorno (`ripristino.notaPerIlModello`).
 *
 * È una scelta della chat fatta da Reasonance, senza un modello che riassume (come T3 Code, `docs/user/portable-handoffs.md`): le
 * stesse parole della persona e dell'AI, scelte con un ordine di priorità finché c'è posto. La prima volta che un'AI entra nella
 * chat riceve la chat intera, nei limiti del tetto; tornando a un'AI già usata, solo ciò che è successo da quando l'ha vista.
 *
 * Ordine di priorità, finché c'è posto:
 *  1. la prima richiesta;
 *  2. l'ultima domanda e l'ultima risposta;
 *  3. le ultime azioni (i file toccati, i comandi con l'esito accorciato agli ultimi 2000 caratteri, gli strumenti per nome);
 *  4. i ritorni a un punto (la persona ha rimesso i file com'erano);
 *  5. il resto, dal più recente.
 * Non passano il ragionamento, gli allegati e le uscite grezze degli strumenti (restano il nome e il comando). Il testo della
 * persona che segue la nota non si accorcia mai: qui non lo si tocca.
 *
 * Dice a chi legge che cosa è: contesto, non una richiesta nuova; da quale AI viene ciascuna risposta; e, se la chat ha la
 * cartella di un progetto, che la chat intera sta nel suo file e può rileggerla da sé.
 *
 * Tutto ciò che è scritto qui per il modello è in inglese (`tests/verso-i-modelli.test.ts`): le parole della persona e dell'AI
 * restano com'erano.
 */
import { azioneDi } from './azione';
import { risultatoInParole } from './risultatoStrumento';
import type { UiBlock, UiMessage } from './types';
import { ritorniDi } from '../file/ripristino.svelte';

/** Il tetto della nota, in caratteri: circa 16 000 token (4 caratteri per token), come T3 Code. Un numero solo, qui. */
export const TETTO_PASSAGGIO = 64_000;
/** Di un comando si passa la coda dell'esito: gli ultimi caratteri, dove di solito sta l'errore. */
export const CODA_ESITO = 2000;
/** Un pezzo che non sta intero si accorcia solo se resta almeno questo posto: sotto, è meglio lasciarlo fuori. */
const POSTO_MINIMO = 400;
/** Una richiesta o una risposta lunghissima non mangia tutto il posto da sola. */
const TESTO_MASSIMO = 24_000;

export interface OpzioniPassaggio {
	/** Il primo messaggio della chat che l'AI non ha visto: 0 la prima volta, altrimenti dopo l'ultimo che ha visto. */
	da: number;
	/** Chi ha scritto una risposta, in parole per il modello: «Claude (Opus 5.5)». */
	chi: (risposta: UiMessage) => string;
	/** Il nome dell'AI che riceve la chat. */
	per: string;
	/** La chat intera in un file del progetto (`.reasonance/chat/<nome>.md`), se la chat ha una cartella. */
	file?: string | undefined;
	/**
	 * Il testo della chat le arriva già per un'altra via (il canale API riceve la cronologia come turni veri): la nota dice solo
	 * chi ha risposto e che cosa è stato fatto, senza ripetere le parole.
	 */
	senzaTesto?: boolean;
	tetto?: number;
}

interface Pezzo {
	/** Il messaggio a cui appartiene (l'indice nella chat). */
	idx: number;
	/** L'ordine dentro il messaggio: il testo, poi le azioni, poi i ritorni. */
	ordine: number;
	priorita: number;
	testo: string;
}

const testoDelMessaggio = (m: UiMessage): string => {
	const parti: string[] = [];
	for (const b of m.blocks) {
		if (b.kind === 'text') {
			const t = [...b.sentences, b.draft].join(' ').trim();
			if (t) parti.push(t);
		} else if (b.kind === 'question' && b.domande.length) parti.push(b.domande.join('\n'));
	}
	return parti.join('\n\n').trim();
};

function allegati(m: UiMessage): string {
	const out: string[] = [];
	for (const b of m.blocks) {
		if (b.kind === 'image')
			out.push(
				`[${b.images.length === 1 ? 'an image' : `${b.images.length} images`} attached, not included]`
			);
		else if (b.kind === 'file')
			for (const f of b.files) out.push(`[file attached, not included: ${f.name}]`);
	}
	return out.join('\n');
}

const coda = (t: string, n: number): string => (t.length > n ? `…${t.slice(t.length - n)}` : t);
const accorcia = (t: string, n: number): string =>
	t.length > n ? `${t.slice(0, n).trimEnd()}…` : t;

/** Il risultato di un uso di uno strumento: quello con lo stesso id, o (le chat vecchie) il blocco subito dopo. */
function risultatoDi(blocchi: readonly UiBlock[], i: number) {
	const b = blocchi[i];
	if (b?.kind !== 'tool_use') return undefined;
	const r = b.toolUseId
		? blocchi.find((x) => x.kind === 'tool_result' && x.toolUseId === b.toolUseId)
		: blocchi[i + 1]?.kind === 'tool_result'
			? blocchi[i + 1]
			: undefined;
	return r?.kind === 'tool_result' ? r : undefined;
}

/**
 * Che cosa ha fatto un messaggio dell'AI, per un'altra AI: i file toccati, i comandi con l'esito accorciato, gli altri strumenti
 * per nome (senza dati e senza risultato). Vuoto se non ha fatto niente.
 */
export function azioniDelMessaggio(m: UiMessage): string {
	const file: string[] = [];
	const comandi: string[] = [];
	const strumenti = new Map<string, number>();
	m.blocks.forEach((b, i) => {
		if (b.kind === 'diff') {
			if (!file.includes(b.path)) file.push(b.path);
			return;
		}
		if (b.kind !== 'tool_use') return;
		const a = azioneDi(b);
		if (a?.kind === 'write-file' || a?.kind === 'edit-file') {
			for (const p of a.paths ?? []) if (!file.includes(p)) file.push(p);
			return;
		}
		if (a?.kind === 'run-command' && a.command) {
			const r = risultatoDi(m.blocks, i);
			const esito = r ? risultatoInParole(r.output).trim() : '';
			comandi.push(
				`- Ran \`${accorcia(a.command.replace(/\s+/g, ' '), 300)}\`${r?.isError ? ' (failed)' : r ? '' : ' (no result)'}` +
					(esito ? `:\n${coda(esito, CODA_ESITO)}` : '')
			);
			return;
		}
		if (a?.kind === 'ask') return;
		strumenti.set(b.toolName, (strumenti.get(b.toolName) ?? 0) + 1);
	});
	const righe: string[] = [];
	if (file.length) righe.push(`- Changed files: ${file.join(', ')}`);
	righe.push(...comandi);
	if (strumenti.size)
		righe.push(
			`- Tool calls (arguments and results not included): ${[...strumenti]
				.map(([n, k]) => (k > 1 ? `${n} ×${k}` : n))
				.join(', ')}`
		);
	return righe.join('\n');
}

/** Quando la persona ha rimesso i file com'erano: una riga per ritorno (e per il ritorno annullato). */
function ritorniDelMessaggio(messaggi: readonly UiMessage[], idx: number): string[] {
	const m = messaggi[idx];
	if (!m) return [];
	const domanda = messaggi.slice(0, idx).findLast((x) => x.role === 'user');
	const a = domanda ? accorcia(testoDelMessaggio(domanda).replace(/\s+/g, ' '), 120) : '';
	const dove = a ? ` before the reply to «${a}»` : '';
	return ritorniDi(m.ripristino).flatMap((r) => [
		`The user restored the project files to how they were${dove}. Every file change made after that point was undone.`,
		...(r.annullato
			? ['The user then undid that restore: the files are back to how they were before it.']
			: [])
	]);
}

/**
 * La nota del passaggio. `messaggi` è la chat fin qui (senza la richiesta nuova); `da` dice da dove l'AI non ha visto. Vuota se
 * non c'è niente da passare.
 */
export function notaDelPassaggio(messaggi: readonly UiMessage[], opz: OpzioniPassaggio): string {
	const tetto = opz.tetto ?? TETTO_PASSAGGIO;
	const da = Math.max(0, opz.da);
	if (da >= messaggi.length) return '';
	const finestra = messaggi.map((m, idx) => ({ m, idx })).slice(da);

	const prima = finestra.find((x) => x.m.role === 'user');
	const ultimaDomanda = finestra.findLast((x) => x.m.role === 'user');
	const ultimaRisposta = finestra.findLast((x) => x.m.role === 'assistant');
	const ultimeAzioni = finestra.findLast(
		(x) => x.m.role === 'assistant' && azioniDelMessaggio(x.m)
	);

	const pezzi: Pezzo[] = [];
	const aggiungi = (idx: number, ordine: number, priorita: number, testo: string) => {
		if (testo.trim()) pezzi.push({ idx, ordine, priorita, testo });
	};
	for (const { m, idx } of finestra) {
		const note = allegati(m);
		if (m.role === 'user') {
			// con il testo che le arriva già per un'altra via, le parole della persona non si ripetono
			if (!opz.senzaTesto) {
				const t = [testoDelMessaggio(m), note].filter(Boolean).join('\n');
				const p = idx === prima?.idx ? 1 : idx === ultimaDomanda?.idx ? 2 : 5;
				aggiungi(idx, 0, p, `[Historical user message]\n${accorcia(t, TESTO_MASSIMO)}`);
			}
		} else {
			const fine = [
				m.fermata ? '(the user stopped this reply)' : '',
				m.blocks.some((b) => b.kind === 'error') ? '(this reply ended with an error)' : ''
			]
				.filter(Boolean)
				.join(' ');
			if (!opz.senzaTesto) {
				const t = [testoDelMessaggio(m), fine].filter(Boolean).join('\n');
				aggiungi(
					idx,
					0,
					idx === ultimaRisposta?.idx ? 2 : 5,
					`[Historical reply by ${opz.chi(m)}]\n${accorcia(t || '(no text)', TESTO_MASSIMO)}`
				);
			}
			const azioni = azioniDelMessaggio(m);
			if (azioni)
				aggiungi(
					idx,
					1,
					idx === ultimeAzioni?.idx ? 3 : 5,
					`[Historical actions in the reply by ${opz.chi(m)}]\n${azioni}`
				);
			// ciò che la persona ha scritto mentre l'AI lavorava e l'AI ha letto (#396): un messaggio dell'utente, dopo la risposta in cui è entrato
			if (!opz.senzaTesto)
				for (const b of m.blocks)
					if (b.kind === 'preso' && b.testo.trim())
						aggiungi(
							idx,
							1.5,
							5,
							`[Historical user message, written while the reply above was in progress]\n${accorcia(b.testo, TESTO_MASSIMO)}`
						);
		}
		for (const r of ritorniDelMessaggio(messaggi, idx))
			aggiungi(idx, 2, 4, `[Historical restore] ${r}`);
	}

	const tornando = da > 0;
	const intro = [
		'[Reasonance: context for the request below. This is not a new request.',
		tornando
			? `You have already worked on this chat. Since your last reply the user continued it with other AIs, and ${opz.per} (you) was not part of it. Below is what happened meanwhile.`
			: `The user has been working on this chat with other AIs and is now continuing it with ${opz.per} (you). Below is a selection of what happened so far.`,
		'Reasonance chose it without summarising anything: the words are the user’s and the AIs’ own. Material marked "Historical" is context only. Do not answer it again and do not redo its work; replies marked with another AI’s name were not written by you. Reasoning, attachments and raw tool output are left out.',
		...(opz.senzaTesto
			? [
					`The conversation text is already in the history above this message as ordinary turns. The replies in that history were written by: ${
						[
							...new Set(finestra.filter((x) => x.m.role === 'assistant').map((x) => opz.chi(x.m)))
						].join(', ') || 'no one yet'
					}. What follows adds what that history does not say.`
				]
			: []),
		...(opz.file
			? [
					`The full chat is saved in the project folder as \`${opz.file}\`. Read that file if you need something that is not shown here. Do not edit it.`
				]
			: [])
	].join('\n');
	const fondo = '[End of the historical material. The user’s new request follows.]';

	// il posto: l'introduzione e la chiusura ci sono sempre, i pezzi entrano per priorità finché ce n'è
	// (110: le parentesi, i separatori e la riga dei messaggi che non stanno, che si scrive dopo)
	let resta = tetto - intro.length - fondo.length - 110;
	const dentro: Pezzo[] = [];
	const ordinati = [...pezzi].sort((a, b) =>
		a.priorita !== b.priorita
			? a.priorita - b.priorita
			: a.priorita === 5
				? b.idx - a.idx || a.ordine - b.ordine
				: a.idx - b.idx || a.ordine - b.ordine
	);
	for (const p of ordinati) {
		const costo = p.testo.length + 2;
		if (costo <= resta) {
			dentro.push(p);
			resta -= costo;
		} else if (resta >= POSTO_MINIMO) {
			dentro.push({ ...p, testo: `${p.testo.slice(0, resta - 40).trimEnd()}\n[…cut to fit]` });
			resta = 0;
		}
	}
	const messaggiMostrati = new Set(dentro.map((p) => p.idx));
	const fuori = finestra.filter((x) => !messaggiMostrati.has(x.idx)).length;
	const corpo = dentro
		.sort((a, b) => a.idx - b.idx || a.ordine - b.ordine)
		.map((p) => p.testo)
		.join('\n\n');
	const omessi = fuori
		? `\n\n[${fuori === 1 ? '1 message is' : `${fuori} messages are`} not shown here${opz.file ? ' (see the saved chat)' : ''}.]`
		: '';
	return `${intro}]\n\n${corpo}${omessi}\n\n${fondo}`;
}
