import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
	CODEX_LOGIN_ANNULLATO_FINE,
	CODEX_LOGIN_ANNULLATO_PRIMA,
	CODEX_LOGIN_PORTA_OCCUPATA
} from '../../src/routes/dev/collega/righe-vere';

/** Un'immagine vera per i file della risposta (#376): un paesaggio 320×200. */
const PNG = readFileSync(resolve(import.meta.dirname, '../fixtures/paesaggio.png')).toString(
	'base64'
);

/**
 * Il computer della persona, finto (suite personas, regola 9 di CLAUDE.md): un IPC Tauri che rende vero `inTauri()` e
 * recita ciò che farebbe il lato Rust con le CLI vere, così un percorso intero (primo avvio → collegare un'AI → chat →
 * anteprima → Impostazioni → riavvio) si fa nel browser, senza account e senza spendere niente.
 *
 * Che cosa recita:
 * - le sonde delle AI (`cli_detect`, `cli_access`), con lo stato che si sceglie per ciascuna;
 * - il login di «Collega» (#200): il link, la richiesta del codice, «fatto» — e da lì l'AI è collegata;
 * - le risposte dell'agente con le righe che scrivono le CLI vere: Claude (stream-json: testo, `Write` di index.html,
 *   il server su localhost) e Antigravity (#359: `run_command`, `write_file`, il testo a pezzi). Il file scritto finisce
 *   nei file del progetto finti, che il palco «Codice» legge;
 * - i file nominati nelle risposte (#376): chiedendo «una relazione», l'AI scrive un documento Word, due immagini, un
 *   markdown e uno script, e risponde nominandoli come fa la CLI vera (Antigravity con i link `file://` assoluti, Claude
 *   coi percorsi relativi in codice inline, la riga e un'immagine in markdown); il lato Rust finto dice che cosa è ogni
 *   file (`files_trova`), dà i byte delle immagini e annota che cosa si apre col programma del computer;
 * - la domanda dell'agente (#356): chiedendo «il modulo anche in inglese» l'AI fa una domanda A PAROLE e il turno finisce lì
 *   (con una riga prima della domanda: «il modulo in inglese»); con la frase-spia `PROVA-DOMANDA-STRUMENTO` Claude chiama lo
 *   strumento delle domande della sua CLI (`AskUserQuestion`) e, se nessuno lo ferma, va avanti da solo («Procedo da solo»):
 *   l'app deve fermarlo lì e mostrare la domanda. La risposta della persona arriva come un messaggio normale, e l'AI la
 *   ripete («Ricevuto: …»);
 * - la chiave che l'AI chiede (#398): con la frase-spia `PROVA-CHIAVE` Claude scrive una riga, chiama lo strumento `ask_secret` di Reasonance
 *   (`mcp__reasonance-browser__ask_secret`, il nome vero nel flusso di Claude Code) e **aspetta** la persona, come fa il lato Rust (`chiavi.rs`):
 *   manda l'evento `chiave-richiesta` e resta fermo finché non arriva `chiave_rispondi` (con il valore, senza, o «fermata»). Il valore va in
 *   `window.__envFinto[nome]` (il `.env` del computer finto) e **mai** in `__chiamate`, dove resta solo «‹valore›»; `PROVA-CHIAVE-DUE` ne chiede due di fila.
 *   Le scelte stanno in `Computer.chiavi`;
 * - «Ferma» (`agent_stop`): il processo finisce senza risultato, come una CLI uccisa; con claude (`agent_interrupt`,
 *   la riga di controllo) il turno si chiude con un `result` d'errore e il processo resta;
 * - l'anteprima: il server dell'agente diventa il sito d'esempio `/dev/preview-fixture`;
 * - l'archivio delle chat, tenuto in `localStorage`, così il riavvio (ricarica) le ritrova come l'app vera;
 * - il punto di ripristino (#353, `ripristino.rs`): una copia dei file finti del progetto prima di ogni turno, che cosa
 *   cambia tornandoci, e il ritorno con il suo punto di annullamento. Chiedendo «tutto rosso», Claude rovina la pagina
 *   (la riscrive e aggiunge `stile.css`): è la scena di chi torna indietro.
 *
 * Le righe dell'agente arrivano a `ritmo` ms l'una dall'altra: lento abbastanza da vedere il lavoro in corso e premere
 * «Ferma».
 */

export interface CliFinta {
	installata: boolean;
	/** Ha già l'accesso. Senza, «Collega» la collega. */
	collegata: boolean;
	/** Di serie la minima della sua ricetta (o 1.0.0): più vecchia, è «da aggiornare» (#378). */
	versione?: string;
}

/** La versione minima di ogni ricetta (#378), letta dagli stessi JSON dell'app. */
const MINIME: Record<string, string> = Object.fromEntries(
	['claude', 'antigravity', 'qwen', 'codex', 'opencode', 'qoder'].flatMap((cli) => {
		const r = JSON.parse(
			readFileSync(
				resolve(import.meta.dirname, `../../src/lib/transport/recipes/${cli}.json`),
				'utf8'
			)
		) as { minVersion?: string };
		return r.minVersion ? [[cli, r.minVersion]] : [];
	})
);

/** La chiave che l'AI chiede (#398): come risponde il lato Rust finto. */
export interface ChiaviFinte {
	/** Nel `.env` c'è già una variabile con quel nome: «Salva» la sostituisce. */
	esiste?: boolean;
	/** `.env` è già in git: la carta lo dice prima di «Salva». */
	tracciato?: boolean;
	/** La cartella non si scrive: il primo «Salva» fallisce (la richiesta resta aperta), il secondo riesce. */
	erroreAllaPrima?: boolean;
	/** Questo salvataggio ha aggiunto `.env` al `.gitignore` (`ignorato_ora`). */
	ignorato?: boolean;
	/**
	 * La risposta del comando `chiave_rispondi` arriva dopo questi millisecondi, mentre l'AI ha già ripreso (il lato Rust scrive il `.env` e risponde alla CLI subito): la fine del
	 * turno arriva **prima** del comando, come con un'AI veloce (giornata tipo, 27/12). La carta deve chiudersi «salvata», non «non salvata».
	 */
	rispostaLentaMs?: number;
	/** Il primo «Salva» fallisce con l'errore che dice il lato Rust (`chiavi::VALORE_NON_SCRIVIBILE`, `chiavi::APICE_APERTO`): la richiesta resta aperta, la carta ha la sua frase. */
	rifiuta?: 'valore' | 'apice';
	/** Il `.gitignore` non si è potuto aggiornare, a `.env` scritto (`non_ignorato`). */
	nonIgnorato?: boolean;
	/** Dopo quanti minuti la richiesta si chiude da sé (di serie 25). */
	minuti?: number;
}

export interface Computer {
	/** Le chiavi che l'AI chiede (#398). */
	chiavi?: ChiaviFinte;
	/** Le AI del computer, per id della ricetta (`claude`, `antigravity`, `codex`…). Le altre non ci sono. */
	cli: Readonly<Record<string, CliFinta>>;
	/** Millisecondi fra una riga e l'altra delle risposte (di serie 250). */
	ritmo?: number;
	/** Quanto ci mette il processo della CLI a partire: come nel lato Rust, esiste (e si può fermare) solo quando
	 *  `agent_start` ha finito. Di serie 0. */
	avvioMs?: number;
	/** Chat già nell'archivio alla prima apertura (le chat di prima della persona). */
	chatSalvate?: readonly unknown[];
	/** Il server degli strumenti dell'anteprima è partito (#262)? Di serie sì. */
	strumentiAnteprima?: boolean;
	/** Il punto di ripristino (#353): `troppo-grande` = la cartella non lo ha (come oltre 100.000 file); `bloccato` = il
	 *  ritorno non riesce (un file aperto in un altro programma) e i file restano com'erano. */
	ripristino?: 'troppo-grande' | 'bloccato';
	/** La cartella diventa troppo grande a metà chat: i primi `n` turni hanno il loro punto di ripristino, da lì in poi no (come una
	 *  cartella che a un certo punto supera i 100.000 file). Con `ripristino: 'troppo-grande'` nessun turno ce l'ha. */
	grandeDopo?: number;
	/**
	 * La foto della pagina di fine turno (`pilot_capture`, solo Linux, #387): sì = c'è (la foto è l'immagine di prova),
	 * no = come su Windows e macOS, «non è ancora possibile». Di serie no: le prove che non la chiedono non fotografano.
	 */
	fotoDellaPagina?: boolean;
	/** Le chiavi API che il fornitore accetta (`provider_set_key`): le altre le rifiuta col motivo. Di serie nessuna. */
	chiaviValide?: readonly string[];
	/** L'accelerazione grafica di Linux (`graphics_get`): senza, la leva non c'è (Windows, macOS). */
	grafica?: { accelerazione: boolean };
	/** La cartella dei progetti all'avvio (di serie: quella predefinita, `…/reasonance/projects`), e quella che sceglie il
	 *  dialogo del sistema. */
	radiceProgetti?: { iniziale?: string; scelta: string };
	/** Il processo della CLI non parte: `agent_start` fallisce con questo messaggio (l'errore vero). */
	avvioRotto?: string;
	/** Il server che l'agente ha acceso è già morto (finito il turno): il proxy verso di lui (`preview_serve` con
	 *  `upstream`) è rifiutato e la pagina si serve dai file, come fa il lato Rust. */
	serverMorto?: boolean;
	/**
	 * La pagina arriva tardi (#433): `preview_serve` risponde dopo questi millisecondi, come un server che l'agente accende e che è
	 * pronto solo dopo «Fatto». Di serie subito.
	 */
	paginaInRitardoMs?: number;
	/**
	 * La cartella del progetto nuovo arriva dopo questi millisecondi (`project_create`, al primo invio di una chat nuova): il primo turno ha già il campo «al lavoro» e il processo
	 * non è ancora partito (#396, quinto giro). Di serie subito.
	 */
	progettoInRitardoMs?: number;
	/** Claude scrive la pagina e non dice nessun indirizzo (nessun server acceso): la pagina deve comparire da sola (#426). */
	paginaSenzaIndirizzo?: boolean;
	/** Il progetto si avvia con questo comando (`dev_server_suggest`): il suo server è acceso finché non lo si spegne
	 *  (`dev_server_find` lo trova, `dev_server_stop` lo spegne, `dev_server_start` lo riaccende). */
	progettoAvviabile?: string;
	/**
	 * Il progetto si avvia (`progettoAvviabile`) ma il suo server è spento all'apertura (#426: «Avvia il progetto» prima della prima
	 * domanda): `dev_server_find` non lo trova finché `dev_server_start` non lo accende. Di serie è acceso.
	 */
	progettoSpento?: boolean;
	/**
	 * L'app è stata aperta dentro un progetto, come con `reasonance .` (#404, #426, `da_fuori_iniziale`): la cartella chiesta all'avvio e i
	 * file che ha. Con `index.html` la cartella ha una pagina da mostrare; senza file è una cartella vuota.
	 */
	apertaDa?: { cartella: string; file?: Readonly<Record<string, string>> };
	/**
	 * Il lato Rust vero risponde a `da_fuori_iniziale` dopo che la finestra è nata (non prima del suo primo disegno): il computer finto risponde dopo questi
	 * millisecondi, per vedere che cosa mostra la casa nel frattempo (#426, giudizio dell'app B3: la casa senza cartella con «I tuoi progetti»). Di serie 0.
	 */
	daFuoriRitardoMs?: number;
	/**
	 * Il pacchetto voce (`voice_model_*`): i modelli già sul computer, e a che punto si ferma lo scaricamento (0-1, per
	 * fotografarlo a metà; di serie arriva in fondo). Senza, l'elenco dei modelli è quello vero con niente installato.
	 * `annullaFallisce`: `voice_model_download_cancel` risponde con un errore e lo scaricamento va avanti (#389).
	 * Annullare ferma lo scaricamento come fa il lato Rust: chi scarica riceve «annullato», e `voceAnnullata(page)` dice
	 * quante volte è successo.
	 */
	voce?: {
		installati?: readonly string[];
		fermaA?: number;
		annullaFallisce?: boolean;
		/** Lo scaricamento fallisce a un terzo con questo messaggio (come un 404 del lato Rust). */
		fallisce?: string;
		/** Ogni quanti millisecondi arriva un decimo del modello (di serie 60): più lento si guarda e si preme con calma. */
		ritmo?: number;
		/** Di quanti centesimi del modello avanza ogni arrivo (di serie 10, cioè un decimo): con 1 i numeri dell'avanzamento sono cento, uno per cifra che cambia la riga. */
		passo?: number;
		/** Il computer è sotto la soglia della prova (`voice_system_capability`): le Impostazioni lo dicono sotto «Scarica». */
		debole?: boolean;
	};
	/**
	 * Le notifiche del sistema (#355, `notifiche.rs`): di serie la finestra è in primo piano, come per chi sta usando
	 * Reasonance, e `notifica_sistema` risponde «inPrimoPiano» senza mostrare niente. Con `dietro` la persona ha
	 * cambiato finestra: la notifica «parte» (si legge con `notificheDelSistema`). Le prove la fanno passare davanti e
	 * dietro con `finestraDietro` / `finestraDavanti`, e fanno il clic con `clicNotifica`.
	 */
	notifiche?: { dietro?: boolean };
	/**
	 * I documenti da guardare (#388, `anteprime.rs`): chiedendo «anteprime dei documenti», Claude scrive questi file nel
	 * progetto e li nomina. Per ognuno, che cosa danno i comandi dell'anteprima: i `byte` (PDF e Word, in base64), le
	 * `tabelle` (fogli e CSV, come le manda il lato Rust), o l'`errore` con cui il lato Rust lo rifiuta (troppo grande,
	 * rovinato…). Il file c'è nel progetto di prova, con la sua estensione: è lì che si sceglie il tipo.
	 */
	documenti?: Readonly<
		Record<
			string,
			{
				byte?: string;
				tabelle?: {
					fogli: { nome: string; righe: string[][]; righeTotali: number; colonneTotali: number }[];
					fogliTotali: number;
					formuleSenzaRisultato: number;
				};
				errore?: string;
				/** I millisecondi che il lato Rust ci mette a rispondere (di serie 0): per vedere l'attesa. */
				ritardoMs?: number;
			}
		>
	>;
	/**
	 * I modelli che ogni CLI dice di avere (`cli_models`, #350) con i loro livelli di ragionamento (#417), come li dicono le CLI vere:
	 * Claude (2.1.348) mette nella voce `default` (Automatico) i suoi livelli e per ogni modello `supportedEffortLevels` (Haiku 4.5 nessuno);
	 * Codex (0.178) per modello i suoi e il livello di serie (`livello_predefinito`); opencode per modello le sue varianti. Senza, la CLI
	 * non dice nessun modello e il menu usa quelli di sempre, senza livelli: il gruppo «Quanto ragiona» non c'è.
	 */
	modelliCli?: Readonly<
		Record<
			string,
			readonly {
				id: string;
				nome: string;
				descrizione?: string | null;
				livelli?: readonly string[];
				livello_predefinito?: string;
				automatico?: boolean;
			}[]
		>
	>;
	/** Claude ha finito il suo limite d'uso: ogni turno si chiude con l'errore che dà la CLI vera (`429`). */
	limiteDUso?: boolean;
	/**
	 * Claude Code non dichiara la sua fila di messaggi in `system/init` (una versione che togliesse `msg_lifecycle_v1`, #396): la chat non gli manda messaggi a metà
	 * turno e li tiene lei. Di serie la dichiara, come la 2.1.357.
	 */
	senzaCodaDiClaude?: boolean;
	/**
	 * «Ritira» arriva quando Claude Code ha già letto il messaggio (#396, giudizio dell'app 5): la richiesta di toglierlo dalla fila trova la CLI che ha appena detto
	 * `started`. Nella realtà la finestra è di pochi millisecondi; qui c'è sempre.
	 */
	ritiroTardi?: boolean;
	/**
	 * #354: Claude dice i limiti dell'abbonamento dopo ogni risposta, come la CLI 2.1.355 (`rate_limit_event` prima del `result`, camelCase,
	 * `unifiedWindows` mappa, `utilization` 0-1, `resetsAt` in secondi). Per account (`base` è quello di sempre): una voce per risposta, la
	 * prima alla prima risposta, e l'ultima vale per le seguenti. `tornaTraMin` è fra quanti minuti si rinnova la finestra. Senza,
	 * nessun `rate_limit_event`, com'è prima della prima risposta.
	 */
	limitiClaude?: Readonly<
		Record<
			string,
			readonly {
				finestre: Readonly<Record<string, { usata?: number; tornaTraMin: number; stato?: string }>>;
				/** lo stato del livello alto del `rate_limit_event` (`allowed`, `allowed_warning`, `rejected`) */
				stato?: string;
				/** la risposta finisce con l'errore del limite (`429`), com'è quando lo stato è `rejected` */
				finisceConErrore?: boolean;
			}[]
		>
	>;
	/**
	 * #354: Codex dice i limiti prima di scrivere (`cli_limiti`: `account/rateLimits/read`, come la CLI 0.179.0), per account (`base` o
	 * l'id). `primary` e `secondary` come li manda Codex (`usedPercent` intero, `windowDurationMins`, `resetsAt` in secondi);
	 * `crediti` il saldo. Senza voce per un account, la CLI non dice niente (`null`: nessun accesso con ChatGPT).
	 */
	limitiCodex?: Readonly<
		Record<
			string,
			{
				primary?: { usata: number; minuti: number; tornaTraMin: number };
				secondary?: { usata: number; minuti: number; tornaTraMin: number };
				crediti?: { saldo: string };
			}
		>
	>;
	/** Claude ha perso l'accesso (il login è scaduto): ogni turno si chiude con ciò che dice la CLI vera («Not logged in»). */
	accessoPerso?: boolean;
	/**
	 * Il login di una CLI cade come cade `codex login` vero (09/12/2026, #405), con le righe vere della CLI (`righe-vere.ts`); vale per il
	 * PRIMO login, dal secondo («Riprova», chiuso l'altro accesso) il login va a buon fine appena la persona apre la pagina d'accesso. `annullato`: la CLI parte e dà il link;
	 * un altro `codex login` parte sullo stesso computer quando la prova lo dice con `window.__altroAccessoAvviato(cli)`, e questo esce con
	 * «Login cancelled». `occupata`: le due porte sono tenute da altri programmi e la CLI non parte (una riga, nessun link, uscita 1).
	 */
	loginCade?: Readonly<Record<string, 'annullato' | 'occupata'>>;
	/** Reasonance installata da un gestore di pacchetti (AUR): gli aggiornamenti arrivano da lì. */
	gestitoDalSistema?: boolean;
	/**
	 * C'è una versione nuova (`check_update`, il motore di Linux): si scarica (`apply_update`) e diventa pronta; con
	 * `rotto` lo scaricamento fallisce con quel messaggio.
	 */
	aggiornamento?: { versione: string; note?: string; rotto?: string };
	/** L'archivio non scrive (`archivio_salva_chat`): rifiuta con questo messaggio, come il disco pieno. */
	archivioRotto?: string;
	/**
	 * Gli account della stessa AI (#373, `profili.rs`), per CLI (`claude`, `codex`; le altre non ne hanno). `base` è quello
	 * che la CLI ha già sul computer: l'indirizzo e l'abbonamento che dice (Claude; Codex non lo dice) e il nome che gli ha
	 * dato la persona. Gli `aggiunti` hanno l'id (`p-` e otto cifre esadecimali), il nome scelto, se hanno l'accesso
	 * (`collegato`) e, per Claude, l'indirizzo e l'abbonamento. `dopoCollegamento` è chi diventa un account appena
	 * collegato con «Collega». `preparaRotto`, `nomeRotto` e `togliRotto` fanno fallire «Aggiungi un account», «Cambia
	 * nome» e «Rimuovi» col messaggio del sistema.
	 */
	account?: Readonly<
		Record<
			string,
			{
				base?: { email?: string; piano?: string; nome?: string };
				aggiunti?: readonly {
					id: string;
					nome?: string;
					numero?: number;
					collegato?: boolean;
					email?: string;
					piano?: string;
				}[];
				dopoCollegamento?: {
					email?: string;
					piano?: string;
					/** Anche un account che l'indirizzo lo aveva già lo cambia (come la CLI vera: il login è quello che il browser
					 *  dà, sia che l'account fosse nuovo, sia che si stia ricollegando). Senza, solo chi non l'aveva lo prende. */
					sostituisce?: boolean;
					/** Gli accessi dopo il primo (la persona ha cambiato l'account del browser): il secondo prende il primo
					 *  elemento, il terzo il secondo…; l'ultimo vale per tutti i seguenti. Senza, ogni accesso dà lo stesso. */
					seguenti?: readonly { email?: string; piano?: string }[];
				};
				/**
				 * Come `dopoCollegamento`, ma per **quello di sempre** (la cartella di serie della CLI, P21): «Collega» sull'account di sempre dà il
				 * login che il browser ha, che può essere di un altro account (il browser era ancora collegato a lavoro@studio.it) o un indirizzo
				 * nuovo. Il primo accesso prende `email`/`piano`, i seguenti gli elementi di `seguenti` (come `dopoCollegamento`). Senza, l'account
				 * di sempre resta com'era.
				 */
				baseDopoCollegamento?: {
					email?: string;
					piano?: string;
					seguenti?: readonly { email?: string; piano?: string }[];
				};
				/**
				 * `cli_account` ci mette questi millisecondi a rispondere (una CLI lenta, P21): chi è l'account arriva dopo. Solo dopo il primo
				 * accesso fatto con «Collega»: all'avvio la pagina non aspetta.
				 */
				accountLento?: number;
				preparaRotto?: string;
				nomeRotto?: string;
				togliRotto?: string;
			}
		>
	>;
	/**
	 * Le righe del registro già sul disco (D25, `registro_carica`), dei giorni prima: `giorniFa` 1 = ieri. Le righe scritte
	 * dall'app (`registro_aggiungi`) restano anche dopo il riavvio della pagina, come i file di `registro.rs`; quelle prima
	 * di `dal` si tolgono.
	 */
	registroGiorni?: readonly {
		giorniFa: number;
		ora?: string;
		area: string;
		livello?: 'errore' | 'info';
		testo: string;
		dettaglio?: string;
	}[];
}

/** Una chiamata all'IPC, come l'ha vista il computer finto. */
export interface Chiamata {
	cmd: string;
	args?: Record<string, unknown>;
}

const ARCHIVIO = 'finto.archivio';

/**
 * I modelli della voce come li elenca il lato Rust (`models.rs`: `MODELS` e, in fondo, `LEGACY_MODELS`), con le taglie vere in
 * byte: Parakeet e Qwen3-ASR sono i modelli di dettatura (si sceglie quello della lingua), Supertonic la voce di lettura; i due
 * Whisper sono quelli di prima, che non si offrono più da scaricare.
 */
const TAGLIE_VOCE: Record<string, [string, number]> = {
	'parakeet-tdt-v3-int8': ['Dettatura (Parakeet, lingue europee)', 487_211_443],
	'qwen3-asr-0.6b-int8': ['Dettatura (Qwen3-ASR, le altre lingue)', 878_702_423],
	'supertonic-3-int8': ['Voce di lettura naturale (Supertonic)', 128_774_318],
	'whisper-tiny-int8': ['Dettatura veloce (Whisper tiny)', 103_609_903],
	'whisper-small-int8': ['Dettatura accurata (Whisper small)', 375_485_327]
};

/** Mette il computer finto nella pagina: va chiamato prima di `page.goto`. */
export async function computer(page: Page, c: Computer): Promise<void> {
	await page.addInitScript(
		({ c, ARCHIVIO, PNG, MINIME, TAGLIE_VOCE, LOGIN_CADE }) => {
			type Canale = { onmessage: (m: unknown) => void };
			/** Il confronto del lato Rust (`versione.rs`), recitato sui numeri: basta alle versioni delle prove. */
			const primaDi = (a: string, b: string) => {
				const n = (v: string) => v.split('.').map((x) => parseInt(x, 10) || 0);
				const [x, y] = [n(a), n(b)];
				for (let i = 0; i < 3; i++)
					if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
				return false;
			};
			const w = window as unknown as {
				__chiamate: { cmd: string; args?: Record<string, unknown> }[];
				__TAURI_INTERNALS__: unknown;
				[k: string]: unknown;
			};
			w.__chiamate = [];
			const ritmo = c.ritmo ?? 250;

			// le notifiche del sistema (#355): quelle «mostrate», la finestra davanti o dietro, e chi ascolta il clic
			const notificheMostrate: { titolo: string; testo: string; chat: string }[] = [];
			w.__notifiche = notificheMostrate;
			w.__finestraDietro = c.notifiche?.dietro === true;
			const ascoltatori: Record<string, number[]> = {};
			w.__emetti = (evento: string, payload: unknown) => {
				for (const h of ascoltatori[evento] ?? [])
					(w[`_${h}`] as (e: unknown) => void)({ event: evento, id: h, payload });
			};

			// lo stato delle AI vive per tutta la pagina; il collegamento fatto con «Collega» resta anche dopo il riavvio
			const collegate: Record<string, boolean> = JSON.parse(
				sessionStorage.getItem('finto.collegate') ?? '{}'
			);
			const collegata = (cli: string) => collegate[cli] ?? c.cli[cli]?.collegata ?? false;

			// gli account della stessa AI (#373): come li tiene `profili.json`, e restano anche dopo il riavvio della pagina
			type Aggiunto = {
				id: string;
				nome?: string | undefined;
				numero: number;
				collegato: boolean;
				email?: string | undefined;
				piano?: string | undefined;
			};
			type ContiCli = {
				base: { nome?: string | undefined; email?: string | undefined; piano?: string | undefined };
				aggiunti: Aggiunto[];
			};
			const conti: Record<string, ContiCli> = JSON.parse(
				sessionStorage.getItem('finto.account') ?? 'null'
			) ?? {
				...Object.fromEntries(
					Object.entries(c.account ?? {}).map(([cli, a]) => [
						cli,
						{
							base: { nome: a.base?.nome, email: a.base?.email, piano: a.base?.piano },
							aggiunti: (a.aggiunti ?? []).map((x, i) => ({
								id: x.id,
								nome: x.nome,
								numero: x.numero ?? i + 2,
								collegato: x.collegato ?? false,
								email: x.email,
								piano: x.piano
							}))
						}
					])
				)
			};
			const salvaConti = () => sessionStorage.setItem('finto.account', JSON.stringify(conti));
			const contiDi = (cli: string): ContiCli => (conti[cli] ??= { base: {}, aggiunti: [] });
			const aggiunto = (cli: string, id: unknown) => contiDi(cli).aggiunti.find((x) => x.id === id);
			let contatoreAccount = 0;
			/**
			 * Il login di un account è cambiato fuori da Reasonance (P21): `claude /login` nel terminale, o il browser su un altro account.
			 * `id` null = quello di sempre. Il «Ricontrolla» e il riavvio lo vedono; l'app non lo sa finché non rilegge.
			 */
			w.__loginDi = (cli: string, id: string | null, email: string, piano?: string) => {
				if (id) {
					const a = aggiunto(cli, id);
					if (!a) return;
					a.collegato = true;
					a.email = email;
					a.piano = piano;
				} else {
					const b = contiDi(cli).base;
					b.email = email;
					b.piano = piano;
					collegate[cli] = true;
					sessionStorage.setItem('finto.collegate', JSON.stringify(collegate));
				}
				salvaConti();
			};

			// l'archivio, come quello su disco dell'app vera
			type Archivio = { chats: Record<string, { id: string }>; bozze: Record<string, string> };
			const leggi = (): Archivio => {
				const raw = localStorage.getItem(ARCHIVIO);
				if (raw) return JSON.parse(raw) as Archivio;
				const iniziale: Archivio = { chats: {}, bozze: {} };
				for (const chat of (c.chatSalvate ?? []) as { id: string }[])
					iniziale.chats[chat.id] = chat;
				localStorage.setItem(ARCHIVIO, JSON.stringify(iniziale));
				return iniziale;
			};
			const scrivi = (a: Archivio) => localStorage.setItem(ARCHIVIO, JSON.stringify(a));

			// il registro su disco (D25): le righe con il loro giorno, come i file AAAA-MM-GG.jsonl di registro.rs
			type RigaDisco = { id: number; quando: number; giorno: string; [k: string]: unknown };
			const leggiRegistro = (): RigaDisco[] => {
				const raw = localStorage.getItem('finto.registro');
				if (raw) return JSON.parse(raw) as RigaDisco[];
				const due = (n: number) => String(n).padStart(2, '0');
				const iniziali = (c.registroGiorni ?? []).map((r, i) => {
					const d = new Date();
					d.setDate(d.getDate() - r.giorniFa);
					const [h, m] = (r.ora ?? '10:00').split(':').map(Number);
					d.setHours(h ?? 10, m ?? 0, i % 60, 0);
					return {
						id: d.getTime() * 1000 + i,
						quando: d.getTime(),
						giorno: `${d.getFullYear()}-${due(d.getMonth() + 1)}-${due(d.getDate())}`,
						area: r.area,
						livello: r.livello ?? 'info',
						testo: r.testo,
						...(r.dettaglio ? { dettaglio: r.dettaglio } : {})
					};
				});
				localStorage.setItem('finto.registro', JSON.stringify(iniziali));
				return iniziali;
			};

			// i file dei progetti, finti
			const file: Record<string, Record<string, string>> = JSON.parse(
				localStorage.getItem('finto.file') ?? '{}'
			);
			const scriviFile = (dir: string, nome: string, testo: string) => {
				(file[dir] ??= {})[nome] = testo;
				localStorage.setItem('finto.file', JSON.stringify(file));
			};
			// l'app aperta dentro un progetto (`reasonance .`): i suoi file ci sono fin dall'inizio, e il server spento se il progetto parte spento
			if (c.apertaDa && !sessionStorage.getItem('finto.apertaDa')) {
				sessionStorage.setItem('finto.apertaDa', '1');
				file[c.apertaDa.cartella] = { ...(c.apertaDa.file ?? {}) };
				localStorage.setItem('finto.file', JSON.stringify(file));
				if (c.progettoSpento) sessionStorage.setItem('finto.progettoSpento', '1');
			}
			if (
				c.progettoSpento &&
				sessionStorage.getItem('finto.progettoSpento') &&
				w.__progettoAcceso === undefined
			)
				w.__progettoAcceso = false;
			// la persona che tocca un file da sé, fuori dall'AI (una prova: `window.__finto.scriviFile(cartella, nome, testo)`, #392)
			(window as unknown as { __finto?: unknown }).__finto = { scriviFile };

			// i turni in corso, per sessione: i loro tempi, per fermarli; e la fila dei messaggi scritti mentre lavora (#396, come la tiene Claude Code)
			interface TurnoFinto {
				tempi: number[];
				canale: Canale;
				/** il `result` non è ancora arrivato */
				inCorso: boolean;
				/** i messaggi scritti a metà turno che la CLI non ha ancora letto, col loro `uuid` */
				coda: { id: string; testo: string }[];
			}
			const turni: Record<string, TurnoFinto> = {};
			const evento = (canale: Canale, e: Record<string, unknown>) =>
				canale.onmessage({ kind: 'stdout', line: JSON.stringify(e) });
			/** La CLI legge i messaggi in fila: `command_lifecycle started` e la richiesta che li contiene (alla richiesta dopo il passo in corso). */
			const leggiLaFila = (sid: string) => {
				const t = turni[sid];
				if (!t?.coda.length) return;
				for (const m of t.coda)
					evento(t.canale, { type: 'command_lifecycle', command_uuid: m.id, state: 'started' });
				evento(t.canale, {
					type: 'system',
					subtype: 'status',
					status: 'requesting',
					user_message_uuids: t.coda.map((m) => m.id)
				});
				t.coda = [];
			};
			// #398: la CLI chiama `ask_secret` e il lato Rust aspetta la persona. Nel flusso la riga-segno interrompe il turno: il resto arriva con la risposta
			const SEGNO_CHIAVE = '@@chiave@@';
			interface RichiestaFinta {
				sid: string;
				canale: Canale;
				nome: string;
				resto: (esito: 'salvata' | 'non-ora') => string[];
				errore: boolean;
			}
			const richiesteFinte: Record<string, RichiestaFinta> = {};
			const restoDelleChiavi: Record<string, RichiestaFinta['resto'][]> = {};
			let contaRichieste = 0;
			w.__envFinto = {} as Record<string, string>;
			const emettiChiave = (evento: string, payload: unknown) =>
				(w.__emetti as (evento: string, payload: unknown) => void)(evento, payload);
			/** Il lato Rust chiude le richieste di una chat («Ferma», la CLI che se ne va) e lo dice con `chiave-chiusa`. */
			const chiudiLeRichieste = (sid: string, motivo: 'chiusa' | 'scaduta' = 'chiusa') => {
				for (const [id, r] of Object.entries(richiesteFinte))
					if (r.sid === sid) {
						delete richiesteFinte[id];
						emettiChiave('chiave-chiusa', { id, motivo });
					}
			};
			// la persona lascia passare i minuti: `window.__finto.chiaveScaduta()`
			w.__finto = {
				...((w.__finto as object | undefined) ?? {}),
				chiaveScaduta: () => {
					for (const r of Object.values(richiesteFinte)) chiudiLeRichieste(r.sid, 'scaduta');
				}
			};
			const recita = (
				sid: string,
				canale: Canale,
				righe: string[],
				esce: boolean,
				coda: TurnoFinto['coda'] = []
			) => {
				const tempi: number[] = [];
				turni[sid] = { tempi, canale, inCorso: true, coda };
				const quale = righe.findIndex((l) => l.startsWith(SEGNO_CHIAVE));
				if (quale >= 0) {
					const spec = JSON.parse(righe[quale]!.slice(SEGNO_CHIAVE.length)) as {
						nome: string;
						scopo: string;
						dove?: string;
					};
					righe = righe.slice(0, quale);
					esce = false;
					tempi.push(
						window.setTimeout(
							() => {
								const id = `richiesta-${++contaRichieste}`;
								richiesteFinte[id] = {
									sid,
									canale,
									nome: spec.nome,
									resto: restoDelleChiavi[sid]!.shift()!,
									errore: false
								};
								emettiChiave('chiave-richiesta', {
									id,
									sessione: sid,
									nome: spec.nome,
									scopo: spec.scopo,
									dove: spec.dove ?? null,
									esiste: c.chiavi?.esiste === true,
									tracciato: c.chiavi?.tracciato === true,
									minuti: c.chiavi?.minuti ?? 25
								});
							},
							ritmo * (righe.length + 1)
						)
					);
				}
				righe.forEach((line, i) => {
					tempi.push(
						window.setTimeout(
							() => {
								// il turno è finito per la CLI nel momento in cui scrive il `result`: chi ascolta, rispondendo, la trova già ferma
								if (/"type":"result"/.test(line) && turni[sid]) turni[sid]!.inCorso = false;
								canale.onmessage({ kind: 'stdout', line });
								// un passo è finito (il risultato dello strumento): la CLI legge ciò che è in fila, nello stesso turno
								if (/"type":"user"/.test(line) && /tool_result/.test(line)) leggiLaFila(sid);
								// il turno è finito: ciò che è ancora in fila lo fa partire lei, da sola, come turno nuovo (la forma di `claude-textonly`)
								if (/"type":"result"/.test(line) && turni[sid]) {
									const t = turni[sid]!;
									t.inCorso = false;
									// dopo un errore (il limite d'uso) la CLI di questa finzione non comincia da sola ciò che ha in fila: aspetta, e l'`interrupt` con `cancel_queued` che la chat le dà lo toglie
									// (la CLI vera potrebbe cominciarlo lo stesso: è un `started` come un altro, e la chat lo prende come turno)
									const dopoErrore = /"is_error":true/.test(line);
									const [primo, ...altri] = dopoErrore ? [] : t.coda;
									if (!dopoErrore) t.coda = [];
									const v = vivi[sid];
									if (primo && v) {
										window.setTimeout(() => {
											evento(canale, {
												type: 'command_lifecycle',
												command_uuid: primo.id,
												state: 'started'
											});
											recita(
												sid,
												canale,
												conLimiti(v.profilo, turnoClaude(sid, v.cwd, v.modello, primo.testo)),
												false,
												altri
											);
										}, 1);
									}
								}
							},
							ritmo * (i + 1)
						)
					);
				});
				if (esce)
					tempi.push(
						window.setTimeout(
							() => {
								canale.onmessage({ kind: 'exit', code: 0 });
								delete turni[sid];
							},
							ritmo * (righe.length + 1)
						)
					);
			};

			const PAGINA = '<!doctype html><h1>Trattoria da Marta</h1>\n<p>Il menù del giorno.</p>\n';
			// #353: la pagina rovinata da «tutto rosso»
			const ROVINATA =
				'<!doctype html><h1 class="rosso">TRATTORIA</h1>\n<link rel="stylesheet" href="stile.css">\n';
			// le parole della persona: la nota di Reasonance davanti al messaggio (dopo un ritorno, #353/#381) cita la domanda
			// di allora («Fai tutto rosso»), ma non è una richiesta
			const daPersona = (prompt: unknown) =>
				String(prompt ?? '').replace(/^\[Note from Reasonance[^\]]*\]\s*/, '');
			const chiedeRosso = (prompt: unknown) => /rosso/i.test(daPersona(prompt));
			// #356: la domanda dell'agente. «il modulo anche in inglese» = solo la domanda, come nel percorso (`domanda-agente`);
			// «il modulo in inglese» = una riga di lavoro e poi la domanda; la frase-spia fa usare lo strumento delle domande
			const TESTO_DOMANDA =
				'Il modulo in inglese lo metto nella stessa pagina, sotto quello in italiano, o in una pagina a parte?';
			const chiedeDomandaSola = (prompt: unknown) =>
				/modulo anche in inglese/i.test(daPersona(prompt));
			const chiedeDomandaStrumento = (prompt: unknown) =>
				/PROVA-DOMANDA-STRUMENTO/.test(daPersona(prompt));
			const chiedeDomandaLunga = (prompt: unknown) =>
				/modulo in inglese/i.test(daPersona(prompt)) &&
				!chiedeDomandaSola(prompt) &&
				!chiedeDomandaStrumento(prompt);
			const TESTO_LUNGO =
				'Ho guardato la pagina: il modulo in italiano è in `index.html`.\n\n' + TESTO_DOMANDA;
			// la sessione ha appena fatto una domanda: il turno dopo è la risposta della persona
			const chiesto: Record<string, boolean> = {};
			const chiestoAgy: Record<string, boolean> = {};

			// i punti di ripristino (#353): una copia dei file del progetto, presa prima del turno
			const punti: Record<string, Record<string, string>> = JSON.parse(
				localStorage.getItem('finto.punti') ?? '{}'
			);
			// #387: le figurine (la foto di fine turno) e quando è stata fatta; diventa quella del punto del turno dopo, se è più
			// recente del punto di prima (come `ripristino.rs`)
			const figurine: Record<string, { dati: string; quando: number }> = JSON.parse(
				localStorage.getItem('finto.figurine') ?? '{}'
			);
			const nuovoPunto = (dir: string) => {
				const quando = Date.now();
				const id = `${quando}-${String(Object.keys(punti).length).padStart(3, '0')}`;
				const ultimo = Math.max(0, ...Object.keys(punti).map((k) => parseInt(k, 10)));
				punti[id] = { ...(file[dir] ?? {}) };
				localStorage.setItem('finto.punti', JSON.stringify(punti));
				if (figurine.adesso && figurine.adesso.quando > ultimo) {
					figurine[id] = figurine.adesso;
					localStorage.setItem('finto.figurine', JSON.stringify(figurine));
				}
				return id;
			};
			const nonCePiu =
				"Questo punto di ripristino non c'è più: Reasonance tiene gli ultimi 100 punti di questa cartella.";
			const pianoFinto = (meta: Record<string, string>, ora: Record<string, string>) => ({
				tornano: Object.keys(meta)
					.filter((k) => k in ora && ora[k] !== meta[k])
					.sort(),
				rimessi: Object.keys(meta)
					.filter((k) => !(k in ora))
					.sort(),
				tolti: Object.keys(ora)
					.filter((k) => !(k in meta))
					.sort(),
				nonTornano: [] as string[]
			});
			const j = (v: unknown) => JSON.stringify(v);

			// #376: la scena della prova vera di Antigravity (05/11/2026), un documento, due immagini, un markdown
			const IMMAGINE = 'immagine:'; // poi i byte di un PNG vero 320×200 (`e2e/fixtures/paesaggio.png`), in base64
			const chiedeRelazione = (prompt: unknown) => /relazione/i.test(String(prompt ?? ''));
			// #3: un sito su internet si apre nel browser della persona, con lo strumento di Reasonance
			const chiedeSito = (prompt: unknown) => /apri(mi)? il sito/i.test(String(prompt ?? ''));
			// i file che il progetto della persona ha già: la risposta li nomina, non li cambia. Nascono con la cartella, prima
			// del turno: scritti durante il turno, il punto di ripristino li contava fra i cambiati (#381)
			const giaNelProgetto = (cwd: string) => {
				if (file[cwd]?.['rigenera.sh']) return;
				scriviFile(cwd, 'installa.AppImage', 'binario:elf');
				scriviFile(
					cwd,
					'rigenera.sh',
					'#!/bin/sh\n# rigenera le immagini\npython3 disegna.py cane\npython3 disegna.py gatto\n'
				);
			};
			const scenaDocumenti = (cwd: string) => {
				giaNelProgetto(cwd);
				scriviFile(cwd, 'Disputatio_Canina.docx', 'binario:docx');
				scriviFile(cwd, 'cane.png', IMMAGINE + PNG);
				scriviFile(cwd, 'gatto.png', IMMAGINE + PNG);
				scriviFile(cwd, 'appunti.md', '# Appunti\n\nLe fonti della relazione.\n');
			};
			// #388: i documenti da guardare, scritti nel progetto con la loro estensione (il contenuto lo danno i comandi)
			const chiedeAnteprime = (prompt: unknown) =>
				/anteprime dei documenti/i.test(String(prompt ?? ''));
			const scenaAnteprime = (cwd: string) => {
				for (const nome of Object.keys(c.documenti ?? {}))
					scriviFile(cwd, nome, 'binario:documento');
			};
			const naturaFinta = (rel: string, testo: string) =>
				testo.startsWith(IMMAGINE)
					? 'immagine'
					: /\.(exe|msi|desktop|app|appimage)$/i.test(rel)
						? 'programma'
						: /\.(docx|pdf|xlsx|pptx|csv|zip)$/i.test(rel)
							? 'altro'
							: 'testo';

			/** Un turno di Claude (e dei suoi fork) in stream-json, a livello di blocchi. */
			// #354: i limiti dell'abbonamento che Claude dice dopo ogni risposta, prima del `result` (la CLI vera 2.1.355)
			const giriLimiti: Record<string, number> = {};
			const conLimiti = (profilo: string, righe: string[]): string[] => {
				const voci = c.limitiClaude?.[profilo];
				const ultima = righe.at(-1) ?? '';
				if (!voci?.length || !/"type":"result"/.test(ultima)) return righe;
				const giro = giriLimiti[profilo] ?? 0;
				giriLimiti[profilo] = giro + 1;
				const voce = voci[Math.min(giro, voci.length - 1)]!;
				const adesso = Date.now();
				const finestre = Object.fromEntries(
					Object.entries(voce.finestre).map(([nome, f]) => [
						nome,
						{
							...(f.usata !== undefined ? { utilization: f.usata } : {}),
							resetsAt: Math.floor((adesso + f.tornaTraMin * 60_000) / 1000),
							status: f.stato ?? 'allowed'
						}
					])
				);
				const primo = Object.entries(voce.finestre).sort(
					(a, b) => a[1].tornaTraMin - b[1].tornaTraMin
				)[0]!;
				const evento = JSON.stringify({
					type: 'rate_limit_event',
					rate_limit_info: {
						status: voce.stato ?? 'allowed',
						resetsAt: Math.floor((adesso + primo[1].tornaTraMin * 60_000) / 1000),
						rateLimitType: primo[0],
						overageStatus: 'rejected',
						overageDisabledReason: 'out_of_credits',
						isUsingOverage: false,
						unifiedWindows: finestre,
						usageScopes: {
							others: { 'scope-0': { utilization: 0, resets_at: 0, at_limit: false } }
						}
					},
					uuid: `limite-${giro}`,
					session_id: 'finto',
					written_at: new Date(adesso).toISOString()
				});
				if (voce.finisceConErrore) {
					const t = Math.floor((adesso + primo[1].tornaTraMin * 60_000) / 1000);
					return [
						evento,
						JSON.stringify({
							type: 'result',
							subtype: 'success',
							is_error: true,
							api_error_status: 429,
							num_turns: 1,
							result: `Claude AI usage limit reached|${t}`,
							usage: { input_tokens: 0, output_tokens: 0 }
						})
					];
				}
				return [...righe.slice(0, -1), evento, ultima];
			};
			// `system/init` di Claude Code 2.1.357: dichiara le capacità della sua fila di messaggi (#396); senza (`senzaCodaDiClaude`) la chat tiene la fila lei
			const iniziaClaude = (sid: string, modello: string) =>
				j({
					type: 'system',
					subtype: 'init',
					session_id: sid,
					model: modello,
					...(c.senzaCodaDiClaude
						? {}
						: {
								capabilities: [
									'msg_lifecycle_v1',
									'interrupt_cancel_queued_v1',
									'interrupt_send_now_v1',
									'altro_v1'
								]
							})
				});
			const turnoClaude = (
				sid: string,
				cwd: string,
				modello: string,
				prompt?: unknown
			): string[] => {
				const m = (id: string, content: unknown[]) =>
					j({ type: 'assistant', session_id: sid, message: { id, role: 'assistant', content } });
				if (c.accessoPerso)
					return [
						j({
							type: 'result',
							subtype: 'success',
							is_error: true,
							num_turns: 1,
							result: 'Not logged in · Please run /login',
							session_id: sid
						})
					];
				if (c.limiteDUso)
					return [
						iniziaClaude(sid, modello),
						j({
							type: 'result',
							subtype: 'success',
							is_error: true,
							api_error_status: 429,
							num_turns: 1,
							// fra venti minuti, oggi: l'ora si scrive solo se è ancora da venire (b N3); poi il finto la darebbe già passata
							result: `Claude AI usage limit reached|${Math.floor((Date.now() + 20 * 60_000) / 1000)}`,
							session_id: sid,
							usage: { input_tokens: 0, output_tokens: 0 }
						})
					];
				const chiusura = (uso: number) =>
					j({
						type: 'result',
						subtype: 'success',
						is_error: false,
						num_turns: 1,
						result: 'Fatto.',
						session_id: sid,
						usage: { input_tokens: uso, output_tokens: 90 }
					});
				if (/PROVA-CHIAVE/.test(daPersona(prompt))) {
					const due = /PROVA-CHIAVE-DUE/.test(daPersona(prompt));
					const chiave = (n: number, nome: string, scopo: string, dove?: string) => [
						m(`k${n}a`, [
							{
								type: 'tool_use',
								id: `tu-chiave-${n}`,
								name: 'mcp__reasonance-browser__ask_secret',
								input: { name: nome, purpose: scopo, ...(dove ? { where: dove } : {}) }
							}
						]),
						SEGNO_CHIAVE + j({ nome, scopo, ...(dove ? { dove } : {}) })
					];
					const risultato = (n: number, esito: 'salvata' | 'non-ora', nome: string) =>
						j({
							type: 'user',
							session_id: sid,
							message: {
								role: 'user',
								content: [
									{
										type: 'tool_result',
										tool_use_id: `tu-chiave-${n}`,
										content:
											esito === 'salvata'
												? `The person saved ${nome} in the project's .env file (kept out of git). Read it from the environment in code; do not print, echo or read its value.`
												: `The person chose not to give ${nome} now. Go on without it, and say what is left to do once they have it.`,
										is_error: false
									}
								]
							}
						});
					const secondo: RichiestaFinta['resto'] = (esito2) => [
						risultato(2, esito2, 'RESEND_API_KEY'),
						m('k4', [
							{
								type: 'text',
								text:
									esito2 === 'salvata'
										? 'Ho collegato il modulo a Stripe e preparato l’email di conferma.'
										: 'Ho collegato il modulo a Stripe. L’email di conferma senza la sua chiave non parte.'
							}
						]),
						chiusura(1950)
					];
					const primo: RichiestaFinta['resto'] = (esito) => [
						risultato(1, esito, 'STRIPE_SECRET_KEY'),
						m('k3', [
							{
								type: 'text',
								text:
									esito === 'salvata'
										? 'Ho collegato il modulo a Stripe: il programma legge la chiave da .env.'
										: 'Ho preparato il pagamento con la carta, ma senza la chiave non si attiva.'
							}
						]),
						...(due
							? chiave(2, 'RESEND_API_KEY', 'Serve per mandare l’email di conferma a chi prenota.')
							: [chiusura(1900)])
					];
					// una funzione per ogni richiesta, nell'ordine: la seconda serve quando arriva la seconda
					restoDelleChiavi[sid] = due ? [primo, secondo] : [primo];
					return [
						iniziaClaude(sid, modello),
						m('k1', [
							{ type: 'text', text: 'Per far pagare con la carta mi serve la chiave di Stripe.' }
						]),
						...chiave(
							1,
							'STRIPE_SECRET_KEY',
							'Serve per far pagare la riparazione con la carta, dal modulo di prenotazione.',
							'https://dashboard.stripe.com/apikeys'
						)
					];
				}
				if (chiedeDomandaSola(prompt) || chiedeDomandaLunga(prompt)) {
					chiesto[sid] = true;
					return [
						iniziaClaude(sid, modello),
						m('d1', [
							{ type: 'text', text: chiedeDomandaSola(prompt) ? TESTO_DOMANDA : TESTO_LUNGO }
						]),
						chiusura(1700)
					];
				}
				if (chiedeDomandaStrumento(prompt)) {
					chiesto[sid] = true;
					return [
						iniziaClaude(sid, modello),
						m('s1', [{ type: 'text', text: 'Prima di cominciare ti faccio una domanda.' }]),
						m('s2', [
							{
								type: 'tool_use',
								id: 'tu-domanda',
								name: 'AskUserQuestion',
								input: {
									questions: [
										{
											question: TESTO_DOMANDA,
											header: 'Lingue',
											multiSelect: false,
											options: [
												{
													label: 'Nella stessa pagina',
													description: 'Sotto il modulo in italiano'
												},
												{ label: 'In una pagina a parte', description: 'Un indirizzo suo' }
											]
										}
									]
								}
							}
						]),
						// ciò che farebbe la CLI se nessuno la ferma: lo strumento non ha risposta, e il modello decide da solo
						j({
							type: 'user',
							session_id: sid,
							message: {
								role: 'user',
								content: [
									{
										type: 'tool_result',
										tool_use_id: 'tu-domanda',
										content: 'Error: no one is available to answer',
										is_error: true
									}
								]
							}
						}),
						m('s3', [
							{ type: 'text', text: 'Procedo da solo: metto il modulo nella stessa pagina.' }
						]),
						chiusura(1750)
					];
				}
				if (chiesto[sid]) {
					// la risposta della persona è il messaggio dopo la domanda: l'AI la ripete, così si vede che è arrivata com'è
					chiesto[sid] = false;
					scriviFile(cwd, 'index.html', PAGINA);
					return [
						iniziaClaude(sid, modello),
						m('r1', [
							{
								type: 'text',
								text: `Ricevuto: «${daPersona(prompt).trim()}». Metto il modulo come mi hai detto.`
							}
						]),
						chiusura(1850)
					];
				}
				if (chiedeSito(prompt)) {
					return [
						iniziaClaude(sid, modello),
						m('s1', [
							{
								type: 'tool_use',
								id: 'tu-sito',
								name: 'mcp__reasonance-browser__open_in_system_browser',
								input: { url: 'https://example.com/prezzi' }
							}
						]),
						j({
							type: 'user',
							message: {
								role: 'user',
								content: [
									{
										type: 'tool_result',
										tool_use_id: 'tu-sito',
										content: "Opened https://example.com/prezzi in the user's web browser."
									}
								]
							},
							session_id: sid
						}),
						m('s2', [{ type: 'text', text: 'Ho aperto la pagina dei prezzi nel tuo browser.' }]),
						chiusura(700)
					];
				}
				if (chiedeAnteprime(prompt)) {
					scenaAnteprime(cwd);
					const nomi = Object.keys(c.documenti ?? {});
					return [
						iniziaClaude(sid, modello),
						...nomi.map((nome, i) =>
							m(`a${i}`, [
								{
									type: 'tool_use',
									id: `tu-a${i}`,
									name: 'Write',
									input: { file_path: `${cwd}/${nome}`, content: '…' }
								}
							])
						),
						m('a-fine', [
							{
								type: 'text',
								text: `Fatto. Ho preparato ${nomi.map((n) => '`' + n + '`').join(', ')}.`
							}
						]),
						j({
							type: 'result',
							subtype: 'success',
							is_error: false,
							num_turns: 1,
							result: 'Fatto.',
							session_id: sid,
							usage: { input_tokens: 900, output_tokens: 80 }
						})
					];
				}
				if (chiedeRelazione(prompt)) {
					scenaDocumenti(cwd);
					const scrivi = (id: string, nome: string) =>
						m(id, [
							{
								type: 'tool_use',
								id: `tu-${id}`,
								name: 'Write',
								input: { file_path: `${cwd}/${nome}`, content: '…' }
							}
						]);
					return [
						iniziaClaude(sid, modello),
						m('r1', [{ type: 'text', text: 'Preparo la relazione e le immagini.' }]),
						scrivi('r2', 'Disputatio_Canina.docx'),
						scrivi('r3', 'cane.png'),
						scrivi('r4', 'gatto.png'),
						m('r5', [
							{
								type: 'text',
								text:
									'Fatto. La relazione è in `Disputatio_Canina.docx` e le fonti in `appunti.md`.\n\n' +
									'![Il cane](cane.png)\n\n' +
									'Le immagini le rigenera `rigenera.sh:3`; il modello che ho seguito è ' +
									'[modello.docx](file:///home/persona/Documenti/modello.docx). ' +
									'Non ho toccato `manca.txt` e non ho lanciato `installa.AppImage`. ' +
									// un link web (#379): si raggiunge e si apre anche da tastiera
									'Le razze riconosciute sono sul [sito della FCI](https://www.fci.be/it/).'
							}
						]),
						j({
							type: 'result',
							subtype: 'success',
							is_error: false,
							num_turns: 1,
							result: 'Fatto.',
							session_id: sid,
							usage: { input_tokens: 1800, output_tokens: 160 }
						})
					];
				}
				if (chiedeRosso(prompt)) {
					scriviFile(cwd, 'index.html', ROVINATA);
					scriviFile(cwd, 'stile.css', '.rosso { color: red; background: red; }\n');
					const scrivi = (id: string, nome: string, content: string) =>
						m(id, [
							{
								type: 'tool_use',
								id: `tu-${id}`,
								name: 'Write',
								input: { file_path: `${cwd}/${nome}`, content }
							}
						]);
					return [
						iniziaClaude(sid, modello),
						m('k1', [{ type: 'text', text: 'Faccio tutto rosso.' }]),
						scrivi('k2', 'index.html', ROVINATA),
						scrivi('k3', 'stile.css', '.rosso { color: red; background: red; }'),
						m('k4', [{ type: 'text', text: 'Fatto: adesso la pagina è tutta rossa.' }]),
						j({
							type: 'result',
							subtype: 'success',
							is_error: false,
							num_turns: 1,
							result: 'Fatto.',
							session_id: sid,
							usage: { input_tokens: 1900, output_tokens: 90 }
						})
					];
				}
				scriviFile(cwd, 'index.html', PAGINA);
				return [
					iniziaClaude(sid, modello),
					m('m1', [{ type: 'text', text: 'Preparo la pagina del ristorante.' }]),
					m('m2', [
						{
							type: 'tool_use',
							id: 'tu1',
							name: 'Write',
							input: { file_path: `${cwd}/index.html`, content: PAGINA }
						}
					]),
					j({
						type: 'user',
						session_id: sid,
						message: {
							role: 'user',
							content: [
								{
									type: 'tool_result',
									tool_use_id: 'tu1',
									// com'è davvero: Claude Code aggiunge un'avvertenza per il modello, in coda (#145)
									content: `File created successfully at: ${cwd}/index.html (file state is current in your context — no need to Read it back)`
								}
							]
						}
					}),
					m('m3', [
						{
							type: 'text',
							text: c.paginaSenzaIndirizzo
								? 'Fatto: la pagina è pronta, è il file index.html.'
								: 'Fatto: la pagina è pronta. La vedi su http://localhost:5173 mentre il server è acceso.'
						}
					]),
					j({
						type: 'result',
						subtype: 'success',
						is_error: false,
						num_turns: 1,
						result: 'Fatto.',
						session_id: sid,
						usage: { input_tokens: 1800, output_tokens: 120 }
					})
				];
			};

			/** Un turno di Antigravity con le righe vere di agy 1.5.0 (#359). */
			const turnoAntigravity = (cid: string, cwd: string, prompt?: unknown): string[] => {
				const passo = (p: Record<string, unknown>) =>
					j({ event: 'step_update', step_update: { conversation_id: cid, ...p } });
				if (chiedeRelazione(prompt)) {
					scenaDocumenti(cwd);
					const scrive = (i: number, nome: string) => [
						passo({
							step_index: i,
							state: 'ACTIVE',
							step_type: 'tool',
							tool_name: 'write_file',
							tool_info: { name: 'write_file', parameters: { Path: `${cwd}/${nome}` } }
						}),
						passo({
							step_index: i,
							state: 'DONE',
							step_type: 'tool',
							tool_name: 'write_file',
							tool_info: { name: 'write_file', parameters: { Path: `${cwd}/${nome}` } }
						})
					];
					const testo =
						'Ho preparato la relazione e le immagini:\n' +
						`- [Disputatio_Canina.docx](file://${cwd}/Disputatio_Canina.docx)\n` +
						`- [cane.png](file://${cwd}/cane.png) e [gatto.png](file://${cwd}/gatto.png)\n` +
						`- [appunti.md](file://${cwd}/appunti.md)\n\n` +
						'Il modello che ho seguito: [modello.docx](file:///home/persona/Documenti/modello.docx).\n';
					return [
						j({
							event: 'init',
							conversation_id: cid,
							init: { cwd, tools: ['write_file'], permission_mode: 'always-proceed' }
						}),
						passo({ step_index: 0, state: 'DONE', step_type: 'user_input' }),
						...scrive(1, 'Disputatio_Canina.docx'),
						...scrive(2, 'cane.png'),
						...scrive(3, 'gatto.png'),
						...scrive(4, 'appunti.md'),
						passo({
							step_index: 5,
							state: 'ACTIVE',
							step_type: 'agent_response',
							text_delta: testo
						}),
						passo({ step_index: 5, state: 'DONE', step_type: 'agent_response' }),
						j({
							event: 'result',
							result: {
								conversation_id: cid,
								status: 'SUCCESS',
								response: testo,
								duration_seconds: 2.4,
								num_turns: 1
							}
						})
					];
				}
				if (chiedeDomandaSola(prompt) || chiedeDomandaLunga(prompt)) {
					// Antigravity non ha uno strumento delle domande: chiede a parole e il turno finisce lì (#356)
					const testo = chiedeDomandaSola(prompt) ? TESTO_DOMANDA : TESTO_LUNGO;
					chiestoAgy[cid] = true;
					return [
						j({
							event: 'init',
							conversation_id: cid,
							init: { cwd, tools: ['run_command', 'write_file'], permission_mode: 'always-proceed' }
						}),
						passo({ step_index: 0, state: 'DONE', step_type: 'user_input' }),
						passo({
							step_index: 1,
							state: 'ACTIVE',
							step_type: 'agent_response',
							text_delta: testo
						}),
						passo({ step_index: 1, state: 'DONE', step_type: 'agent_response' }),
						j({
							event: 'result',
							result: {
								conversation_id: cid,
								status: 'SUCCESS',
								response: testo,
								duration_seconds: 1.2,
								num_turns: 1
							}
						})
					];
				}
				if (chiestoAgy[cid]) {
					// la risposta della persona, ripetuta come fa Claude (la ripresa è la stessa conversazione)
					chiestoAgy[cid] = false;
					const testo = `Ricevuto: «${daPersona(prompt).trim()}». Metto il modulo come mi hai detto.`;
					return [
						j({
							event: 'init',
							conversation_id: cid,
							init: { cwd, tools: ['run_command', 'write_file'], permission_mode: 'always-proceed' }
						}),
						passo({ step_index: 0, state: 'DONE', step_type: 'user_input' }),
						passo({
							step_index: 1,
							state: 'ACTIVE',
							step_type: 'agent_response',
							text_delta: testo
						}),
						passo({ step_index: 1, state: 'DONE', step_type: 'agent_response' }),
						j({
							event: 'result',
							result: {
								conversation_id: cid,
								status: 'SUCCESS',
								response: testo,
								duration_seconds: 1.0,
								num_turns: 1
							}
						})
					];
				}
				scriviFile(cwd, 'nuovo.txt', 'hello\n');
				const uso = {
					input_tokens: 1200,
					output_tokens: 27,
					thinking_tokens: 7,
					cache_read_tokens: 0,
					total_tokens: 1227
				};
				return [
					j({
						event: 'init',
						conversation_id: cid,
						init: { cwd, tools: ['run_command', 'write_file'], permission_mode: 'always-proceed' }
					}),
					passo({ step_index: 0, state: 'DONE', step_type: 'user_input' }),
					passo({
						step_index: 1,
						state: 'ACTIVE',
						step_type: 'agent_response',
						text_delta: 'Let me look '
					}),
					passo({
						step_index: 1,
						state: 'ACTIVE',
						step_type: 'agent_response',
						text_delta: 'at the folder.'
					}),
					passo({ step_index: 1, state: 'DONE', step_type: 'agent_response', usage: uso }),
					passo({
						step_index: 2,
						state: 'ACTIVE',
						step_type: 'tool',
						tool_name: 'run_command',
						tool_info: { name: 'run_command', parameters: { CommandLine: 'ls -1' } }
					}),
					passo({
						step_index: 2,
						state: 'DONE',
						step_type: 'tool',
						tool_name: 'run_command',
						tool_info: {
							name: 'run_command',
							parameters: { CommandLine: 'ls -1' },
							output: 'Command exited with code 0.\n\nCommand output:\nindex.html\r\n'
						}
					}),
					passo({
						step_index: 3,
						state: 'ACTIVE',
						step_type: 'tool',
						tool_name: 'write_file',
						tool_info: { name: 'write_file', parameters: { Path: `${cwd}/nuovo.txt` } }
					}),
					passo({
						step_index: 3,
						state: 'DONE',
						step_type: 'tool',
						tool_name: 'write_file',
						tool_info: { name: 'write_file', parameters: { Path: `${cwd}/nuovo.txt` } }
					}),
					passo({
						step_index: 4,
						state: 'ACTIVE',
						step_type: 'agent_response',
						text_delta: 'I listed the folder '
					}),
					passo({
						step_index: 4,
						state: 'ACTIVE',
						step_type: 'agent_response',
						text_delta: 'and wrote nuovo.txt.'
					}),
					passo({ step_index: 4, state: 'DONE', step_type: 'agent_response', usage: uso }),
					j({
						event: 'result',
						result: {
							conversation_id: cid,
							status: 'SUCCESS',
							response: 'Let me look at the folder.\nI listed the folder and wrote nuovo.txt.\n',
							duration_seconds: 3.1,
							num_turns: 1,
							usage: { ...uso, input_tokens: 2400, output_tokens: 54, total_tokens: 2454 }
						}
					})
				];
			};

			// i processi vivi di Claude (una sessione = un processo, i turni dopo arrivano con agent_send)
			const vivi: Record<
				string,
				{ canale: Canale; cwd: string; modello: string; profilo: string }
			> = {};
			let richiamo = 0;
			let login: Canale | undefined;
			let loginCli = '';
			let loginProfilo = '';
			/** Quanti login sono partiti per ogni CLI: il primo è quello che cade, se `loginCade` lo dice. */
			const avviiLogin: Record<string, number> = {};
			/** Il login che dopo una caduta va in porto: finisce quando la persona apre la pagina d'accesso (il browser torna alla CLI). */
			let finisceAlBrowser: (() => void) | null = null;
			/**
			 * Un altro `codex login` parte sullo stesso computer (un terminale, un editor, un secondo account): il login che aspetta si
			 * annulla, con le righe e l'uscita della CLI vera. Lo fa chi prova, quando vuole (`loginCade: { codex: 'annullato' }`).
			 */
			w.__altroAccessoAvviato = (cli: string) => {
				if (loginCli !== cli || !login) return;
				login.onmessage({ kind: 'line', text: LOGIN_CADE.annullatoFine });
				login.onmessage({ kind: 'exit', code: 1 });
			};
			/**
			 * Un login è andato a buon fine: l'accesso c'è, per quello di sempre o per l'account che si stava collegando. Quanti ne sono stati
			 * fatti resta anche dopo il riavvio della pagina (come il browser, che resta sull'account che la persona ha scelto): `seguenti` conta da lì.
			 */
			let accessiFatti = Number(sessionStorage.getItem('finto.accessi') ?? '0');
			const collegaFinto = (cli: string, profilo: string) => {
				const a = profilo ? aggiunto(cli, profilo) : undefined;
				if (a) {
					a.collegato = true;
					const prima = c.account?.[cli]?.dopoCollegamento;
					// l'indirizzo che il browser dà a questo accesso: il primo, o uno dei seguenti se la prova lo dice
					const seguenti = prima?.seguenti ?? [];
					const dopo =
						accessiFatti > 0 && seguenti.length
							? seguenti[Math.min(accessiFatti, seguenti.length) - 1]
							: prima;
					accessiFatti += 1;
					sessionStorage.setItem('finto.accessi', String(accessiFatti));
					if (dopo && (!a.email || prima?.sostituisce)) {
						a.email = dopo.email;
						a.piano = dopo.piano;
					}
					salvaConti();
					return;
				}
				// quello di sempre (P21): il login che il browser dà può cambiare chi è, come per un account aggiunto
				const b = c.account?.[cli]?.baseDopoCollegamento;
				if (b) {
					const seguenti = b.seguenti ?? [];
					const dopo =
						accessiFatti > 0 && seguenti.length
							? seguenti[Math.min(accessiFatti, seguenti.length) - 1]
							: b;
					accessiFatti += 1;
					sessionStorage.setItem('finto.accessi', String(accessiFatti));
					const base = contiDi(cli).base;
					base.email = dopo?.email;
					base.piano = dopo?.piano;
					salvaConti();
				}
				collegate[cli] = true;
				sessionStorage.setItem('finto.collegate', JSON.stringify(collegate));
			};
			let conversazioni = 0;

			// gli eventi di Tauri (`listen`): l'app vera li ha sempre; qui nessuno ne manda
			w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
			w.__TAURI_INTERNALS__ = {
				metadata: {
					currentWindow: { label: 'main' },
					currentWebview: { windowLabel: 'main', label: 'main' }
				},
				transformCallback: (f: unknown) => {
					richiamo += 1;
					w[`_${richiamo}`] = f;
					return richiamo;
				},
				unregisterCallback: () => {},
				invoke: (cmd: string, args: Record<string, unknown> = {}) => {
					// il valore di una chiave non resta in nessun registro, nemmeno in quello della prova (#398): solo il segno che c'era
					w.__chiamate.push({
						cmd,
						args: {
							...args,
							onEvent: undefined,
							...(cmd === 'chiave_rispondi' && args.valore ? { valore: '‹valore›' } : {})
						}
					});
					const cli = String(args.cli ?? '');
					switch (cmd) {
						case 'cli_detect': {
							const x = c.cli[cli];
							const minima = MINIME[cli] ?? null;
							const versione = x?.versione ?? minima ?? '1.0.0';
							return Promise.resolve(
								x?.installata
									? {
											installed: true,
											path: `/usr/bin/${cli}`,
											version: versione,
											minVersion: minima,
											tooOld: !!minima && primaDi(versione, minima)
										}
									: { installed: false, path: null, version: null }
							);
						}
						case 'cli_access': {
							// un account aggiunto (#373) ha il suo accesso; senza `profile` è quello di sempre
							if (args.profile) {
								const a = aggiunto(cli, args.profile);
								if (!a) return Promise.reject("quell'account non c'è più");
								return Promise.resolve({
									ready: a.collegato,
									detail: a.collegato ? null : 'not logged in'
								});
							}
							return Promise.resolve({
								ready: collegata(cli),
								detail: collegata(cli) ? null : 'not logged in'
							});
						}
						case 'cli_limiti': {
							// #354: Codex dice i limiti senza scrivere (`account/rateLimits/read`); senza voce, nessun accesso con ChatGPT: niente
							const l = c.limitiCodex?.[String(args.profile ?? 'base')];
							if (cli !== 'codex' || !l) return Promise.resolve(null);
							const finestra = (f?: { usata: number; minuti: number; tornaTraMin: number }) =>
								f
									? {
											usedPercent: f.usata,
											windowDurationMins: f.minuti,
											resetsAt: Math.floor((Date.now() + f.tornaTraMin * 60_000) / 1000)
										}
									: null;
							return Promise.resolve({
								ordinaryUsageAllowed: true,
								rateLimits: {
									limitId: 'codex',
									limitName: null,
									primary: finestra(l.primary),
									secondary: finestra(l.secondary),
									credits: l.crediti
										? { hasCredits: true, unlimited: false, balance: l.crediti.saldo }
										: { hasCredits: false, unlimited: false, balance: null },
									planType: 'self_serve_business_prolite',
									rateLimitReachedType: null
								}
							});
						}
						case 'cli_models':
							// i livelli di ragionamento (#417) li dice la CLI per modello, come qui
							return Promise.resolve(
								(c.modelliCli?.[cli] ?? []).map((x) => ({ descrizione: null, ...x }))
							);
						case 'cli_profili': {
							const a = contiDi(cli);
							return Promise.resolve({
								base: a.base.nome ?? null,
								profili: a.aggiunti.map((x) => ({
									id: x.id,
									nome: x.nome ?? null,
									numero: x.numero
								}))
							});
						}
						case 'cli_profilo_nuovo': {
							const rotto = c.account?.[cli]?.preparaRotto;
							if (rotto) return Promise.reject(rotto);
							const a = contiDi(cli);
							contatoreAccount += 1;
							const id = `p-${(0xa0000000 + contatoreAccount * 4099 + a.aggiunti.length).toString(16).slice(-8)}`;
							// il numero libero più piccolo da 2, come `profili.rs` (P19): lo tiene un account che c'è e un nome scelto «Account N»
							const nomi = [a.base.nome, ...a.aggiunti.map((x) => x.nome)]
								.filter((n): n is string => typeof n === 'string')
								.map((n) => n.trim().toLowerCase());
							let numero = 2;
							while (
								a.aggiunti.some((x) => x.numero === numero) ||
								nomi.includes(`account ${numero}`)
							)
								numero += 1;
							a.aggiunti.push({ id, numero, collegato: false });
							salvaConti();
							return Promise.resolve({ id, nome: null, numero });
						}
						case 'cli_profilo_nome': {
							const rotto = c.account?.[cli]?.nomeRotto;
							if (rotto) return Promise.reject(rotto);
							const a = contiDi(cli);
							if (args.profile) {
								const x = aggiunto(cli, args.profile);
								if (!x) return Promise.reject("quell'account non c'è più");
								x.nome = String(args.nome);
							} else a.base.nome = String(args.nome);
							salvaConti();
							return Promise.resolve(null);
						}
						case 'cli_profilo_togli': {
							const rotto = c.account?.[cli]?.togliRotto;
							if (rotto) return Promise.reject(rotto);
							const a = contiDi(cli);
							const i = a.aggiunti.findIndex((x) => x.id === args.profile);
							if (i < 0) return Promise.reject("quell'account non c'è più");
							a.aggiunti.splice(i, 1);
							salvaConti();
							return Promise.resolve(null);
						}
						case 'cli_account': {
							// solo Claude dice chi è l'account; Codex no
							if (cli !== 'claude') return Promise.resolve(null);
							const x = args.profile ? aggiunto(cli, args.profile) : undefined;
							if (args.profile && !x?.collegato) return Promise.resolve(null);
							if (!args.profile && !collegata(cli)) return Promise.resolve(null);
							const email = args.profile ? x?.email : contiDi(cli).base.email;
							const piano = args.profile ? x?.piano : contiDi(cli).base.piano;
							const chi =
								email || piano
									? { email: email ?? null, plan: piano ?? null, organization: null }
									: null;
							// una CLI lenta (P21): dopo il primo accesso fatto con «Collega», chi è l'account arriva dopo un po'
							const lento = accessiFatti > 0 ? (c.account?.[cli]?.accountLento ?? 0) : 0;
							return lento
								? new Promise((ok) => window.setTimeout(() => ok(chi), lento))
								: Promise.resolve(chi);
						}
						case 'cli_login_start': {
							const questo = args.onEvent as Canale;
							login = questo;
							loginCli = cli;
							loginProfilo = args.profile ? String(args.profile) : '';
							avviiLogin[cli] = (avviiLogin[cli] ?? 0) + 1;
							const cade = avviiLogin[cli] === 1 ? c.loginCade?.[cli] : undefined;
							const dopoUnaCaduta = !!c.loginCade?.[cli] && !cade;
							const profilo = loginProfilo;
							window.setTimeout(() => {
								if (cade === 'occupata') {
									// la CLI non parte: una riga, nessun link, uscita 1
									questo.onmessage({ kind: 'line', text: LOGIN_CADE.occupata });
									questo.onmessage({ kind: 'exit', code: 1 });
									return;
								}
								if (cade === 'annullato')
									for (const text of LOGIN_CADE.annullatoPrima)
										questo.onmessage({ kind: 'line', text });
								questo.onmessage({ kind: 'link', url: `https://accesso.example/${cli}` });
								questo.onmessage({ kind: 'codeRequested' });
								// chiuso l'altro accesso, «Riprova» va in porto: la persona apre la pagina, il browser finisce e la CLI esce
								if (dopoUnaCaduta)
									finisceAlBrowser = () => {
										collegaFinto(cli, profilo);
										questo.onmessage({ kind: 'exit', code: 0 });
									};
							}, 60);
							return Promise.resolve('login-1');
						}
						case 'plugin:opener|open_url': {
							// la pagina d'accesso si apre nel browser: se il login aspettava solo questo, finisce poco dopo
							const finisce = finisceAlBrowser;
							finisceAlBrowser = null;
							if (finisce) window.setTimeout(finisce, 300);
							return Promise.resolve(null);
						}
						case 'cli_login_answer':
							collegaFinto(loginCli, loginProfilo);
							window.setTimeout(() => login?.onmessage({ kind: 'exit', code: 0 }), 60);
							return Promise.resolve(null);
						case 'project_create': {
							const nome = String(args.desiredName ?? 'progetto')
								.toLowerCase()
								.replace(/[^a-z0-9]+/g, '-')
								.replace(/^-|-$/g, '');
							const dir = `/home/persona/progetti/${nome || 'progetto'}`;
							if (chiedeRelazione(nome)) giaNelProgetto(dir);
							return c.progettoInRitardoMs
								? new Promise((ok) => setTimeout(() => ok(dir), c.progettoInRitardoMs))
								: Promise.resolve(dir);
						}
						case 'agent_start': {
							if (c.avvioRotto) return Promise.reject(c.avvioRotto);
							// la CLI non parte da un certo punto in poi (la prova lo dice con `sessionStorage`): dopo la prima risposta, per «un'altra AI che non parte» (#345)
							if (sessionStorage.getItem('finto.avvioRotto'))
								return Promise.reject('spawn antigravity ENOENT');
							// troppo vecchia (#378): il lato Rust non la lancia, e dice perché (`versione.rs`)
							const minimaAvvio = MINIME[cli];
							const versioneAvvio = c.cli[cli]?.versione;
							if (minimaAvvio && versioneAvvio && primaDi(versioneAvvio, minimaAvvio))
								return Promise.reject(
									`La versione ${versioneAvvio} di ${cli} è troppo vecchia per Reasonance: serve almeno la ${minimaAvvio}.`
								);
							const canale = args.onEvent as Canale;
							const sid = String(args.sessionId);
							const cwd = String(args.cwd ?? '/home/persona/progetti/progetto');
							const parti = () => {
								if (cli === 'antigravity') {
									// l'id lo assegna agy: alla ripresa resta quello
									const cid = args.resume
										? sid
										: `4f0c${String(++conversazioni).padStart(4, '0')}-0000-4000-8000-000000000000`;
									recita(sid, canale, turnoAntigravity(cid, cwd, args.prompt), true);
								} else {
									const modello =
										args.model && args.model !== 'default'
											? `claude-${String(args.model)}-5-5`
											: 'claude-sonnet-5-5';
									const profilo = String(args.profile ?? 'base');
									vivi[sid] = { canale, cwd, modello, profilo };
									recita(
										sid,
										canale,
										conLimiti(profilo, turnoClaude(sid, cwd, modello, args.prompt)),
										false
									);
								}
							};
							if (!c.avvioMs) {
								parti();
								return Promise.resolve(null);
							}
							return new Promise((ok) =>
								window.setTimeout(() => {
									parti();
									ok(null);
								}, c.avvioMs)
							);
						}
						case 'agent_send': {
							const v = vivi[String(args.sessionId)];
							const t = turni[String(args.sessionId)];
							// scritto a metà turno (#396): Claude Code non lo rifiuta, lo tiene in fila e dice `queued`
							if (v && t?.inCorso && typeof args.messageId === 'string') {
								t.coda.push({ id: args.messageId, testo: String(args.text ?? '') });
								evento(t.canale, {
									type: 'command_lifecycle',
									command_uuid: args.messageId,
									state: 'queued'
								});
								return Promise.resolve(null);
							}
							if (v)
								recita(
									String(args.sessionId),
									v.canale,
									// i turni dopo il primo arrivano col testo (`text`), come nel lato Rust
									conLimiti(
										v.profilo,
										turnoClaude(String(args.sessionId), v.cwd, v.modello, args.text)
									),
									false
								);
							return Promise.resolve(null);
						}
						case 'agent_cancel_message': {
							// «Ritira» (#396): se la CLI non ha ancora letto il messaggio lo toglie dalla fila e dice `cancelled`; se no, ha già detto `started`
							const t = turni[String(args.sessionId)];
							const i = t ? t.coda.findIndex((x) => x.id === args.messageId) : -1;
							if (t && i >= 0) {
								t.coda.splice(i, 1);
								// la CLI lo ha letto un attimo prima della richiesta (`ritiroTardi`): risponde `started`, non `cancelled`
								evento(t.canale, {
									type: 'command_lifecycle',
									command_uuid: args.messageId,
									state: c.ritiroTardi ? 'started' : 'cancelled'
								});
							}
							return Promise.resolve(!!vivi[String(args.sessionId)]);
						}
						case 'agent_steer':
							// Codex (`turn/steer`, #396): il computer finto non recita le chat di Codex, nessun turno a cui darlo
							return Promise.resolve(false);
						case 'agent_set_effort': {
							// il livello di ragionamento di un processo vivo (#417, Claude: `apply_flag_settings`): solo se c'è, come il lato Rust
							return Promise.resolve(!!vivi[String(args.sessionId)]);
						}
						case 'agent_set_model': {
							const v = vivi[String(args.sessionId)];
							if (!v) return Promise.resolve(false);
							v.modello = `claude-${String(args.model)}-5-5`;
							return Promise.resolve(true);
						}
						case 'agent_interrupt': {
							// la riga di controllo `interrupt` di claude: il turno si chiude, il processo resta vivo. Le righe che
							// mancavano non arrivano più; la CLI chiude il turno con un `result` d'errore, che durante «Ferma»
							// l'app non mostra come errore (turno.svelte.ts: «Interrotto.»)
							const sid = String(args.sessionId);
							const t = turni[sid];
							chiudiLeRichieste(sid);
							if (t) {
								for (const id of t.tempi) window.clearTimeout(id);
								delete turni[sid];
								// «Ferma» con messaggi in fila (#396, `cancel_queued`): la CLI li toglie, e nessuno parte da solo
								if (args.dropQueued)
									for (const x of t.coda)
										evento(t.canale, {
											type: 'command_lifecycle',
											command_uuid: x.id,
											state: 'cancelled'
										});
								// un `interrupt` quando il turno è già finito non fa niente (la CLI vera non dice un altro `result`): toglie solo ciò che è in fila
								if (t.inCorso)
									t.canale.onmessage({
										kind: 'stdout',
										line: JSON.stringify({
											type: 'result',
											subtype: 'error_during_execution',
											is_error: true,
											session_id: sid,
											usage: { input_tokens: 0, output_tokens: 0 }
										})
									});
								// «Ferma e manda ora» su un messaggio in fila (#396, `send_now`): ferma il turno e la CLI comincia lei quel messaggio, gli altri restano in fila
								const i = args.sendNow ? t.coda.findIndex((x) => x.id === args.sendNow) : -1;
								const v = vivi[sid];
								if (i >= 0 && v) {
									const [scelto] = t.coda.splice(i, 1);
									window.setTimeout(() => {
										evento(t.canale, {
											type: 'command_lifecycle',
											command_uuid: scelto!.id,
											state: 'started'
										});
										recita(
											sid,
											t.canale,
											conLimiti(v.profilo, turnoClaude(sid, v.cwd, v.modello, scelto!.testo)),
											false,
											t.coda
										);
									}, 1);
								}
							}
							return Promise.resolve(null);
						}
						case 'agent_stop': {
							const sid = String(args.sessionId);
							const t = turni[sid];
							chiudiLeRichieste(sid);
							if (t) {
								for (const id of t.tempi) window.clearTimeout(id);
								delete turni[sid];
								t.canale.onmessage({ kind: 'exit', code: null });
							}
							delete vivi[sid];
							return Promise.resolve(null);
						}
						// #398: la risposta della persona a una chiave che l'AI chiede. Il valore non resta in nessun registro (`__chiamate`): va nel `.env` finto
						case 'chiave_rispondi': {
							const id = String(args.id);
							const r = richiesteFinte[id];
							if (!r) return Promise.reject('questa richiesta non c’è più');
							if (args.fermata) {
								delete richiesteFinte[id];
								return Promise.resolve({ ignorato_ora: false });
							}
							const valore = typeof args.valore === 'string' ? args.valore.trim() : '';
							if (valore && c.chiavi?.rifiuta && !r.errore) {
								r.errore = true;
								return Promise.reject(
									c.chiavi.rifiuta === 'valore' ? 'value-not-writable' : 'env-unclosed-quote'
								);
							}
							if (valore && c.chiavi?.erroreAllaPrima && !r.errore) {
								r.errore = true;
								return Promise.reject('Permission denied (os error 13)');
							}
							delete richiesteFinte[id];
							if (valore) (w.__envFinto as Record<string, string>)[r.nome] = valore;
							const esito = valore ? 'salvata' : 'non-ora';
							if (turni[r.sid]) recita(r.sid, r.canale, r.resto(esito), false, turni[r.sid]!.coda);
							const risposta = {
								ignorato_ora: !!valore && c.chiavi?.ignorato === true,
								non_ignorato: !!valore && c.chiavi?.nonIgnorato === true
							};
							return c.chiavi?.rispostaLentaMs
								? new Promise((ok) =>
										window.setTimeout(() => ok(risposta), c.chiavi!.rispostaLentaMs)
									)
								: Promise.resolve(risposta);
						}
						case 'preview_serve':
							if (c.serverMorto && args.upstream)
								return Promise.reject('connessione rifiutata: il server non risponde');
							// la cartella è stata spostata o svuotata (la prova lo dice con `sessionStorage`, che resta al riavvio)
							if (args.folder && sessionStorage.getItem('finto.cartellaSparita'))
								return Promise.reject('nessun index.html nella cartella');
							return c.paginaInRitardoMs
								? new Promise((ok) =>
										setTimeout(() => ok('/dev/preview-fixture'), c.paginaInRitardoMs)
									)
								: Promise.resolve('/dev/preview-fixture');
						// la cartella chiesta all'avvio, una volta sola (#404): come con `reasonance .` dal terminale dentro un progetto
						case 'da_fuori_iniziale': {
							const risposta =
								!c.apertaDa || sessionStorage.getItem('finto.apertaDaUsata')
									? null
									: { cartella: c.apertaDa.cartella, chiesto: '.', problema: null };
							if (risposta) sessionStorage.setItem('finto.apertaDaUsata', '1');
							return new Promise((ok) => setTimeout(() => ok(risposta), c.daFuoriRitardoMs ?? 0));
						}
						case 'cartella_c_e':
							// la cartella della chat spostata con l'app aperta (#426): la prova lo dice con `sessionStorage`
							return Promise.resolve(!sessionStorage.getItem('finto.cartellaSparita'));
						// il file della chat dentro il progetto (#345): si scrive fra i file finti, dove «Apri la chat salvata» lo apre; la prova può farlo fallire
						case 'chat_file_scrivi': {
							if (sessionStorage.getItem('finto.chatFileNonSiScrive'))
								return Promise.reject('Permission denied (os error 13)');
							// il lato Rust scrive solo in una cartella vera (`chat_file.rs`): spostata o cancellata, il file non si scrive
							if (sessionStorage.getItem('finto.cartellaSparita'))
								return Promise.reject('La cartella del progetto non c’è.');
							const rel = `.reasonance/chat/${String(args.nome)}.md`;
							scriviFile(String(args.cartella), rel, String(args.contenuto));
							return Promise.resolve(rel);
						}
						case 'dev_server_find':
							return Promise.resolve(
								c.progettoAvviabile && w.__progettoAcceso !== false
									? {
											// il processo cambia se il server riparte (`__progettoPid`, #286): è così che si riconosce
											pid: (w.__progettoPid as number | undefined) ?? 4242,
											port: 5173,
											url: 'http://127.0.0.1:5173/'
										}
									: null
							);
						case 'dev_server_suggest':
							return Promise.resolve(
								c.progettoAvviabile
									? { manager: 'pnpm', script: 'dev', commandLine: c.progettoAvviabile }
									: null
							);
						case 'dev_server_stop':
							w.__progettoAcceso = false;
							return Promise.resolve(null);
						case 'dev_server_start':
							w.__progettoAcceso = true;
							return Promise.resolve({ pid: 4242, port: 5173, url: 'http://127.0.0.1:5173/' });
						case 'strumenti_anteprima_attivi':
							return Promise.resolve(c.strumentiAnteprima ?? true);
						case 'files_list': {
							const base = String(args.base);
							const rel = String(args.rel ?? '');
							if (rel) return Promise.resolve([]);
							return Promise.resolve(
								Object.keys(file[base] ?? {}).map((name) => ({ name, is_dir: false }))
							);
						}
						case 'files_read':
							return Promise.resolve(file[String(args.base)]?.[String(args.rel)] ?? '');
						case 'files_trova': {
							const base = String(args.base).replace(/\/+$/, '');
							return Promise.resolve(
								((args.percorsi as string[]) ?? []).map((p) => {
									const assoluto = p.startsWith('/');
									if (assoluto && !p.startsWith(`${base}/`)) return { stato: 'fuori' };
									const rel = (assoluto ? p.slice(base.length + 1) : p).replace(/^\.\//, '');
									const testo = file[base]?.[rel];
									return testo == null
										? { stato: 'assente' }
										: { stato: 'dentro', rel, natura: naturaFinta(rel, testo) };
								})
							);
						}
						case 'files_immagine': {
							const testo = file[String(args.base)]?.[String(args.rel)] ?? '';
							if (!testo.startsWith(IMMAGINE)) return Promise.reject("non è un'immagine");
							const byte = Uint8Array.from(atob(testo.slice(IMMAGINE.length)), (x) =>
								x.charCodeAt(0)
							);
							return Promise.resolve(byte.buffer);
						}
						case 'anteprima_pdf':
						case 'anteprima_word':
						case 'anteprima_foglio': {
							const rel = String(args.rel);
							const d = c.documenti?.[rel];
							const ritardo = d?.ritardoMs ?? 0;
							const risposta = () => {
								if (!d) return Promise.reject("il file non c'è");
								if (d.errore) return Promise.reject(d.errore);
								if (cmd === 'anteprima_foglio')
									return d.tabelle
										? Promise.resolve(d.tabelle)
										: Promise.reject("di questo tipo di file non c'è l'anteprima");
								if (!d.byte) return Promise.reject("di questo tipo di file non c'è l'anteprima");
								const byte = Uint8Array.from(atob(d.byte), (x) => x.charCodeAt(0));
								return Promise.resolve(byte.buffer);
							};
							return ritardo
								? new Promise((ok, no) => setTimeout(() => risposta().then(ok, no), ritardo))
								: risposta();
						}
						case 'files_apri_fuori': {
							const rel = String(args.rel);
							const natura = naturaFinta(rel, file[String(args.base)]?.[rel] ?? '');
							if (natura === 'testo')
								return Promise.reject('è codice: si apre nel Codice di Reasonance');
							if (natura === 'programma')
								return Promise.reject('è un programma: Reasonance non lo fa partire');
							return Promise.resolve(null);
						}
						case 'files_mostra_nella_cartella':
							return Promise.resolve(null);
						case 'ripristino_fotografa':
							return Promise.resolve(
								c.ripristino === 'troppo-grande' ||
									(c.grandeDopo !== undefined && Object.keys(punti).length >= c.grandeDopo)
									? { punto: null, perche: 'la cartella ha più di 100.000 file' }
									: { punto: nuovoPunto(String(args.cartella)), perche: null }
							);
						case 'ripristino_anteprima': {
							const meta = punti[String(args.punto)];
							if (!meta)
								return Promise.reject(
									"Questo punto di ripristino non c'è più: Reasonance tiene gli ultimi 100 punti di questa cartella."
								);
							return Promise.resolve(pianoFinto(meta, file[String(args.cartella)] ?? {}));
						}
						case 'ripristino_applica': {
							const dir = String(args.cartella);
							const meta = punti[String(args.punto)];
							if (!meta)
								return Promise.reject(
									"Questo punto di ripristino non c'è più: Reasonance tiene gli ultimi 100 punti di questa cartella."
								);
							if (c.ripristino === 'bloccato')
								return Promise.reject(
									"forse index.html è aperto in un altro programma, o non si può scrivere. I file sono rimasti com'erano."
								);
							const annulla = nuovoPunto(dir);
							const piano = pianoFinto(meta, file[dir] ?? {});
							file[dir] = { ...meta };
							localStorage.setItem('finto.file', JSON.stringify(file));
							return Promise.resolve({ annulla, piano });
						}
						case 'ripristino_albero': {
							const meta = punti[String(args.punto)];
							if (!meta) return Promise.reject(nonCePiu);
							return Promise.resolve({
								creato: parseInt(String(args.punto), 10),
								file: Object.keys(meta)
									.sort()
									.map((percorso) => ({
										percorso,
										byte: meta[percorso]!.length,
										modificato: 0,
										siLegge: true
									})),
								cartelle: []
							});
						}
						case 'ripristino_leggi': {
							const meta = punti[String(args.punto)];
							if (!meta) return Promise.reject(nonCePiu);
							const testo = meta[String(args.percorso)];
							if (testo == null) return Promise.reject("Allora questo file non c'era ancora.");
							if (testo.startsWith(IMMAGINE))
								return Promise.resolve(
									Uint8Array.from(atob(testo.slice(IMMAGINE.length)), (x) => x.charCodeAt(0)).buffer
								);
							return Promise.resolve(new TextEncoder().encode(testo).buffer);
						}
						case 'ripristino_figurina':
							return Promise.resolve(figurine[String(args.punto)]?.dati ?? null);
						case 'ripristino_foto_adesso': {
							if (args.immagine == null) delete figurine.adesso;
							else {
								// come il lato Rust (`byte_della_foto`): il base64 nudo o l'indirizzo `data:…;base64,…`, e nient'altro; ridà un
								// indirizzo `data:` col tipo dai primi byte. Prima qui passava tutto, e la foto rifiutata dall'app vera non si vedeva (#433).
								const t = String(args.immagine).trim();
								const b64 = t.startsWith('data:') ? t.split(';base64,')[1] : t;
								try {
									if (b64 === undefined) throw new Error();
									atob(b64);
								} catch {
									return Promise.reject('the photo is not base64');
								}
								const tipo = b64.startsWith('/9j/') ? 'image/jpeg' : 'image/png';
								figurine.adesso = { dati: `data:${tipo};base64,${b64}`, quando: Date.now() };
							}
							localStorage.setItem('finto.figurine', JSON.stringify(figurine));
							return Promise.resolve(null);
						}
						case 'preview_serve_punto': {
							const meta = punti[String(args.punto)];
							if (!meta) return Promise.reject(nonCePiu);
							if (!('index.html' in meta)) return Promise.reject('nessun index.html nel punto');
							if ('package.json' in meta)
								return Promise.reject(
									'è un progetto con dipendenze (package.json): va costruito per essere visto, e dai sorgenti non si può ridisegnare'
								);
							return Promise.resolve(`/dev/com-era/${String(args.punto)}/`);
						}
						case 'preview_serve_punto_stop':
							return Promise.resolve(null);
						case 'pilot_capture':
							return c.fotoDellaPagina
								? Promise.resolve(PNG)
								: Promise.reject(
										'capturing the live preview is not supported on this system yet (#249 slice 4)'
									);
						case 'registro_carica': {
							const dal = String(args.dal);
							const tenute = leggiRegistro().filter((r) => r.giorno >= dal);
							localStorage.setItem('finto.registro', JSON.stringify(tenute));
							return Promise.resolve({
								voci: tenute
									.sort((a, b) => a.quando - b.quando)
									.slice(-Number(args.max ?? 2000))
									.map(({ giorno: _g, ...v }) => v),
								illeggibili: 0
							});
						}
						case 'registro_aggiungi': {
							const dal = String(args.dal);
							const righe = [...leggiRegistro(), ...((args.voci ?? []) as RigaDisco[])].filter(
								(r) => r.giorno >= dal
							);
							localStorage.setItem('finto.registro', JSON.stringify(righe));
							return Promise.resolve(null);
						}
						case 'archivio_carica': {
							const a = leggi();
							return Promise.resolve({
								chats: Object.values(a.chats),
								bozze: a.bozze,
								illeggibili: []
							});
						}
						case 'archivio_salva_chat': {
							// il disco torna buono mettendo `window.__archivioRotto = false` (come `__progettoAcceso`)
							if (c.archivioRotto && w.__archivioRotto !== false)
								return Promise.reject(c.archivioRotto);
							const a = leggi();
							const chat = args.chat as { id: string };
							a.chats[chat.id] = chat;
							scrivi(a);
							return Promise.resolve(null);
						}
						case 'archivio_elimina_chat': {
							const a = leggi();
							delete a.chats[String(args.id)];
							scrivi(a);
							return Promise.resolve(null);
						}
						case 'archivio_salva_bozze': {
							const a = leggi();
							a.bozze = (args.bozze ?? {}) as Record<string, string>;
							scrivi(a);
							return Promise.resolve(null);
						}
						// le chiavi API (#102): la chiave va solo in andata; valida, il fornitore dà i suoi modelli
						case 'provider_key_status':
							return Promise.resolve(
								JSON.parse(localStorage.getItem('finto.chiavi') ?? '[]').includes(args.provider)
							);
						case 'provider_set_key': {
							if (!(c.chiaviValide ?? []).includes(String(args.key)))
								return Promise.reject('la chiave non è valida (401 dal fornitore)');
							const salvate = JSON.parse(localStorage.getItem('finto.chiavi') ?? '[]') as string[];
							localStorage.setItem('finto.chiavi', JSON.stringify([...salvate, args.provider]));
							return Promise.resolve([
								{
									id: 'modello-grande',
									displayName: 'Modello grande',
									maxOutputTokens: 8192,
									adaptive: false
								},
								{
									id: 'modello-veloce',
									displayName: 'Modello veloce',
									maxOutputTokens: 8192,
									adaptive: false
								}
							]);
						}
						case 'provider_clear_key': {
							const salvate = JSON.parse(localStorage.getItem('finto.chiavi') ?? '[]') as string[];
							localStorage.setItem(
								'finto.chiavi',
								JSON.stringify(salvate.filter((x) => x !== args.provider))
							);
							return Promise.resolve(null);
						}
						case 'provider_models':
							return Promise.resolve([
								{
									id: 'modello-grande',
									displayName: 'Modello grande',
									maxOutputTokens: 8192,
									adaptive: false
								},
								{
									id: 'modello-veloce',
									displayName: 'Modello veloce',
									maxOutputTokens: 8192,
									adaptive: false
								}
							]);
						case 'graphics_get':
							return c.grafica
								? Promise.resolve({
										supported: true,
										enabled: JSON.parse(
											localStorage.getItem('finto.grafica') ?? String(c.grafica.accelerazione)
										)
									})
								: Promise.reject('non su questo sistema');
						case 'graphics_set':
							localStorage.setItem('finto.grafica', JSON.stringify(!!args.enabled));
							return Promise.resolve(null);
						// la cartella dati dell'app, da cui l'app ricava la cartella dei progetti di serie (`projects`)
						case 'plugin:path|resolve_directory':
							return Promise.resolve('/home/persona/.local/share/reasonance');
						case 'plugin:path|join':
							return Promise.resolve((args.paths as string[]).join('/'));
						case 'project_root_get':
							return Promise.resolve(
								localStorage.getItem('finto.radice') ??
									c.radiceProgetti?.iniziale ??
									'/home/persona/.local/share/reasonance/projects'
							);
						case 'project_root_set':
							if (args.root) localStorage.setItem('finto.radice', String(args.root));
							else localStorage.removeItem('finto.radice');
							return Promise.resolve(null);
						case 'pick_project_folder':
							return Promise.resolve(c.radiceProgetti?.scelta ?? null);
						// gli eventi di Tauri che l'app ascolta (`listen`): si tengono per poterne mandare uno (`__emetti`)
						case 'plugin:event|listen': {
							const evento = String(args.event);
							(ascoltatori[evento] ??= []).push(Number(args.handler));
							return Promise.resolve(Number(args.handler));
						}
						// la notifica del sistema (#355): come il lato Rust, se la finestra è dietro «parte»; il testo lo ripulisce
						// lui (qui basta una riga sola). Il limite di frequenza e il resto li prova `cargo test`.
						case 'notifica_sistema': {
							const r = args.richiesta as { titolo: string; testo: string; chat: string };
							if (!w.__finestraDietro) return Promise.resolve('inPrimoPiano');
							notificheMostrate.push({ titolo: r.titolo, testo: r.testo, chat: r.chat });
							return Promise.resolve('mostrata');
						}
						// la voce naturale (Kokoro) legge: il lato Rust risponde con il motore che ha parlato
						case 'tts_speak':
							return Promise.resolve('neural');
						// il pacchetto voce: i modelli del manifesto (le taglie vere del lato Rust: Parakeet e Qwen3 i modelli di
						// dettatura, Supertonic la voce di lettura) e, in fondo, i due Whisper di prima, che non si offrono più ma
						// si ritrovano nell'elenco se c'erano già; lo scaricamento a passi
						case 'voice_model_list': {
							const su = JSON.parse(
								localStorage.getItem('finto.voce') ?? JSON.stringify(c.voce?.installati ?? [])
							) as string[];
							return Promise.resolve(
								Object.entries(TAGLIE_VOCE).map(([id, [label, size]]) => ({
									id,
									label,
									size,
									installed: su.includes(id)
								}))
							);
						}
						// la prova del computer: `debole` = sotto la soglia (core, memoria, SIMD); `language` è la lingua dell'app
						case 'voice_system_capability':
							return Promise.resolve({
								recommended_base: c.voce?.debole ? 'system' : 'base',
								language: args.language
							});
						case 'voice_model_download': {
							const canale = args.onProgress as Canale;
							const taglia = TAGLIE_VOCE[String(args.id)]?.[1];
							// i Whisper di prima non si offrono più: il lato Rust rifiuta, e la pagina non li chiede mai
							if (taglia === undefined || String(args.id).startsWith('whisper'))
								return Promise.reject(`modello non offerto: ${String(args.id)}`);
							const totale = 100;
							const ferma = c.voce?.fermaA;
							return new Promise((fatto, rifiuta) => {
								let n = 0;
								const passo = c.voce?.passo ?? 10;
								const t = setInterval(() => {
									n += passo;
									canale.onmessage({ received: (n / totale) * taglia, total: taglia });
									if (c.voce?.fallisce && n / totale >= 0.3) {
										clearInterval(t);
										w.__voceInCorso = undefined;
										return rifiuta(c.voce.fallisce);
									}
									if (ferma !== undefined && n / totale >= ferma) return clearInterval(t);
									if (n >= totale) {
										clearInterval(t);
										w.__voceInCorso = undefined;
										const su = JSON.parse(
											localStorage.getItem('finto.voce') ?? JSON.stringify(c.voce?.installati ?? [])
										) as string[];
										// come il lato Rust (`dopo_lo_scaricamento`): scaricato e verificato un modello di dettatura nuovo, i
										// Whisper di prima si tolgono da soli
										const nuovo = ['parakeet-tdt-v3-int8', 'qwen3-asr-0.6b-int8'].includes(
											String(args.id)
										);
										localStorage.setItem(
											'finto.voce',
											JSON.stringify(
												[...su, String(args.id)].filter((x) => !(nuovo && x.startsWith('whisper')))
											)
										);
										fatto(null);
									}
								}, c.voce?.ritmo ?? 60);
								// `voice_model_download_cancel`: come il lato Rust, chi scarica riceve «annullato»
								w.__voceInCorso = () => {
									clearInterval(t);
									rifiuta('annullato');
								};
							});
						}
						case 'voice_model_download_cancel': {
							if (c.voce?.annullaFallisce)
								return Promise.reject(new Error('il comando non risponde (prova)'));
							const inCorso = w.__voceInCorso as (() => void) | undefined;
							w.__voceInCorso = undefined;
							w.__voceAnnullata =
								((w.__voceAnnullata as number | undefined) ?? 0) + (inCorso ? 1 : 0);
							inCorso?.();
							return Promise.resolve(inCorso !== undefined);
						}
						case 'voice_model_delete': {
							const su = JSON.parse(
								localStorage.getItem('finto.voce') ?? JSON.stringify(c.voce?.installati ?? [])
							) as string[];
							localStorage.setItem(
								'finto.voce',
								JSON.stringify(su.filter((x) => x !== String(args.id)))
							);
							return Promise.resolve(null);
						}
						case 'updater_gestito_dal_sistema':
							return Promise.resolve(c.gestitoDalSistema === true);
						case 'updater_uses_tauri':
							return Promise.resolve(false);
						case 'check_update':
							return Promise.resolve(
								c.aggiornamento
									? {
											version: c.aggiornamento.versione,
											current: '1.0.0',
											notes: c.aggiornamento.note ?? ''
										}
									: null
							);
						case 'apply_update':
							return c.aggiornamento?.rotto
								? Promise.reject(c.aggiornamento.rotto)
								: Promise.resolve('/tmp/reasonance-nuova');
						// la chiave di una CLI (Collega, D24): come la CLI vera, che ripete la chiave nel suo errore
						case 'cli_login_key': {
							if (!(c.chiaviValide ?? []).includes(String(args.key)))
								return Promise.reject(
									`401 Unauthorized: Incorrect API key provided: ${String(args.key)}`
								);
							collegaFinto(cli, args.profile ? String(args.profile) : '');
							return Promise.resolve(null);
						}
						default:
							return Promise.resolve(null);
					}
				}
			};
		},
		{
			c,
			ARCHIVIO,
			PNG,
			MINIME,
			TAGLIE_VOCE,
			// le righe vere di `codex login` (righe-vere.ts): la pagina non può importarle, le riceve
			LOGIN_CADE: {
				annullatoPrima: [...CODEX_LOGIN_ANNULLATO_PRIMA],
				annullatoFine: CODEX_LOGIN_ANNULLATO_FINE,
				occupata: CODEX_LOGIN_PORTA_OCCUPATA
			}
		}
	);
	// #387: la pagina di allora, che il lato Rust serve dall'archivio dei punti (`preview_serve_punto`): qui la serve la
	// prova, dai file che il computer finto ha tenuto per quel punto
	await page.route('**/dev/com-era/**', async (route) => {
		const [punto, ...resto] = new URL(route.request().url()).pathname
			.replace('/dev/com-era/', '')
			.split('/');
		const nome = resto.join('/') || 'index.html';
		const testo = await page.evaluate(
			([p, f]) =>
				((
					JSON.parse(localStorage.getItem('finto.punti') ?? '{}') as Record<
						string,
						Record<string, string>
					>
				)[p!] ?? {})[f!] ?? null,
			[punto, nome]
		);
		if (testo == null) return route.fulfill({ status: 404, body: 'Not Found' });
		return route.fulfill({
			status: 200,
			contentType: nome.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/html; charset=utf-8',
			body: testo
		});
	});
}

/** Le chiamate viste dal computer finto, filtrate per comando. */
export function chiamate(page: Page, cmd: string): Promise<Chiamata[]> {
	return page.evaluate(
		(cmd) =>
			(window as unknown as { __chiamate: Chiamata[] }).__chiamate.filter((x) => x.cmd === cmd),
		cmd
	);
}

/** Le notifiche del sistema «partite» finora (#355): il titolo e il testo come li leggerebbe la persona, e la chat. */
export function notificheDelSistema(
	page: Page
): Promise<{ titolo: string; testo: string; chat: string }[]> {
	return page.evaluate(() =>
		[
			...(window as unknown as { __notifiche: { titolo: string; testo: string; chat: string }[] })
				.__notifiche
		].map((n) => ({ ...n }))
	);
}

/** Quante volte uno scaricamento della voce è stato fermato davvero con `voice_model_download_cancel` (#389). */
export function voceAnnullata(page: Page): Promise<number> {
	return page.evaluate(
		() => ((window as unknown as { __voceAnnullata?: number }).__voceAnnullata ?? 0) as number
	);
}

/** Il `.env` del computer finto (#398): ciò che il lato Rust ha scritto, per confrontarlo con ciò che la persona ha dato. Mai nei registri della prova. */
export function envFinto(page: Page): Promise<Record<string, string>> {
	return page.evaluate(() => ({
		...(window as unknown as { __envFinto: Record<string, string> }).__envFinto
	}));
}

/** I minuti passano senza risposta: il lato Rust chiude le richieste di chiavi aperte (`chiave-chiusa`, motivo `scaduta`). */
export function chiaviScadute(page: Page): Promise<void> {
	return page.evaluate(() => {
		(window as unknown as { __finto: { chiaveScaduta: () => void } }).__finto.chiaveScaduta();
	});
}

/** La persona cambia finestra: Reasonance non è più in primo piano. */
export function finestraDietro(page: Page): Promise<void> {
	return page.evaluate(() => {
		(window as unknown as { __finestraDietro: boolean }).__finestraDietro = true;
	});
}

/** La persona torna a Reasonance: è di nuovo in primo piano. */
export function finestraDavanti(page: Page): Promise<void> {
	return page.evaluate(() => {
		(window as unknown as { __finestraDietro: boolean }).__finestraDietro = false;
	});
}

/** Il clic sulla notifica: il lato Rust ha portato la finestra davanti e dice quale chat aprire (`notifica-apri`). */
export function clicNotifica(page: Page, chat: string): Promise<void> {
	return page.evaluate((chat) => {
		const w = window as unknown as {
			__finestraDietro: boolean;
			__emetti: (evento: string, payload: unknown) => void;
		};
		w.__finestraDietro = false;
		w.__emetti('notifica-apri', chat);
	}, chat);
}

/**
 * I modelli e i livelli di ragionamento che dicono le CLI vere (#417): le forme di `claude.rs` (`livelli_di_…`), accorciate. Claude: cinque
 * livelli per Opus e Automatico, Sonnet con meno (così il menu mostra il caso), Haiku nessuno; Codex per modello, con il suo livello di serie.
 */
export const MODELLI_CON_LIVELLI = {
	claude: [
		{
			id: 'default',
			nome: 'Default',
			livelli: ['low', 'medium', 'high', 'xhigh', 'max'],
			automatico: true
		},
		{ id: 'opus', nome: 'Opus 5.5', livelli: ['low', 'medium', 'high', 'xhigh', 'max'] },
		{ id: 'sonnet', nome: 'Sonnet 5.5', livelli: ['low', 'medium', 'high', 'max'] },
		{ id: 'haiku', nome: 'Haiku 4.5' }
	],
	codex: [
		{
			id: 'gpt-6.3-astra',
			nome: 'GPT-6.3 Astra',
			livelli: ['low', 'medium', 'high', 'ultra', 'persistent'],
			livello_predefinito: 'medium'
		},
		{
			id: 'gpt-6.2-sol',
			nome: 'GPT-6.2 Sol',
			livelli: ['medium', 'max'],
			livello_predefinito: 'max'
		}
	]
} as const;
