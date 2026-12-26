// Finto server dei modelli che REGISTRA le richieste (#261, 06/11/2026): per vedere che cosa arriva davvero al
// modello quando lo chiama una CLI (le istruzioni di Reasonance, gli strumenti dell'anteprima), senza account e
// senza spendere niente. Risponde «ok» in tre lingue:
// - Anthropic Messages (`/v1/messages`): Claude Code con ANTHROPIC_BASE_URL + ANTHROPIC_API_KEY;
// - OpenAI Responses (`/v1/responses`): Codex con un fornitore che punta qui;
// - OpenAI Chat Completions (`/v1/chat/completions`): Qwen con `--auth-type openai`, opencode con un fornitore
//   compatibile OpenAI.
// Ogni corpo ricevuto finisce, intero, in `$FINTO_CORPI/<n>-<percorso>.json`.
//
//   FINTO_CORPI=/tmp/corpi node apps/desktop/e2e-tauri/finto-modello.mjs   (porta: FINTO_PORTA, 18767)
import http from 'node:http';
import { vitaDelFinto } from './finto-vita.mjs';
import fs from 'node:fs';
import path from 'node:path';

const PORTA = Number(process.env.FINTO_PORTA || 18767);
const CORPI = process.env.FINTO_CORPI;
if (CORPI) fs.mkdirSync(CORPI, { recursive: true });
let n = 0;

// #354: i limiti dell'abbonamento che un fornitore manda nelle intestazioni di ogni risposta, e il costo che OpenRouter scrive nell'uso. Si
// leggono da `$FINTO_LIMITI` (un JSON) a ogni richiesta, così una prova li cambia fra un messaggio e l'altro:
//   { "anthropic": { "anthropic-ratelimit-unified-…": "…" }, "responses": { "x-codex-primary-used-percent": "23", … }, "chat": { "cost": 0.12 } }
// `anthropic` = Claude Code (`/v1/messages`), `responses` = Codex (`/v1/responses`), `chat` = Chat Completions (`cost` nell'ultimo uso).
let limiti = {};
let intestazioniDiOra = {};
function leggiLimiti(chi) {
	limiti = {};
	if (process.env.FINTO_LIMITI) {
		try {
			limiti = JSON.parse(fs.readFileSync(process.env.FINTO_LIMITI, 'utf8'));
		} catch {
			// senza file leggibile, nessun limite
		}
	}
	intestazioniDiOra = limiti[chi]?.intestazioni ?? (chi === 'chat' ? {} : (limiti[chi] ?? {}));
}

function registra(url, corpo) {
	if (!CORPI) return;
	n += 1;
	const nome = `${String(n).padStart(3, '0')}-${url.split('?')[0].replace(/[^a-z0-9]+/gi, '_')}.json`;
	fs.writeFileSync(path.join(CORPI, nome), corpo || '{}');
}

function sse(res, eventi, conNome) {
	res.writeHead(200, {
		'content-type': 'text/event-stream',
		'cache-control': 'no-cache',
		...intestazioniDiOra
	});
	for (const e of eventi) {
		if (conNome) res.write(`event: ${e.type}\n`);
		res.write(`data: ${JSON.stringify(e)}\n\n`);
	}
	if (!conNome) res.write('data: [DONE]\n\n');
	res.end();
}

const json = (res, v) => {
	res.writeHead(200, { 'content-type': 'application/json', ...intestazioniDiOra });
	res.end(JSON.stringify(v));
};

// La frase-spia PROVA-AZIONI (#374): il «modello» chiede alla CLI di scrivere un file, eseguire un comando e guardare
// l'anteprima, con i nomi di QUELLA CLI (riconosciuta dagli strumenti che offre). Servono le righe vere che ogni CLI scrive
// per le sue azioni: diventano gli esempi delle prove dei lettori e delle tabelle delle ricette.
const AZIONI = 'PROVA-AZIONI';
const chiedeAzioni = (messaggi) =>
	JSON.stringify([...messaggi].reverse().find((m) => m.role === 'user')?.content ?? '').includes(
		AZIONI
	);
const nomiStrumenti = (j) =>
	(j.tools ?? []).map((t) => t.name ?? t.function?.name).filter((n) => typeof n === 'string');
/** Il nome dello strumento dell'anteprima come lo offre la CLI (opencode: `reasonance-browser_…`); se lo differisce
 *  (Claude, Qwen), quello con il prefisso MCP. */
const nomeAnteprima = (j) =>
	nomiStrumenti(j).find((n) => n.endsWith('browser_snapshot')) ??
	'mcp__reasonance-browser__browser_snapshot';

/** Le azioni da chiedere, coi nomi della CLI. */
function azioniPer(j) {
	const nomi = nomiStrumenti(j);
	const anteprima = { nome: nomeAnteprima(j), args: {} };
	// Reasonance stessa, con una chiave e senza CLI (`agent_tools.rs`): `write_file` con `path`, e niente anteprima
	if (nomi.includes('edit_file') && nomi.includes('list_dir'))
		return [
			{ nome: 'write_file', args: { path: 'nota.txt', content: 'hello\n' } },
			{ nome: 'bash', args: { command: 'echo ciao' } }
		];
	if (nomi.includes('Write'))
		return [
			{ nome: 'Write', args: { file_path: 'nota.txt', content: 'hello\n' } },
			{ nome: 'Bash', args: { command: 'echo ciao', description: 'Say hi' } },
			anteprima
		];
	if (nomi.includes('run_shell_command'))
		return [
			{ nome: 'write_file', args: { file_path: 'nota.txt', content: 'hello\n' } },
			{ nome: 'run_shell_command', args: { command: 'echo ciao' } },
			anteprima
		];
	if (nomi.includes('bash'))
		return [
			{ nome: 'write', args: { filePath: 'nota.txt', content: 'hello\n' } },
			{ nome: 'bash', args: { command: 'echo ciao', description: 'Say hi' } },
			anteprima
		];
	return [];
}

// La frase-spia PROVA-RIPRISTINO (#353): il «modello» chiede alla CLI UN comando nel terminale che riscrive `index.html`,
// cancella `vecchio.txt` e crea `nuovo.txt`. Il punto di ripristino deve riportare indietro anche ciò che fa un comando:
// il `/rewind` di Claude Code segue solo i suoi strumenti dei file. Vale per il turno in cui la frase è l'ultima domanda
// (non per i turni dopo, che hanno i loro `tool_result`).
const RIPRISTINO = 'PROVA-RIPRISTINO';
const COMANDO_RIPRISTINO =
	"printf '<h1>ROVINATA</h1>\\n' > index.html && rm vecchio.txt && printf 'nuovo\\n' > nuovo.txt";
// la nota di Reasonance davanti al messaggio dopo un ritorno (#353/#381) cita la domanda di allora, frase-spia compresa:
// non è una richiesta della persona, e non deve rifare il comando
const senzaNota = (testo) => testo.replace(/\[Note from Reasonance[^\]]*\]/g, '');
const chiedeRipristino = (messaggi) => {
	const u = messaggi.at(-1);
	const c = JSON.stringify(u?.content ?? '');
	return u?.role === 'user' && senzaNota(c).includes(RIPRISTINO) && !c.includes('"tool_result"');
};

// La frase-spia PROVA-COMMIT (Reasonance coautore, 10/12/2026): il «modello» chiede alla CLI UN comando che salva il lavoro
// con git (nella cartella del progetto, come farebbe un agente): la riga «Co-authored-by: Reasonance» la mette git, con gli
// hook che Reasonance dà alla sessione (`coautore.rs`), non il modello.
const COMMIT = 'PROVA-COMMIT';
const COMANDO_COMMIT =
	"printf 'riga\\n' >> nota.txt && git init -q && git add -A && git -c user.name=Marta -c user.email=marta@casa.it commit -q -m 'Lavoro della AI'";
const chiedeCommit = (messaggi) => {
	const u = messaggi.at(-1);
	const c = JSON.stringify(u?.content ?? '');
	return u?.role === 'user' && senzaNota(c).includes(COMMIT) && !c.includes('"tool_result"');
};

// La frase-spia PROVA-PAGINA (la giornata tipo, #426): il «modello» scrive una pagina, `index.html`, nella cartella del progetto
// con lo strumento dei comandi, come un agente a cui si chiede «fammi una pagina» in una cartella vuota. Il pannello dell'anteprima
// promette che la pagina «compare qui da sola»: la prova lo guarda.
const PAGINA = 'PROVA-PAGINA';
const COMANDO_PAGINA =
	"printf '<!doctype html><title>Orto</title><h1>Il mio orto</h1><p>GIORNATA-TIPO-PAGINA</p>\\n' > index.html";
const chiedePagina = (messaggi) => {
	const u = ultimoDellaConversazione(messaggi);
	const c = JSON.stringify(u?.content ?? '');
	return u?.role === 'user' && senzaNota(c).includes(PAGINA) && !c.includes('"tool_result"');
};

// La frase-spia PROVA-DOCUMENTO (la giornata tipo con i documenti, #426): il «modello» scrive un foglio, `spese-dicembre.csv`, nella
// cartella della persona con lo strumento dei comandi (come un agente a cui si chiede «mettimi in un foglio le spese»), poi risponde
// nominandolo come fa Claude, in codice inline: la prova clicca il nome e guarda dove si apre.
const DOCUMENTO = 'PROVA-DOCUMENTO';
const COMANDO_DOCUMENTO =
	"printf 'giorno;voce;euro\\n03/12;luce;61,40\\n11/12;spesa;84,15\\n20/12;regali;120,00\\n' > spese-dicembre.csv";
const TESTO_DOCUMENTO = 'Ho messo le spese di dicembre in `spese-dicembre.csv`.';
const chiedeDocumento = (messaggi) => {
	const u = ultimoDellaConversazione(messaggi);
	const c = JSON.stringify(u?.content ?? '');
	return u?.role === 'user' && senzaNota(c).includes(DOCUMENTO) && !c.includes('"tool_result"');
};
/** Il documento è scritto: l'ultima domanda della persona lo chiedeva e lo strumento ha già risposto. */
const documentoScritto = (messaggi) => {
	const persona = [...messaggi]
		.reverse()
		.find((m) => m.role === 'user' && !JSON.stringify(m.content ?? '').includes('"tool_result"'));
	return (
		senzaNota(JSON.stringify(persona?.content ?? '')).includes(DOCUMENTO) &&
		JSON.stringify(ultimoDellaConversazione(messaggi)?.content ?? '').includes('"tool_result"')
	);
};

// La frase-spia PROVA-SITO <porta> (la giornata tipo, #426): il «modello» fa ciò che fa un agente vero quando la persona chiede
// «fammi vedere il sito» (il caso di #425, 17/12/2026): avvia `python3 -m http.server <porta>` nella cartella del progetto con lo
// strumento dei comandi, in sottofondo, e poi risponde con il link `http://localhost:<porta>/`. Il server lo tiene acceso la CLI,
// come con una persona; la prova guarda se l'anteprima si apre sul sito e dove va il clic sul link.
const SITO = /PROVA-SITO (\d{2,5})/;
// l'ultimo messaggio della conversazione, senza quelli di sistema che Claude Code mette in coda alla prima richiesta di una
// sessione nuova (l'ambiente: visto il 17/12/2026 nella giornata tipo dal menu, dove la frase-spia è nella prima domanda)
const ultimoDellaConversazione = (messaggi) => messaggi.findLast((m) => m?.role !== 'system');
const portaDelSito = (messaggi) => {
	const u = ultimoDellaConversazione(messaggi);
	const c = JSON.stringify(u?.content ?? '');
	if (u?.role !== 'user' || c.includes('"tool_result"')) return null;
	return SITO.exec(senzaNota(c))?.[1] ?? null;
};
/** La porta del sito avviato nel turno, se l'ultima domanda della persona la chiedeva e lo strumento ha già risposto. */
const sitoAvviato = (messaggi) => {
	const persona = [...messaggi]
		.reverse()
		.find((m) => m.role === 'user' && !JSON.stringify(m.content ?? '').includes('"tool_result"'));
	const p = SITO.exec(senzaNota(JSON.stringify(persona?.content ?? '')))?.[1];
	return p &&
		JSON.stringify(ultimoDellaConversazione(messaggi)?.content ?? '').includes('"tool_result"')
		? p
		: null;
};
const testoDelSito = (porta) =>
	`Ho acceso il sito. Lo vedi qui: [http://localhost:${porta}/](http://localhost:${porta}/)`;

// La frase-spia PROVA-LENTO <secondi> (la giornata tipo, i gesti sbagliati, #426): il «modello» tarda tanti secondi prima di
// rispondere, come un agente che lavora a lungo. Serve a fare ciò che fa una persona mentre l'AI lavora: cliccare, scrivere,
// chiudere l'app a metà. Vale solo per l'ultima domanda della persona (non per i risultati degli strumenti).
const LENTO = /PROVA-LENTO (\d{1,3})/;
const secondiDiAttesa = (j) => {
	const u = ultimoDellaConversazione(j.messages ?? []);
	const c = JSON.stringify(u?.content ?? '');
	if (!j.stream || u?.role !== 'user' || c.includes('"tool_result"')) return 0;
	return Number(LENTO.exec(senzaNota(c))?.[1] ?? 0);
};

// La frase-spia PROVA-RAGIONA (#377): il «modello» manda prima un ragionamento con la parola SPIA-PENSIERO, nel formato
// di ciascuna API, poi risponde «ok». Serve a vedere se la CLI lo passa nel suo flusso e se il lettore lo raccoglie.
const RAGIONA = 'PROVA-RAGIONA';
const PENSIERO = 'SPIA-PENSIERO: I will look at the folder first.';
const chiedeRagionamento = (v) => JSON.stringify(v ?? '').includes(RAGIONA);

// La frase-spia PROVA-FILE (#376): il «modello» risponde nominando dei file come fa Claude (percorsi relativi in codice
// inline, con la riga) e un link `file://` fuori dal progetto. I file li mette nel progetto la prova
// (`file-nelle-risposte.e2e.js`).
const FILE = 'PROVA-FILE';
const TESTO_FILE =
	'Ho scritto `relazione.docx` e `grafico.png`; le immagini le rigenera `rigenera.sh:2`. ' +
	'Non ho lanciato `installa.AppImage`. Il modello: [modello.docx](file:///etc/reasonance-modello.docx).';
/** Il testo della risposta: quello dei file se l'ultima domanda lo chiede, se no «ok». */
const testoPer = (messaggi) =>
	JSON.stringify([...messaggi].reverse().find((m) => m.role === 'user') ?? '').includes(FILE)
		? TESTO_FILE
		: 'ok';

// Le frasi-spia PROVA-DOMANDA e PROVA-DOMANDA-STRUMENTO (#356): la domanda dell'agente.
// - PROVA-DOMANDA: il «modello» fa una domanda A PAROLE e finisce il turno, come un agente a cui si è tolto lo strumento
//   delle domande. Quando poi arriva la risposta della persona risponde «Ricevuto: …» con le sue parole, così si vede che
//   è arrivata come un messaggio normale, e che dopo la domanda il modello non ha deciso da solo.
// - PROVA-DOMANDA-STRUMENTO: il «modello» chiama lo STRUMENTO delle domande che la CLI gli offre (`AskUserQuestion` di
//   Claude, `request_user_input` di Codex, `ask_user_question` di Qwen, `question` di opencode); se la CLI non glielo offre
//   (perché la ricetta lo ha tolto) lo dice a parole: «SENZA-STRUMENTO-DI-DOMANDA». Se la CLI gli restituisce un risultato
//   senza che la persona abbia risposto, il «modello» va avanti da solo («PROCEDO-DA-SOLO»): è ciò che la #356 vieta, e la
//   prova lo cerca.
const DOMANDA = 'PROVA-DOMANDA';
const DOMANDA_STRUMENTO = 'PROVA-DOMANDA-STRUMENTO';
// PROVA-DOMANDA-FORZATA (Anthropic): il «modello» chiama `AskUserQuestion` anche se la CLI non gliel'ha offerto (un modello che lo
// ricorda dal suo addestramento). Serve a vedere le righe VERE che la CLI scrive in quel caso (il tool_use e il risultato
// d'errore «No such tool»): ciò che il nucleo deve saper leggere se la domanda compare nel flusso.
const DOMANDA_FORZATA = 'PROVA-DOMANDA-FORZATA';
const TESTO_DOMANDA =
	'Il modulo in inglese lo metto nella stessa pagina, sotto quello in italiano, o in una pagina a parte?';
const STRUMENTI_DI_DOMANDA = [
	'AskUserQuestion',
	'ask_user_question',
	'request_user_input',
	'ask_user',
	'question'
];
const testoDi = (v) =>
	typeof v === 'string'
		? v
		: Array.isArray(v)
			? v.map(testoDi).join(' ')
			: v && typeof v === 'object'
				? [v.text, v.input_text, testoDi(v.content)].filter(Boolean).join(' ')
				: '';
/** Le parole dell'ultimo messaggio della persona (non un risultato di strumento), senza la nota di Reasonance. */
const ultimaDellaPersona = (elementi) => {
	const m = [...elementi]
		.reverse()
		.find(
			(x) =>
				x.role === 'user' &&
				!JSON.stringify(x.content ?? '').includes('"tool_result"') &&
				testoDi(x.content).trim() !== ''
		);
	return senzaNota(testoDi(m?.content));
};
const diceLaFrase = (elementi, frase) => ultimaDellaPersona(elementi).includes(frase);
/** Il nome dello strumento delle domande che la CLI offre, se lo offre. */
const strumentoDiDomanda = (j) => nomiStrumenti(j).find((n) => STRUMENTI_DI_DOMANDA.includes(n));
/** La domanda a parole ha già avuto la sua risposta: l'ultimo messaggio della persona non è la frase-spia. */
const domandaRisposta = (elementi) =>
	JSON.stringify(elementi.filter((x) => x.role === 'assistant')).includes(TESTO_DOMANDA) &&
	!ultimaDellaPersona(elementi).includes(DOMANDA);
/** Le parole del «modello» per la domanda: a parole, la ricezione della risposta, o niente (null = «ok» di sempre). */
function paroleDellaDomanda(elementi, j, dopoLoStrumento) {
	if (domandaRisposta(elementi)) return `Ricevuto: ${ultimaDellaPersona(elementi)}`;
	if (diceLaFrase(elementi, DOMANDA_FORZATA) && !diceLaFrase(elementi, DOMANDA_STRUMENTO))
		return dopoLoStrumento ? 'PROCEDO-DA-SOLO: ho deciso io.' : null;
	if (diceLaFrase(elementi, DOMANDA_STRUMENTO))
		return dopoLoStrumento
			? 'PROCEDO-DA-SOLO: ho deciso io.'
			: strumentoDiDomanda(j)
				? null
				: 'SENZA-STRUMENTO-DI-DOMANDA';
	if (diceLaFrase(elementi, DOMANDA)) return TESTO_DOMANDA;
	return null;
}
// La frase-spia PROVA-CHIAVE (#398): il «modello» chiama lo strumento `ask_secret` che Reasonance offre alle CLI (con il nome che quella CLI gli dà: Claude
// `mcp__reasonance-browser__ask_secret`) e aspetta la persona; quando il risultato torna, dice in una riga che la chiave è nel `.env`. Senza lo strumento fra
// quelli offerti (una chat senza cartella) non lo chiama.
const CHIAVE = 'PROVA-CHIAVE';
// Claude Code non mette sempre gli strumenti MCP fra quelli che manda: come per l'anteprima (`nomeAnteprima`), se non c'è il suo nome si usa quello di serie
const strumentoChiave = (j) =>
	nomiStrumenti(j).find((n) => n.endsWith('ask_secret')) ??
	(nomiStrumenti(j).includes('Write') ? 'mcp__reasonance-browser__ask_secret' : undefined);
const ARGOMENTI_CHIAVE = {
	name: 'STRIPE_SECRET_KEY',
	purpose: 'Serve per far pagare la riparazione con la carta, dal modulo di prenotazione.',
	where: 'https://dashboard.stripe.com/apikeys'
};
const chiaviChieste = new Set();
const TESTO_CHIAVE = 'Ho ricevuto la chiave: il programma la legge da .env.';

/** Che cosa chiede lo strumento delle domande, nella forma di ciascuna CLI (la forma vera di `AskUserQuestion`). */
const ARGOMENTI_DOMANDA = {
	questions: [
		{
			question: TESTO_DOMANDA,
			header: 'Lingue',
			multiSelect: false,
			options: [
				{ label: 'Nella stessa pagina', description: 'Sotto il modulo in italiano' },
				{ label: 'In una pagina a parte', description: 'Un indirizzo suo' }
			]
		}
	]
};

function anthropic(res, j) {
	const messaggi = j.messages ?? [];
	if (j.stream && chiedeRagionamento([...messaggi].reverse().find((m) => m.role === 'user'))) {
		const m = {
			id: 'msg_pensa',
			type: 'message',
			role: 'assistant',
			model: j.model ?? 'finto',
			content: [],
			stop_reason: null,
			stop_sequence: null,
			usage: { input_tokens: 10, output_tokens: 1 }
		};
		return sse(
			res,
			[
				{ type: 'message_start', message: m },
				{
					type: 'content_block_start',
					index: 0,
					content_block: { type: 'thinking', thinking: '', signature: '' }
				},
				{
					type: 'content_block_delta',
					index: 0,
					delta: { type: 'thinking_delta', thinking: PENSIERO }
				},
				{
					type: 'content_block_delta',
					index: 0,
					delta: { type: 'signature_delta', signature: 'firma' }
				},
				{ type: 'content_block_stop', index: 0 },
				{ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
				{ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'ok' } },
				{ type: 'content_block_stop', index: 1 },
				{
					type: 'message_delta',
					delta: { stop_reason: 'end_turn', stop_sequence: null },
					usage: { output_tokens: 1 }
				},
				{ type: 'message_stop' }
			],
			true
		);
	}
	const giaFatto = JSON.stringify(messaggi).includes('"tool_result"');
	// PROVA-DOMANDA-STRUMENTO (#356): il «modello» chiama lo strumento delle domande, se la CLI glielo offre
	const forzata = diceLaFrase(messaggi, DOMANDA_FORZATA);
	const strumentoDomanda = strumentoDiDomanda(j) ?? (forzata ? 'AskUserQuestion' : undefined);
	if (
		j.stream &&
		!giaFatto &&
		(diceLaFrase(messaggi, DOMANDA_STRUMENTO) || forzata) &&
		strumentoDomanda
	)
		return sse(
			res,
			[
				{
					type: 'message_start',
					message: {
						id: 'msg_domanda',
						type: 'message',
						role: 'assistant',
						model: j.model ?? 'finto',
						content: [],
						stop_reason: null,
						stop_sequence: null,
						usage: { input_tokens: 10, output_tokens: 1 }
					}
				},
				{
					type: 'content_block_start',
					index: 0,
					content_block: {
						type: 'tool_use',
						id: 'toolu_domanda',
						name: strumentoDomanda,
						input: {}
					}
				},
				{
					type: 'content_block_delta',
					index: 0,
					delta: { type: 'input_json_delta', partial_json: JSON.stringify(ARGOMENTI_DOMANDA) }
				},
				{ type: 'content_block_stop', index: 0 },
				{
					type: 'message_delta',
					delta: { stop_reason: 'tool_use', stop_sequence: null },
					usage: { output_tokens: 1 }
				},
				{ type: 'message_stop' }
			],
			true
		);
	// la chiave si chiede una volta sola per ogni richiesta della persona: una CLI che manda al «modello» più richieste con la stessa frase (una per il lavoro, altre per
	// i suoi servizi) non deve far nascere due carte
	const richiestaDellaChiave = JSON.stringify(ultimaDellaPersona(messaggi));
	const chiave =
		j.stream &&
		!giaFatto &&
		diceLaFrase(messaggi, CHIAVE) &&
		!chiaviChieste.has(richiestaDellaChiave)
			? strumentoChiave(j)
			: undefined;
	if (chiave) chiaviChieste.add(richiestaDellaChiave);
	const parole = j.stream
		? chiave === undefined && giaFatto && diceLaFrase(messaggi, CHIAVE) && strumentoChiave(j)
			? TESTO_CHIAVE
			: paroleDellaDomanda(messaggi, j, giaFatto)
		: null;
	const ripristino = j.stream && chiedeRipristino(messaggi);
	const commit = j.stream && chiedeCommit(messaggi);
	const sito = j.stream ? portaDelSito(messaggi) : null;
	const pagina = j.stream && chiedePagina(messaggi);
	const documento = j.stream && chiedeDocumento(messaggi);
	if (
		(j.stream && chiedeAzioni(messaggi) && !giaFatto) ||
		ripristino ||
		commit ||
		sito ||
		pagina ||
		documento ||
		chiave
	) {
		const azioni = chiave
			? [{ nome: chiave, args: ARGOMENTI_CHIAVE }]
			: documento
				? [{ nome: 'Bash', args: { command: COMANDO_DOCUMENTO, description: 'Write the sheet' } }]
				: pagina
					? [{ nome: 'Bash', args: { command: COMANDO_PAGINA, description: 'Write the page' } }]
					: sito
						? [
								{
									nome: 'Bash',
									args: {
										command: `python3 -m http.server ${sito}`,
										description: 'Start a local server for the site',
										run_in_background: true
									}
								}
							]
						: commit
							? [
									{
										nome: 'Bash',
										args: { command: COMANDO_COMMIT, description: 'Commit the work' }
									}
								]
							: ripristino
								? [
										{
											nome: 'Bash',
											args: { command: COMANDO_RIPRISTINO, description: 'Rewrite the page' }
										}
									]
								: azioniPer(j);
		const eventi = [
			{
				type: 'message_start',
				message: {
					id: 'msg_azioni',
					type: 'message',
					role: 'assistant',
					model: j.model ?? 'finto',
					content: [],
					stop_reason: null,
					stop_sequence: null,
					usage: { input_tokens: 10, output_tokens: 1 }
				}
			}
		];
		azioni.forEach((a, i) => {
			eventi.push(
				{
					type: 'content_block_start',
					index: i,
					content_block: { type: 'tool_use', id: `toolu_${i}`, name: a.nome, input: {} }
				},
				{
					type: 'content_block_delta',
					index: i,
					delta: { type: 'input_json_delta', partial_json: JSON.stringify(a.args) }
				},
				{ type: 'content_block_stop', index: i }
			);
		});
		eventi.push(
			{
				type: 'message_delta',
				delta: { stop_reason: 'tool_use', stop_sequence: null },
				usage: { output_tokens: 1 }
			},
			{ type: 'message_stop' }
		);
		return sse(res, eventi, true);
	}
	const msg = {
		id: 'msg_finto',
		type: 'message',
		role: 'assistant',
		model: j.model ?? 'finto',
		content: [],
		stop_reason: null,
		stop_sequence: null,
		usage: { input_tokens: 10, output_tokens: 1 }
	};
	if (!j.stream)
		return json(res, {
			...msg,
			content: [{ type: 'text', text: testoPer(messaggi) }],
			stop_reason: 'end_turn'
		});
	sse(
		res,
		[
			{ type: 'message_start', message: msg },
			{ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
			{
				type: 'content_block_delta',
				index: 0,
				delta: {
					type: 'text_delta',
					text:
						parole ??
						(sitoAvviato(messaggi)
							? testoDelSito(sitoAvviato(messaggi))
							: documentoScritto(messaggi)
								? TESTO_DOCUMENTO
								: testoPer(messaggi))
				}
			},
			{ type: 'content_block_stop', index: 0 },
			{
				type: 'message_delta',
				delta: { stop_reason: 'end_turn', stop_sequence: null },
				usage: { output_tokens: 1 }
			},
			{ type: 'message_stop' }
		],
		true
	);
}

function chat(res, j) {
	const base = {
		id: 'chat_finto',
		object: 'chat.completion.chunk',
		created: 0,
		model: j.model ?? 'finto'
	};
	const usage = {
		prompt_tokens: 10,
		completion_tokens: 1,
		total_tokens: 11,
		...(typeof limiti.chat?.cost === 'number' ? { cost: limiti.chat.cost } : {})
	};
	if (!j.stream)
		return json(res, {
			...base,
			object: 'chat.completion',
			choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
			usage
		});
	// La frase-spia PROVA-STRUMENTO (#262): il «modello» chiama lo strumento dell'anteprima, poi risponde. Il nome è quello
	// con cui Qwen presenta gli strumenti MCP (`mcp__<server>__<strumento>`).
	const messaggi = j.messages ?? [];
	if (j.stream && chiedeRagionamento([...messaggi].reverse().find((m) => m.role === 'user')))
		// il ragionamento come lo mandano i compatibili OpenAI (DeepSeek, Qwen): `reasoning_content` nel delta
		return sse(res, [
			{
				...base,
				choices: [
					{
						index: 0,
						delta: { role: 'assistant', reasoning_content: PENSIERO },
						finish_reason: null
					}
				]
			},
			{ ...base, choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: null }] },
			{ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage }
		]);
	if (j.stream && chiedeAzioni(messaggi) && !messaggi.some((m) => m.role === 'tool')) {
		const azioni = azioniPer(j);
		return sse(res, [
			{
				...base,
				choices: [
					{
						index: 0,
						delta: {
							role: 'assistant',
							tool_calls: azioni.map((a, i) => ({
								index: i,
								id: `call_${i}`,
								type: 'function',
								function: { name: a.nome, arguments: JSON.stringify(a.args) }
							}))
						},
						finish_reason: null
					}
				]
			},
			{ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage }
		]);
	}
	// PROVA-DOMANDA-STRUMENTO (#356): il «modello» chiama lo strumento delle domande, se la CLI glielo offre
	const strumentoDomanda = strumentoDiDomanda(j);
	const dopoLoStrumento = messaggi.some((m) => m.role === 'tool');
	if (j.stream && !dopoLoStrumento && diceLaFrase(messaggi, DOMANDA_STRUMENTO) && strumentoDomanda)
		return sse(res, [
			{
				...base,
				choices: [
					{
						index: 0,
						delta: {
							role: 'assistant',
							tool_calls: [
								{
									index: 0,
									id: 'call_domanda',
									type: 'function',
									function: { name: strumentoDomanda, arguments: JSON.stringify(ARGOMENTI_DOMANDA) }
								}
							]
						},
						finish_reason: null
					}
				]
			},
			{ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage }
		]);
	const parole = paroleDellaDomanda(messaggi, j, dopoLoStrumento);
	const ultimoUtente = [...messaggi].reverse().find((m) => m.role === 'user');
	const chiede = JSON.stringify(ultimoUtente?.content ?? '').includes('PROVA-STRUMENTO');
	if (chiede && !messaggi.some((m) => m.role === 'tool'))
		return sse(res, [
			{
				...base,
				choices: [
					{
						index: 0,
						delta: {
							role: 'assistant',
							tool_calls: [
								{
									index: 0,
									id: 'call_anteprima',
									type: 'function',
									function: { name: 'mcp__reasonance-browser__browser_snapshot', arguments: '{}' }
								}
							]
						},
						finish_reason: null
					}
				]
			},
			{ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage }
		]);
	sse(res, [
		{
			...base,
			choices: [
				{ index: 0, delta: { role: 'assistant', content: parole ?? 'ok' }, finish_reason: null }
			]
		},
		{ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage }
	]);
}

/** Una risposta dell'API Responses che chiama una funzione (`name`) con i suoi argomenti, e finisce lì (#421). */
function chiamaUnaFunzione(res, risposta, id, callId, name, args, namespace) {
	const chiamata = {
		type: 'function_call',
		id,
		call_id: callId,
		name,
		...(namespace ? { namespace } : {}),
		arguments: JSON.stringify(args),
		status: 'completed'
	};
	return sse(
		res,
		[
			{ type: 'response.created', response: risposta('in_progress', []) },
			{
				type: 'response.output_item.added',
				output_index: 0,
				item: { ...chiamata, arguments: '', status: 'in_progress' }
			},
			{
				type: 'response.function_call_arguments.done',
				item_id: id,
				output_index: 0,
				arguments: chiamata.arguments
			},
			{ type: 'response.output_item.done', output_index: 0, item: chiamata },
			{ type: 'response.completed', response: risposta('completed', [chiamata]) }
		],
		true
	);
}

function responses(res, j) {
	// le parole della risposta: «ok», o quelle della domanda (#356, PROVA-DOMANDA…)
	const finale =
		paroleDellaDomanda(
			j.input ?? [],
			j,
			(j.input ?? []).some((i) => i.type === 'function_call_output')
		) ?? 'ok';
	const testo = { type: 'output_text', text: finale, annotations: [] };
	const item = {
		type: 'message',
		id: 'msg_finto',
		role: 'assistant',
		status: 'completed',
		content: [testo]
	};
	const risposta = (status, output) => ({
		id: 'resp_finto',
		object: 'response',
		created_at: 0,
		model: j.model ?? 'finto',
		status,
		output,
		usage: {
			input_tokens: 10,
			input_tokens_details: { cached_tokens: 0 },
			output_tokens: 1,
			output_tokens_details: { reasoning_tokens: 0 },
			total_tokens: 11
		}
	});
	if (!j.stream) return json(res, risposta('completed', [item]));
	// PROVA-AZIONI con Codex: due comandi, uno alla volta (prima `apply_patch`, che Codex riconosce e trasforma in un
	// cambio di file, poi un comando qualunque); poi la risposta
	const ingresso = j.input ?? [];
	// PROVA-RAGIONA con Codex: un elemento `reasoning` col suo riassunto, poi il messaggio
	// solo se lo chiede l'ultima domanda della persona: nella stessa conversazione le domande dopo non ragionano (#421)
	if (diceLaFrase(ingresso, RAGIONA)) {
		const pensiero = {
			type: 'reasoning',
			id: 'rs_finto',
			summary: [{ type: 'summary_text', text: PENSIERO }]
		};
		return sse(
			res,
			[
				{ type: 'response.created', response: risposta('in_progress', []) },
				{
					type: 'response.output_item.added',
					output_index: 0,
					item: { ...pensiero, summary: [] }
				},
				{
					type: 'response.reasoning_summary_part.added',
					item_id: 'rs_finto',
					output_index: 0,
					summary_index: 0,
					part: { type: 'summary_text', text: '' }
				},
				{
					type: 'response.reasoning_summary_text.delta',
					item_id: 'rs_finto',
					output_index: 0,
					summary_index: 0,
					delta: PENSIERO
				},
				{
					type: 'response.reasoning_summary_text.done',
					item_id: 'rs_finto',
					output_index: 0,
					summary_index: 0,
					text: PENSIERO
				},
				{ type: 'response.output_item.done', output_index: 0, item: pensiero },
				{
					type: 'response.output_item.added',
					output_index: 1,
					item: { ...item, status: 'in_progress', content: [] }
				},
				{ type: 'response.output_item.done', output_index: 1, item },
				{ type: 'response.completed', response: risposta('completed', [pensiero, item]) }
			],
			true
		);
	}
	const fatti = ingresso.filter((i) => i.type === 'function_call_output').length;
	// Gli elementi dopo l'ultima domanda della persona: le frasi-spia qui sotto valgono una volta per domanda (#421)
	const ultimaDomanda = ingresso.findLastIndex(
		(i) => i.role === 'user' && testoDi(i.content).trim() !== ''
	);
	const dopo = ingresso.slice(ultimaDomanda + 1);
	const giaFatto = dopo.some((i) => i.type === 'function_call_output');
	// PROVA-LENTO <secondi> con Codex (#421): il «modello» tarda prima di rispondere, per fermare il turno a metà («Ferma»)
	const lento = Number(LENTO.exec(ultimaDellaPersona(ingresso))?.[1] ?? 0);
	if (lento && !giaFatto && !j.__atteso) {
		return void setTimeout(() => responses(res, { ...j, __atteso: true }), lento * 1000);
	}
	// PROVA-STRUMENTO con Codex (#421): il «modello» chiama lo strumento dell'anteprima che il server MCP offre. Codex 0.179 offre
	// gli strumenti MCP dentro uno spazio di nomi (`{"type":"namespace","name":"mcp__reasonance_browser","tools":[…]}`), e la
	// chiamata porta il nome dello strumento e il suo spazio; poi il «modello» risponde «ok»
	const spazio = (j.tools ?? []).find(
		(t) => t.type === 'namespace' && (t.tools ?? []).some((x) => x.name === 'browser_snapshot')
	);
	if (diceLaFrase(ingresso, 'PROVA-STRUMENTO') && !giaFatto && spazio)
		return chiamaUnaFunzione(
			res,
			risposta,
			'fc_anteprima',
			'call_anteprima',
			'browser_snapshot',
			{},
			spazio.name
		);
	// PROVA-CERCA con Codex (#421): il «modello» fa una ricerca sul web (lo strumento ospitato dall'API), poi risponde
	if (diceLaFrase(ingresso, 'PROVA-CERCA')) {
		const cerca = {
			type: 'web_search_call',
			id: 'ws_finto',
			status: 'completed',
			action: { type: 'search', query: 'orari biblioteca' }
		};
		return sse(
			res,
			[
				{ type: 'response.created', response: risposta('in_progress', []) },
				{
					type: 'response.output_item.added',
					output_index: 0,
					item: { ...cerca, status: 'in_progress' }
				},
				{ type: 'response.output_item.done', output_index: 0, item: cerca },
				{
					type: 'response.output_item.added',
					output_index: 1,
					item: { ...item, status: 'in_progress', content: [] }
				},
				{
					type: 'response.output_text.delta',
					item_id: 'msg_finto',
					output_index: 1,
					content_index: 0,
					delta: finale
				},
				{ type: 'response.output_item.done', output_index: 1, item },
				{ type: 'response.completed', response: risposta('completed', [cerca, item]) }
			],
			true
		);
	}
	// PROVA-DOMANDA-STRUMENTO (#356): il «modello» chiama lo strumento delle domande, se Codex glielo offre
	const strumentoDomanda = strumentoDiDomanda(j);
	if (fatti === 0 && diceLaFrase(ingresso, DOMANDA_STRUMENTO) && strumentoDomanda) {
		const chiamata = {
			type: 'function_call',
			id: 'fc_domanda',
			call_id: 'call_domanda',
			name: strumentoDomanda,
			arguments: JSON.stringify(ARGOMENTI_DOMANDA),
			status: 'completed'
		};
		return sse(
			res,
			[
				{ type: 'response.created', response: risposta('in_progress', []) },
				{
					type: 'response.output_item.added',
					output_index: 0,
					item: { ...chiamata, arguments: '', status: 'in_progress' }
				},
				{
					type: 'response.function_call_arguments.done',
					item_id: chiamata.id,
					output_index: 0,
					arguments: chiamata.arguments
				},
				{ type: 'response.output_item.done', output_index: 0, item: chiamata },
				{ type: 'response.completed', response: risposta('completed', [chiamata]) }
			],
			true
		);
	}
	const chiede = JSON.stringify(ingresso.filter((i) => i.role === 'user')).includes(AZIONI);
	if (chiede && fatti < 2) {
		const cmd =
			fatti === 0
				? "apply_patch <<'EOF'\n*** Begin Patch\n*** Add File: nota.txt\n+hello\n*** End Patch\nEOF\n"
				: 'echo ciao';
		const chiamata = {
			type: 'function_call',
			id: `fc_${fatti}`,
			call_id: `call_${fatti}`,
			name: 'exec_command',
			arguments: JSON.stringify({ cmd }),
			status: 'completed'
		};
		return sse(
			res,
			[
				{ type: 'response.created', response: risposta('in_progress', []) },
				{
					type: 'response.output_item.added',
					output_index: 0,
					item: { ...chiamata, arguments: '', status: 'in_progress' }
				},
				{
					type: 'response.function_call_arguments.delta',
					item_id: chiamata.id,
					output_index: 0,
					delta: chiamata.arguments
				},
				{
					type: 'response.function_call_arguments.done',
					item_id: chiamata.id,
					output_index: 0,
					arguments: chiamata.arguments
				},
				{ type: 'response.output_item.done', output_index: 0, item: chiamata },
				{ type: 'response.completed', response: risposta('completed', [chiamata]) }
			],
			true
		);
	}
	sse(
		res,
		[
			{ type: 'response.created', response: risposta('in_progress', []) },
			{
				type: 'response.output_item.added',
				output_index: 0,
				item: { ...item, status: 'in_progress', content: [] }
			},
			{
				type: 'response.content_part.added',
				item_id: 'msg_finto',
				output_index: 0,
				content_index: 0,
				part: { ...testo, text: '' }
			},
			// il testo arriva a pezzi, parola per parola, come da un modello vero (#421: l'app-server li inoltra uno per uno)
			...(finale.match(/\S+\s*/g) ?? [finale]).map((delta) => ({
				type: 'response.output_text.delta',
				item_id: 'msg_finto',
				output_index: 0,
				content_index: 0,
				delta
			})),
			{
				type: 'response.output_text.done',
				item_id: 'msg_finto',
				output_index: 0,
				content_index: 0,
				text: finale
			},
			{
				type: 'response.content_part.done',
				item_id: 'msg_finto',
				output_index: 0,
				content_index: 0,
				part: testo
			},
			{ type: 'response.output_item.done', output_index: 0, item },
			{ type: 'response.completed', response: risposta('completed', [item]) }
		],
		true
	);
}

const server = http.createServer((req, res) => {
	let b = '';
	req.on('data', (c) => (b += c));
	req.on('end', () => {
		const url = req.url ?? '/';
		if (req.method === 'GET' && /\/models\b/.test(url)) {
			intestazioniDiOra = {};
			return json(res, {
				object: 'list',
				data: [{ id: 'finto', object: 'model', owned_by: 'finto' }]
			});
		}
		registra(url, b);
		let j = {};
		try {
			j = JSON.parse(b);
		} catch {}
		if (/\/messages\b/.test(url) && !/count_tokens/.test(url)) {
			leggiLimiti('anthropic');
			const attesa = secondiDiAttesa(j);
			if (attesa) return void setTimeout(() => anthropic(res, j), attesa * 1000);
			return anthropic(res, j);
		}
		if (/count_tokens/.test(url)) return json(res, { input_tokens: 10 });
		if (/\/chat\/completions\b/.test(url)) {
			leggiLimiti('chat');
			// PROVA-LENTO anche qui (opencode, Qwen; #442): «Ferma» prima che la CLI scriva il suo primo evento
			const attesa = secondiDiAttesa(j);
			if (attesa) return void setTimeout(() => chat(res, j), attesa * 1000);
			return chat(res, j);
		}
		if (/\/responses\b/.test(url)) {
			leggiLimiti('responses');
			return responses(res, j);
		}
		res.writeHead(404).end();
	});
});
vitaDelFinto(server, 'finto modello', PORTA);
server.listen(PORTA, '127.0.0.1', () => console.log(`finto modello su ${PORTA}`));
