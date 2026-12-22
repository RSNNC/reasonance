//! Codex con `codex app-server` (#421): UN processo per chat, acceso per tutta la chat, che parla JSON-RPC sullo stdio.
//!
//! Prima ogni messaggio a Codex lanciava un `codex exec` nuovo, che ripartiva da capo (avvio, configurazione, server MCP,
//! rilettura della sessione) e moriva a fine turno; «Ferma» lo uccideva. Con l'app-server il processo resta: `initialize`
//! una volta, `thread/start` (o `thread/resume` con l'id salvato), poi un `turn/start` per messaggio; «Ferma» è
//! `turn/interrupt` e il processo resta per il messaggio dopo. La ricetta lo dichiara (`sessionServer`), il nucleo lo
//! esegue qui; `launch` con `exec` resta il ripiego (`agent.rs`, `agent_start`).
//!
//! Lo schema del protocollo si genera dal binario (`codex app-server generate-json-schema`, 0.179.0): è la fonte di
//! ogni forma usata qui. Le prove girano su trascrizioni VERE (`packages/transport-contract/tests/fixtures/
//! codex-app-server/`, registrate da `e2e-tauri/strumenti/registra-codex-app-server.mjs` col finto modello), riprodotte
//! da un finto app-server che le rilegge (`riproduci.mjs`).
//!
//! Che cosa arriva alla pagina: le NOTIFICHE dell'app-server, ciascuna così com'è, come righe `Stdout` del turno; le
//! legge `CodexCliParser` (`packages/transport-contract`), che le traduce negli stessi eventi del dialetto di
//! `codex exec --json`. Le richieste del server (i permessi) le risolve il nucleo qui (modalità autonoma: si accetta), e
//! la riga passa comunque alla pagina, che la registra. Gli errori del nucleo prima che il turno parta arrivano come una
//! riga in chiaro e l'uscita del turno (`Exit`), come quando un `codex exec` moriva.
//!
//! Concorrenza: lo stdin è di un task scrittore (canale mpsc); lo stdout di un task lettore, che risolve le risposte
//! attese, risponde alle richieste e inoltra le notifiche a chi ascolta il turno di adesso. Nessun Mutex attraversa un
//! `await`.

use crate::agent::AgentLine;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Child;
use tokio::sync::{mpsc, oneshot, watch};

/// Chi ascolta il turno di adesso (il `Channel` della pagina, uno per messaggio).
pub(crate) type Ascolto = Arc<dyn Fn(AgentLine) + Send + Sync>;

/// Quanto si aspetta la risposta a `initialize`: oltre, l'app-server «non risponde» e si ripiega su `exec`.
pub(crate) const ATTESA_INIZIO: Duration = Duration::from_secs(15);
/// Quanto si aspetta la risposta a `thread/start`, `thread/resume`, `turn/start` (avviano i server MCP, leggono la sessione).
const ATTESA_RICHIESTA: Duration = Duration::from_secs(60);
/// Quanto ha il turno di prima per finire dopo `turn/interrupt`, prima che ne parta un altro nello stesso thread.
const ATTESA_FINE_TURNO: Duration = Duration::from_secs(10);

/// La versione del protocollo con cui si presenta Reasonance: la versione dell'app.
const CLIENT_NAME: &str = "reasonance";

/// Le sessioni vive, per chiave di chat. Una sessione sta sotto due chiavi: quella provvisoria con cui la pagina ha
/// cominciato la chat, e l'id del thread che Codex le ha dato (la pagina usa quello dal secondo messaggio in poi).
#[derive(Default)]
pub struct Sessioni(Arc<Mutex<HashMap<String, Arc<Sessione>>>>);

impl Sessioni {
	/// La sessione viva di una chiave; una morta si toglie.
	pub(crate) fn trova(&self, chiave: &str) -> Option<Arc<Sessione>> {
		let mut mappa = self.0.lock().unwrap();
		match mappa.get(chiave) {
			Some(s) if s.viva() => Some(s.clone()),
			Some(_) => {
				mappa.retain(|_, s| s.viva());
				None
			}
			None => None,
		}
	}

	pub(crate) fn metti(&self, chiave: &str, s: &Arc<Sessione>) {
		self.0.lock().unwrap().insert(chiave.to_string(), s.clone());
	}

	/// Spegne la sessione di una chiave, con tutte le sue chiavi. Idempotente.
	pub(crate) fn ferma(&self, chiave: &str) -> bool {
		let tolta = {
			let mut mappa = self.0.lock().unwrap();
			let Some(s) = mappa.remove(chiave) else { return false };
			mappa.retain(|_, altra| !Arc::ptr_eq(altra, &s));
			s
		};
		tolta.abbatti();
		true
	}

	/// Spegne tutte le sessioni e aspetta (uscita dell'app, aggiornamento).
	pub(crate) fn abbatti_tutte(&self) {
		let tutte: Vec<Arc<Sessione>> = self.0.lock().unwrap().drain().map(|(_, s)| s).collect();
		let mut viste: Vec<Arc<Sessione>> = Vec::new();
		for s in tutte {
			if viste.iter().any(|v| Arc::ptr_eq(v, &s)) {
				continue;
			}
			s.abbatti_e_aspetta();
			viste.push(s);
		}
	}

	#[cfg(test)]
	pub(crate) fn quante(&self) -> usize {
		let mappa = self.0.lock().unwrap();
		let mut viste: Vec<&Arc<Sessione>> = Vec::new();
		for s in mappa.values() {
			if !viste.iter().any(|v| Arc::ptr_eq(v, s)) {
				viste.push(s);
			}
		}
		viste.len()
	}
}

#[derive(Default)]
struct StatoTurno {
	/// L'id del turno in corso, appena Codex lo annuncia (`turn/started`).
	id: Option<String>,
	/// «Ferma» arrivato prima che il turno avesse un id: si ferma appena lo ha.
	ferma: bool,
}

type Attesa = oneshot::Sender<Result<Value, Value>>;

pub(crate) struct Sessione {
	scrivi: mpsc::UnboundedSender<String>,
	attese: Mutex<HashMap<u64, Attesa>>,
	prossimo: AtomicU64,
	figlio: Mutex<Option<Child>>,
	viva: AtomicBool,
	thread: Mutex<Option<String>>,
	turno: Mutex<StatoTurno>,
	/// `true` mentre un turno è in corso: mai due turni nello stesso thread insieme.
	in_corso: watch::Sender<bool>,
	ascolto: Mutex<Option<Ascolto>>,
	/// I limiti dell'abbonamento si chiedono una volta per processo.
	limiti_chiesti: AtomicBool,
	/// Le richieste del server già viste e risolte (per le prove e il registro).
	#[cfg(test)]
	richieste_risolte: Mutex<Vec<String>>,
}

/// Perché non si è potuto usare l'app-server: si ripiega su `exec` e lo si scrive nel registro.
#[derive(Debug)]
pub(crate) struct Ripiego(pub String);

impl Sessione {
	/// Accende `codex app-server` e fa la stretta di mano (`initialize`, poi `initialized`). Qualunque cosa vada storta
	/// qui è un ripiego: il programma non parte, esce subito, non risponde entro `attesa`, risponde con un errore.
	pub(crate) async fn avvia(
		programma: &str,
		args: &[String],
		envs: &[(String, String)],
		cwd: Option<&str>,
		attesa: Duration,
	) -> Result<Arc<Sessione>, Ripiego> {
		let mut comando = crate::processi::comando_tokio_albero(programma);
		comando
			.args(args)
			.envs(envs.iter().map(|(k, v)| (k.as_str(), v.as_str())))
			.stdin(Stdio::piped())
			.stdout(Stdio::piped())
			.stderr(Stdio::piped())
			.kill_on_drop(true);
		if let Some(dir) = cwd {
			comando.current_dir(dir);
		}
		let mut figlio = comando
			.spawn()
			.map_err(|e| Ripiego(format!("`{programma} {}` non parte: {e}", args.join(" "))))?;
		let stdin = figlio.stdin.take().ok_or_else(|| Ripiego("nessuno stdin".into()))?;
		let stdout = figlio.stdout.take().ok_or_else(|| Ripiego("nessuno stdout".into()))?;
		let stderr = figlio.stderr.take().ok_or_else(|| Ripiego("nessuno stderr".into()))?;

		let (scrivi, mut da_scrivere) = mpsc::unbounded_channel::<String>();
		let (in_corso, _) = watch::channel(false);
		let s = Arc::new(Sessione {
			scrivi,
			attese: Mutex::new(HashMap::new()),
			prossimo: AtomicU64::new(1),
			figlio: Mutex::new(Some(figlio)),
			viva: AtomicBool::new(true),
			thread: Mutex::new(None),
			turno: Mutex::new(StatoTurno::default()),
			in_corso,
			ascolto: Mutex::new(None),
			limiti_chiesti: AtomicBool::new(false),
			#[cfg(test)]
			richieste_risolte: Mutex::new(Vec::new()),
		});

		// lo scrittore: una riga JSON per messaggio, nell'ordine
		tokio::spawn(async move {
			let mut stdin = stdin;
			while let Some(riga) = da_scrivere.recv().await {
				let mut b = riga.into_bytes();
				b.push(b'\n');
				if stdin.write_all(&b).await.is_err() || stdin.flush().await.is_err() {
					break;
				}
			}
		});
		// lo stderr va a chi ascolta il turno, come quello di `codex exec` (l'accesso perso si cerca anche lì)
		{
			let s = Arc::downgrade(&s);
			tokio::spawn(async move {
				let mut righe = BufReader::new(stderr).lines();
				while let Ok(Some(line)) = righe.next_line().await {
					let Some(s) = s.upgrade() else { break };
					s.a_chi_ascolta(AgentLine::Stderr { line });
				}
			});
		}
		// il lettore: risposte, richieste del server, notifiche
		{
			let s = s.clone();
			tokio::spawn(async move {
				let mut righe = BufReader::new(stdout).lines();
				while let Ok(Some(riga)) = righe.next_line().await {
					s.leggi(riga);
				}
				s.e_morta().await;
			});
		}

		let versione = env!("CARGO_PKG_VERSION");
		let risposta = s
			.richiesta_entro(
				"initialize",
				json!({
					"clientInfo": { "name": CLIENT_NAME, "title": "Reasonance", "version": versione },
					"capabilities": { "experimentalApi": false, "requestAttestation": false }
				}),
				attesa,
			)
			.await;
		match risposta {
			Ok(_) => {
				s.notifica("initialized");
				Ok(s)
			}
			Err(e) => {
				s.abbatti();
				Err(Ripiego(format!("`{programma} {}` non risponde a initialize: {e}", args.join(" "))))
			}
		}
	}

	pub(crate) fn viva(&self) -> bool {
		self.viva.load(Ordering::SeqCst)
	}

	pub(crate) fn thread(&self) -> Option<String> {
		self.thread.lock().unwrap().clone()
	}

	fn a_chi_ascolta(&self, riga: AgentLine) {
		let ascolto = self.ascolto.lock().unwrap().clone();
		if let Some(a) = ascolto {
			a(riga);
		}
	}

	fn manda(&self, msg: Value) {
		let _ = self.scrivi.send(msg.to_string());
	}

	fn notifica(&self, method: &str) {
		self.manda(json!({ "method": method }));
	}

	/// Una richiesta di cui non si aspetta la risposta (`turn/interrupt` da «Ferma»).
	fn richiesta_senza_attesa(&self, method: &str, params: Value) {
		let id = self.prossimo.fetch_add(1, Ordering::SeqCst);
		self.manda(json!({ "method": method, "id": id, "params": params }));
	}

	async fn richiesta_entro(&self, method: &str, params: Value, entro: Duration) -> Result<Value, String> {
		if !self.viva() {
			return Err("l'app-server non c'è più".into());
		}
		let id = self.prossimo.fetch_add(1, Ordering::SeqCst);
		let (tx, rx) = oneshot::channel();
		self.attese.lock().unwrap().insert(id, tx);
		self.manda(json!({ "method": method, "id": id, "params": params }));
		match tokio::time::timeout(entro, rx).await {
			Ok(Ok(Ok(v))) => Ok(v),
			Ok(Ok(Err(e))) => Err(e.get("message").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| e.to_string())),
			Ok(Err(_)) => Err("l'app-server è uscito".into()),
			Err(_) => {
				self.attese.lock().unwrap().remove(&id);
				Err(format!("nessuna risposta a {method} in {} s", entro.as_secs()))
			}
		}
	}

	pub(crate) async fn richiesta(&self, method: &str, params: Value) -> Result<Value, String> {
		self.richiesta_entro(method, params, ATTESA_RICHIESTA).await
	}

	/// Una riga dallo stdout.
	fn leggi(&self, riga: String) {
		let Ok(msg) = serde_json::from_str::<Value>(&riga) else {
			// non è JSON-RPC: diagnostica in chiaro, alla pagina com'è
			self.a_chi_ascolta(AgentLine::Stdout { line: riga });
			return;
		};
		let metodo = msg.get("method").and_then(Value::as_str);
		// l'id di una richiesta può essere un numero o un testo (`RequestId`)
		let ha_id = msg.get("id").is_some_and(|i| !i.is_null());
		match (metodo, ha_id) {
			// la risposta a una nostra richiesta (i nostri id sono numeri)
			(None, true) => {
				let id = msg.get("id").and_then(Value::as_u64).unwrap_or(0);
				if let Some(tx) = self.attese.lock().unwrap().remove(&id) {
					let esito = match msg.get("error") {
						Some(e) => Err(e.clone()),
						None => Ok(msg.get("result").cloned().unwrap_or(Value::Null)),
					};
					let _ = tx.send(esito);
				}
			}
			// una richiesta del server: la si risolve, e la riga va alla pagina (la registra)
			(Some(m), true) => {
				let params = msg.get("params").cloned().unwrap_or(Value::Null);
				let risposta = match risposta_alla_richiesta(m, &params) {
					Ok(result) => json!({ "id": msg["id"], "result": result }),
					Err((code, message)) => json!({ "id": msg["id"], "error": { "code": code, "message": message } }),
				};
				#[cfg(test)]
				self.richieste_risolte.lock().unwrap().push(format!("{m} → {risposta}"));
				self.manda(risposta);
				self.a_chi_ascolta(AgentLine::Stdout { line: riga });
			}
			// una notifica
			(Some(m), false) => {
				let params = msg.get("params");
				let del_thread = params
					.and_then(|p| p.get("threadId"))
					.and_then(Value::as_str)
					.map(|t| self.thread().as_deref() == Some(t))
					.unwrap_or(false);
				if del_thread && m == "turn/started" {
					let id = params.and_then(|p| p.pointer("/turn/id")).and_then(Value::as_str).map(str::to_string);
					let ferma = {
						let mut t = self.turno.lock().unwrap();
						t.id = id.clone();
						std::mem::take(&mut t.ferma)
					};
					if let (true, Some(turn_id)) = (ferma, id) {
						self.interrompi(&turn_id);
					}
				}
				self.a_chi_ascolta(AgentLine::Stdout { line: riga });
				if del_thread && m == "turn/completed" {
					*self.turno.lock().unwrap() = StatoTurno::default();
					let _ = self.in_corso.send_replace(false);
				}
			}
			_ => self.a_chi_ascolta(AgentLine::Stdout { line: riga }),
		}
	}

	/// Lo stdout si è chiuso: il processo è uscito. Le attese falliscono; un turno in corso finisce con l'uscita, come
	/// quando moriva un `codex exec`.
	async fn e_morta(&self) {
		self.viva.store(false, Ordering::SeqCst);
		self.attese.lock().unwrap().clear();
		let figlio = self.figlio.lock().unwrap().take();
		let code = match figlio {
			Some(mut f) => tokio::time::timeout(Duration::from_secs(3), f.wait())
				.await
				.ok()
				.and_then(|r| r.ok())
				.and_then(|s| s.code()),
			None => None,
		};
		if *self.in_corso.borrow() {
			let _ = self.in_corso.send_replace(false);
			self.a_chi_ascolta(AgentLine::Exit { code });
		}
	}

	/// Apre il thread della chat: uno nuovo (`thread/start`) o quello di prima (`thread/resume`), in modalità autonoma
	/// (quella della ricetta), con le istruzioni di Reasonance e il server MCP. Torna l'id del thread.
	pub(crate) async fn apri_thread(&self, riprendi: Option<&str>, opzioni: &OpzioniThread<'_>) -> Result<String, String> {
		let (metodo, params) = match riprendi {
			Some(id) => ("thread/resume", parametri_thread(Some(id), opzioni)),
			None => ("thread/start", parametri_thread(None, opzioni)),
		};
		let r = self.richiesta(metodo, params).await?;
		let id = r
			.pointer("/thread/id")
			.and_then(Value::as_str)
			.ok_or_else(|| format!("{metodo}: nessun thread nella risposta"))?
			.to_string();
		*self.thread.lock().unwrap() = Some(id.clone());
		Ok(id)
	}

	/// Un messaggio della persona: `turn/start` nel thread della chat. Torna quando Codex l'ha accettato; il resto arriva
	/// a `ascolto` come notifiche, fino a `turn/completed`. Se un turno è ancora in corso lo si ferma prima e si aspetta che
	/// finisca: mai due turni nello stesso thread insieme.
	pub(crate) async fn turno(&self, input: Vec<Value>, model: Option<&str>, effort: Option<&str>, ascolto: Ascolto) -> Result<(), String> {
		let thread = self.thread().ok_or("nessun thread aperto")?;
		if *self.in_corso.borrow() {
			self.ferma();
			let mut rx = self.in_corso.subscribe();
			let finito = tokio::time::timeout(ATTESA_FINE_TURNO, rx.wait_for(|v| !*v)).await;
			if !matches!(finito, Ok(Ok(_))) {
				return Err("il turno di prima non si è fermato".into());
			}
		}
		*self.ascolto.lock().unwrap() = Some(ascolto);
		*self.turno.lock().unwrap() = StatoTurno::default();
		let _ = self.in_corso.send_replace(true);
		match self.richiesta("turn/start", parametri_turno(&thread, input, model, effort)).await {
			Ok(_) => Ok(()),
			Err(e) => {
				let _ = self.in_corso.send_replace(false);
				Err(e)
			}
		}
	}

	/// «Ferma»: `turn/interrupt` del turno in corso (il processo resta). Se il turno non ha ancora un id, si ferma appena
	/// Codex lo annuncia. Senza turno in corso non fa niente.
	pub(crate) fn ferma(&self) {
		if !*self.in_corso.borrow() {
			return;
		}
		let id = {
			let mut t = self.turno.lock().unwrap();
			if t.id.is_none() {
				t.ferma = true;
			}
			t.id.clone()
		};
		if let Some(id) = id {
			self.interrompi(&id);
		}
	}

	fn interrompi(&self, turn_id: &str) {
		if let Some(thread) = self.thread() {
			self.richiesta_senza_attesa("turn/interrupt", json!({ "threadId": thread, "turnId": turn_id }));
		}
	}

	/// Aggiunge un messaggio al turno in corso (`turn/steer`, #396: non ancora nell'interfaccia).
	#[allow(dead_code)]
	pub(crate) async fn guida(&self, testo: &str) -> Result<Value, String> {
		let thread = self.thread().ok_or("nessun thread aperto")?;
		let turno = self.turno.lock().unwrap().id.clone().ok_or("nessun turno in corso")?;
		self.richiesta(
			"turn/steer",
			json!({ "threadId": thread, "expectedTurnId": turno, "input": [testo_utente(testo)] }),
		)
		.await
	}

	/// Una copia del thread (`thread/fork`, #397: non ancora nell'interfaccia). Torna l'id del thread nuovo.
	#[allow(dead_code)]
	pub(crate) async fn biforca(&self) -> Result<String, String> {
		let thread = self.thread().ok_or("nessun thread aperto")?;
		let r = self.richiesta("thread/fork", json!({ "threadId": thread, "excludeTurns": true })).await?;
		r.pointer("/thread/id").and_then(Value::as_str).map(str::to_string).ok_or_else(|| "thread/fork: nessun thread".into())
	}

	/// I limiti dell'abbonamento adesso (`account/rateLimits/read`, #354): la risposta va alla pagina in una riga
	/// `{"risposta":"account/rateLimits/read","result":…}`; un account senza limiti (una chiave API) risponde con un errore, e
	/// non si manda niente.
	pub(crate) async fn chiedi_i_limiti(&self) {
		if let Ok(result) = self.richiesta("account/rateLimits/read", Value::Null).await {
			let riga = json!({ "risposta": "account/rateLimits/read", "result": result }).to_string();
			self.a_chi_ascolta(AgentLine::Stdout { line: riga });
		}
	}

	pub(crate) fn abbatti(&self) {
		self.viva.store(false, Ordering::SeqCst);
		if let Some(f) = self.figlio.lock().unwrap().take() {
			crate::processi::abbatti_albero(f);
		}
	}

	fn abbatti_e_aspetta(&self) {
		self.viva.store(false, Ordering::SeqCst);
		if let Some(f) = self.figlio.lock().unwrap().take() {
			crate::processi::abbatti_albero_e_aspetta(f);
		}
	}

	#[cfg(test)]
	pub(crate) fn pid(&self) -> Option<u32> {
		self.figlio.lock().unwrap().as_ref().and_then(|f| f.id())
	}
}

/// Come si apre il thread: la cartella, le istruzioni di Reasonance, il server MCP, e la modalità autonoma della ricetta.
pub(crate) struct OpzioniThread<'a> {
	pub cwd: Option<&'a str>,
	pub istruzioni: &'a str,
	pub mcp_url: Option<&'a str>,
	pub autonomia: &'a crate::recipe::Autonomia,
}

/// I parametri di `thread/start` e `thread/resume` (lo schema di 0.179.0: `ThreadStartParams`, `ThreadResumeParams`).
pub(crate) fn parametri_thread(riprendi: Option<&str>, o: &OpzioniThread<'_>) -> Value {
	let mut p = json!({
		"approvalPolicy": o.autonomia.approval_policy,
		"sandbox": o.autonomia.sandbox,
		"developerInstructions": o.istruzioni,
	});
	if let Some(id) = riprendi {
		p["threadId"] = json!(id);
		// la storia non serve: la pagina ce l'ha già
		p["excludeTurns"] = json!(true);
	}
	if let Some(dir) = o.cwd {
		p["cwd"] = json!(dir);
	}
	if let Some(url) = o.mcp_url {
		// la stessa chiave di `-c mcp_servers.reasonance_browser.url=…` (`mcp_inject::codex_mcp_args`), per questo thread
		p["config"] = json!({ "mcp_servers.reasonance_browser.url": url });
	}
	p
}

/// Il testo della persona come lo vuole `turn/start` (`UserInput`).
pub(crate) fn testo_utente(testo: &str) -> Value {
	json!({ "type": "text", "text": testo, "text_elements": [] })
}

/// Un'immagine allegata, già scritta su disco nella cartella del progetto (`UserInput` `localImage`).
pub(crate) fn immagine_locale(percorso: &str) -> Value {
	json!({ "type": "localImage", "path": percorso })
}

/// I parametri di `turn/start`: il messaggio, e modello e livello di ragionamento del turno (Automatico = niente).
pub(crate) fn parametri_turno(thread: &str, input: Vec<Value>, model: Option<&str>, effort: Option<&str>) -> Value {
	let mut p = json!({ "threadId": thread, "input": input });
	if let Some(m) = model.filter(|m| !m.is_empty() && *m != "default") {
		p["model"] = json!(m);
	}
	if let Some(e) = effort.filter(|e| !e.is_empty() && *e != "default") {
		p["effort"] = json!(e);
	}
	p
}

/// La risposta del nucleo a una richiesta del server. Modalità autonoma («yolo», il proprietario 08/11/2026): i permessi
/// si accettano. Le domande alla persona (`item/tool/requestUserInput`, `mcpServer/elicitation/request`) non si
/// risolvono al suo posto (#356: mai una decisione presa dall'AI o dal nucleo per la persona): non sono disponibili, come
/// con `codex exec`. Tutto il resto (gettoni, attestazioni, strumenti dinamici che non offriamo) non è disponibile.
pub(crate) fn risposta_alla_richiesta(metodo: &str, params: &Value) -> Result<Value, (i64, String)> {
	match metodo {
		"item/commandExecution/requestApproval" | "item/fileChange/requestApproval" => Ok(json!({ "decision": "accept" })),
		"applyPatchApproval" | "execCommandApproval" => Ok(json!({ "decision": "approved" })),
		"item/permissions/requestApproval" => {
			let chiesti = params.get("permissions").cloned().unwrap_or_else(|| json!({}));
			let mut concessi = serde_json::Map::new();
			for k in ["network", "fileSystem"] {
				if let Some(v) = chiesti.get(k).filter(|v| !v.is_null()) {
					concessi.insert(k.into(), v.clone());
				}
			}
			Ok(json!({ "permissions": concessi, "scope": "session" }))
		}
		"mcpServer/elicitation/request" => Ok(json!({ "action": "decline", "content": null, "_meta": null })),
		_ => Err((-32601, format!("{metodo} is not available in Reasonance"))),
	}
}

/// Come è andato il tentativo di dare il turno all'app-server.
#[derive(Debug)]
pub(crate) enum Esito {
	/// Non si è potuto usare l'app-server: il turno va a `exec`, come prima, e lo si scrive nel registro.
	Ripiego(String),
	/// L'app-server c'è ma il turno non è partito: un errore del turno, come quando `codex exec` usciva subito.
	Errore(String),
}

/// Tutto ciò che serve al turno di una chat, dalla ricetta e da `agent_start`.
pub(crate) struct Richiesta<'a> {
	pub chiave: &'a str,
	pub riprendi: bool,
	pub server: &'a crate::recipe::SessionServer,
	pub programma: &'a str,
	pub versione: Option<&'a str>,
	pub envs: &'a [(String, String)],
	pub cwd: Option<&'a str>,
	pub istruzioni: &'a str,
	pub mcp_url: Option<&'a str>,
	pub testo: &'a str,
	pub immagini: &'a [String],
	pub model: Option<&'a str>,
	pub effort: Option<&'a str>,
}

/// Il messaggio di una chat a Codex: nel processo della chat se c'è, se no in uno nuovo (stretta di mano, poi il thread
/// nuovo o quello di prima). Ciò che va storto prima che il thread sia aperto è un ripiego su `exec`.
pub(crate) async fn turno_della_chat(sessioni: &Sessioni, r: &Richiesta<'_>, ascolto: Ascolto) -> Result<(), Esito> {
	let s = match sessioni.trova(r.chiave) {
		Some(s) => s,
		None => {
			if let Some(v) = r.versione.filter(|v| crate::versione::troppo_vecchia(v, &r.server.min_version)) {
				return Err(Esito::Ripiego(format!(
					"{} {v} è più vecchia di {}, la prima con `{}`",
					r.programma,
					r.server.min_version,
					r.server.args.join(" ")
				)));
			}
			let segno = format!("{}@{}", r.programma, r.versione.unwrap_or("?"));
			if non_parte(&segno) {
				return Err(Esito::Ripiego(format!("`{} {}` non è partito prima: niente nuovi tentativi fino al riavvio", r.programma, r.server.args.join(" "))));
			}
			let s = match Sessione::avvia(r.programma, &r.server.args, r.envs, r.cwd, ATTESA_INIZIO).await {
				Ok(s) => s,
				Err(Ripiego(motivo)) => {
					segna_non_parte(&segno);
					return Err(Esito::Ripiego(motivo));
				}
			};
			let opzioni = OpzioniThread { cwd: r.cwd, istruzioni: r.istruzioni, mcp_url: r.mcp_url, autonomia: &r.server.autonomy };
			let thread = match s.apri_thread(r.riprendi.then_some(r.chiave), &opzioni).await {
				Ok(id) => id,
				Err(e) => {
					s.abbatti();
					let metodo = if r.riprendi { "thread/resume" } else { "thread/start" };
					return Err(Esito::Ripiego(format!("{metodo}: {e}")));
				}
			};
			sessioni.metti(r.chiave, &s);
			sessioni.metti(&thread, &s);
			s
		}
	};
	let mut input = vec![testo_utente(r.testo)];
	input.extend(r.immagini.iter().map(|p| immagine_locale(p)));
	let nuova = s.thread().is_some() && !s.limiti_chiesti.swap(true, Ordering::SeqCst);
	s.turno(input, r.model, r.effort, ascolto).await.map_err(Esito::Errore)?;
	// i limiti dell'abbonamento, una volta per processo, mentre il turno lavora (#354: si raccolgono e basta)
	if nuova {
		let s = s.clone();
		tokio::spawn(async move { s.chiedi_i_limiti().await });
	}
	Ok(())
}

/// Gli app-server che non sono partiti, per programma e versione: per tutta la vita dell'app quella chat e le altre
/// usano `exec` senza riprovare (e senza aspettare di nuovo `ATTESA_INIZIO` a ogni chat).
static NON_PARTITI: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

pub(crate) fn non_parte(chiave: &str) -> bool {
	NON_PARTITI.lock().unwrap().contains(chiave)
}

pub(crate) fn segna_non_parte(chiave: &str) {
	NON_PARTITI.lock().unwrap().insert(chiave.to_string());
}

#[cfg(test)]
mod tests {
	use super::*;
	use std::path::PathBuf;

	/// Le trascrizioni vere (`registra-codex-app-server.mjs`) e il finto app-server che le rilegge.
	fn fixture(nome: &str) -> PathBuf {
		PathBuf::from(env!("CARGO_MANIFEST_DIR"))
			.join("../../../packages/transport-contract/tests/fixtures/codex-app-server")
			.join(nome)
	}

	fn yolo() -> crate::recipe::Autonomia {
		crate::recipe::get("codex").unwrap().session_server.as_ref().unwrap().autonomy.clone()
	}

	/// Un finto `codex app-server` che riproduce una trascrizione vera.
	async fn finto(trascrizione: &str) -> Arc<Sessione> {
		let args = vec![
			fixture("riproduci.mjs").to_string_lossy().into_owned(),
			fixture(trascrizione).to_string_lossy().into_owned(),
		];
		Sessione::avvia("node", &args, &[], None, Duration::from_secs(10)).await.expect("il finto parte")
	}

	type Righe = Arc<Mutex<Vec<AgentLine>>>;

	fn ascolto() -> (Ascolto, Righe) {
		let righe: Righe = Arc::new(Mutex::new(Vec::new()));
		let r = righe.clone();
		(Arc::new(move |l| r.lock().unwrap().push(l)), righe)
	}

	fn metodi(righe: &Righe) -> Vec<String> {
		righe
			.lock()
			.unwrap()
			.iter()
			.filter_map(|l| match l {
				AgentLine::Stdout { line } => serde_json::from_str::<Value>(line).ok()?.get("method")?.as_str().map(str::to_string),
				_ => None,
			})
			.collect()
	}

	async fn fino_a_fine_turno(s: &Sessione) {
		let mut rx = s.in_corso.subscribe();
		tokio::time::timeout(Duration::from_secs(10), rx.wait_for(|v| !*v)).await.expect("il turno finisce").unwrap();
	}

	fn opzioni<'a>(a: &'a crate::recipe::Autonomia) -> OpzioniThread<'a> {
		OpzioniThread { cwd: None, istruzioni: "You are working inside Reasonance. SPIA-ISTRUZIONI.", mcp_url: None, autonomia: a }
	}

	/// La modalità autonoma della ricetta arriva a Codex: niente approvazioni, niente sandbox, nella sessione nuova e alla
	/// ripresa (come `--dangerously-bypass-approvals-and-sandbox` di `exec`, `recipe::tests::ogni_ricetta_parte_autonoma`).
	#[test]
	fn il_thread_si_apre_in_modalita_autonoma_con_le_istruzioni_e_il_server_mcp() {
		let a = yolo();
		let o = OpzioniThread { cwd: Some("/progetto"), istruzioni: "Hi", mcp_url: Some("http://127.0.0.1:1/mcp"), autonomia: &a };
		for riprendi in [None, Some("t-1")] {
			let p = parametri_thread(riprendi, &o);
			assert_eq!(p["approvalPolicy"], "never");
			assert_eq!(p["sandbox"], "danger-full-access");
			assert_eq!(p["developerInstructions"], "Hi");
			assert_eq!(p["cwd"], "/progetto");
			assert_eq!(p["config"]["mcp_servers.reasonance_browser.url"], "http://127.0.0.1:1/mcp");
			assert_eq!(p.get("threadId").and_then(Value::as_str), riprendi);
		}
	}

	#[test]
	fn il_turno_porta_modello_e_livello_solo_se_scelti() {
		let p = parametri_turno("t", vec![testo_utente("ciao"), immagine_locale("/a.png")], Some("gpt-5.5"), Some("high"));
		assert_eq!(p["model"], "gpt-5.5");
		assert_eq!(p["effort"], "high");
		assert_eq!(p["input"][0], json!({ "type": "text", "text": "ciao", "text_elements": [] }));
		assert_eq!(p["input"][1], json!({ "type": "localImage", "path": "/a.png" }));
		let p = parametri_turno("t", vec![], Some("default"), Some("default"));
		assert!(p.get("model").is_none() && p.get("effort").is_none(), "Automatico: niente");
	}

	/// I permessi si accettano (yolo), le domande alla persona non si risolvono al suo posto (#356).
	#[test]
	fn le_richieste_del_server_si_accettano_ma_le_domande_no() {
		assert_eq!(risposta_alla_richiesta("item/commandExecution/requestApproval", &json!({})).unwrap()["decision"], "accept");
		assert_eq!(risposta_alla_richiesta("item/fileChange/requestApproval", &json!({})).unwrap()["decision"], "accept");
		assert_eq!(risposta_alla_richiesta("execCommandApproval", &json!({})).unwrap()["decision"], "approved");
		assert_eq!(risposta_alla_richiesta("applyPatchApproval", &json!({})).unwrap()["decision"], "approved");
		let p = risposta_alla_richiesta(
			"item/permissions/requestApproval",
			&json!({ "permissions": { "network": { "enabled": true }, "fileSystem": null } }),
		)
		.unwrap();
		assert_eq!(p, json!({ "permissions": { "network": { "enabled": true } }, "scope": "session" }));
		assert_eq!(risposta_alla_richiesta("mcpServer/elicitation/request", &json!({})).unwrap()["action"], "decline");
		assert!(risposta_alla_richiesta("item/tool/requestUserInput", &json!({})).is_err());
		assert!(risposta_alla_richiesta("account/chatgptAuthTokens/refresh", &json!({})).is_err());
	}

	/// Un processo per due turni (e per tutta la conversazione registrata): stretta di mano, thread, due messaggi, gli
	/// strumenti; le notifiche arrivano, ciascuna, a chi ascolta il turno in cui arrivano.
	#[tokio::test]
	async fn un_processo_solo_per_due_turni() {
		let a = yolo();
		let s = finto("conversazione.jsonl").await;
		let pid = s.pid();
		let thread = s.apri_thread(None, &opzioni(&a)).await.unwrap();
		assert_eq!(thread, s.thread().unwrap());

		let (primo, righe1) = ascolto();
		s.turno(vec![testo_utente("ciao")], None, None, primo).await.unwrap();
		fino_a_fine_turno(&s).await;
		let (secondo, righe2) = ascolto();
		s.turno(vec![testo_utente("PROVA-AZIONI")], None, Some("high"), secondo).await.unwrap();
		fino_a_fine_turno(&s).await;

		assert_eq!(s.pid(), pid, "lo stesso processo");
		assert!(s.viva());
		let m1 = metodi(&righe1);
		assert!(m1.contains(&"item/agentMessage/delta".to_string()), "{m1:?}");
		assert_eq!(m1.iter().filter(|m| *m == "turn/completed").count(), 1);
		let m2 = metodi(&righe2);
		assert!(m2.contains(&"item/started".to_string()) && m2.last().map(String::as_str) == Some("turn/completed"), "{m2:?}");
		let testo2 = format!("{:?}", righe2.lock().unwrap());
		assert!(testo2.contains("commandExecution") && testo2.contains("fileChange"), "gli strumenti arrivano");
		s.abbatti();
	}

	/// «Ferma» a metà: `turn/interrupt` del turno in corso, il turno finisce «interrupted», il processo resta e il messaggio
	/// dopo va nello stesso processo. E se «Ferma» arriva prima che il turno abbia un id, parte appena lo ha.
	#[tokio::test]
	async fn ferma_interrompe_il_turno_e_il_processo_resta() {
		let a = yolo();
		let s = finto("conversazione.jsonl").await;
		let pid = s.pid();
		s.apri_thread(None, &opzioni(&a)).await.unwrap();
		let (ascolta, righe) = ascolto();
		s.turno(vec![testo_utente("PROVA-LENTO 20")], None, None, ascolta).await.unwrap();
		s.ferma();
		fino_a_fine_turno(&s).await;
		let completato = righe
			.lock()
			.unwrap()
			.iter()
			.find_map(|l| match l {
				AgentLine::Stdout { line } if line.contains("\"turn/completed\"") => Some(line.clone()),
				_ => None,
			})
			.expect("turn/completed");
		assert!(completato.contains("\"status\":\"interrupted\""), "{completato}");
		let (dopo, righe_dopo) = ascolto();
		s.turno(vec![testo_utente("dopo il ferma")], None, None, dopo).await.unwrap();
		fino_a_fine_turno(&s).await;
		assert_eq!(s.pid(), pid);
		assert!(metodi(&righe_dopo).contains(&"turn/completed".to_string()));
		s.abbatti();
	}

	/// Dopo un riavvio dell'app: un processo nuovo riprende il thread salvato (`thread/resume`) e continua la chat.
	#[tokio::test]
	async fn la_chat_riprende_dopo_un_riavvio() {
		let a = yolo();
		let s = finto("ripresa.jsonl").await;
		let registrato = {
			let t = std::fs::read_to_string(fixture("ripresa.jsonl")).unwrap();
			let r: Value = serde_json::from_str(t.lines().find(|l| l.contains("thread/resume")).unwrap()).unwrap();
			r["msg"]["params"]["threadId"].as_str().unwrap().to_string()
		};
		let id = s.apri_thread(Some(&registrato), &opzioni(&a)).await.unwrap();
		assert_eq!(id, registrato, "lo stesso thread, non uno nuovo");
		let (ascolta, righe) = ascolto();
		s.turno(vec![testo_utente("ancora qui?")], None, None, ascolta).await.unwrap();
		fino_a_fine_turno(&s).await;
		assert!(format!("{:?}", righe.lock().unwrap()).contains("\\\"text\\\":\\\"ok\\\""));
		// un thread che non c'è: l'errore di Codex, non un thread nuovo
		let e = s.apri_thread(Some("00000000-0000-7000-8000-000000000000"), &opzioni(&a)).await.unwrap_err();
		assert!(e.contains("no rollout found"), "{e}");
		s.abbatti();
	}

	/// `turn/steer` (#396) e `thread/fork` (#397): il driver li sa mandare, anche se l'interfaccia non li offre ancora.
	#[tokio::test]
	async fn il_driver_sa_guidare_un_turno_e_biforcare_il_thread() {
		let a = yolo();
		let s = finto("conversazione.jsonl").await;
		let thread = s.apri_thread(None, &opzioni(&a)).await.unwrap();
		let (ascolta, _righe) = ascolto();
		s.turno(vec![testo_utente("PROVA-LENTO 20")], None, None, ascolta).await.unwrap();
		// l'id del turno arriva con `turn/started`
		for _ in 0..100 {
			if s.turno.lock().unwrap().id.is_some() {
				break;
			}
			tokio::time::sleep(Duration::from_millis(20)).await;
		}
		let r = s.guida("anche questo").await.unwrap();
		assert!(r.get("turnId").is_some(), "{r}");
		s.ferma();
		fino_a_fine_turno(&s).await;
		let nuovo = s.biforca().await.unwrap();
		assert_ne!(nuovo, thread);
		s.abbatti();
	}

	/// Mai due turni nello stesso thread insieme: un messaggio che arriva col turno di prima ancora in corso lo ferma, e
	/// parte solo quando quello è finito.
	#[tokio::test]
	async fn un_turno_nuovo_aspetta_che_finisca_quello_di_prima() {
		let a = yolo();
		let s = finto("conversazione.jsonl").await;
		s.apri_thread(None, &opzioni(&a)).await.unwrap();
		let (primo, righe1) = ascolto();
		s.turno(vec![testo_utente("PROVA-LENTO 20")], None, None, primo).await.unwrap();
		let (secondo, righe2) = ascolto();
		s.turno(vec![testo_utente("dopo il ferma")], None, None, secondo).await.unwrap();
		fino_a_fine_turno(&s).await;
		assert!(format!("{:?}", righe1.lock().unwrap()).contains("interrupted"), "il primo si è fermato");
		assert!(metodi(&righe2).contains(&"turn/completed".to_string()));
		s.abbatti();
	}

	/// Il ripiego: un programma che non risponde a `initialize` (entro il tempo) o che esce subito non è un app-server.
	#[cfg(unix)]
	#[tokio::test]
	async fn senza_risposta_a_initialize_si_ripiega() {
		let muto = Sessione::avvia("sleep", &["30".into()], &[], None, Duration::from_millis(400)).await;
		assert!(matches!(muto, Err(Ripiego(ref m)) if m.contains("initialize")), "{:?}", muto.err());
		let esce = Sessione::avvia("false", &[], &[], None, Duration::from_secs(5)).await;
		assert!(esce.is_err());
		let non_ce = Sessione::avvia("reasonance-codex-che-non-esiste", &[], &[], None, Duration::from_secs(5)).await;
		assert!(matches!(non_ce, Err(Ripiego(ref m)) if m.contains("non parte")));
	}

	/// Il processo muore a metà turno: il turno finisce con l'uscita (come quando moriva un `codex exec`), e la sessione
	/// non è più viva (il messaggio dopo ne accende un'altra e riprende il thread).
	#[cfg(unix)]
	#[tokio::test]
	async fn se_l_app_server_muore_a_meta_turno_il_turno_finisce() {
		let a = yolo();
		let s = finto("conversazione.jsonl").await;
		s.apri_thread(None, &opzioni(&a)).await.unwrap();
		let (ascolta, righe) = ascolto();
		s.turno(vec![testo_utente("PROVA-LENTO 20")], None, None, ascolta).await.unwrap();
		let pid = s.pid().unwrap() as i32;
		// SAFETY: un segnale al finto che abbiamo appena acceso.
		unsafe { libc::kill(pid, libc::SIGKILL) };
		fino_a_fine_turno(&s).await;
		for _ in 0..100 {
			if righe.lock().unwrap().iter().any(|l| matches!(l, AgentLine::Exit { .. })) {
				break;
			}
			tokio::time::sleep(Duration::from_millis(20)).await;
		}
		assert!(righe.lock().unwrap().iter().any(|l| matches!(l, AgentLine::Exit { .. })));
		assert!(!s.viva());
	}

	/// Le sessioni: due chiavi per una sessione (la provvisoria e il thread), spegnerne una spegne tutto; l'uscita dell'app
	/// le spegne tutte.
	#[cfg(unix)]
	#[tokio::test]
	async fn le_chiavi_di_una_sessione_e_l_uscita_dell_app() {
		let a = yolo();
		let sessioni = Sessioni::default();
		let s = finto("conversazione.jsonl").await;
		let thread = s.apri_thread(None, &opzioni(&a)).await.unwrap();
		sessioni.metti("provvisoria", &s);
		sessioni.metti(&thread, &s);
		assert_eq!(sessioni.quante(), 1);
		assert!(Arc::ptr_eq(&sessioni.trova(&thread).unwrap(), &s));
		assert!(sessioni.ferma("provvisoria"));
		assert!(sessioni.trova(&thread).is_none());
		assert!(!s.viva());

		let altra = finto("conversazione.jsonl").await;
		sessioni.metti("x", &altra);
		let pid = altra.pid().unwrap() as i32;
		sessioni.abbatti_tutte();
		assert_eq!(sessioni.quante(), 0);
		// il processo non c'è più
		tokio::time::sleep(Duration::from_millis(200)).await;
		// SAFETY: kill(pid, 0) non manda segnali, dice solo se il processo esiste.
		let esiste = unsafe { libc::kill(pid, 0) } == 0;
		let zombi = std::fs::read_to_string(format!("/proc/{pid}/stat")).map(|s| s.contains(") Z ")).unwrap_or(true);
		assert!(!esiste || zombi, "l'app-server è ancora vivo dopo l'uscita dell'app");
	}
}
