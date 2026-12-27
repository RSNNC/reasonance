//! Tubo sottile verso le CLI agentiche locali (F1b + #209 multi-CLI).
//!
//! Architettura (transport IBRIDO): un processo per chat attiva; lo stdout (NDJSON)
//! viene streammato al frontend via `Channel` e il PARSING NDJSON→AgentEvent avviene
//! lato TS (vedi packages/transport-contract): qui ci limitiamo a spawn / scrittura
//! stdin / streaming righe / kill. Gli stili di consegna del turno (`TurnStyle`, dalla ricetta):
//!  - `claude`: long-running, turni NDJSON su stdin (`--input-format stream-json`);
//!  - `antigravity`, `codex`, `opencode`: UN turno per processo — una riga evento o il testo su stdin, poi
//!    CHIUSURA (EOF), o il messaggio negli argomenti; i turni successivi rilanciano il processo riprendendo la
//!    conversazione.
//!
//! Pattern di concorrenza (per non tenere MAI un Mutex attraverso un `await`):
//!  - lo stdin è di proprietà di un *writer task* dedicato, alimentato da un canale mpsc;
//!  - lo stato condiviso tiene solo `{ child, tx }` e si blocca solo per operazioni sync.
//!
//! Testabilità (#97): il cuore I/O è in `start_agent_process`, indipendente da Tauri
//! (programma parametrico, righe via callback, mappa sessioni condivisa via `Arc`) →
//! i test lo esercitano con un finto eseguibile (`cat`/`sh`) al posto di `claude`.

use crate::parola;
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::State;
use tokio::io::{AsyncBufReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::process::Child;
use tokio::sync::mpsc;

use crate::media::{DocumentAttachment, ImageAttachment};

/// Riga di output del processo, inoltrata al frontend (il TS la parsa in AgentEvent).
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AgentLine {
	/// Una riga NDJSON dallo stdout.
	Stdout { line: String },
	/// Una riga di diagnostica dallo stderr.
	Stderr { line: String },
	/// Il processo è terminato (EOF su stdout). `thread`: col processo della chat di Codex (#421), la conversazione del turno
	/// se esiste per la CLI; i processi a un turno solo non lo dicono (lo dice il loro flusso).
	Exit {
		code: Option<i32>,
		#[serde(skip_serializing_if = "Option::is_none")]
		thread: Option<String>,
		/// L'uscita viene dall'attore del processo della chat (#421): allora `thread` vale da solo, anche quando manca.
		#[serde(skip_serializing_if = "std::ops::Not::not")]
		chat: bool,
	},
	/// Codex lavora con `exec` invece che col processo della chat (#421): perché, da scrivere nel registro.
	Ripiego { motivo: String },
	/// Una riga per il registro, già nelle parole della persona (#421: il livello di serie di Codex che non si conosce).
	Registro { testo: String },
}

/// Un turno utente da scrivere sullo stdin: testo + eventuali immagini + documenti PDF (#58).
pub(crate) struct UserTurn {
	text: String,
	images: Vec<ImageAttachment>,
	documents: Vec<DocumentAttachment>,
	/// L'id che la chat dà a un messaggio scritto mentre l'AI lavora (#396): Claude Code lo nomina negli eventi della sua fila
	/// (`claude_coda.rs`). I messaggi che aprono un turno non ne hanno.
	uuid: Option<String>,
}

/// Come si consegna il turno utente al processo. Lo dice la ricetta della CLI (#296 F1, `turnDelivery`): al posto
/// di `CliKind`, che teneva questa e le altre differenze fra le CLI in un `match` per ogni cosa.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum TurnStyle {
	/// claude: processo long-running, turni NDJSON su stdin (input stream-json).
	ClaudeStreamJson,
	/// antigravity (#359): UNA riga `{"event":"user","message":{…}}` su stdin, poi lo stdin si CHIUDE; la CLI finisce
	/// il turno ed esce. Un processo = un turno. Il testo in chiaro non vale («empty prompt», agy 1.5.0).
	EventJsonOnce,
	/// codex (`exec`) e opencode: testo grezzo su stdin, poi lo stdin si CHIUDE (la CLI legge fino a EOF). Un processo = un
	/// turno.
	PlainTextOnce,
	/// Il prompt è già negli ARGS (posizionale); su stdin non si scrive nulla e lo si chiude subito. Un processo = un turno.
	/// Nessuna ricetta di serie dal 22/12/2026 (#421): opencode chiudeva fra virgolette il messaggio con uno spazio.
	ArgvOnce,
}

impl From<crate::recipe::TurnDelivery> for TurnStyle {
	fn from(d: crate::recipe::TurnDelivery) -> Self {
		use crate::recipe::TurnDelivery as D;
		match d {
			D::StdinStreamJson => Self::ClaudeStreamJson,
			D::StdinEventJsonOnce => Self::EventJsonOnce,
			D::StdinPlainOnce => Self::PlainTextOnce,
			D::ArgvOnce => Self::ArgvOnce,
		}
	}
}

pub(crate) struct AgentProc {
	child: Child,
	/// Invio al writer task: turni utente (testo + immagini) o control-line (interrupt).
	turns: mpsc::UnboundedSender<WriterMsg>,
	/// Generazione dello spawn: distingue processi SUCCESSIVI sulla stessa sessione, così
	/// il cleanup all'EOF del vecchio non rimuove dalla mappa il nuovo (race di #99/#97).
	generation: u64,
	/// Come riceve i turni: un processo a un turno solo non ha uno stdin vivo per «Ferma» (#421).
	style: TurnStyle,
}

/// Contatore globale di generazione (monotono, condiviso da tutti gli spawn).
static NEXT_GENERATION: AtomicU64 = AtomicU64::new(0);

/// Contatore per i `request_id` delle control-line (interrupt): monotono, univoco.
static NEXT_CONTROL_ID: AtomicU64 = AtomicU64::new(0);

/// Messaggio per il writer task: un turno utente (da serializzare) oppure una riga di
/// controllo già serializzata (es. `control_request` di interrupt) da scrivere così com'è.
enum WriterMsg {
	Turn(UserTurn),
	Control(String),
}

/// Mappa sessione→processo condivisa tra i comandi Tauri e i task di cleanup.
type SessionMap = Arc<Mutex<HashMap<String, AgentProc>>>;

/// I processi delle CLI per chat (`.0`) e i processi di Codex che restano accesi per tutta la chat (`.1`, #421).
#[derive(Default)]
pub struct AgentState(pub(crate) SessionMap, pub(crate) crate::codex_app_server::Sessioni);

impl AgentState {
	/// Abbatte TUTTE le CLI con i loro alberi e svuota la mappa, aspettando che sia fatto. Prima di
	/// un'uscita brusca (riavvio per l'aggiornamento, installatore di Windows), dove il `kill_on_drop`
	/// di tokio non scatterebbe e le CLI resterebbero orfane.
	pub(crate) fn abbatti_tutte(&self) {
		let tutte: Vec<AgentProc> = self.0.lock().unwrap().drain().map(|(_, p)| p).collect();
		for p in tutte {
			crate::processi::abbatti_albero_e_aspetta(p.child);
		}
		self.1.abbatti_tutte();
	}
}

/// Scrive una riga NDJSON già serializzata sullo stdin (aggiunge il newline + flush).
async fn write_line<W: AsyncWrite + Unpin>(stdin: &mut W, line: &str) -> std::io::Result<()> {
	let mut bytes = line.as_bytes().to_vec();
	bytes.push(b'\n');
	stdin.write_all(&bytes).await?;
	stdin.flush().await
}

/// Scrive il turno come TESTO GREZZO (stile codex: prompt su stdin fino a EOF).
///
/// ⚠️ Le immagini NON passano di qui — e prima venivano **buttate via in silenzio**, col commento
/// «tanto la UI le disabilita a monte». Non era vero: l'annotazione della pagina le allega comunque
/// (scavalca `canAttach`), e l'agente non le vedeva mai. Ora vengono scritte su disco in `agent_start`
/// e passate a chi le sa leggere (`-i` per codex, `@percorso` nel testo per antigravity): quando il turno
/// arriva qui, il lavoro è già fatto e il prompt le referenzia.
async fn write_plain<W: AsyncWrite + Unpin>(stdin: &mut W, turn: &UserTurn) -> std::io::Result<()> {
	stdin.write_all(turn.text.as_bytes()).await?;
	stdin.flush().await
}

/// Scrive il turno come UNA riga evento di Antigravity (#359): `{"event":"user","message":{"role":"user","content":
/// [{"type":"text","text":…}]}}`. Solo testo: un'immagine nel flusso chiude la sessione con un errore (documenti
/// ufficiali, modo headless), quindi le immagini arrivano come `@percorso` dentro il testo (vedi `agent_start`).
async fn write_event_turn<W: AsyncWrite + Unpin>(stdin: &mut W, turn: &UserTurn) -> std::io::Result<()> {
	let v = serde_json::json!({
		"event": "user",
		"message": { "role": "user", "content": [{ "type": "text", "text": turn.text }] }
	});
	write_line(stdin, &serde_json::to_string(&v).unwrap_or_default()).await
}

/// La nota che porta un'immagine allegata a una CLI che la legge da un file (Antigravity): il percorso intero, e come
/// aprirla. In inglese, come tutto ciò che va ai modelli (#264).
fn nota_immagine_allegata(percorso: &str) -> String {
	format!("\n\n(Attached image: {percorso}. Open it with your file reading tool to see it.)")
}

/// Quando una chat senza cartella di progetto allega un'immagine a una CLI che la legge da un file: lo si dice al
/// modello invece di farla sparire in silenzio.
const NOTA_IMMAGINE_SENZA_CARTELLA: &str = "\n\n(Note: an image was attached, but it could not be passed to you \
	because this chat has no project folder yet.)";

/// Porta alle CLI che le leggono da un file le immagini allegate a un turno (#209, #304): le scrive nella cartella
/// degli allegati del progetto e le dà alla CLI nel modo della sua ricetta (`-i <file>` per Codex, una nota col percorso
/// intero nel testo per Antigravity). Claude e Qwen le ricevono nel messaggio e qui non c'è niente da fare. Senza
/// cartella di progetto non c'è un posto da cui la CLI possa leggere: lo si dice al modello, mai far sparire l'immagine
/// in silenzio.
fn allega_le_immagini(
	consegna: crate::recipe::ImageDelivery,
	cwd: Option<&str>,
	images: &[ImageAttachment],
	args: &mut Vec<String>,
	prompt: &mut String,
) {
	use crate::recipe::ImageDelivery as I;
	if images.is_empty() || !matches!(consegna, I::TempFileArgv | I::TempFilePrompt) {
		return;
	}
	let Some(dir) = cwd else {
		prompt.push_str(NOTA_IMMAGINE_SENZA_CARTELLA);
		return;
	};
	let progetto = std::path::Path::new(dir);
	let allegati = progetto.join(crate::media::CARTELLA_ALLEGATI);
	// Si ripulisce PRIMA di scrivere: gli allegati sono di QUESTO messaggio, e due turni non devono mescolare le loro
	// immagini.
	crate::media::pulisci_allegati(progetto);
	// e Git non li vede: restano lì fino al prossimo turno con immagini, e nessuno deve salvarli per sbaglio
	crate::istruzioni::nascondi_a_git(progetto, &[&format!("**/{}/", crate::media::CARTELLA_ALLEGATI)]);

	for (i, img) in images.iter().enumerate() {
		match img.scrivi_su_disco(&allegati, i) {
			Ok(path) => {
				let path = path.to_string_lossy().into_owned();
				match consegna {
					I::TempFileArgv => {
						args.push("-i".into());
						args.push(path);
					}
					// Il percorso INTERO dentro il testo, in inglese (#264). Prima era `@./relativo`, la forma di Gemini
					// CLI: Antigravity il `@` non lo usa, e nella prova vera del 05/11/2026 ha dovuto prima cercare il
					// file con `find`. Il file sta nella cartella del progetto, che è la sua cartella di lavoro.
					_ => prompt.push_str(&nota_immagine_allegata(&path)),
				}
			}
			Err(e) => eprintln!("[allegati] non ho potuto scrivere l'immagine {i}: {e}"),
		}
	}
}

/// Le immagini di un messaggio a Codex col processo della chat (#421). Il messaggio può aspettare in fila mentre ne arriva un
/// altro: ogni messaggio ha la sua cartella, `.reasonance-allegati/messaggio-<n>/`, e nessuno la pulisce finché il suo turno
/// non è finito (la toglie l'attore). Senza cartella di progetto lo si dice al modello, come con `exec`.
fn allega_per_il_messaggio(
	cwd: Option<&str>,
	images: &[ImageAttachment],
	prompt: &mut String,
) -> (Vec<String>, Option<std::path::PathBuf>) {
	static PROSSIMO: AtomicU64 = AtomicU64::new(1);
	if images.is_empty() {
		return (Vec::new(), None);
	}
	let Some(dir) = cwd else {
		prompt.push_str(NOTA_IMMAGINE_SENZA_CARTELLA);
		return (Vec::new(), None);
	};
	let progetto = std::path::Path::new(dir);
	crate::istruzioni::nascondi_a_git(progetto, &[&format!("**/{}/", crate::media::CARTELLA_ALLEGATI)]);
	let istante = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
	let cartella = progetto
		.join(crate::media::CARTELLA_ALLEGATI)
		.join(format!("messaggio-{istante}-{}", PROSSIMO.fetch_add(1, Ordering::Relaxed)));
	let mut percorsi = Vec::new();
	for (i, img) in images.iter().enumerate() {
		match img.scrivi_su_disco(&cartella, i) {
			Ok(p) => percorsi.push(p.to_string_lossy().into_owned()),
			Err(e) => eprintln!("[allegati] non ho potuto scrivere l'immagine {i}: {e}"),
		}
	}
	(percorsi, Some(cartella))
}

/// Serializza e scrive un turno utente sullo stdin del processo (una riga NDJSON).
/// Generica su `AsyncWrite` per essere testabile senza un processo vero.
async fn write_turn<W: AsyncWrite + Unpin>(stdin: &mut W, turn: &UserTurn) -> std::io::Result<()> {
	let mut content: Vec<serde_json::Value> = Vec::new();
	if !turn.text.is_empty() {
		content.push(serde_json::json!({ "type": "text", "text": turn.text }));
	}
	for img in &turn.images {
		content.push(img.anthropic_block());
	}
	// PDF → blocchi documento (Claude via stream-json li supporta come l'API Messages · #58).
	for doc in &turn.documents {
		content.push(doc.anthropic_doc_block());
	}
	if content.is_empty() {
		content.push(serde_json::json!({ "type": "text", "text": "" }));
	}
	let mut v = serde_json::json!({
		"type": "user",
		"message": { "role": "user", "content": content }
	});
	crate::claude_coda::con_uuid(&mut v, turn.uuid.as_deref());
	write_line(stdin, &serde_json::to_string(&v).unwrap_or_default()).await
}

/// `--dangerously-skip-permissions` è rifiutato dalla CLI se il processo gira come root/sudo.
/// Lo intercettiamo PRIMA dello spawn per dare un messaggio chiaro invece di un errore criptico.
fn running_as_root() -> bool {
	#[cfg(unix)]
	{
		// SAFETY: geteuid() non ha argomenti né side effect; è sempre safe.
		unsafe { libc::geteuid() == 0 }
	}
	#[cfg(not(unix))]
	{
		false
	}
}

/// Cuore I/O: spawn del processo, writer task (stdin), task stderr/stdout, registrazione
/// nella mappa sessioni. Indipendente da Tauri → testabile con un finto eseguibile.
/// Richiede un runtime tokio attivo (i comandi Tauri lo garantiscono; i test usano `#[tokio::test]`).
#[allow(clippy::too_many_arguments)]
fn start_agent_process(
	program: &str,
	args: &[String],
	envs: &[(String, String)],
	session_id: &str,
	first_prompt: String,
	first_images: Vec<ImageAttachment>,
	first_documents: Vec<DocumentAttachment>,
	cwd: Option<&str>,
	turn_style: TurnStyle,
	sessions: SessionMap,
	on_line: impl Fn(AgentLine) + Send + Sync + 'static,
) -> Result<(), String> {
	// Capo di un gruppo di processi suo: lo `stop` deve abbattere anche ciò che la CLI ha lanciato
	// (comandi dell'agente, server MCP, il processo vero dietro lo shim npm su Windows), #308 P-01.
	let mut command = crate::processi::comando_tokio_albero(program);
	command
		.args(args)
		.envs(envs.iter().map(|(k, v)| (k.as_str(), v.as_str())))
		.stdin(Stdio::piped())
		.stdout(Stdio::piped())
		.stderr(Stdio::piped())
		.kill_on_drop(true);
	// Cartella di progetto della chat: la CLI crea/legge i file lì (assente = cwd del
	// processo app, comportamento storico). Retrocompatibile.
	if let Some(dir) = cwd {
		command.current_dir(dir);
	}
	let mut child = command
		.spawn()
		.map_err(|e| parola!("rust_agent_non_parte", program = program, e = e))?;

	let stdout = child.stdout.take().ok_or("nessuno stdout dal processo")?;
	let stderr = child.stderr.take().ok_or("nessuno stderr dal processo")?;
	let stdin = child.stdin.take().ok_or("nessuno stdin dal processo")?;

	let on_line = Arc::new(on_line);
	let generation = NEXT_GENERATION.fetch_add(1, Ordering::Relaxed);

	// Writer task: possiede lo stdin e scrive i messaggi dal canale — turni utente
	// (testo + immagini) o control-line (interrupt) — preservandone l'ordine.
	// Stili a un turno (antigravity, codex, opencode): dopo il PRIMO turno il task esce → lo stdin si
	// chiude (EOF) e la CLI parte a elaborare; ogni altro send fallirà pulito.
	let (turns, mut rx) = mpsc::unbounded_channel::<WriterMsg>();
	tokio::spawn(async move {
		let mut stdin = stdin;
		while let Some(msg) = rx.recv().await {
			let res = match msg {
				WriterMsg::Turn(turn) => match turn_style {
					TurnStyle::ClaudeStreamJson => write_turn(&mut stdin, &turn).await,
					TurnStyle::EventJsonOnce => write_event_turn(&mut stdin, &turn).await,
					TurnStyle::PlainTextOnce => write_plain(&mut stdin, &turn).await,
					TurnStyle::ArgvOnce => Ok(()), // il prompt è già negli args
				},
				WriterMsg::Control(line) => write_line(&mut stdin, &line).await,
			};
			if res.is_err() || turn_style != TurnStyle::ClaudeStreamJson {
				break; // one-shot: chiudi lo stdin (EOF) dopo il primo turno
			}
		}
	});

	// Primo turno.
	turns
		.send(WriterMsg::Turn(UserTurn {
			text: first_prompt,
			images: first_images,
			documents: first_documents,
			uuid: None,
		}))
		.map_err(|_| parola!("rust_agent_primo_messaggio"))?;

	// Se una sessione con lo STESSO id era ancora viva (cambio chat rapido + `--resume`),
	// fermala ESPLICITAMENTE prima di sostituirla: evita due `claude --resume <id>` concorrenti
	// sullo stesso file di sessione (race di #99), senza dipendere dal timing del Drop.
	let vecchia = sessions.lock().unwrap().insert(
		session_id.to_string(),
		AgentProc { child, turns, generation, style: turn_style },
	);
	if let Some(old) = vecchia {
		crate::processi::abbatti_albero(old.child);
	}

	// Task stderr (concorrente: evita il deadlock da pipe piena).
	let ev_err = on_line.clone();
	tokio::spawn(async move {
		let mut lines = BufReader::new(stderr).lines();
		while let Ok(Some(line)) = lines.next_line().await {
			ev_err(AgentLine::Stderr { line });
		}
	});

	// Task stdout → righe NDJSON al frontend; all'EOF rimuove la sessione e segnala l'uscita.
	let ev_out = on_line;
	let sid = session_id.to_string();
	tokio::spawn(async move {
		let mut lines = BufReader::new(stdout).lines();
		// Esce su EOF (`Ok(None)`) e su errore di lettura (`Err`): entrambi vogliono dire «finita».
		while let Ok(Some(line)) = lines.next_line().await {
			ev_out(AgentLine::Stdout { line });
		}
		// Il processo è uscito: rimuovi dallo stato SOLO se la sessione è ancora della
		// PROPRIA generazione — un processo più nuovo può nel frattempo possedere lo
		// stesso session_id (stop+resume rapido) e non va buttato via.
		let removed = {
			let mut map = sessions.lock().unwrap();
			match map.get(&sid) {
				Some(p) if p.generation == generation => map.remove(&sid),
				_ => None,
			}
		};
		let code = match removed {
			Some(mut proc) => proc.child.wait().await.ok().and_then(|s| s.code()),
			None => None,
		};
		ev_out(AgentLine::Exit { code, thread: None, chat: false });
	});

	Ok(())
}

/// Invia un turno alla sessione attiva (via writer task). Il comando usa `send_to_con_id`; questa forma corta serve alle prove.
#[cfg(test)]
fn send_to(
	sessions: &SessionMap,
	session_id: &str,
	text: String,
	images: Vec<ImageAttachment>,
	documents: Vec<DocumentAttachment>,
) -> Result<(), String> {
	send_to_con_id(sessions, session_id, text, images, documents, None)
}

/// Come `send_to`, con l'id di un messaggio scritto mentre l'AI lavora (#396): senza, Claude Code non dice che ne fa.
fn send_to_con_id(
	sessions: &SessionMap,
	session_id: &str,
	text: String,
	images: Vec<ImageAttachment>,
	documents: Vec<DocumentAttachment>,
	uuid: Option<String>,
) -> Result<(), String> {
	let map = sessions.lock().unwrap();
	let proc = map
		.get(session_id)
		.ok_or_else(|| parola!("rust_agent_nessuna_sessione", session_id = session_id))?;
	// Un id su un processo che non è lo stdin vivo di Claude non ha dove andare: la chat non lo manda (`midTurn` `after-turn`)
	if uuid.is_some() && proc.style != TurnStyle::ClaudeStreamJson {
		return Err(parola!("rust_agent_non_accetta_input"));
	}
	proc.turns
		.send(WriterMsg::Turn(UserTurn { text, images, documents, uuid }))
		.map_err(|_| parola!("rust_agent_non_accetta_input"))
}

/// Ferma (kill) la sessione, se esiste; idempotente. È il TEARDOWN (cambio chat/chiusura):
/// uccide il processo e rimuove la sessione. Per fermare solo il turno vedi `interrupt_in`.
fn stop_in(sessions: &SessionMap, session_id: &str) {
	let proc = sessions.lock().unwrap().remove(session_id);
	if let Some(proc) = proc {
		// Con tutto l'albero, senza bloccare (vedi `processi::abbatti_albero`); il reaping lo fa
		// `kill_on_drop` di tokio.
		crate::processi::abbatti_albero(proc.child);
	}
}

/// Interrompe il TURNO in corso senza uccidere il processo: scrive una control-line
/// `{"type":"control_request","request":{"subtype":"interrupt"}}` sullo stdin e LASCIA la
/// sessione nella mappa, così l'utente può continuare la stessa conversazione (equivalente
/// di Esc/Ctrl+C in Claude Code, verificato dal vivo su claude 2.1.201). No-op se la sessione
/// non c'è più (il turno può essere appena terminato). Il protocollo control_request è
/// non-documentato/versionato: pin di versione e ri-verifica ad ogni upgrade della CLI.
#[cfg(test)]
fn interrupt_in(sessions: &SessionMap, session_id: &str) -> Result<(), String> {
	interrupt_in_con(sessions, session_id, false, None)
}

/// Come `interrupt_in`; con `drop_queued` ferma anche la fila dei messaggi che Claude Code tiene (#396, `claude_coda.rs`): nessuno parte da solo. Con `send_now` la CLI comincia lei
/// quel messaggio della sua fila appena il turno è fermato.
fn interrupt_in_con(
	sessions: &SessionMap,
	session_id: &str,
	drop_queued: bool,
	send_now: Option<&str>,
) -> Result<(), String> {
	let map = sessions.lock().unwrap();
	let Some(proc) = map.get(session_id) else {
		return Ok(());
	};
	// Un processo a un turno solo (Codex con `exec`, #421) non ha più uno stdin aperto: fermarlo è spegnerlo, come prima.
	if proc.style != TurnStyle::ClaudeStreamJson {
		drop(map);
		stop_in(sessions, session_id);
		return Ok(());
	}
	let rid = NEXT_CONTROL_ID.fetch_add(1, Ordering::Relaxed);
	let line = crate::claude_coda::riga_interrupt(&format!("req-interrupt-{rid}"), drop_queued, send_now);
	proc.turns
		.send(WriterMsg::Control(line))
		.map_err(|_| parola!("rust_agent_non_accetta_input"))
}

/// Toglie dalla fila di Claude Code un messaggio che non ha ancora letto (#396, `cancel_async_message`). `false` = il processo non c'è più.
/// La CLI risponde con `command_lifecycle` `cancelled` se l'ha tolto, `started` se l'aveva già preso: lo dice il flusso, non questa risposta.
fn cancel_message_in(sessions: &SessionMap, session_id: &str, message_id: &str) -> Result<bool, String> {
	let map = sessions.lock().unwrap();
	let Some(proc) = map.get(session_id) else {
		return Ok(false);
	};
	if proc.style != TurnStyle::ClaudeStreamJson {
		return Ok(false);
	}
	let rid = NEXT_CONTROL_ID.fetch_add(1, Ordering::Relaxed);
	let line = crate::claude_coda::riga_ritira(&format!("req-ritira-{rid}"), message_id);
	proc.turns
		.send(WriterMsg::Control(line))
		.map_err(|_| parola!("rust_agent_non_accetta_input"))?;
	Ok(true)
}

/// Cambia il modello della sessione VIVA restando nella stessa conversazione (#350): scrive
/// `{"type":"control_request","request":{"subtype":"set_model","model":…}}` sullo stdin, nella stessa
/// coda dei turni, quindi vale dal turno che segue. `default` (Automatico) = la richiesta SENZA
/// modello, che torna al predefinito dell'account. Verificato dal vivo su claude 2.1.318 (04/11/2026):
/// `sonnet` → `{"subtype":"success","response":{"model":"claude-sonnet-5-5"}}`; senza modello →
/// il predefinito; un nome che non c'è → `{"subtype":"error","error":"Model 'x' not found"}` (lo
/// trasforma in parole il parser, dal prefisso `req-model-` del `request_id`).
///
/// Ritorna `false` se il processo non c'è più: chi chiama allora riparte con `--resume` e
/// `--model`, che fa la stessa cosa a processo nuovo.
fn set_model_in(sessions: &SessionMap, session_id: &str, model: &str) -> Result<bool, String> {
	let map = sessions.lock().unwrap();
	let Some(proc) = map.get(session_id) else {
		return Ok(false);
	};
	let rid = NEXT_CONTROL_ID.fetch_add(1, Ordering::Relaxed);
	let mut request = serde_json::json!({ "subtype": "set_model" });
	if !model.is_empty() && model != "default" {
		request["model"] = serde_json::Value::String(model.to_string());
	}
	let line = serde_json::json!({
		"type": "control_request",
		"request_id": format!("req-model-{rid}"),
		"request": request
	})
	.to_string();
	proc.turns
		.send(WriterMsg::Control(line))
		.map_err(|_| parola!("rust_agent_non_accetta_input"))?;
	Ok(true)
}

/// Cambia il livello di ragionamento della sessione VIVA restando nella stessa conversazione (#417): la richiesta
/// `apply_flag_settings` con `effortLevel`, nella stessa coda dei turni, quindi vale dal turno che segue. Automatico =
/// `effortLevel: null`, che torna al livello di serie. Verificato su claude 2.1.348 (16/12/2026) con `get_settings`, senza
/// messaggi al modello: `--effort low`, poi `high` → `"effort":"high"`; poi `null` → `"effort":"medium"`, come senza flag.
///
/// Ritorna `false` se il processo non c'è più: chi chiama allora riparte con `--resume` e `--effort`.
fn set_effort_in(sessions: &SessionMap, session_id: &str, effort: &str) -> Result<bool, String> {
	let livello = if effort.is_empty() || effort == "default" {
		serde_json::Value::Null
	} else if crate::claude::livello_valido(effort) {
		serde_json::Value::String(effort.to_string())
	} else {
		return Err(format!("livello di ragionamento non valido: {effort}"));
	};
	let map = sessions.lock().unwrap();
	let Some(proc) = map.get(session_id) else {
		return Ok(false);
	};
	let rid = NEXT_CONTROL_ID.fetch_add(1, Ordering::Relaxed);
	let line = serde_json::json!({
		"type": "control_request",
		"request_id": format!("req-effort-{rid}"),
		"request": { "subtype": "apply_flag_settings", "settings": { "effortLevel": livello } }
	})
	.to_string();
	proc.turns
		.send(WriterMsg::Control(line))
		.map_err(|_| parola!("rust_agent_non_accetta_input"))?;
	Ok(true)
}

/// Quanto il processo di prima della stessa sessione ha per uscire da sé, nelle CLI a un turno per processo.
const ATTESA_DEL_PROCESSO_DI_PRIMA: std::time::Duration = std::time::Duration::from_secs(10);
/// Quanto si aspetta, dopo averlo abbattuto, che il processo di prima sia uscito davvero.
const ATTESA_DOPO_L_ARRESTO: std::time::Duration = std::time::Duration::from_secs(3);

/// Il turno nuovo riprende una sessione il cui processo c'è ancora: prima che parta il nuovo, il vecchio se ne va.
///
/// Nelle CLI a un turno per processo (Codex, Antigravity, opencode) il turno di prima è già finito: il processo sta
/// solo chiudendo (Codex, dopo `turn.completed`, chiude anche gli aiutanti che ha avviato) e gli si lasciano
/// `ATTESA_DEL_PROCESSO_DI_PRIMA` per uscire da sé. Poi, o subito per Claude (un processo vivo che si sostituisce), lo si
/// abbatte e si aspetta che sia uscito. Prima il nuovo partiva e il vecchio si abbatteva dopo: Codex rifiutava la
/// sessione («thread … already has an active writer») e il turno moriva in un secondo (#3, 15/12/2026).
async fn lascia_andare_il_processo_di_prima(sessions: &SessionMap, session_id: &str, turn_style: TurnStyle) {
	let vecchio = sessions.lock().unwrap().remove(session_id);
	let Some(mut vecchio) = vecchio else { return };
	if turn_style != TurnStyle::ClaudeStreamJson
		&& tokio::time::timeout(ATTESA_DEL_PROCESSO_DI_PRIMA, vecchio.child.wait()).await.is_ok()
	{
		return;
	}
	crate::processi::abbatti_albero_e_attendi(vecchio.child, ATTESA_DOPO_L_ARRESTO).await;
}

#[tauri::command]
pub async fn agent_start(
	webview: tauri::Webview,
	session_id: String,
	prompt: String,
	images: Vec<ImageAttachment>,
	documents: Vec<DocumentAttachment>,
	resume: bool,
	system_prompt: Option<String>,
	model: Option<String>,
	effort: Option<String>,
	effort_di_serie: Option<String>,
	cwd: Option<String>,
	cli: String,
	profile: Option<String>,
	coautore: Option<bool>,
	on_event: Channel<AgentLine>,
	state: State<'_, AgentState>,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	// La ricetta della CLI (#296 F1): il registro è l'allowlist, una chiave sconosciuta è un errore.
	let ricetta = crate::recipe::get(&cli)?;
	// Il rifiuto di --dangerously-skip-permissions come root è un vincolo della CLI (claude): lo dice la ricetta.
	if ricetta.refuses_root() && running_as_root() {
		return Err("Reasonance non può eseguire in modalità autonoma come root/sudo \
			(vincolo di sicurezza della CLI). Avvia l'app come utente normale."
			.into());
	}
	// Troppo vecchia per la ricetta (#378): non parte, e si dice perché. L'interfaccia non la lascia scegliere; qui si
	// ricontrolla, così non dipende solo da lei.
	let versione = crate::claude::versione_per_il_lancio(&cli).await;
	crate::versione::controlla(ricetta, versione.as_deref())?;

	// Gli argomenti dal modello di lancio della ricetta. Il messaggio sta negli argomenti solo per chi lo vuole lì
	// (opencode, `{prompt}` in coda): gli altri lo leggono dallo stdin.
	// Il livello di ragionamento (#417) va su argv: solo una parola semplice, mai un flag (`claude::livello_valido`).
	let effort = effort.filter(|e| !e.is_empty() && e != "default");
	if let Some(e) = effort.as_deref().filter(|e| !crate::claude::livello_valido(e)) {
		return Err(format!("livello di ragionamento non valido: {e}"));
	}
	let mut args = crate::recipe::build_launch_args(
		ricetta,
		resume,
		&crate::recipe::LaunchValues {
			session_id: &session_id,
			model: model.as_deref(),
			effort: effort.as_deref(),
			prompt: Some(&prompt),
		},
	);

	// #249 fetta 3b — porta il nostro server MCP (browser tool) alla CLI, al lancio. Nessun file
	// della config utente toccato: tutto per argomento o env, per-invocazione. Best-effort: se il
	// server non è su, la CLI parte senza i browser tool invece di fallire.
	let mut envs: Vec<(String, String)> = Vec::new();
	// La chiave che Reasonance tiene per questa CLI (#200, modo d'accesso «chiave» via variabile): la variabile, le
	// scelte del fornitore e gli argomenti che la ricetta vuole con lei (qwen: `--auth-type openai`).
	let (chiave_env, chiave_args) = crate::login::ambiente_della_chiave(ricetta);
	envs.extend(chiave_env);
	aggiungi_argomenti(&mut args, ricetta, chiave_args);
	// L'account della chat (#373): la cartella di configurazione della CLI, dove ha il suo accesso e le sue conversazioni.
	// Una chat senza account usa quello di sempre; un account che non c'è più è un errore, mai un ripiego su un altro
	// (l'abbonamento che risponde è quello scelto, o non risponde nessuno).
	{
		use tauri::Manager;
		envs.extend(crate::profili::ambiente_per(webview.app_handle(), &cli, profile.as_deref()).await?);
		// Reasonance coautore dei commit che l'AI fa (10/12/2026): acceso se l'interfaccia non dice niente.
		envs.extend(crate::coautore::per_il_lancio(webview.app_handle(), coautore.unwrap_or(true)));
	}
	// La config inline di opencode: ci viaggiano gli strumenti e le istruzioni, in UNA variabile.
	let mut opencode_cfg = serde_json::Map::new();
	// Una chat con la sua cartella ha un indirizzo suo: lì c'è anche lo strumento delle chiavi (#398), che sa dove sta il `.env`.
	// Solo per le CLI che aspettano la persona quanto serve (provato con 400 s: Claude Code, Codex, opencode); per le altre l'indirizzo è quello di sempre, senza lo strumento.
	let con_chiavi = cwd.is_some() && crate::chiavi::cli_che_aspettano(&cli);
	let mcp_url = crate::mcp_server::url().map(|base| match cwd.as_deref() {
		Some(dir) if con_chiavi => crate::chiavi::url_della_chat(&base, &session_id, dir),
		_ => base,
	});
	let mut extra: Vec<String> = Vec::new();
	// Che cosa va nella cartella-plugin di Antigravity (#261 le regole, #262 il server): si scrive UNA volta, dopo.
	let mut plugin_mcp: Option<String> = None;
	let mut plugin_regole: Option<String> = None;
	// Gli strumenti dell'anteprima arrivano davvero a questa CLI? Il testo per il modello lo deve sapere.
	let mut strumenti = false;
	if let Some(mcp) = mcp_url.as_deref() {
		use crate::recipe::McpInject as M;
		strumenti = true;
		match ricetta.mcp_inject {
			// claude e Qoder: `--mcp-config` + `--strict-mcp-config` (identici, verificato --help).
			M::ArgvMcpConfig => {
				extra.extend(crate::mcp_inject::claude_mcp_args(mcp));
				envs.extend(crate::mcp_inject::claude_mcp_env());
			}
			M::ArgvDotNotation => extra.extend(crate::mcp_inject::codex_mcp_args(mcp)),
			M::EnvOpencode => {
				opencode_cfg.insert("mcp".into(), crate::mcp_inject::opencode_mcp(mcp));
			}
			// Qwen (#262): lo schema suo, e la scoperta degli strumenti che aspetta prima della prima richiesta.
			M::ArgvQwenMcpConfig => {
				extra.extend(crate::mcp_inject::qwen_mcp_args(mcp));
				envs.push(crate::mcp_inject::qwen_mcp_env());
			}
			// Antigravity (#262): nella cartella-plugin, che c'è solo se c'è un progetto.
			M::ProjectAgentsPlugin => {
				plugin_mcp = Some(crate::mcp_inject::antigravity_mcp_config(mcp));
				strumenti = cwd.is_some();
			}
			M::None => strumenti = false,
		}
	}

	// #261 — le istruzioni di Reasonance: dove lavora il modello e che cosa può usare. Il testo lo scrive
	// `istruzioni.rs`; la ricetta dice da quale porta entra. Gli strumenti dell'anteprima li nomina solo se questa CLI li
	// riceve davvero. Un testo in più dall'interfaccia (`system_prompt`, oggi nessuno lo manda) si accoda.
	let mut istruzioni = crate::istruzioni::per_il_modello(&crate::istruzioni::Contesto {
		cartella: cwd.as_deref(),
		anteprima: strumenti,
		chiavi: strumenti && con_chiavi,
	});
	if let Some(in_piu) = system_prompt.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
		istruzioni.push_str("\n\n");
		istruzioni.push_str(in_piu);
	}
	{
		use crate::recipe::SystemInstructions as S;
		match ricetta.system_instructions {
			S::ArgvAppendSystemPrompt => extra.extend(crate::istruzioni::args_append_system_prompt(&istruzioni)),
			S::ArgvDeveloperInstructions => extra.extend(crate::istruzioni::args_developer_instructions(&istruzioni)),
			S::EnvOpencodeInstructions => {
				use tauri::Manager;
				let file = webview
					.app_handle()
					.path()
					.app_cache_dir()
					.map_err(|e| e.to_string())
					.and_then(|d| {
						crate::istruzioni::file_per_opencode(&d.join("istruzioni"), &istruzioni).map_err(|e| e.to_string())
					});
				match file {
					Ok(f) => {
						opencode_cfg.insert("instructions".into(), serde_json::json!([f.to_string_lossy()]));
					}
					Err(e) => eprintln!("[istruzioni] opencode parte senza le istruzioni di Reasonance: {e}"),
				}
			}
			S::ProjectAgentsPlugin => plugin_regole = Some(istruzioni.clone()),
			S::None => {}
		}
	}
	// La cartella-plugin di Antigravity vive quanto il processo: la tiene la chiusura che riceve le righe, e se ne va
	// all'uscita (o subito, se il lancio fallisce). Senza cartella di progetto non c'è dove agy la cerchi.
	let mut plugin: Option<crate::istruzioni::PluginAntigravity> = None;
	if let (Some(dir), true) = (cwd.as_deref(), plugin_regole.is_some() || plugin_mcp.is_some()) {
		match crate::istruzioni::PluginAntigravity::scrivi(
			std::path::Path::new(dir),
			plugin_regole.as_deref(),
			plugin_mcp.as_deref(),
		) {
			Ok(p) => plugin = Some(p),
			Err(e) => eprintln!("[istruzioni] Antigravity parte senza la cartella-plugin di Reasonance: {e}"),
		}
	}
	// #421 — Codex col processo della chat (`codex app-server`), se la ricetta lo dichiara: le istruzioni e il server MCP
	// vanno nel thread, le immagini nel messaggio come file, il resto (account, chiave, coautore) nell'ambiente. Se non si può,
	// si ripiega su `launch` qui sotto, come prima, e la pagina lo scrive nel registro.
	if let Some(server) = ricetta
		.session_server
		.as_ref()
		.filter(|s| s.protocol == crate::recipe::SessionServerProtocol::CodexAppServer)
	{
		let programma = crate::claude::resolve_program(&ricetta.binary).await;
		let mut testo = prompt.clone();
		let (immagini, allegati) = allega_per_il_messaggio(cwd.as_deref(), &images, &mut testo);
		let canale = on_event.clone();
		let ascolto: crate::codex_app_server::Ascolto = Arc::new(move |l| {
			let _ = canale.send(l);
		});
		let richiesta = crate::codex_app_server::Richiesta {
			chiave: session_id.clone(),
			riprendi: resume,
			programma: programma.clone(),
			args: server.args.clone(),
			min_version: server.min_version.clone(),
			autonomia: server.autonomy.clone(),
			versione: versione.clone(),
			envs: envs.clone(),
			cwd: cwd.clone(),
			istruzioni: istruzioni.clone(),
			mcp_url: if strumenti { mcp_url.clone() } else { None },
			testo,
			immagini,
			allegati,
			model: model.clone(),
			effort: effort.clone(),
			effort_di_serie: effort_di_serie.clone().filter(|e| crate::claude::livello_valido(e)),
		};
		// l'attore della chat (`codex_app_server.rs`): torna quando il turno è partito, o non partirà (e allora la pagina ha già
		// le sue righe e la sua uscita); un errore è il ripiego su `exec`
		match state.1.invia(richiesta, ascolto.clone()).await {
			Ok(()) => return Ok(()),
			Err(crate::codex_app_server::Ripiego(motivo)) => {
				eprintln!("[codex] ripiego su exec: {motivo}");
				ascolto(AgentLine::Ripiego { motivo });
			}
		}
	}
	aggiungi_argomenti(&mut args, ricetta, extra);
	envs.extend(crate::mcp_inject::opencode_config_env(opencode_cfg));

	// #209 — LE IMMAGINI, a ciascuno come le vuole.
	//
	// Claude e Qwen le ricevono nel MESSAGGIO (blocco base64, `write_turn`): non toccano il disco, e
	// per loro non c'è niente da fare qui.
	//
	// Codex e Antigravity invece le vogliono come FILE — e finora `write_plain` le BUTTAVA VIA IN SILENZIO,
	// col commento «tanto la UI le disabilita a monte». Non era vero: l'annotazione della pagina le
	// allega comunque (scavalca il divieto), e l'agente non le vedeva mai. L'utente credeva di
	// mostrargli uno screenshot, e gli mandava solo testo.
	//
	// Come le vogliono:
	//   codex       → `-i <FILE>` (verificato dal vivo: immagine con dentro una parola → la ripete);
	//   antigravity → `@<percorso>` dentro il testo: il suo flusso in ingresso porta SOLO testo (un'immagine chiude la
	//                 sessione con un errore, documenti ufficiali). La forma è quella verificata su Gemini CLI, che
	//                 leggeva solo dentro la cartella di lavoro; su agy va verificata con l'account vero (#359: il
	//                 finto server non vede le immagini).
	let mut prompt = prompt;
	allega_le_immagini(ricetta.media.images, cwd.as_deref(), &images, &mut args, &mut prompt);

	// Path completo del binario: decisivo su Windows, dove lo shim npm è `<cli>.cmd` e il nome
	// nudo non verrebbe trovato (niente PATHEXT). Su Unix = risoluzione via PATH. La CLI parte
	// così DENTRO la cwd del progetto (sandbox), trovata allo stesso modo della detection.
	let program = crate::claude::resolve_program(&ricetta.binary).await;
	let turn_style = TurnStyle::from(ricetta.turn_delivery);
	lascia_andare_il_processo_di_prima(&state.0, &session_id, turn_style).await;
	start_agent_process(
		&program,
		&args,
		&envs,
		&session_id,
		prompt,
		images,
		documents,
		cwd.as_deref(),
		turn_style,
		state.0.clone(),
		{
			let plugin = Mutex::new(plugin);
			move |line| {
				if matches!(line, AgentLine::Exit { .. }) {
					// il turno è finito: la cartella-plugin di Antigravity non serve più (#261)
					drop(plugin.lock().unwrap().take());
				}
				let _ = on_event.send(line);
			}
		},
	)
}

/// Aggiunge degli argomenti a quelli di lancio. Dove il messaggio è l'ultimo argomento (opencode, `argv-once`) vanno
/// prima di lui, altrove in coda.
fn aggiungi_argomenti(args: &mut Vec<String>, ricetta: &crate::recipe::Recipe, extra: Vec<String>) {
	if ricetta.turn_delivery == crate::recipe::TurnDelivery::ArgvOnce && !args.is_empty() {
		let fine = args.len() - 1;
		args.splice(fine..fine, extra);
	} else {
		args.extend(extra);
	}
}

/// Un messaggio per la sessione viva. `message_id` (#396): il messaggio è stato scritto mentre l'AI lavora, e Claude Code lo nomina con quell'id
/// negli eventi della sua fila; senza, il messaggio apre un turno come sempre.
#[tauri::command]
pub fn agent_send(
	webview: tauri::Webview,
	session_id: String,
	text: String,
	images: Vec<ImageAttachment>,
	documents: Vec<DocumentAttachment>,
	message_id: Option<String>,
	state: State<'_, AgentState>,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	send_to_con_id(&state.0, &session_id, text, images, documents, message_id)
}

/// Un messaggio scritto mentre Codex lavora (#396): entra subito nel turno in corso (`turn/steer`, `codex_app_server.rs`). `false` = non c'era un
/// turno a cui darlo (appena finito, o la chat non ha il processo che resta): la pagina lo manda come messaggio nuovo e le immagini scritte
/// qui si tolgono. Le immagini si scrivono come per ogni messaggio a Codex: nella cartella del progetto, e dentro il messaggio come file.
#[tauri::command]
pub async fn agent_steer(
	webview: tauri::Webview,
	session_id: String,
	text: String,
	images: Vec<ImageAttachment>,
	cwd: Option<String>,
	state: State<'_, AgentState>,
) -> Result<bool, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let mut testo = text;
	let (immagini, allegati) = allega_per_il_messaggio(cwd.as_deref(), &images, &mut testo);
	let cartella = allegati.clone();
	let esito = state
		.1
		.steer(&session_id, crate::codex_app_server::Steer { testo, immagini, allegati })
		.await;
	// Le immagini di uno steer si tolgono a turno finito (`chiudi_il_turno`), come quelle del turno: un messaggio che l'app-server può ancora applicare le deve ritrovare. Si tolgono
	// subito solo se l'app-server non l'ha nemmeno visto (il turno non c'era più) e quindi nessuno le terrà
	if matches!(esito, Ok(crate::codex_app_server::EsitoSteer::NessunTurno))
		&& let Some(c) = cartella
	{
		let _ = std::fs::remove_dir_all(c);
	}
	esito.map(|e| e == crate::codex_app_server::EsitoSteer::Preso)
}

/// Toglie dalla fila di Claude Code un messaggio non ancora letto (#396). `false` = non c'è un processo a cui chiederlo.
#[tauri::command]
pub fn agent_cancel_message(
	webview: tauri::Webview,
	session_id: String,
	message_id: String,
	state: State<'_, AgentState>,
) -> Result<bool, String> {
	crate::webview_guard::ensure_main(&webview)?;
	cancel_message_in(&state.0, &session_id, &message_id)
}

#[tauri::command]
pub fn agent_stop(
	webview: tauri::Webview,
	session_id: String,
	state: State<'_, AgentState>,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	// una chiave chiesta e non data (#398) si chiude senza niente salvato
	crate::chiavi::chiudi_della_chat(&session_id);
	stop_in(&state.0, &session_id);
	// il processo di Codex della chat (#421): lasciare la chat lo spegne
	state.1.chiudi(&session_id);
	Ok(())
}

/// Interrompe il turno in corso (Ctrl+C/Esc) MANTENENDO viva la sessione: dopo,
/// `agent_send` può proseguire la stessa conversazione.
#[tauri::command]
pub fn agent_interrupt(
	webview: tauri::Webview,
	session_id: String,
	drop_queued: Option<bool>,
	send_now: Option<String>,
	state: State<'_, AgentState>,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	// «Ferma» con una chiave chiesta (#398): la carta si chiude e niente si salva
	crate::chiavi::chiudi_della_chat(&session_id);
	// Codex col processo della chat (#421): «Ferma» va all'attore della chat (il turno di adesso, o quello che sta partendo)
	if state.1.ferma(&session_id) {
		return Ok(());
	}
	// `drop_queued` (#396): «Ferma» ferma anche i messaggi che Claude Code tiene in fila; la chat li rimette nel campo
	interrupt_in_con(&state.0, &session_id, drop_queued.unwrap_or(false), send_now.as_deref())
}

/// Cambia il modello della sessione viva dal turno che segue (#350), per le CLI che parlano il
/// protocollo di controllo di claude. `false` = il processo non c'è: si riparte con `--resume`.
#[tauri::command]
pub fn agent_set_model(
	webview: tauri::Webview,
	session_id: String,
	model: String,
	state: State<'_, AgentState>,
) -> Result<bool, String> {
	crate::webview_guard::ensure_main(&webview)?;
	set_model_in(&state.0, &session_id, &model)
}

/// Il livello di ragionamento del processo vivo (#417), dal turno che segue; `false` = il processo non c'è più.
#[tauri::command]
pub fn agent_set_effort(
	webview: tauri::Webview,
	session_id: String,
	effort: String,
	state: State<'_, AgentState>,
) -> Result<bool, String> {
	crate::webview_guard::ensure_main(&webview)?;
	set_effort_in(&state.0, &session_id, &effort)
}

#[cfg(test)]
mod tests {
	use super::*;
	use std::time::Duration;
	use tokio::io::AsyncReadExt;

	// ── #296 F1: gli ORACOLI ─────────────────────────────────────────────────────────────────────────────────────
	// I sei costruttori di argomenti com'erano prima delle ricette, intatti. Il codice di produzione ora costruisce gli
	// argomenti dalla ricetta di ogni CLI (`recipe::build_launch_args`); questi restano qui a provare, con la matrice
	// sotto, che il risultato è lo stesso byte per byte. Chi cambia una ricetta senza volerlo lo scopre qui.

/// Costruisce gli argomenti per uno spawn pulito e deterministico (FASE 1b Parte B, agentico).
	/// L'abbonamento OAuth è preservato dall'ASSENZA di `--bare` (e nessuna API key nell'ambiente):
	/// verificato dal vivo su claude 2.1.198. NB: NON usiamo più `--safe-mode` (spegneva CLAUDE.md/MCP
	/// del progetto) né `--disable-slash-commands` (bloccava le skill).
	fn build_claude_args(
		session_id: &str,
		resume: bool,
		model: &Option<String>,
	) -> Vec<String> {
		let mut a: Vec<String> = vec![
			"-p".into(),
			"--input-format".into(),
			"stream-json".into(),
			"--output-format".into(),
			"stream-json".into(),
			"--verbose".into(),
			"--include-partial-messages".into(),
			"--strict-mcp-config".into(),
			// Tutti i tool integrati (Bash/Write/Edit inclusi). `--tools` decide solo se il tool ESISTE,
			// non i permessi: quelli li apre il flag sotto.
			"--tools".into(),
			"default".into(),
			// #356: lo strumento delle domande con le scelte non c'è. Se una versione lo offre anche senza finestra, il
			// modello lo chiamerebbe, non avrebbe risposta e andrebbe avanti da solo: la decisione che la persona non vuole
			// (03/11/2026). Senza lo strumento la domanda arriva a parole e il turno finisce lì. Toglie solo quello strumento:
			// i permessi non cambiano. Va prima di un altro flag: l'opzione prende più valori.
			"--disallowedTools".into(),
			"AskUserQuestion".into(),
			// Modalità autonoma: esegue i tool SENZA chiedere permesso (default di prodotto). Vediamo
			// comunque ogni azione dal flusso (tool_use/tool_result). La CLI RIFIUTA questo flag come
			// root → guardia in agent_start prima dello spawn.
			"--dangerously-skip-permissions".into(),
		];
		// Riprendi una sessione esistente (`--resume <id>`) oppure assegna un nuovo id.
		a.push(if resume { "--resume".into() } else { "--session-id".into() });
		a.push(session_id.to_string());
		// `default` = Automatico: nessun flag, decide la CLI (come per le altre). Prima passava
		// `--model default` così com'era.
		if let Some(m) = model.as_deref().filter(|m| !m.is_empty() && *m != "default") {
			a.push("--model".into());
			a.push(m.to_string());
		}
		a
	}
	
	/// Argomenti per Qoder (`@qoder-ai/qodercli`). I flag sono presi dall'`--help` REALE (v1.0.46,
	/// installata e ispezionata), non dedotti: sono quelli di Claude Code, MENO `--verbose` e
	/// `--include-partial-messages`, che qodercli NON ha (li rifiuterebbe). Modalità autonoma =
	/// `--dangerously-skip-permissions` (stesso identico flag di claude). `--strict-mcp-config` +
	/// `--tools default` presenti e uguali. ⚠️ Lo schema stream-json in USCITA non è verificato dal vivo
	/// (serve `qodercli login` col PAT): da confermare al collaudo, come si fece per Qwen.
	fn build_qoder_args(
		session_id: &str,
		resume: bool,
		model: &Option<String>,
	) -> Vec<String> {
		let mut a: Vec<String> = vec![
			"-p".into(),
			"--input-format".into(),
			"stream-json".into(),
			"--output-format".into(),
			"stream-json".into(),
			"--strict-mcp-config".into(),
			"--tools".into(),
			"default".into(),
			"--dangerously-skip-permissions".into(),
		];
		a.push(if resume { "--resume".into() } else { "--session-id".into() });
		a.push(session_id.to_string());
		if let Some(m) = model.as_deref().filter(|m| !m.is_empty() && *m != "default") {
			a.push("--model".into());
			a.push(m.to_string());
		}
		a
	}
	
	/// Argomenti per Antigravity CLI (`agy`, #359). Non c'era un costruttore prima delle ricette: questo è scritto a
	/// mano dalla prova dal vivo su agy 1.5.0 (05/11/2026, col finto server Gemini, senza account), e fa da oracolo
	/// come gli altri. `--input-format stream-json` + `--output-format stream-json` = una riga evento sullo stdin, il
	/// flusso in uscita; `--dangerously-skip-permissions` = modalità autonoma di prodotto (`permission_mode:
	/// always-proceed`); l'id lo assegna agy (`init`), la ripresa è `--conversation <id>`; `--model` solo su scelta
	/// esplicita (un nome sconosciuto fa uscire agy con 1, non ripiega). `-p=` (il `-p=''` della shell) attiva il modo
	/// senza schermo col messaggio dallo stdin: in UN argomento funziona in qualunque posizione (verificato), mentre
	/// `-p ''` in due si prenderebbe l'argomento dopo. Lo si tiene in coda.
	fn build_antigravity_args(session_id: &str, resume: bool, model: &Option<String>) -> Vec<String> {
		let mut a: Vec<String> = vec![
			"--input-format".into(),
			"stream-json".into(),
			"--output-format".into(),
			"stream-json".into(),
			"--dangerously-skip-permissions".into(),
		];
		if resume {
			a.push("--conversation".into());
			a.push(session_id.to_string());
		}
		if let Some(m) = model.as_deref().filter(|m| !m.is_empty() && *m != "default") {
			a.push("--model".into());
			a.push(m.to_string());
		}
		a.push("-p=".into());
		a
	}
	
	/// Argomenti per opencode (#209, fetta 4). Verificati DAL VIVO su opencode 1.17.13
	/// (probe col mock chat-completions locale): `run --format json` emette JSONL
	/// step/part con il session id `ses_…` ASSEGNATO da opencode (catturato dal parser TS);
	/// la ripresa è `run -s <ses_id>` (verificata: stessa sessione negli eventi). Il
	/// MESSAGGIO è posizionale: lo appende `agent_start` in coda (TurnStyle::ArgvOnce).
	/// `-m provider/modello` solo su scelta esplicita: senza flag vale il default
	/// configurato dall'utente in opencode (= «Automatico»).
	fn build_opencode_args(session_id: &str, resume: bool, model: &Option<String>) -> Vec<String> {
		// `--thinking` (#377): senza, opencode non mette il ragionamento nel flusso json (provato su 1.17.13).
		// `--auto` = modalità autonoma, come tutte le CLI (08/11/2026; c'è dalla 1.17.12, e opencode rifiuta le opzioni
		// che non conosce: per questo la ricetta vuole almeno la 1.17.12). Chiude la #292.
		let mut a: Vec<String> =
			vec!["run".into(), "--format".into(), "json".into(), "--thinking".into(), "--auto".into()];
		if resume {
			a.push("-s".into());
			a.push(session_id.to_string());
		}
		if let Some(m) = model.as_deref().filter(|m| !m.is_empty() && *m != "default") {
			a.push("-m".into());
			a.push(m.to_string());
		}
		a
	}
	
	/// Argomenti per Qwen Code (#209, fetta 2). TUTTO verificato DAL VIVO su qwen 0.19.9
	/// contro un mock OpenAI-compatibile locale (probe in scratchpad, ripetibile):
	/// `--input-format stream-json` + `-o stream-json` = long-running con turni claude-style
	/// su stdin (schema `{"type":"user","message":…}` accettato, un ciclo init→…→result per
	/// turno); `--yolo` = modalità autonoma (warning su stderr, innocuo); `--session-id <uuid>`
	/// ECOA il nostro id (v4 obbligatoria — crypto.randomUUID lo è) e `-r <uuid>` riprende
	/// quella sessione. Niente trust-gate. Senza login l'errore
	/// arriva come JSON `result` pulito → lo gestisce il parser condiviso.
	/// Argomenti per Codex CLI (#209, fetta 3). Verificati DAL VIVO su codex-cli 0.144.1
	/// (probe col mock Responses locale): `codex exec --json` legge il prompt da STDIN se
	/// non c'è il positional; il `thread_id` lo ASSEGNA codex (`thread.started`, catturato
	/// dal parser TS — qui per una sessione NUOVA l'id nostro NON si passa); la ripresa è il
	/// SOTTO-COMANDO `exec resume <thread_id>` (che NON accetta `-s` → sandbox via
	/// `-c sandbox_mode=…`, uniforme anche per il turno nuovo). `--skip-git-repo-check`
	/// perché le cartelle di progetto possono non essere repo git; `danger-full-access` =
	/// modalità autonoma di prodotto (in `exec` non esistono prompt di approvazione: senza
	/// permessi i comandi FALLIREBBERO invece di chiedere).
	fn build_codex_args(session_id: &str, resume: bool, model: &Option<String>) -> Vec<String> {
		let mut a: Vec<String> = vec!["exec".into()];
		if resume {
			a.push("resume".into());
			a.push(session_id.to_string());
		}
		a.extend([
			"--json".into(),
			"--skip-git-repo-check".into(),
			// Modalità autonoma, come tutte le CLI (il proprietario, 08/11/2026: «tutte le interfacce devono sempre aprirsi
			// in yolo mode … serve per permettere anche di installare dipendenze senza l'intervento dell'utente»). È il
			// `--yolo` di Codex (alias nascosto: si scrive il nome lungo, quello che l'aiuto mostra; verificato su 0.167.0 che
			// `exec` e `exec resume` accettano tutti e due). Supera la #209, che chiudeva Codex in `workspace-write`: lì non
			// poteva scrivere fuori dal progetto, e quindi nemmeno le dipendenze globali e le cache in casa (~/.npm, ~/.cargo).
			"--dangerously-bypass-approvals-and-sandbox".into(),
		]);
		if let Some(m) = model.as_deref().filter(|m| !m.is_empty() && *m != "default") {
			a.push("-m".into());
			a.push(m.to_string());
		}
		a
	}
	
	fn build_qwen_args(session_id: &str, resume: bool, model: &Option<String>) -> Vec<String> {
		let mut a: Vec<String> = vec![
			"--input-format".into(),
			"stream-json".into(),
			"-o".into(),
			"stream-json".into(),
			"--yolo".into(),
		];
		a.push(if resume { "-r".into() } else { "--session-id".into() });
		a.push(session_id.to_string());
		if let Some(m) = model.as_deref().filter(|m| !m.is_empty() && *m != "default") {
			a.push("-m".into());
			a.push(m.to_string());
		}
		a
	}
	

	fn oracolo(cli: &str, sid: &str, resume: bool, m: &Option<String>, prompt: &str) -> Vec<String> {
		match cli {
			"claude" => build_claude_args(sid, resume, m),
			"qoder" => build_qoder_args(sid, resume, m),
			"antigravity" => build_antigravity_args(sid, resume, m),
			"qwen" => build_qwen_args(sid, resume, m),
			"codex" => build_codex_args(sid, resume, m),
			// opencode: dal 22/12/2026 (#421) il messaggio va sullo stdin, non più in coda agli argomenti: come argomento
			// `opencode run` lo chiudeva fra virgolette quando aveva uno spazio (1.17.12 e 1.19.6)
			"opencode" => {
				let _ = prompt;
				build_opencode_args(sid, resume, m)
			}
			_ => unreachable!(),
		}
	}

	/// La matrice: ogni CLI × sessione nuova o ripresa × modello (assente, vuoto, Automatico, scelto). Gli argomenti della
	/// ricetta devono essere IDENTICI a quelli dell'oracolo. Le istruzioni di sistema non passano più dal modello di
	/// lancio (#261): le aggiunge `agent_start` dalla porta della ricetta, e le prova `istruzioni.rs`.
	#[test]
	fn le_ricette_lanciano_byte_per_byte_come_prima() {
		let modelli = [None, Some(String::new()), Some("default".to_string()), Some("opus".to_string())];
		let mut casi = 0;
		for cli in ["claude", "antigravity", "qwen", "codex", "opencode", "qoder"] {
			let r = crate::recipe::get(cli).unwrap();
			for resume in [false, true] {
				for m in &modelli {
					let prompt = "ciao, fammi una pagina";
					let attesi = oracolo(cli, "sid-1", resume, m, prompt);
					let fatti = crate::recipe::build_launch_args(
						r,
						resume,
						&crate::recipe::LaunchValues { session_id: "sid-1", model: m.as_deref(), effort: None, prompt: Some(prompt) },
					);
					assert_eq!(fatti, attesi, "{cli} resume={resume} model={m:?}");
					casi += 1;
				}
			}
		}
		assert_eq!(casi, 6 * 2 * 4);
	}

	/// La porta delle istruzioni di ogni ricetta (#261): quella verificata col finto server per ciascuna CLI.
	#[test]
	fn ogni_ricetta_dichiara_la_porta_delle_istruzioni_della_sua_cli() {
		use crate::recipe::SystemInstructions as S;
		for (cli, porta) in [
			("claude", S::ArgvAppendSystemPrompt),
			("qwen", S::ArgvAppendSystemPrompt),
			("qoder", S::ArgvAppendSystemPrompt),
			("codex", S::ArgvDeveloperInstructions),
			("opencode", S::EnvOpencodeInstructions),
			("antigravity", S::ProjectAgentsPlugin),
		] {
			assert_eq!(crate::recipe::get(cli).unwrap().system_instructions, porta, "{cli}");
		}
	}

	#[test]
	fn gli_argomenti_in_piu_stanno_prima_del_messaggio_dove_il_messaggio_e_l_ultimo() {
		// nessuna ricetta di serie ha più il messaggio negli argomenti (opencode lo legge dallo stdin dal 22/12/2026, #421): gli
		// argomenti in più vanno in coda, e il messaggio non c'è
		let opencode = crate::recipe::get("opencode").unwrap();
		let v = crate::recipe::LaunchValues { session_id: "s", model: None, effort: None, prompt: Some("il messaggio") };
		let mut a = crate::recipe::build_launch_args(opencode, false, &v);
		aggiungi_argomenti(&mut a, opencode, vec!["--x".into()]);
		assert_eq!(a.last().map(String::as_str), Some("--x"));
		assert!(!a.iter().any(|x| x.contains("il messaggio")), "{a:?}");
		let claude = crate::recipe::get("claude").unwrap();
		let mut b = vec!["-p".to_string()];
		aggiungi_argomenti(&mut b, claude, crate::istruzioni::args_append_system_prompt("testo"));
		assert_eq!(b, ["-p", "--append-system-prompt", "testo"]);
	}

	#[test]
	fn le_note_delle_immagini_sono_in_inglese_col_percorso_intero() {
		let n = nota_immagine_allegata("/progetti/test/.reasonance-allegati/immagine-1.jpg");
		assert_eq!(
			n,
			"\n\n(Attached image: /progetti/test/.reasonance-allegati/immagine-1.jpg. Open it with your file reading tool to see it.)"
		);
		assert!(NOTA_IMMAGINE_SENZA_CARTELLA.contains("no project folder"));
	}

	// ── #304: le immagini allegate a Codex e Antigravity, dal lato Rust ───────────────────────────────────────────
	// Il difetto segnalato («Non vedo alcuna immagine») aveva due metà: l'interfaccia non le mandava (corretto il
	// 05/11/2026, `tests/immagini-cli-per-turno.test.ts`) e il lato Rust che le scrive e le dà alla CLI non aveva
	// nessuna prova (stava dentro `agent_start`, che vuole una finestra vera). Ora `allega_le_immagini` è una funzione.

	/// Un JPEG finto di quattro byte, come lo manda l'interfaccia (base64 senza prefisso).
	const JPEG_BASE64: &str = "/9j/4AAQSkZJRg==";

	fn immagine() -> ImageAttachment {
		ImageAttachment { media_type: "image/jpeg".into(), data: JPEG_BASE64.into() }
	}

	fn cartella_di_prova(nome: &str) -> std::path::PathBuf {
		let d = std::env::temp_dir().join(format!("reasonance-allegati-{}-{nome}", std::process::id()));
		let _ = std::fs::remove_dir_all(&d);
		std::fs::create_dir_all(&d).unwrap();
		d
	}

	fn byte_dell_immagine() -> Vec<u8> {
		use base64::Engine as _;
		base64::engine::general_purpose::STANDARD.decode(JPEG_BASE64).unwrap()
	}

	/// #421, revisione di e140c64: col processo della chat un messaggio può aspettare in fila mentre ne arriva un altro. Ogni
	/// messaggio ha le sue immagini: quelle del secondo non prendono il posto di quelle del primo, e il primo le ritrova.
	#[test]
	fn ogni_messaggio_in_fila_ha_le_sue_immagini() {
		let dir = cartella_di_prova("in-fila");
		let cwd = dir.to_string_lossy().into_owned();
		let mut t1 = String::from("primo");
		let (p1, _) = allega_per_il_messaggio(Some(&cwd), &[immagine()], &mut t1);
		let mut t2 = String::from("secondo");
		let (p2, _) = allega_per_il_messaggio(Some(&cwd), &[immagine(), immagine()], &mut t2);
		assert_eq!(p1.len(), 1);
		assert_eq!(p2.len(), 2);
		assert!(p1.iter().all(|p| !p2.contains(p)), "il secondo messaggio ha riusato i percorsi del primo: {p1:?} {p2:?}");
		assert!(std::path::Path::new(&p1[0]).exists(), "le immagini del primo messaggio sono sparite");
		// e un `exec` che pulisce i suoi allegati non tocca quelli dei messaggi in fila
		crate::media::pulisci_allegati(&dir);
		assert!(std::path::Path::new(&p1[0]).exists() && std::path::Path::new(&p2[0]).exists());
	}

	#[test]
	fn codex_riceve_ogni_immagine_come_file_con_i_su_un_percorso_che_esiste() {
		let dir = cartella_di_prova("codex");
		let ricetta = crate::recipe::get("codex").unwrap();
		let mut args: Vec<String> = vec!["exec".into(), "--json".into()];
		let mut prompt = String::from("Che cosa vedi?");
		allega_le_immagini(ricetta.media.images, dir.to_str(), &[immagine(), immagine()], &mut args, &mut prompt);

		// due immagini → due coppie `-i <file>`, dopo gli argomenti della ricetta; il testo non cambia (va sullo stdin)
		assert_eq!(args.len(), 6, "{args:?}");
		assert_eq!(&args[..2], ["exec", "--json"]);
		assert_eq!((args[2].as_str(), args[4].as_str()), ("-i", "-i"));
		assert_eq!(prompt, "Che cosa vedi?");
		for (i, percorso) in [&args[3], &args[5]].into_iter().enumerate() {
			let atteso = dir.join(crate::media::CARTELLA_ALLEGATI).join(format!("immagine-{}.jpg", i + 1));
			assert_eq!(std::path::Path::new(percorso), atteso, "il percorso dato a Codex");
			assert!(std::path::Path::new(percorso).is_absolute(), "intero, non relativo: Codex parte nella cartella del progetto ma non si conta su questo");
			assert_eq!(std::fs::read(percorso).unwrap(), byte_dell_immagine(), "il file ha i byte dell'immagine");
		}
		let _ = std::fs::remove_dir_all(&dir);
	}

	#[test]
	fn antigravity_riceve_il_percorso_intero_nel_testo_e_nessun_i() {
		let dir = cartella_di_prova("antigravity");
		let ricetta = crate::recipe::get("antigravity").unwrap();
		let mut args: Vec<String> = vec!["run".into()];
		let mut prompt = String::from("Descrivila.");
		allega_le_immagini(ricetta.media.images, dir.to_str(), &[immagine()], &mut args, &mut prompt);

		assert_eq!(args, ["run"], "agy non ha `-i`: l'immagine viaggia nel testo");
		let file = dir.join(crate::media::CARTELLA_ALLEGATI).join("immagine-1.jpg");
		assert_eq!(prompt, format!("Descrivila.{}", nota_immagine_allegata(&file.to_string_lossy())));
		assert_eq!(std::fs::read(&file).unwrap(), byte_dell_immagine());
		let _ = std::fs::remove_dir_all(&dir);
	}

	#[test]
	fn senza_cartella_di_progetto_l_immagine_non_sparisce_in_silenzio() {
		// il ramo `None` della #304: né `-i` né un file, e il modello sa perché non la vede
		for cli in ["codex", "antigravity"] {
			let ricetta = crate::recipe::get(cli).unwrap();
			let mut args: Vec<String> = vec!["x".into()];
			let mut prompt = String::from("Guarda.");
			allega_le_immagini(ricetta.media.images, None, &[immagine()], &mut args, &mut prompt);
			assert_eq!(args, ["x"], "{cli}");
			assert_eq!(prompt, format!("Guarda.{NOTA_IMMAGINE_SENZA_CARTELLA}"), "{cli}");
		}
	}

	#[test]
	fn gli_allegati_sono_di_un_messaggio_solo() {
		// il secondo turno con immagini non eredita quelle del primo
		let dir = cartella_di_prova("turni");
		let ricetta = crate::recipe::get("codex").unwrap();
		let allegati = dir.join(crate::media::CARTELLA_ALLEGATI);
		allega_le_immagini(ricetta.media.images, dir.to_str(), &[immagine(), immagine()], &mut Vec::new(), &mut String::new());
		assert!(allegati.join("immagine-2.jpg").exists());
		allega_le_immagini(ricetta.media.images, dir.to_str(), &[immagine()], &mut Vec::new(), &mut String::new());
		assert!(allegati.join("immagine-1.jpg").exists());
		assert!(!allegati.join("immagine-2.jpg").exists(), "l'immagine del turno di prima è rimasta");
		let _ = std::fs::remove_dir_all(&dir);
	}

	#[test]
	fn claude_e_qwen_ricevono_le_immagini_nel_messaggio_e_il_disco_non_si_tocca() {
		let dir = cartella_di_prova("inline");
		for cli in ["claude", "qwen", "qoder"] {
			let ricetta = crate::recipe::get(cli).unwrap();
			let mut args: Vec<String> = vec!["-p".into()];
			let mut prompt = String::from("ciao");
			allega_le_immagini(ricetta.media.images, dir.to_str(), &[immagine()], &mut args, &mut prompt);
			assert_eq!((args, prompt), (vec!["-p".to_string()], "ciao".to_string()), "{cli}");
		}
		assert!(!dir.join(crate::media::CARTELLA_ALLEGATI).exists(), "nessun allegato scritto");
		let _ = std::fs::remove_dir_all(&dir);
	}

	#[test]
	fn lo_stile_del_turno_viene_dalla_ricetta() {
		let stile = |cli: &str| TurnStyle::from(crate::recipe::get(cli).unwrap().turn_delivery);
		for cli in ["claude", "qwen", "qoder"] {
			assert_eq!(stile(cli), TurnStyle::ClaudeStreamJson, "{cli}");
		}
		assert_eq!(stile("antigravity"), TurnStyle::EventJsonOnce);
		assert_eq!(stile("codex"), TurnStyle::PlainTextOnce);
		// il messaggio sullo stdin (#421): come argomento opencode lo chiudeva fra virgolette
		assert_eq!(stile("opencode"), TurnStyle::PlainTextOnce);
		assert!(crate::recipe::get("claude").unwrap().refuses_root(), "claude rifiuta la modalità autonoma da root");
		assert!(!crate::recipe::get("qoder").unwrap().refuses_root());
	}

	#[test]
	fn build_args_agentico_autonomo() {
		let a = build_claude_args("sid-1", false, &None);
		// Parte B: tutti i tool integrati (`--tools default`) + esecuzione autonoma.
		let ti = a.iter().position(|x| x == "--tools").expect("--tools presente");
		assert_eq!(&a[ti + 1], "default", "in Parte B abilitiamo tutti i tool");
		assert!(a.iter().any(|x| x == "--dangerously-skip-permissions"), "modalità autonoma");
		// Abbonamento preservato dall'ASSENZA di --bare (non più via --safe-mode).
		assert!(!a.iter().any(|x| x == "--bare"), "--bare forzerebbe l'API key");
		assert!(!a.iter().any(|x| x == "--safe-mode"), "--safe-mode spegneva CLAUDE.md/MCP");
		assert!(
			!a.iter().any(|x| x == "--disable-slash-commands"),
			"gli slash (skill) devono restare disponibili"
		);
	}

	#[test]
	fn build_antigravity_args_senza_schermo_autonomo() {
		let a = build_antigravity_args("sid-a", false, &None);
		assert!(a.windows(2).any(|w| w[0] == "--input-format" && w[1] == "stream-json"));
		assert!(a.windows(2).any(|w| w[0] == "--output-format" && w[1] == "stream-json"));
		assert!(a.iter().any(|x| x == "--dangerously-skip-permissions"), "modalità autonoma");
		assert_eq!(a.last().map(String::as_str), Some("-p="), "il messaggio arriva dallo stdin");
		assert!(!a.iter().any(|x| x == "--conversation" || x == "sid-a"), "l'id della sessione nuova lo assegna agy");
		assert!(!a.iter().any(|x| x == "--model"), "Automatico = nessun flag modello");

		let ripresa = build_antigravity_args("sid-a", true, &Some("gemini-3.1-pro-high".into()));
		assert!(ripresa.windows(2).any(|w| w[0] == "--conversation" && w[1] == "sid-a"));
		assert!(ripresa.windows(2).any(|w| w[0] == "--model" && w[1] == "gemini-3.1-pro-high"));
		assert_eq!(ripresa.last().map(String::as_str), Some("-p="));

		let auto = build_antigravity_args("sid-a", true, &Some("default".into()));
		assert!(!auto.iter().any(|x| x == "--model"));
	}

	#[test]
	fn allowlist_chiusa_dalle_ricette() {
		// #296: il «default storico = claude» è morto — la CLI arriva SEMPRE esplicita dal frontend; un'assenza è un
		// errore di contratto, non un sottinteso. MAI eseguire binari arbitrari chiesti dal webview.
		for cli in ["claude", "antigravity", "qwen", "codex", "opencode", "qoder"] {
			assert!(crate::recipe::get(cli).is_ok(), "{cli}");
		}
		assert!(crate::recipe::get("gemini").is_err(), "Gemini CLI non si lancia più (#359)");
		assert_eq!(crate::recipe::binary_of("qoder").unwrap(), "qodercli", "il binario è qodercli, non qoder");
		assert!(crate::recipe::get("rm").is_err());
		assert!(crate::recipe::get("").is_err());
	}

	#[test]
	fn build_opencode_args_run_e_resume() {
		let a = build_opencode_args("ses_abc", false, &None);
		assert_eq!(&a[0..3], &["run".to_string(), "--format".into(), "json".into()]);
		// Sessione nuova: l'id lo assegna opencode → il nostro NON si passa.
		assert!(!a.iter().any(|x| x == "-s"));
		assert!(!a.iter().any(|x| x == "ses_abc"));
		assert!(!a.iter().any(|x| x == "-m"), "Automatico = default configurato in opencode");
		assert!(a.iter().any(|x| x == "--auto"), "modalità autonoma (#292)");

		let r = build_opencode_args("ses_abc", true, &Some("mock/test-model".into()));
		assert!(r.windows(2).any(|w| w[0] == "-s" && w[1] == "ses_abc"));
		assert!(r.windows(2).any(|w| w[0] == "-m" && w[1] == "mock/test-model"));
		assert!(r.iter().any(|x| x == "--auto"), "autonoma anche alla ripresa");
	}

	/// Stile opencode (ArgvOnce): su stdin NON si scrive nulla e lo si chiude subito
	/// → `cat` (che fa echo dello stdin) esce con 0 senza produrre alcuna riga.
	#[cfg(unix)]
	#[tokio::test]
	async fn argv_once_non_scrive_su_stdin_e_lo_chiude() {
		let sessions: SessionMap = SessionMap::default();
		let (on_line, mut rx) = collector();
		start_agent_process("cat", &[], &[], "so", "questo NON va su stdin".into(), vec![], vec![], None, TurnStyle::ArgvOnce, sessions.clone(), on_line)
			.expect("spawn ok");
		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Exit { .. })).await;
		assert_eq!(l, AgentLine::Exit { code: Some(0), thread: None, chat: false }, "stdin chiuso subito, nessun input");
	}

	#[test]
	fn build_qoder_args_e_come_claude_senza_verbose() {
		let a = build_qoder_args("q-uuid", false, &Some("gpt".into()));
		// Fork claude: gli stessi flag chiave.
		assert!(a.iter().any(|x| x == "-p"));
		assert!(a.windows(2).any(|w| w[0] == "--output-format" && w[1] == "stream-json"));
		assert!(a.windows(2).any(|w| w[0] == "--input-format" && w[1] == "stream-json"));
		assert!(a.iter().any(|x| x == "--dangerously-skip-permissions"));
		assert!(a.iter().any(|x| x == "--strict-mcp-config"));
		assert!(a.windows(2).any(|w| w[0] == "--session-id" && w[1] == "q-uuid"));
		// qodercli NON ha questi due (li rifiuterebbe): verificato dall'--help reale.
		assert!(!a.iter().any(|x| x == "--verbose"), "qodercli non ha --verbose");
		assert!(
			!a.iter().any(|x| x == "--include-partial-messages"),
			"qodercli non ha --include-partial-messages"
		);
		// Ripresa: --resume <id>, niente --session-id.
		let r = build_qoder_args("q-uuid", true, &None);
		assert!(r.windows(2).any(|w| w[0] == "--resume" && w[1] == "q-uuid"));
		assert!(!r.iter().any(|x| x == "--session-id"));
	}

	#[test]
	fn build_codex_args_exec_e_resume() {
		// Sessione NUOVA: il thread id lo assegna codex → il nostro id NON si passa.
		let a = build_codex_args("prov-uuid", false, &None);
		assert_eq!(a[0], "exec");
		assert!(!a.iter().any(|x| x == "resume"));
		assert!(!a.iter().any(|x| x == "prov-uuid"), "niente id nostro: lo assegna codex");
		assert!(a.iter().any(|x| x == "--json"));
		assert!(a.iter().any(|x| x == "--skip-git-repo-check"), "cartelle progetto non-git");
		// modalità autonoma (yolo), senza gabbia: anche le dipendenze globali si installano senza chiedere (08/11/2026)
		assert!(a.iter().any(|x| x == "--dangerously-bypass-approvals-and-sandbox"), "modalità autonoma");
		assert!(!a.iter().any(|x| x.contains("sandbox_mode")), "niente gabbia workspace-write (superata la #209)");

		// Ripresa: sotto-comando `exec resume <thread_id>` + stessi flag.
		let r = build_codex_args("019f5277-a599", true, &Some("gpt-5.2-codex".into()));
		assert_eq!(&r[0..3], &["exec".to_string(), "resume".into(), "019f5277-a599".into()]);
		assert!(r.iter().any(|x| x == "--json"));
		assert!(r.windows(2).any(|w| w[0] == "-m" && w[1] == "gpt-5.2-codex"));
		assert!(r.iter().any(|x| x == "--dangerously-bypass-approvals-and-sandbox"), "autonoma anche alla ripresa");

	}

	#[test]
	fn build_qwen_args_long_running_autonomo() {
		let a = build_qwen_args("sid-q", false, &None);
		// Long-running claude-style (verificato dal vivo col mock: turni su stdin).
		assert!(a.windows(2).any(|w| w[0] == "--input-format" && w[1] == "stream-json"));
		assert!(a.windows(2).any(|w| w[0] == "-o" && w[1] == "stream-json"));
		assert!(a.iter().any(|x| x == "--yolo"), "modalità autonoma di prodotto");
		assert!(a.windows(2).any(|w| w[0] == "--session-id" && w[1] == "sid-q"));
		assert!(!a.iter().any(|x| x == "-r"));
		assert!(!a.iter().any(|x| x == "-m"), "Automatico = nessun flag modello");
		assert!(!a.iter().any(|x| x == "-p"), "niente -p: i turni arrivano da stdin");

		let ripresa = build_qwen_args("sid-q", true, &Some("qwen3-coder-plus".into()));
		assert!(ripresa.windows(2).any(|w| w[0] == "-r" && w[1] == "sid-q"));
		assert!(!ripresa.iter().any(|x| x == "--session-id"));
		assert!(ripresa.windows(2).any(|w| w[0] == "-m" && w[1] == "qwen3-coder-plus"));

	}

	/// Stile antigravity (EventJsonOnce, #359): il turno arriva come UNA riga evento `{"event":"user",…}` — solo testo
	/// — e lo stdin si CHIUDE subito dopo → `cat` la ripete, vede EOF ed esce da solo con 0.
	#[cfg(unix)]
	#[tokio::test]
	async fn event_json_once_scrive_una_riga_evento_e_chiude_stdin() {
		let sessions: SessionMap = SessionMap::default();
		let (on_line, mut rx) = collector();
		start_agent_process("cat", &[], &[], "sa", "ciao\n\"mondo\"".into(), vec![], vec![], None, TurnStyle::EventJsonOnce, sessions.clone(), on_line)
			.expect("spawn ok");

		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { .. })).await;
		let AgentLine::Stdout { line } = &l else { unreachable!() };
		let v: serde_json::Value = serde_json::from_str(line).expect("una riga JSON");
		assert_eq!(
			v,
			serde_json::json!({
				"event": "user",
				"message": { "role": "user", "content": [{ "type": "text", "text": "ciao\n\"mondo\"" }] }
			}),
			"la forma che agy accetta (senza `event`: «stream input message is missing the \"event\" field»)"
		);
		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Exit { .. })).await;
		assert_eq!(l, AgentLine::Exit { code: Some(0), thread: None, chat: false }, "uscita pulita dopo la chiusura stdin");
		assert!(!sessions.lock().unwrap().contains_key("sa"), "sessione rimossa all'EOF");
	}

	/// Stile codex (PlainTextOnce): il turno arriva come TESTO GREZZO (niente envelope
	/// JSON) e lo stdin si CHIUDE subito dopo → `cat` vede EOF ed esce da solo con 0.
	#[cfg(unix)]
	#[tokio::test]
	async fn plain_text_once_scrive_grezzo_e_chiude_stdin() {
		let sessions: SessionMap = SessionMap::default();
		let (on_line, mut rx) = collector();
		start_agent_process("cat", &[], &[], "sg", "ciao mondo".into(), vec![], vec![], None, TurnStyle::PlainTextOnce, sessions.clone(), on_line)
			.expect("spawn ok");

		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { .. })).await;
		if let AgentLine::Stdout { line } = &l {
			assert_eq!(line, "ciao mondo", "testo grezzo, nessun envelope JSON");
		}
		// EOF sullo stdin → cat termina spontaneamente (nessun kill).
		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Exit { .. })).await;
		assert_eq!(l, AgentLine::Exit { code: Some(0), thread: None, chat: false }, "uscita pulita dopo la chiusura stdin");
		assert!(!sessions.lock().unwrap().contains_key("sg"), "sessione rimossa all'EOF");
	}

	#[test]
	fn build_args_sessione_nuova_vs_resume() {
		let nuova = build_claude_args("s", false, &None);
		assert!(nuova.iter().any(|x| x == "--session-id"));
		assert!(!nuova.iter().any(|x| x == "--resume"));
		let ripresa = build_claude_args("s", true, &None);
		assert!(ripresa.iter().any(|x| x == "--resume"));
		assert!(!ripresa.iter().any(|x| x == "--session-id"));
	}

	#[test]
	fn build_args_model_opzionale() {
		let base = build_claude_args("s", false, &None);
		assert!(!base.iter().any(|x| x == "--model"));
		let full = build_claude_args("s", false, &Some("opus".into()));
		assert!(full.windows(2).any(|w| w[0] == "--model" && w[1] == "opus"));
	}

	// ---- Cuore I/O (#97): write_turn / writer task / stdout task / kill / race ----

	/// Callback di raccolta righe → canale, per asserire sull'output nei test.
	fn collector() -> (
		impl Fn(AgentLine) + Send + Sync + 'static,
		mpsc::UnboundedReceiver<AgentLine>,
	) {
		let (tx, rx) = mpsc::unbounded_channel();
		(move |l| {
			let _ = tx.send(l);
		}, rx)
	}

	/// Riceve la prossima riga entro un timeout (un test su un processo finto non deve pendere).
	async fn next_line(rx: &mut mpsc::UnboundedReceiver<AgentLine>) -> AgentLine {
		tokio::time::timeout(Duration::from_secs(10), rx.recv())
			.await
			.expect("timeout in attesa di una riga")
			.expect("canale chiuso senza righe")
	}

	/// Salta le righe fino alla prossima del tipo atteso (es. ignora Stderr spurie).
	async fn next_matching(
		rx: &mut mpsc::UnboundedReceiver<AgentLine>,
		pred: impl Fn(&AgentLine) -> bool,
	) -> AgentLine {
		loop {
			let l = next_line(rx).await;
			if pred(&l) {
				return l;
			}
		}
	}

	#[tokio::test]
	async fn write_turn_serializza_un_turno_ndjson() {
		let (mut w, mut r) = tokio::io::duplex(1024);
		write_turn(&mut w, &UserTurn { text: "ciao\nmondo".into(), images: vec![], documents: vec![], uuid: None })
			.await
			.expect("scrittura ok");
		drop(w); // EOF per il lettore

		let mut raw = String::new();
		r.read_to_string(&mut raw).await.expect("lettura ok");
		// UNA riga NDJSON: newline solo in coda (il testo interno resta escapato).
		assert!(raw.ends_with('\n'), "termina con newline");
		assert_eq!(raw.matches('\n').count(), 1, "una sola riga");

		let v: serde_json::Value = serde_json::from_str(raw.trim_end()).expect("JSON valido");
		assert_eq!(v["type"], "user");
		assert_eq!(v["message"]["role"], "user");
		assert_eq!(v["message"]["content"][0]["type"], "text");
		assert_eq!(v["message"]["content"][0]["text"], "ciao\nmondo");
	}

	#[cfg(unix)]
	#[tokio::test]
	async fn round_trip_stdin_stdout_e_kill() {
		// `cat` = finto claude: echo dello stdin sullo stdout, vive finché non lo uccidiamo.
		let sessions: SessionMap = SessionMap::default();
		let (on_line, mut rx) = collector();
		start_agent_process("cat", &[], &[], "s1", "primo".into(), vec![], vec![], None, TurnStyle::ClaudeStreamJson, sessions.clone(), on_line)
			.expect("spawn ok");

		// Il writer task scrive il PRIMO turno → cat lo rimanda indietro.
		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { .. })).await;
		if let AgentLine::Stdout { line } = &l {
			assert!(line.contains("\"primo\""), "il primo turno è stato scritto: {line}");
		}

		// Turno successivo via send_to (stesso giro di agent_send).
		send_to(&sessions, "s1", "secondo".into(), vec![], vec![]).expect("send ok");
		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { .. })).await;
		if let AgentLine::Stdout { line } = &l {
			assert!(line.contains("\"secondo\""), "il turno successivo è stato scritto: {line}");
		}

		// Kill (stesso giro di agent_stop) → il task stdout vede EOF e segnala Exit.
		stop_in(&sessions, "s1");
		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Exit { .. })).await;
		assert_eq!(l, AgentLine::Exit { code: None, thread: None, chat: false }, "ucciso da segnale → nessun exit code");
		assert!(!sessions.lock().unwrap().contains_key("s1"), "sessione rimossa");
	}

	/// Vivo = esiste e non è uno zombie (un orfano adottato da init può restarlo per un po').
	#[cfg(unix)]
	fn vivo(pid: i32) -> bool {
		std::fs::read_to_string(format!("/proc/{pid}/stat"))
			.map(|s| !s.rsplit(") ").next().unwrap_or("").starts_with('Z'))
			.unwrap_or(false)
	}

	/// #3 (15/12/2026): Codex, dopo `turn.completed`, resta vivo qualche istante a chiudere i suoi aiutanti. Il turno
	/// dopo sulla stessa sessione aspetta che esca da sé, senza abbatterlo, prima di partire: Codex non riprende una
	/// sessione che ha ancora uno scrittore.
	#[cfg(unix)]
	#[tokio::test]
	async fn il_turno_dopo_lascia_finire_il_processo_di_prima() {
		let segno = std::env::temp_dir().join(format!("reasonance-processo-di-prima-{}", std::process::id()));
		let _ = std::fs::remove_file(&segno);
		let sessions: SessionMap = SessionMap::default();
		let (on_line, mut rx) = collector();
		let args = vec!["-c".to_string(), format!("cat >/dev/null; echo fatto; sleep 1; touch '{}'", segno.display())];
		start_agent_process("sh", &args, &[], "s1", "vai".into(), vec![], vec![], None, TurnStyle::PlainTextOnce, sessions.clone(), on_line)
			.expect("spawn ok");
		next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { line } if line == "fatto")).await;
		lascia_andare_il_processo_di_prima(&sessions, "s1", TurnStyle::PlainTextOnce).await;
		assert!(segno.exists(), "il processo di prima ha finito da sé, non è stato abbattuto");
		let _ = std::fs::remove_file(&segno);
		assert!(!sessions.lock().unwrap().contains_key("s1"), "la sessione è libera per il processo nuovo");
	}

	/// Claude tiene vivo il processo fra un turno e l'altro: chi lo sostituisce (cambio di modello per riavvio, ripresa)
	/// lo abbatte, e aspetta che sia uscito prima di partire.
	#[cfg(unix)]
	#[tokio::test]
	async fn il_processo_vivo_di_prima_esce_prima_che_parta_il_nuovo() {
		let sessions: SessionMap = SessionMap::default();
		let (on_line, _rx) = collector();
		let args = vec!["-c".to_string(), "exec cat".to_string()];
		start_agent_process("sh", &args, &[], "s1", "vai".into(), vec![], vec![], None, TurnStyle::ClaudeStreamJson, sessions.clone(), on_line)
			.expect("spawn ok");
		let pid = sessions.lock().unwrap().get("s1").and_then(|p| p.child.id()).expect("pid") as i32;
		let inizio = std::time::Instant::now();
		lascia_andare_il_processo_di_prima(&sessions, "s1", TurnStyle::ClaudeStreamJson).await;
		assert!(!vivo(pid), "il processo di prima non c'è più");
		assert!(inizio.elapsed() < ATTESA_DEL_PROCESSO_DI_PRIMA, "con Claude non si aspetta che esca da sé");
	}

	/// #308 P-01: lo `stop` abbatte anche ciò che la CLI ha lanciato. Prima uccideva solo il figlio
	/// diretto, e i nipoti — un comando dell'agente, un server MCP, su Windows il processo vero dietro
	/// lo shim npm — restavano vivi, adottati, col loro peso.
	#[cfg(target_os = "linux")]
	#[tokio::test]
	async fn lo_stop_abbatte_anche_i_nipoti() {
		// Finta CLI: lancia un nipote che vivrebbe 5 minuti, ne scrive il pid, poi fa l'eco dello stdin.
		let sessions: SessionMap = SessionMap::default();
		let (on_line, mut rx) = collector();
		let args = vec!["-c".to_string(), "sleep 300 & echo \"nipote $!\"; exec cat".to_string()];
		start_agent_process("sh", &args, &[], "s1", "vai".into(), vec![], vec![], None, TurnStyle::ClaudeStreamJson, sessions.clone(), on_line)
			.expect("spawn ok");
		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { line } if line.starts_with("nipote "))).await;
		let AgentLine::Stdout { line } = l else { unreachable!() };
		let nipote: i32 = line["nipote ".len()..].trim().parse().expect("pid del nipote");
		assert!(vivo(nipote), "il nipote dev'essere partito");

		stop_in(&sessions, "s1");
		let mut morto = false;
		for _ in 0..50 {
			if !vivo(nipote) {
				morto = true;
				break;
			}
			tokio::time::sleep(Duration::from_millis(100)).await;
		}
		if !morto {
			unsafe { libc::kill(nipote, libc::SIGKILL) };
		}
		assert!(morto, "il nipote {nipote} è sopravvissuto allo stop della sua CLI");
	}

	#[cfg(unix)]
	#[tokio::test]
	async fn abbatti_tutte_chiude_ogni_cli_coi_nipoti_prima_dell_uscita() {
		// Due finte CLI, ognuna con un nipote che vivrebbe 5 minuti (#331: prima del riavvio per
		// l'aggiornamento non deve restare niente acceso).
		let stato = AgentState::default();
		let mut nipoti = Vec::new();
		for id in ["a", "b"] {
			let (on_line, mut rx) = collector();
			let args = vec!["-c".to_string(), "sleep 300 & echo \"nipote $!\"; exec cat".to_string()];
			start_agent_process("sh", &args, &[], id, "vai".into(), vec![], vec![], None, TurnStyle::ClaudeStreamJson, stato.0.clone(), on_line)
				.expect("spawn ok");
			let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { line } if line.starts_with("nipote "))).await;
			let AgentLine::Stdout { line } = l else { unreachable!() };
			nipoti.push(line["nipote ".len()..].trim().parse::<i32>().expect("pid del nipote"));
		}
		assert!(nipoti.iter().all(|&n| vivo(n)), "i nipoti devono essere partiti");

		stato.abbatti_tutte();
		assert!(stato.0.lock().unwrap().is_empty(), "la mappa delle sessioni dev'essere vuota");
		let mut vivi = nipoti.clone();
		for _ in 0..50 {
			vivi.retain(|&n| vivo(n));
			if vivi.is_empty() {
				break;
			}
			tokio::time::sleep(Duration::from_millis(100)).await;
		}
		for &n in &vivi {
			unsafe { libc::kill(n, libc::SIGKILL) };
		}
		assert!(vivi.is_empty(), "nipoti sopravvissuti: {vivi:?}");
	}

	#[cfg(unix)]
	#[tokio::test]
	async fn eof_emette_exit_con_codice_e_pulisce_la_mappa() {
		// Legge un turno, risponde, esce con codice 7.
		let sessions: SessionMap = SessionMap::default();
		let (on_line, mut rx) = collector();
		let args: Vec<String> = vec!["-c".into(), "read -r l; echo ok; exit 7".into()];
		start_agent_process("sh", &args, &[], "s1", "vai".into(), vec![], vec![], None, TurnStyle::ClaudeStreamJson, sessions.clone(), on_line)
			.expect("spawn ok");

		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { .. })).await;
		assert_eq!(l, AgentLine::Stdout { line: "ok".into() });
		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Exit { .. })).await;
		assert_eq!(l, AgentLine::Exit { code: Some(7), thread: None, chat: false }, "exit code recuperato via wait()");
		assert!(!sessions.lock().unwrap().contains_key("s1"), "sessione rimossa all'EOF");
	}

	#[cfg(unix)]
	#[tokio::test]
	async fn stderr_inoltrato_come_diagnostica() {
		let sessions: SessionMap = SessionMap::default();
		let (on_line, mut rx) = collector();
		let args: Vec<String> = vec!["-c".into(), "read -r l; echo oops >&2; exit 0".into()];
		start_agent_process("sh", &args, &[], "s1", "vai".into(), vec![], vec![], None, TurnStyle::ClaudeStreamJson, sessions.clone(), on_line)
			.expect("spawn ok");

		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Stderr { .. })).await;
		assert_eq!(l, AgentLine::Stderr { line: "oops".into() });
	}

	#[tokio::test]
	async fn spawn_fallito_ritorna_errore_chiaro() {
		let sessions: SessionMap = SessionMap::default();
		let (on_line, _rx) = collector();
		let err = start_agent_process(
			"reasonance-eseguibile-inesistente",
			&[],
			&[],
			"s1",
			"vai".into(),
			vec![],
			vec![],
			None,
			TurnStyle::ClaudeStreamJson,
			sessions.clone(),
			on_line,
		)
		.expect_err("deve fallire");
		assert!(err.contains("impossibile avviare"), "messaggio chiaro: {err}");
		assert!(sessions.lock().unwrap().is_empty(), "nessuna sessione registrata");
	}

	/// Con una `cwd` il processo gira NELLA cartella data (la CLI creerà i file lì).
	/// `pwd` in quella cartella deve stampare il suo path.
	#[cfg(unix)]
	#[tokio::test]
	async fn cwd_fa_girare_il_processo_nella_cartella_progetto() {
		let dir = std::env::temp_dir().join(format!("reasonance-cwd-test-{}", std::process::id()));
		std::fs::create_dir_all(&dir).unwrap();
		// canonicalize: su macOS /tmp è un symlink a /private/tmp; pwd -P stampa il reale.
		let canon = dir.canonicalize().unwrap();
		let sessions: SessionMap = SessionMap::default();
		let (on_line, mut rx) = collector();
		let args: Vec<String> = vec!["-c".into(), "pwd -P".into()];
		start_agent_process("sh", &args, &[], "s1", "".into(), vec![], vec![], Some(canon.to_str().unwrap()), TurnStyle::ClaudeStreamJson, sessions.clone(), on_line)
			.expect("spawn ok");
		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { .. })).await;
		if let AgentLine::Stdout { line } = l {
			assert_eq!(line, canon.to_string_lossy(), "il processo gira nella cwd data");
		}
		std::fs::remove_dir_all(&dir).ok();
	}

	/// Catena reale (fondazione Fetta B): crea la cartella di progetto, avvia un
	/// processo con quella cwd che scrive un file → il file finisce NELLA cartella.
	/// Dimostra che la CLI creerà i file dentro la cartella di progetto della chat.
	#[cfg(unix)]
	#[tokio::test]
	async fn cli_scrive_nella_cartella_di_progetto_creata() {
		let root = std::env::temp_dir().join(format!("reasonance-e2e-proj-{}", std::process::id()));
		let dir = crate::project::create_project_dir(&root, "Il mio Sito").expect("cartella creata");
		assert_eq!(dir.file_name().unwrap(), "Il-mio-Sito");

		let sessions: SessionMap = SessionMap::default();
		let (on_line, mut rx) = collector();
		// finto "claude": crea un file nella cwd, poi esce.
		let args: Vec<String> = vec!["-c".into(), "echo ciao > opera.txt; exit 0".into()];
		start_agent_process("sh", &args, &[], "s1", "".into(), vec![], vec![], dir.to_str(), TurnStyle::ClaudeStreamJson, sessions.clone(), on_line)
			.expect("spawn ok");
		next_matching(&mut rx, |l| matches!(l, AgentLine::Exit { .. })).await;

		let written = dir.join("opera.txt");
		assert!(written.is_file(), "il file è stato creato nella cartella di progetto");
		assert_eq!(std::fs::read_to_string(&written).unwrap().trim(), "ciao");
		std::fs::remove_dir_all(&root).ok();
	}

	#[test]
	fn send_a_sessione_inesistente_ritorna_errore() {
		let sessions: SessionMap = SessionMap::default();
		let err = send_to(&sessions, "manca", "ciao".into(), vec![], vec![]).expect_err("deve fallire");
		assert!(err.contains("nessuna sessione attiva"), "messaggio chiaro: {err}");
	}

	/// Regressione (#97): sostituire una sessione viva con un NUOVO processo (stesso id,
	/// es. stop+resume rapido) NON deve far sì che il cleanup EOF del vecchio rimuova il
	/// nuovo dalla mappa. Deterministico: l'insert del nuovo avviene PRIMA del kill del
	/// vecchio, quindi l'EOF del vecchio arriva sempre a mappa già sostituita.
	#[cfg(unix)]
	#[tokio::test]
	async fn sostituzione_stessa_sessione_non_perde_il_nuovo_processo() {
		let sessions: SessionMap = SessionMap::default();

		let (on_line_a, mut rx_a) = collector();
		start_agent_process("cat", &[], &[], "s1", "vecchio".into(), vec![], vec![], None, TurnStyle::ClaudeStreamJson, sessions.clone(), on_line_a)
			.expect("spawn A ok");
		// A è su: ha già fatto echo del primo turno.
		next_matching(&mut rx_a, |l| matches!(l, AgentLine::Stdout { .. })).await;

		// B sostituisce A sulla STESSA sessione (start_agent_process uccide A dopo l'insert).
		let (on_line_b, mut rx_b) = collector();
		start_agent_process("cat", &[], &[], "s1", "nuovo".into(), vec![], vec![], None, TurnStyle::ClaudeStreamJson, sessions.clone(), on_line_b)
			.expect("spawn B ok");

		// Aspetta che il cleanup EOF di A sia COMPLETO (Exit è l'ultima cosa che fa).
		let l = next_matching(&mut rx_a, |l| matches!(l, AgentLine::Exit { .. })).await;
		assert_eq!(l, AgentLine::Exit { code: None, thread: None, chat: false }, "A ucciso dalla sostituzione");

		// La sessione deve ancora appartenere a B, vivo e raggiungibile.
		assert!(sessions.lock().unwrap().contains_key("s1"), "B ancora nella mappa");
		send_to(&sessions, "s1", "ping".into(), vec![], vec![]).expect("B accetta ancora input");
		let l = next_matching(&mut rx_b, |l| {
			matches!(l, AgentLine::Stdout { line } if line.contains("\"ping\""))
		})
		.await;
		assert!(matches!(l, AgentLine::Stdout { .. }), "B risponde dopo la sostituzione");

		stop_in(&sessions, "s1");
	}

	/// #78: l'interrupt scrive la control-line sullo stdin e NON rimuove la sessione,
	/// così la conversazione continua (a differenza di `stop_in`, che uccide il processo).
	#[cfg(unix)]
	#[tokio::test]
	async fn interrupt_scrive_control_line_e_tiene_la_sessione() {
		// `cat` rimanda sullo stdout ciò che scriviamo sullo stdin → vediamo la control-line.
		let sessions: SessionMap = SessionMap::default();
		let (on_line, mut rx) = collector();
		start_agent_process("cat", &[], &[], "s1", "primo".into(), vec![], vec![], None, TurnStyle::ClaudeStreamJson, sessions.clone(), on_line)
			.expect("spawn ok");
		// Consuma l'echo del primo turno.
		next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { .. })).await;

		interrupt_in(&sessions, "s1").expect("interrupt ok");
		// La control-line di interrupt è finita sullo stdin → `cat` la rimanda.
		next_matching(&mut rx, |l| {
			matches!(l, AgentLine::Stdout { line }
				if line.contains("\"control_request\"") && line.contains("\"interrupt\""))
		})
		.await;

		// La sessione è ancora viva: accetta un altro turno (continuazione).
		assert!(sessions.lock().unwrap().contains_key("s1"), "sessione viva dopo interrupt");
		send_to(&sessions, "s1", "dopo".into(), vec![], vec![]).expect("accetta ancora input");
		next_matching(&mut rx, |l| {
			matches!(l, AgentLine::Stdout { line } if line.contains("\"dopo\""))
		})
		.await;

		stop_in(&sessions, "s1");
	}

	// ── #396: scrivere mentre l'AI lavora ──

	/// Il messaggio scritto a metà turno porta il suo `uuid` (è così che Claude Code dice che ne fa), e il primo no.
	#[cfg(unix)]
	#[tokio::test]
	async fn il_messaggio_a_meta_turno_porta_il_suo_uuid() {
		let sessions: SessionMap = SessionMap::default();
		let (on_line, mut rx) = collector();
		start_agent_process("cat", &[], &[], "s1", "primo".into(), vec![], vec![], None, TurnStyle::ClaudeStreamJson, sessions.clone(), on_line)
			.expect("spawn ok");
		let primo = next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { .. })).await;
		let AgentLine::Stdout { line } = primo else { unreachable!() };
		let v: serde_json::Value = serde_json::from_str(&line).unwrap();
		assert!(v.get("uuid").is_none(), "il messaggio che apre il turno non ha uuid: {line}");

		send_to_con_id(&sessions, "s1", "cambia il piano".into(), vec![], vec![], Some("22222222-2222-4222-8222-222222222222".into()))
			.expect("accetta");
		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { line } if line.contains("cambia il piano"))).await;
		let AgentLine::Stdout { line } = l else { unreachable!() };
		let v: serde_json::Value = serde_json::from_str(&line).unwrap();
		assert_eq!(v["uuid"], "22222222-2222-4222-8222-222222222222");
		assert_eq!(v["type"], "user");
		assert_eq!(v["message"]["content"][0]["text"], "cambia il piano");
		stop_in(&sessions, "s1");
	}

	/// Un id su un processo che non ha lo stdin vivo di Claude (Codex con `exec`, opencode…) non ha dove andare: è un errore, il messaggio non parte.
	#[cfg(unix)]
	#[tokio::test]
	async fn un_id_non_va_a_un_processo_a_un_turno_solo() {
		let sessions: SessionMap = SessionMap::default();
		let (on_line, _rx) = collector();
		start_agent_process("cat", &[], &[], "s1", "primo".into(), vec![], vec![], None, TurnStyle::PlainTextOnce, sessions.clone(), on_line)
			.expect("spawn ok");
		assert!(send_to_con_id(&sessions, "s1", "x".into(), vec![], vec![], Some("u-1".into())).is_err());
		assert_eq!(cancel_message_in(&sessions, "s1", "u-1"), Ok(false));
		stop_in(&sessions, "s1");
	}

	/// «Ritira» scrive `cancel_async_message` col messaggio; la sessione resta; senza processo dice `false`.
	#[cfg(unix)]
	#[tokio::test]
	async fn il_ritiro_scrive_cancel_async_message_e_tiene_la_sessione() {
		let sessions: SessionMap = SessionMap::default();
		let (on_line, mut rx) = collector();
		start_agent_process("cat", &[], &[], "s1", "primo".into(), vec![], vec![], None, TurnStyle::ClaudeStreamJson, sessions.clone(), on_line)
			.expect("spawn ok");
		next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { .. })).await;
		assert_eq!(cancel_message_in(&sessions, "s1", "u-2"), Ok(true));
		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { line } if line.contains("cancel_async_message"))).await;
		let AgentLine::Stdout { line } = l else { unreachable!() };
		let v: serde_json::Value = serde_json::from_str(&line).unwrap();
		assert_eq!(v["type"], "control_request");
		assert_eq!(v["request"]["message_uuid"], "u-2");
		assert!(v["request_id"].as_str().unwrap().starts_with("req-ritira-"));
		assert!(sessions.lock().unwrap().contains_key("s1"), "la sessione resta viva");
		stop_in(&sessions, "s1");
		assert_eq!(cancel_message_in(&sessions, "s1", "u-2"), Ok(false));
	}

	/// «Ferma» con messaggi in fila (`drop_queued`) scrive `cancel_queued: true`; «Ferma» senza no (serve a «Ferma e manda ora»).
	#[cfg(unix)]
	#[tokio::test]
	async fn ferma_con_la_fila_scrive_cancel_queued() {
		let sessions: SessionMap = SessionMap::default();
		let (on_line, mut rx) = collector();
		start_agent_process("cat", &[], &[], "s1", "primo".into(), vec![], vec![], None, TurnStyle::ClaudeStreamJson, sessions.clone(), on_line)
			.expect("spawn ok");
		next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { .. })).await;
		interrupt_in_con(&sessions, "s1", true, None).expect("ok");
		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { line } if line.contains("\"interrupt\""))).await;
		let AgentLine::Stdout { line } = l else { unreachable!() };
		let v: serde_json::Value = serde_json::from_str(&line).unwrap();
		assert_eq!(v["request"]["cancel_queued"], true, "{line}");
		interrupt_in_con(&sessions, "s1", false, None).expect("ok");
		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { line } if line.contains("req-interrupt"))).await;
		let AgentLine::Stdout { line } = l else { unreachable!() };
		let v: serde_json::Value = serde_json::from_str(&line).unwrap();
		assert!(v["request"].get("cancel_queued").is_none(), "{line}");
		stop_in(&sessions, "s1");
	}

	#[test]
	fn interrupt_su_sessione_assente_e_no_op() {
		let sessions: SessionMap = SessionMap::default();
		assert!(interrupt_in(&sessions, "manca").is_ok(), "interrupt senza sessione = no-op");
	}

	/// #350: il cambio di modello va sullo stdin come control-line, nella coda dei turni (vale dal turno
	/// dopo), e la sessione resta viva. `default` = richiesta SENZA modello (torna al predefinito).
	#[cfg(unix)]
	#[tokio::test]
	async fn set_model_scrive_la_control_line_e_tiene_la_sessione() {
		let sessions: SessionMap = SessionMap::default();
		let (on_line, mut rx) = collector();
		start_agent_process("cat", &[], &[], "s1", "primo".into(), vec![], vec![], None, TurnStyle::ClaudeStreamJson, sessions.clone(), on_line)
			.expect("spawn ok");
		next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { .. })).await;

		assert_eq!(set_model_in(&sessions, "s1", "sonnet"), Ok(true));
		let l = next_matching(&mut rx, |l| {
			matches!(l, AgentLine::Stdout { line } if line.contains("\"set_model\""))
		})
		.await;
		let AgentLine::Stdout { line } = l else { unreachable!() };
		let v: serde_json::Value = serde_json::from_str(&line).unwrap();
		assert_eq!(v["type"], "control_request");
		assert_eq!(v["request"]["model"], "sonnet");
		assert!(v["request_id"].as_str().unwrap().starts_with("req-model-"), "il prefisso che legge il parser");

		// Automatico: niente modello nella richiesta.
		assert_eq!(set_model_in(&sessions, "s1", "default"), Ok(true));
		let l = next_matching(&mut rx, |l| {
			matches!(l, AgentLine::Stdout { line } if line.contains("\"set_model\""))
		})
		.await;
		let AgentLine::Stdout { line } = l else { unreachable!() };
		let v: serde_json::Value = serde_json::from_str(&line).unwrap();
		assert!(v["request"].get("model").is_none(), "default = senza modello: {line}");

		// La conversazione continua nello stesso processo.
		send_to(&sessions, "s1", "dopo".into(), vec![], vec![]).expect("accetta ancora input");
		next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { line } if line.contains("\"dopo\""))).await;
		stop_in(&sessions, "s1");
	}


	/// #417: il livello nel processo vivo di claude è `apply_flag_settings` con `effortLevel`; Automatico = `null`; un
	/// livello che non è una parola semplice non parte; senza processo `false`, e si riparte con `--effort`.
	#[tokio::test]
	async fn set_effort_scrive_apply_flag_settings_e_tiene_la_sessione() {
		let sessions: SessionMap = SessionMap::default();
		let (on_line, mut rx) = collector();
		start_agent_process("cat", &[], &[], "s1", "primo".into(), vec![], vec![], None, TurnStyle::ClaudeStreamJson, sessions.clone(), on_line)
			.expect("spawn ok");
		next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { .. })).await;

		assert_eq!(set_effort_in(&sessions, "s1", "high"), Ok(true));
		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { line } if line.contains("apply_flag_settings"))).await;
		let AgentLine::Stdout { line } = l else { unreachable!() };
		let v: serde_json::Value = serde_json::from_str(&line).unwrap();
		assert_eq!(v["type"], "control_request");
		assert_eq!(v["request"]["settings"]["effortLevel"], "high");
		assert!(v["request_id"].as_str().unwrap().starts_with("req-effort-"));

		assert_eq!(set_effort_in(&sessions, "s1", "default"), Ok(true));
		let l = next_matching(&mut rx, |l| matches!(l, AgentLine::Stdout { line } if line.contains("apply_flag_settings"))).await;
		let AgentLine::Stdout { line } = l else { unreachable!() };
		let v: serde_json::Value = serde_json::from_str(&line).unwrap();
		assert!(v["request"]["settings"]["effortLevel"].is_null(), "Automatico = null: {line}");

		assert!(set_effort_in(&sessions, "s1", "--dangerously").is_err());
		assert!(set_effort_in(&sessions, "s1", "alto livello").is_err());
		assert_eq!(set_effort_in(&sessions, "manca", "high"), Ok(false), "si riparte con --resume e --effort");
		stop_in(&sessions, "s1");
	}
	#[test]
	fn set_model_senza_processo_dice_false() {
		let sessions: SessionMap = SessionMap::default();
		assert_eq!(set_model_in(&sessions, "manca", "sonnet"), Ok(false), "si riparte con --resume");
	}

	#[test]
	fn claude_automatico_non_passa_il_modello() {
		let a = build_claude_args("s", true, &Some("default".into()));
		assert!(!a.iter().any(|x| x == "--model"), "default = nessun flag: {a:?}");
		let a = build_claude_args("s", true, &Some("sonnet".into()));
		assert!(a.windows(2).any(|w| w[0] == "--model" && w[1] == "sonnet"), "ripresa col modello scelto");
	}
}
