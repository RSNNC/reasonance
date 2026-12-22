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
/// Dopo `turn/completed` il turno ascolta ancora un poco: stdout e stderr non hanno un ordine fra loro, e lo stderr che arriva
/// subito dopo (un gettone scaduto) è del turno, come con `exec` prima dell'uscita. Poi la `Fine` (seconda revisione).
const GRAZIA_FINE_TURNO: Duration = Duration::from_millis(500);
/// Quanto si aspetta che un processo spento sia uscito davvero, prima che un altro riprenda il suo thread (#3, «active writer»).
const ATTESA_USCITA: Duration = Duration::from_secs(5);

/// La versione del protocollo con cui si presenta Reasonance: la versione dell'app.
const CLIENT_NAME: &str = "reasonance";

/// Le sessioni vive, per chiave di chat. Una sessione sta sotto due chiavi: quella provvisoria con cui la pagina ha
/// cominciato la chat, e l'id del thread che Codex le ha dato (la pagina usa quello dal secondo messaggio in poi).
#[derive(Default)]
pub struct Sessioni {
	mappa: Arc<Mutex<HashMap<String, Arc<Sessione>>>>,
	/// Un lucchetto per chiave mentre si cerca, si accende e si registra la sessione (#421, revisione: due messaggi ravvicinati
	/// della stessa chat accendevano due app-server, e uno restava orfano).
	avvii: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
}

impl Sessioni {
	fn lucchetto(&self, chiave: &str) -> Arc<tokio::sync::Mutex<()>> {
		self.avvii.lock().unwrap().entry(chiave.to_string()).or_default().clone()
	}

	/// La sessione viva di una chiave; una morta si toglie.
	pub(crate) fn trova(&self, chiave: &str) -> Option<Arc<Sessione>> {
		let mut mappa = self.mappa.lock().unwrap();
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
		self.mappa.lock().unwrap().insert(chiave.to_string(), s.clone());
	}

	/// Spegne la sessione di una chiave, con tutte le sue chiavi. Idempotente.
	pub(crate) fn ferma(&self, chiave: &str) -> bool {
		let tolta = {
			let mut mappa = self.mappa.lock().unwrap();
			let Some(s) = mappa.remove(chiave) else { return false };
			mappa.retain(|_, altra| !Arc::ptr_eq(altra, &s));
			s
		};
		tolta.abbatti();
		true
	}

	/// Come `ferma`, e aspetta che il processo sia uscito davvero: chi riprende il thread subito dopo non deve trovarlo ancora
	/// aperto da lui (#3: «already has an active writer»; su Windows `taskkill` non aspetta).
	pub(crate) async fn ferma_e_attendi(&self, chiave: &str) {
		let tolta = {
			let mut mappa = self.mappa.lock().unwrap();
			let Some(s) = mappa.remove(chiave) else { return };
			mappa.retain(|_, altra| !Arc::ptr_eq(altra, &s));
			s
		};
		tolta.abbatti_e_attendi_uscita().await;
	}

	/// Spegne tutte le sessioni e aspetta (uscita dell'app, aggiornamento).
	pub(crate) fn abbatti_tutte(&self) {
		let tutte: Vec<Arc<Sessione>> = self.mappa.lock().unwrap().drain().map(|(_, s)| s).collect();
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
		let mappa = self.mappa.lock().unwrap();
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
	/// L'impronta di ciò con cui il processo è partito e il thread si è aperto (ambiente, istruzioni, server MCP, cartella):
	/// se un messaggio arriva con altro, il processo si riaccende e riprende il thread (#421, revisione).
	impronta: AtomicU64,
	/// Questo processo ha mandato un modello o un livello scelti, o ha ripreso un thread che può averli: «Automatico» allora
	/// manda i valori di serie, perché gli override di turn/start restano sul thread (#421, revisione).
	sovrascritto: AtomicBool,
	/// I valori di serie (modello, livello), chiesti a Codex quando servono; una lettura fallita non si tiene.
	predefiniti: tokio::sync::Mutex<Option<Predefiniti>>,
	/// I thread effimeri aperti per leggere i valori di serie: le loro notifiche non sono della chat.
	effimeri: Mutex<HashSet<String>>,
	/// `true` quando il processo è uscito e il lettore ha finito (`e_morta`).
	uscito: watch::Sender<bool>,
	/// I turni partiti in questo processo.
	turni_partiti: AtomicU64,
	/// Le richieste del server già viste e risolte (per le prove e il registro).
	#[cfg(test)]
	richieste_risolte: Mutex<Vec<String>>,
}

/// Perché un turno non è partito.
#[derive(Debug)]
pub(crate) enum ErroreTurno {
	/// Il turno di prima non si è fermato dopo `turn/interrupt`: il processo è stato spento, se ne accende un altro.
	Bloccato,
	Altro(String),
}

impl std::fmt::Display for ErroreTurno {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		match self {
			ErroreTurno::Bloccato => write!(f, "il turno di prima non si è fermato"),
			ErroreTurno::Altro(e) => write!(f, "{e}"),
		}
	}
}

/// I valori di serie di Codex: il modello della configurazione (o quello di serie dell'elenco), e il livello della
/// configurazione (o quello di serie del modello).
#[derive(Debug, Default, Clone, PartialEq)]
pub(crate) struct Predefiniti {
	modello: Option<String>,
	livello: Option<String>,
	/// modello → il suo livello di serie (`model/list`, `defaultReasoningEffort`)
	livelli: HashMap<String, String>,
}

impl Predefiniti {
	/// Da `config/read` (`config`) e `model/list` (`data`).
	pub(crate) fn da(config: &Value, modelli: &Value) -> Predefiniti {
		let mut livelli = HashMap::new();
		let mut di_serie = None;
		for m in modelli.as_array().into_iter().flatten() {
			let nome = m.get("model").or_else(|| m.get("id")).and_then(Value::as_str);
			if let (Some(n), Some(l)) = (nome, m.get("defaultReasoningEffort").and_then(Value::as_str)) {
				livelli.insert(n.to_string(), l.to_string());
			}
			if m.get("isDefault").and_then(Value::as_bool) == Some(true) {
				di_serie = nome.map(str::to_string);
			}
		}
		let testo = |k: &str| config.get(k).and_then(Value::as_str).map(str::to_string);
		Predefiniti { modello: testo("model").or(di_serie), livello: testo("model_reasoning_effort"), livelli }
	}

	/// Il modello e il livello di «Automatico», dato il modello scelto (se c'è).
	pub(crate) fn per(&self, scelto: Option<&str>) -> (Option<String>, Option<String>) {
		let modello = scelto.map(str::to_string).or_else(|| self.modello.clone());
		let livello = self.livello.clone().or_else(|| modello.as_ref().and_then(|m| self.livelli.get(m).cloned()));
		(self.modello.clone(), livello)
	}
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
			impronta: AtomicU64::new(0),
			sovrascritto: AtomicBool::new(false),
			predefiniti: tokio::sync::Mutex::new(None),
			effimeri: Mutex::new(HashSet::new()),
			uscito: watch::channel(false).0,
			turni_partiti: AtomicU64::new(0),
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
					if s.ascolto.lock().unwrap().is_none() {
						// fra un turno e l'altro: solo nel registro del processo, mai nella chat
						eprintln!("[codex app-server] {line}");
					}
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

	/// Chiude il turno di `ascolto`, se è ancora lui ad ascoltare: la `Fine`, col thread della chat.
	fn chiudi_l_ascolto_se(&self, ascolto: &Ascolto) {
		let mut a = self.ascolto.lock().unwrap();
		if a.as_ref().is_some_and(|x| Arc::ptr_eq(x, ascolto)) {
			let chi = a.take().unwrap();
			drop(a);
			chi(AgentLine::Fine { thread: self.thread() });
		}
	}

	/// Chiude il turno che ascolta adesso (finito, nella grazia): la `Fine` prima che ne cominci un altro.
	fn chiudi_l_ascolto(&self) {
		let chi = self.ascolto.lock().unwrap().take();
		if let Some(chi) = chi {
			chi(AgentLine::Fine { thread: self.thread() });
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
	fn leggi(self: &Arc<Self>, riga: String) {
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
				// le notifiche di un thread effimero (i valori di serie) non sono della chat
				let di_chi = params
					.and_then(|p| p.get("threadId").or_else(|| p.pointer("/thread/id")))
					.and_then(Value::as_str);
				if di_chi.is_some_and(|t| self.effimeri.lock().unwrap().contains(t)) {
					return;
				}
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
					// il turno ascolta ancora per `GRAZIA_FINE_TURNO` (lo stderr subito dopo è suo), poi riceve la `Fine` e da lì
					// nessuno ascolta: le righe fra un turno e l'altro vanno solo nel log del processo (#421, revisioni)
					let finito = self.ascolto.lock().unwrap().clone();
					if let Some(finito) = finito {
						let s = Arc::downgrade(self);
						tokio::spawn(async move {
							tokio::time::sleep(GRAZIA_FINE_TURNO).await;
							if let Some(s) = s.upgrade() {
								s.chiudi_l_ascolto_se(&finito);
							}
						});
					}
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
		// il turno in corso, o quello appena finito che ascolta ancora, finisce con l'uscita, come quando moriva un `codex exec`
		let _ = self.in_corso.send_replace(false);
		let chi = self.ascolto.lock().unwrap().take();
		if let Some(chi) = chi {
			chi(AgentLine::Exit { code });
		}
		let _ = self.uscito.send_replace(true);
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
		if riprendi.is_some() {
			// il thread ripreso ricorda il modello e il livello dell'ultimo turno, anche scelti
			self.sovrascritto.store(true, Ordering::SeqCst);
		}
		Ok(id)
	}

	/// Il modello e il livello di serie di Codex, per «Automatico»: quelli che avrebbe un thread nuovo adesso. Prima la
	/// configurazione (`config/read` nella cartella) e l'elenco (`model/list`); il modello che non dicono lo dice un thread
	/// effimero (`thread/start` con `ephemeral`, che non resta su disco). Si tengono solo se le letture sono riuscite.
	async fn predefiniti(&self, cwd: Option<&str>) -> Predefiniti {
		let mut tenuti = self.predefiniti.lock().await;
		if let Some(p) = tenuti.as_ref() {
			return p.clone();
		}
		let config = self.richiesta("config/read", json!({ "cwd": cwd })).await.ok().and_then(|r| r.get("config").cloned());
		let modelli = self.richiesta("model/list", json!({})).await.ok().and_then(|r| r.get("data").cloned());
		let mut p = Predefiniti::da(config.as_ref().unwrap_or(&Value::Null), modelli.as_ref().unwrap_or(&Value::Null));
		let mut riuscite = config.is_some() && modelli.is_some();
		if p.modello.is_none() {
			let mut params = json!({ "ephemeral": true });
			if let Some(dir) = cwd {
				params["cwd"] = json!(dir);
			}
			match self.richiesta("thread/start", params).await {
				Ok(r) => {
					if let Some(t) = r.pointer("/thread/id").and_then(Value::as_str) {
						self.effimeri.lock().unwrap().insert(t.to_string());
					}
					p.modello = r.get("model").and_then(Value::as_str).map(str::to_string);
					if p.livello.is_none() {
						p.livello = r.get("reasoningEffort").and_then(Value::as_str).map(str::to_string);
					}
					riuscite = riuscite || p.modello.is_some();
				}
				Err(_) => riuscite = false,
			}
		}
		if riuscite {
			*tenuti = Some(p.clone());
		}
		p
	}

	/// Un messaggio della persona: `turn/start` nel thread della chat. Torna quando Codex l'ha accettato; il resto arriva
	/// a `ascolto` come notifiche, fino a `turn/completed`. Se un turno è ancora in corso lo si ferma prima e si aspetta che
	/// finisca: mai due turni nello stesso thread insieme.
	/// Il turno senza la cartella (per i valori di serie): lo usano le prove; `turno_della_chat` chiama `turno_in`.
	#[cfg(test)]
	pub(crate) async fn turno(
		&self,
		input: Vec<Value>,
		model: Option<&str>,
		effort: Option<&str>,
		ascolto: Ascolto,
	) -> Result<(), ErroreTurno> {
		self.turno_in(input, model, effort, None, ascolto).await
	}

	async fn turno_in(
		&self,
		input: Vec<Value>,
		model: Option<&str>,
		effort: Option<&str>,
		cwd: Option<&str>,
		ascolto: Ascolto,
	) -> Result<(), ErroreTurno> {
		let thread = self.thread().ok_or_else(|| ErroreTurno::Altro("nessun thread aperto".into()))?;
		if *self.in_corso.borrow() {
			self.ferma();
			let mut rx = self.in_corso.subscribe();
			let finito = tokio::time::timeout(ATTESA_FINE_TURNO, rx.wait_for(|v| !*v)).await;
			if !matches!(finito, Ok(Ok(_))) {
				// il turno di prima non si ferma: il suo ascolto riceve la fine (la chat non resta su «lavora»), poi questo
				// processo non serve più (#421, revisioni); chi chiama aspetta che sia uscito e ne accende un altro
				let chi = self.ascolto.lock().unwrap().take();
				if let Some(chi) = chi {
					chi(AgentLine::Exit { code: None });
				}
				let _ = self.in_corso.send_replace(false);
				return Err(ErroreTurno::Bloccato);
			}
		}
		let scelto = |v: Option<&str>| v.filter(|v| !v.is_empty() && *v != "default").map(str::to_string);
		let (mut model, mut effort) = (scelto(model), scelto(effort));
		if model.is_some() || effort.is_some() {
			self.sovrascritto.store(true, Ordering::SeqCst);
		}
		// «Automatico» dopo un modello o un livello scelti: i valori di serie, espliciti (gli override restano sul thread)
		if (model.is_none() || effort.is_none()) && self.sovrascritto.load(Ordering::SeqCst) {
			let p = self.predefiniti(cwd).await;
			let (m, e) = p.per(model.as_deref());
			if model.is_none() {
				model = m;
			}
			if effort.is_none() {
				effort = e;
			}
		}
		// il turno di prima, finito e ancora nella grazia, si chiude adesso
		self.chiudi_l_ascolto();
		*self.ascolto.lock().unwrap() = Some(ascolto);
		*self.turno.lock().unwrap() = StatoTurno::default();
		let _ = self.in_corso.send_replace(true);
		match self.richiesta("turn/start", parametri_turno(&thread, input, model.as_deref(), effort.as_deref())).await {
			Ok(_) => {
				self.turni_partiti.fetch_add(1, Ordering::SeqCst);
				Ok(())
			}
			Err(e) => {
				let _ = self.in_corso.send_replace(false);
				*self.ascolto.lock().unwrap() = None;
				Err(ErroreTurno::Altro(e))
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

	/// Spegne il processo e aspetta che sia uscito (al più `ATTESA_USCITA`).
	pub(crate) async fn abbatti_e_attendi_uscita(&self) {
		self.viva.store(false, Ordering::SeqCst);
		let figlio = self.figlio.lock().unwrap().take();
		if let Some(f) = figlio {
			crate::processi::abbatti_albero_e_attendi(f, ATTESA_USCITA).await;
		}
		let mut rx = self.uscito.subscribe();
		let _ = tokio::time::timeout(ATTESA_USCITA, rx.wait_for(|v| *v)).await;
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
	/// L'app-server c'è ma il turno non è partito: un errore del turno, come quando `codex exec` usciva subito. `thread`: la
	/// conversazione, se la CLI la conosce ancora (un turno ripreso); `None` se no (il primo messaggio di una chat nuova).
	Errore { messaggio: String, thread: Option<String> },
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

/// L'impronta di ciò con cui un processo parte e apre il thread: l'ambiente (account, chiave, coautore), le istruzioni, il
/// server MCP e la cartella. Uguale = si può riusare il processo; diversa = si riaccende e riprende il thread.
fn impronta(r: &Richiesta<'_>) -> u64 {
	use std::hash::{Hash, Hasher};
	let mut h = std::collections::hash_map::DefaultHasher::new();
	let mut envs: Vec<&(String, String)> = r.envs.iter().collect();
	envs.sort();
	envs.hash(&mut h);
	r.istruzioni.hash(&mut h);
	r.mcp_url.hash(&mut h);
	r.cwd.hash(&mut h);
	h.finish()
}

/// Un processo nuovo per la chat, col thread aperto (`riprendi`: quello di prima) e registrato sotto le sue chiavi.
async fn accendi(sessioni: &Sessioni, r: &Richiesta<'_>, riprendi: Option<&str>) -> Result<Arc<Sessione>, Esito> {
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
		return Err(Esito::Ripiego(format!(
			"`{} {}` non è partito prima: niente nuovi tentativi fino al riavvio",
			r.programma,
			r.server.args.join(" ")
		)));
	}
	let s = match Sessione::avvia(r.programma, &r.server.args, r.envs, r.cwd, ATTESA_INIZIO).await {
		Ok(s) => s,
		Err(Ripiego(motivo)) => {
			segna_non_parte(&segno);
			return Err(Esito::Ripiego(motivo));
		}
	};
	let opzioni = OpzioniThread { cwd: r.cwd, istruzioni: r.istruzioni, mcp_url: r.mcp_url, autonomia: &r.server.autonomy };
	let thread = match s.apri_thread(riprendi, &opzioni).await {
		Ok(id) => id,
		Err(e) => {
			s.abbatti();
			let metodo = if riprendi.is_some() { "thread/resume" } else { "thread/start" };
			return Err(Esito::Ripiego(format!("{metodo}: {e}")));
		}
	};
	s.impronta.store(impronta(r), Ordering::SeqCst);
	sessioni.metti(r.chiave, &s);
	sessioni.metti(&thread, &s);
	Ok(s)
}

/// Il messaggio di una chat a Codex: nel processo della chat se c'è, se no in uno nuovo (stretta di mano, poi il thread
/// nuovo o quello di prima). Ciò che va storto prima che il thread sia aperto è un ripiego su `exec`.
///
/// Dalla revisione del 22/12 (#421): la ricerca e l'accensione stanno sotto un lucchetto per chiave (due messaggi ravvicinati,
/// un processo); un processo partito con un altro ambiente, altre istruzioni o un altro server MCP si riaccende e riprende il
/// thread; un turno di prima che non si ferma fa spegnere il processo e riprendere il thread in uno nuovo; il primo messaggio
/// di una chat nuova che non parte non lascia il suo processo acceso.
pub(crate) async fn turno_della_chat(sessioni: &Sessioni, r: &Richiesta<'_>, ascolto: Ascolto) -> Result<(), Esito> {
	let lucchetto = sessioni.lucchetto(r.chiave);
	let _tenuto = lucchetto.lock().await;
	let mut riprendi: Option<String> = r.riprendi.then(|| r.chiave.to_string());
	let mut s = match sessioni.trova(r.chiave) {
		Some(s) if s.impronta.load(Ordering::SeqCst) == impronta(r) => Some(s),
		Some(vecchia) => {
			riprendi = vecchia.thread().or(riprendi);
			sessioni.ferma_e_attendi(r.chiave).await;
			None
		}
		None => None,
	};
	let mut tentativi = 0;
	loop {
		let sessione = match s.take() {
			Some(s) => s,
			None => accendi(sessioni, r, riprendi.as_deref()).await?,
		};
		let nuova = riprendi.is_none() && sessione.turni_partiti.load(Ordering::SeqCst) == 0;
		let mut input = vec![testo_utente(r.testo)];
		input.extend(r.immagini.iter().map(|p| immagine_locale(p)));
		let limiti = !sessione.limiti_chiesti.swap(true, Ordering::SeqCst);
		match sessione.turno_in(input, r.model, r.effort, r.cwd, ascolto.clone()).await {
			Ok(()) => {
				// i limiti dell'abbonamento, una volta per processo, mentre il turno lavora (#354: si raccolgono e basta)
				if limiti {
					let s = sessione.clone();
					tokio::spawn(async move { s.chiedi_i_limiti().await });
				}
				return Ok(());
			}
			Err(ErroreTurno::Bloccato) if tentativi == 0 => {
				tentativi += 1;
				riprendi = sessione.thread().or(riprendi);
				sessioni.ferma_e_attendi(r.chiave).await;
				if !sessione.viva() {
					sessione.abbatti_e_attendi_uscita().await;
				}
			}
			Err(e) => {
				// il primo messaggio di una chat nuova non è partito: per la pagina la conversazione non esiste, e il processo
				// non serve più (il messaggio dopo apre un thread nuovo)
				let thread = if nuova {
					sessioni.ferma(r.chiave);
					None
				} else {
					if matches!(e, ErroreTurno::Bloccato) {
						sessioni.ferma_e_attendi(r.chiave).await;
					}
					sessione.thread().or(riprendi)
				};
				return Err(Esito::Errore { messaggio: e.to_string(), thread });
			}
		}
	}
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

	// ── #421, revisione del 22/12: i sette difetti, ciascuno con la prova che cadeva prima della correzione ──

	/// Una trascrizione fatta di pezzi delle trascrizioni vere (in una cartella temporanea): `taglia` toglie tutto ciò che
	/// viene dopo la prima riga che la contiene (compresa).
	fn trascrizione_composta(nome: &str, pezzi: &[(&str, Option<&str>)]) -> PathBuf {
		let mut righe = String::new();
		for (file, taglia) in pezzi {
			let t = std::fs::read_to_string(fixture(file)).unwrap();
			for l in t.lines() {
				if taglia.is_some_and(|x| l.contains(x)) {
					break;
				}
				righe.push_str(l);
				righe.push('\n');
			}
		}
		let dir = std::env::temp_dir().join(format!("reasonance-421-{nome}-{}", std::process::id()));
		std::fs::create_dir_all(&dir).unwrap();
		let p = dir.join("trascrizione.jsonl");
		std::fs::write(&p, righe).unwrap();
		p
	}

	fn server_finto(trascrizione: &std::path::Path) -> crate::recipe::SessionServer {
		crate::recipe::SessionServer {
			protocol: crate::recipe::SessionServerProtocol::CodexAppServer,
			args: vec![
				fixture("riproduci.mjs").to_string_lossy().into_owned(),
				trascrizione.to_string_lossy().into_owned(),
			],
			min_version: "0.0.0".into(),
			autonomy: yolo(),
		}
	}

	fn richiesta<'a>(
		server: &'a crate::recipe::SessionServer,
		chiave: &'a str,
		riprendi: bool,
		testo: &'a str,
		istruzioni: &'a str,
		envs: &'a [(String, String)],
	) -> Richiesta<'a> {
		Richiesta {
			chiave,
			riprendi,
			server,
			programma: "node",
			// una versione per prova: un app-server «non partito» in una prova non deve fermare le altre
			versione: None,
			envs,
			cwd: None,
			istruzioni,
			mcp_url: None,
			testo,
			immagini: &[],
			model: None,
			effort: None,
		}
	}

	/// Il thread della trascrizione `conversazione.jsonl`.
	fn thread_registrato() -> String {
		let t = std::fs::read_to_string(fixture("conversazione.jsonl")).unwrap();
		let r: Value = serde_json::from_str(t.lines().find(|l| l.contains("\"thread/started\"")).unwrap()).unwrap();
		r["msg"]["params"]["thread"]["id"].as_str().unwrap().to_string()
	}

	async fn fino_a_fine(sessioni: &Sessioni, chiave: &str) {
		let s = sessioni.trova(chiave).expect("la sessione c'è");
		fino_a_fine_turno(&s).await;
	}

	/// #7: finito il turno (e la sua grazia), chi lo ascoltava non riceve più niente: una riga fra un turno e l'altro (lo stderr con «refresh
	/// token») non deve finire nella chat come «accesso perso».
	#[tokio::test]
	async fn finito_il_turno_nessuno_ascolta_piu() {
		let a = yolo();
		let s = finto("conversazione.jsonl").await;
		s.apri_thread(None, &opzioni(&a)).await.unwrap();
		let (ascolta, _righe) = ascolto();
		s.turno(vec![testo_utente("ciao")], None, None, ascolta).await.unwrap();
		fino_a_fine_turno(&s).await;
		// seconda revisione: dopo la grazia (lo stderr subito dopo è ancora del turno) il turno riceve la `Fine`, e basta
		tokio::time::sleep(GRAZIA_FINE_TURNO + Duration::from_millis(300)).await;
		assert!(s.ascolto.lock().unwrap().is_none(), "l'ascolto del turno finito è ancora attaccato");
		assert!(matches!(_righe.lock().unwrap().last(), Some(AgentLine::Fine { thread: Some(_) })));
		s.abbatti();
	}

	/// #5: due messaggi ravvicinati della stessa chat, senza un processo acceso: un solo app-server.
	#[tokio::test]
	async fn due_invii_insieme_accendono_un_solo_app_server() {
		let server = server_finto(&fixture("conversazione.jsonl"));
		let sessioni = Sessioni::default();
		// ogni app-server finto scrive qui le richieste che riceve: gli `initialize` contano i processi accesi (lo stesso
		// thread registrato li farebbe sembrare uno solo nella mappa, e l'altro resterebbe orfano)
		let registro = std::env::temp_dir().join(format!("reasonance-421-insieme-{}.jsonl", std::process::id()));
		let _ = std::fs::remove_file(&registro);
		let envs = vec![("RIPRODUCI_REGISTRO".to_string(), registro.to_string_lossy().into_owned())];
		let (a1, _r1) = ascolto();
		let (a2, _r2) = ascolto();
		let r1 = richiesta(&server, "prov", false, "ciao", "x", &envs);
		let r2 = richiesta(&server, "prov", false, "dopo il ferma", "x", &envs);
		let (e1, e2) = tokio::join!(turno_della_chat(&sessioni, &r1, a1), turno_della_chat(&sessioni, &r2, a2));
		sessioni.abbatti_tutte();
		assert!(e1.is_ok() && e2.is_ok(), "{e1:?} {e2:?}");
		let accesi = std::fs::read_to_string(&registro).unwrap().matches("\"initialize\"").count();
		assert_eq!(accesi, 1, "due app-server per la stessa chat");
	}

	/// #6: la sessione riusata con istruzioni (o ambiente, o server MCP) diverse si riaccende e riprende il thread.
	#[tokio::test]
	async fn istruzioni_nuove_riaccendono_il_processo_e_riprendono_il_thread() {
		let p = trascrizione_composta("impronta", &[("conversazione.jsonl", None), ("ripresa.jsonl", None)]);
		let server = server_finto(&p);
		let sessioni = Sessioni::default();
		let thread = thread_registrato();
		let (a1, _r1) = ascolto();
		turno_della_chat(&sessioni, &richiesta(&server, "prov", false, "ciao", "prima", &[]), a1).await.unwrap();
		fino_a_fine(&sessioni, "prov").await;
		let pid1 = sessioni.trova(&thread).unwrap().pid();
		let (a2, righe2) = ascolto();
		turno_della_chat(&sessioni, &richiesta(&server, &thread, true, "ancora qui?", "dopo", &[]), a2).await.unwrap();
		fino_a_fine(&sessioni, &thread).await;
		let pid2 = sessioni.trova(&thread).unwrap().pid();
		sessioni.abbatti_tutte();
		assert_ne!(pid1, pid2, "il processo vecchio ha ricevuto il turno con le istruzioni nuove");
		assert!(metodi(&righe2).contains(&"turn/completed".to_string()));
	}

	/// #4: il turno di prima non finisce dopo `turn/interrupt`: il processo si spegne e il messaggio nuovo riparte in un
	/// processo nuovo che riprende il thread, invece di fallire per sempre.
	#[tokio::test]
	async fn un_turno_che_non_si_ferma_non_blocca_la_chat() {
		let p = trascrizione_composta(
			"bloccato",
			&[("conversazione.jsonl", Some("\"turn/steer\"")), ("ripresa.jsonl", None)],
		);
		let server = server_finto(&p);
		let sessioni = Sessioni::default();
		let thread = thread_registrato();
		let (a1, _r1) = ascolto();
		// la trascrizione è tagliata prima di turn/steer: il turno lento non finisce mai
		turno_della_chat(&sessioni, &richiesta(&server, "prov", false, "PROVA-LENTO 20", "x", &[]), a1).await.unwrap();
		let pid1 = sessioni.trova("prov").unwrap().pid();
		let (a2, righe2) = ascolto();
		let e = turno_della_chat(&sessioni, &richiesta(&server, &thread, true, "ancora qui?", "x", &[]), a2).await;
		assert!(e.is_ok(), "{e:?}");
		fino_a_fine(&sessioni, &thread).await;
		let pid2 = sessioni.trova(&thread).unwrap().pid();
		sessioni.abbatti_tutte();
		assert_ne!(pid1, pid2);
		assert!(metodi(&righe2).contains(&"turn/completed".to_string()));
		// seconda revisione: il turno bloccato ha avuto la sua fine (la chat non resta su «lavora»)
		assert!(
			_r1.lock().unwrap().iter().any(|l| matches!(l, AgentLine::Exit { .. })),
			"il turno bloccato non ha ricevuto la sua fine"
		);
	}

	/// #3: il primo messaggio di una chat nuova non parte (turn/start rifiutato): il processo non resta acceso orfano.
	#[tokio::test]
	async fn un_primo_messaggio_che_non_parte_non_lascia_il_processo_acceso() {
		let server = server_finto(&fixture("conversazione.jsonl"));
		let sessioni = Sessioni::default();
		let (a1, _r1) = ascolto();
		let e = turno_della_chat(&sessioni, &richiesta(&server, "prov", false, "non registrato", "x", &[]), a1).await;
		let quante = sessioni.quante();
		sessioni.abbatti_tutte();
		assert!(matches!(e, Err(Esito::Errore { thread: None, .. })), "{e:?}");
		assert_eq!(quante, 0, "il processo del messaggio che non è partito è rimasto acceso");
	}

	/// #2: gli override di turn/start restano sul thread. Dopo un modello e un livello scelti, «Automatico» manda i valori
	/// di serie (dalla configurazione di Codex, `config/read`), come faceva `exec` senza `-m` e senza `-c`.
	#[tokio::test]
	async fn automatico_dopo_un_modello_scelto_torna_ai_valori_di_serie() {
		let server = server_finto(&fixture("conversazione.jsonl"));
		let sessioni = Sessioni::default();
		let registro = std::env::temp_dir().join(format!("reasonance-421-richieste-{}.jsonl", std::process::id()));
		let _ = std::fs::remove_file(&registro);
		let envs = vec![("RIPRODUCI_REGISTRO".to_string(), registro.to_string_lossy().into_owned())];
		let (a1, _r1) = ascolto();
		let mut r1 = richiesta(&server, "prov", false, "ciao", "x", &envs);
		r1.model = Some("gpt-6.2-sol");
		r1.effort = Some("max");
		turno_della_chat(&sessioni, &r1, a1).await.unwrap();
		fino_a_fine(&sessioni, "prov").await;
		let (a2, _r2) = ascolto();
		turno_della_chat(&sessioni, &richiesta(&server, "prov", false, "PROVA-AZIONI", "x", &envs), a2).await.unwrap();
		fino_a_fine(&sessioni, "prov").await;
		sessioni.abbatti_tutte();
		let mandate: Vec<Value> = std::fs::read_to_string(&registro)
			.unwrap()
			.lines()
			.map(|l| serde_json::from_str(l).unwrap())
			.filter(|m: &Value| m["method"] == "turn/start")
			.collect();
		assert_eq!(mandate[0]["params"]["model"], "gpt-6.2-sol");
		assert_eq!(mandate[1]["params"]["model"], "finto", "{}", mandate[1]);
		assert_eq!(mandate[1]["params"]["effort"], "medium", "{}", mandate[1]);
	}

	// ── #421, seconda revisione ──

	/// #4: «Automatico» dopo una scelta, quando Codex non dice il modello di serie né con `config/read` né con `model/list`:
	/// lo dice un thread effimero (quello che avrebbe un thread nuovo adesso).
	#[tokio::test]
	async fn automatico_senza_config_ne_elenco_chiede_a_un_thread_effimero() {
		let t = std::fs::read_to_string(fixture("conversazione.jsonl")).unwrap();
		let righe: String = t
			.lines()
			.filter(|l| !l.contains("\"config/read\"") && !l.contains("\"model/list\""))
			.map(|l| format!("{l}\n"))
			.collect();
		let dir = std::env::temp_dir().join(format!("reasonance-421-effimero-{}", std::process::id()));
		std::fs::create_dir_all(&dir).unwrap();
		let p = dir.join("trascrizione.jsonl");
		std::fs::write(&p, righe).unwrap();
		let server = server_finto(&p);
		let sessioni = Sessioni::default();
		let registro = dir.join("richieste.jsonl");
		let _ = std::fs::remove_file(&registro);
		let envs = vec![("RIPRODUCI_REGISTRO".to_string(), registro.to_string_lossy().into_owned())];
		let (a1, _r1) = ascolto();
		let mut r1 = richiesta(&server, "prov", false, "ciao", "x", &envs);
		r1.model = Some("gpt-6.2-sol");
		turno_della_chat(&sessioni, &r1, a1).await.unwrap();
		fino_a_fine(&sessioni, "prov").await;
		let (a2, _r2) = ascolto();
		turno_della_chat(&sessioni, &richiesta(&server, "prov", false, "PROVA-AZIONI", "x", &envs), a2).await.unwrap();
		fino_a_fine(&sessioni, "prov").await;
		sessioni.abbatti_tutte();
		let mandate: Vec<Value> = std::fs::read_to_string(&registro)
			.unwrap()
			.lines()
			.map(|l| serde_json::from_str(l).unwrap())
			.filter(|m: &Value| m["method"] == "turn/start")
			.collect();
		assert_eq!(mandate[1]["params"]["model"], "finto", "{}", mandate[1]);
	}

	/// #5: lo stderr che arriva subito dopo la fine del turno è ancora del turno (con `exec` arrivava prima dell'uscita): la
	/// pagina ci cerca l'accesso perso. Poi il turno si chiude con `Fine`, e da lì nessuno ascolta.
	#[tokio::test]
	async fn lo_stderr_subito_dopo_il_turno_e_ancora_del_turno() {
		let server = server_finto(&fixture("conversazione.jsonl"));
		let sessioni = Sessioni::default();
		let envs = vec![("RIPRODUCI_STDERR_DOPO".to_string(), "access token could not be refreshed".to_string())];
		let (a1, r1) = ascolto();
		turno_della_chat(&sessioni, &richiesta(&server, "prov", false, "ciao", "x", &envs), a1).await.unwrap();
		fino_a_fine(&sessioni, "prov").await;
		for _ in 0..100 {
			if r1.lock().unwrap().iter().any(|l| matches!(l, AgentLine::Fine { .. })) {
				break;
			}
			tokio::time::sleep(Duration::from_millis(20)).await;
		}
		let s = sessioni.trova("prov").unwrap();
		let righe = r1.lock().unwrap().clone();
		sessioni.abbatti_tutte();
		assert!(
			righe.iter().any(|l| matches!(l, AgentLine::Stderr { line } if line.contains("could not be refreshed"))),
			"lo stderr subito dopo il turno non è arrivato al turno"
		);
		assert!(matches!(righe.last(), Some(AgentLine::Fine { .. })), "{righe:?}");
		assert!(s.ascolto.lock().unwrap().is_none());
	}

	/// #3: cambiata l'impronta, il processo vecchio è uscito davvero prima che quello nuovo riprenda il thread.
	#[cfg(unix)]
	#[tokio::test]
	async fn il_processo_vecchio_e_uscito_prima_della_ripresa() {
		let p = trascrizione_composta("uscito", &[("conversazione.jsonl", None), ("ripresa.jsonl", None)]);
		let server = server_finto(&p);
		let sessioni = Sessioni::default();
		let thread = thread_registrato();
		let (a1, _r1) = ascolto();
		turno_della_chat(&sessioni, &richiesta(&server, "prov", false, "ciao", "prima", &[]), a1).await.unwrap();
		fino_a_fine(&sessioni, "prov").await;
		let vecchio = sessioni.trova("prov").unwrap().pid().unwrap();
		let (a2, _r2) = ascolto();
		turno_della_chat(&sessioni, &richiesta(&server, &thread, true, "ancora qui?", "dopo", &[]), a2).await.unwrap();
		// SAFETY: kill(pid, 0) non manda segnali: dice solo se il processo (anche non ancora raccolto) c'è.
		let ancora = unsafe { libc::kill(vecchio as i32, 0) } == 0;
		sessioni.abbatti_tutte();
		assert!(!ancora, "il processo vecchio c'era ancora quando quello nuovo ha ripreso il thread");
	}
}
