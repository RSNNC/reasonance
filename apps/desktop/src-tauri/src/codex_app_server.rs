//! Codex con `codex app-server` (#421): UN processo per chat, acceso per tutta la chat, che parla JSON-RPC sullo stdio.
//!
//! Prima ogni messaggio a Codex lanciava un `codex exec` nuovo, che ripartiva da capo e moriva a fine turno; «Ferma» lo
//! uccideva. Con l'app-server il processo resta: `initialize` una volta, `thread/start` (o `thread/resume` con l'id salvato),
//! poi un `turn/start` per messaggio; «Ferma» è `turn/interrupt`. La ricetta lo dichiara (`sessionServer`), il nucleo lo
//! esegue qui; `launch` con `exec` resta il ripiego (`agent.rs`, `agent_start`).
//!
//! Lo schema del protocollo si genera dal binario (`codex app-server generate-json-schema`, 0.179.0). Le prove girano su
//! trascrizioni VERE (`packages/transport-contract/tests/fixtures/codex-app-server/`, registrate da
//! `e2e-tauri/strumenti/registra-codex-app-server.mjs` col finto modello) e, per la prova di forza, su un finto app-server con
//! stato (`finto-app-server.mjs`) fatto con le stesse forme.
//!
//! # Un attore per chat (quarta revisione, 22/12/2026)
//!
//! Ogni chat ha UN task, l'attore, con una coda (`mpsc`). Nella coda entrano, e l'attore li tratta in ordine e uno alla volta:
//! `Invia` (un messaggio della persona, da `agent_start`), `Ferma` (da `agent_interrupt`), `Chiudi` (da `agent_stop`), ogni
//! riga dello stdout e dello stderr del processo, la sua morte, e i tempi scaduti (la grazia di fine turno, l'attesa dopo
//! «Ferma»). L'attore è l'unico padrone del processo, del thread, del turno di adesso (con il suo id, anche fra `turn/start`
//! e `turn/started`), della «Ferma» in attesa, dell'impronta e di chi ascolta: niente lucchetti per chiave, niente segni
//! condivisi. Le chiavi di una chat (quella provvisoria della pagina e l'id del thread) portano allo stesso attore.
//!
//! Il ciclo di vita di un turno, per la pagina uguale a quello di `exec` (righe tradotte, poi UN `Exit`):
//! 1. `Invia` entra in fila. Se un turno è in corso, aspetta che finisca: mai due `turn/start` in volo, due messaggi insieme
//!    si mettono in fila (nessuno ferma l'altro).
//! 2. Tocca a lui: se il processo c'è ma con un'altra impronta (ambiente, istruzioni, server MCP, cartella), lo si spegne e
//!    si aspetta che sia uscito. Se non c'è, si accende (`initialize`, `initialized`, una `config/read` breve, poi
//!    `thread/start` o `thread/resume`). Ciò che va storto qui è un **ripiego** su `exec`: l'attore risponde e se ne va.
//!    Acceso il processo, il primo turno aspetta che Codex dica com'è andato l'avvio del server MCP di Reasonance
//!    (`mcpServer/startupStatus/updated`), al più `ATTESA_MCP`: Codex da solo aspetta circa un secondo (provato su 0.179 con
//!    un server lento, e `codex exec` fa lo stesso), poi comincia senza gli strumenti dell'anteprima.
//! 3. Subito prima di `turn/start` si guarda la «Ferma» in attesa: se c'è, il turno non parte. Poi `turn/start`; la risposta
//!    sblocca `agent_start`. L'id del turno arriva con `turn/started` o con la risposta, che deve averlo (senza, è un errore
//!    di protocollo: il turno non è partito); una «Ferma» arrivata prima parte appena c'è.
//! 4. Le notifiche del thread vanno a chi ascolta il turno, solo se il turno è partito. Un `turn/completed` conta solo se è
//!    del turno di adesso (stesso id, dopo `turn/started`); gli altri vanno solo nel log.
//! 5. Dopo il `turn/completed` del turno l'attore ascolta ancora `GRAZIA_FINE_TURNO` (lo stderr che arriva subito dopo è del
//!    turno, come con `exec` prima dell'uscita), poi manda `Exit { code: 0, thread }`, e il turno è chiuso. Ogni altra fine
//!    manda anch'essa UN `Exit`: il processo morto, il turno non partito (Ferma, `turn/start` rifiutato), la chiusura.
//! 6. Il `thread` dell'`Exit` è l'id vero quando il thread è ripreso o ha avuto un turno partito; `None` per una chat nuova
//!    il cui primo turno non è partito, e allora l'attore spegne il processo (un thread senza turni per la pagina non esiste).
//! 7. «Ferma» vale per il turno di adesso (`turn/interrupt`, se ha l'id; se no appena lo ha) e per quelli in fila. Se dopo
//!    `ATTESA_FINE_TURNO` il turno non è finito, il processo si spegne (aspettando che esca) e il turno riceve l'`Exit`.
//! 8. `Chiudi` (la chat lasciata, `agent_stop`) spegne il processo: il turno e quelli in fila ricevono l'`Exit`, l'attore se
//!    ne va. All'uscita dell'app `abbatti_tutte` spegne i processi di tutti.
//! 9. Fra un turno e l'altro nessuno ascolta: le righe vanno solo nel log del processo.
//!
//! Limite noto: un `turn/completed` arrivato prima della risposta a `turn/start` si tiene da parte e vale solo se il suo id è
//! quello della risposta. Se la risposta è un errore, non dice l'id o non arriva, il completamento si scarta e il turno è «non
//! partito», anche se Codex l'aveva finito; senza l'id, o senza risposta, il processo si spegne e il messaggio dopo riprende il
//! thread.
//!
//! Il ripiego: va a `exec` solo il messaggio che ha provato ad aprire il processo. I messaggi in fila dietro di lui (oggi solo
//! da corse come un doppio clic o «Riprova»: la pagina non manda mentre l'AI lavora, #396) ricevono la riga del turno non
//! partito e la loro uscita; quelli con «Ferma», l'uscita come fermati.
//!
//! # Un messaggio scritto mentre Codex lavora (#396)
//!
//! `turn/steer` (`threadId`, `expectedTurnId`, `input`) fa entrare il messaggio nel turno in corso, subito: la risposta porta lo stesso
//! `turnId`, il comando in corso finisce e il messaggio è letto alla richiesta al modello dopo (provato il 24/12/2026 su Codex 0.180.0:
//! un solo `turn/completed`). Non c'è niente da aspettare né da ritirare. Se il turno è appena finito, o l'id non è quello di adesso,
//! Codex risponde `-32600` («no active turn to steer», «expected active turn id …»): `Sessioni::steer` dice `NessunTurno` e la pagina manda il
//! messaggio come un turno nuovo (`turn/start`, in fila come sempre). Nessuna fila nel server: se serve la tiene la pagina.
//!
//! **Gli eventi si attribuiscono per `turnId`, mai al turno di adesso.** Dopo `turn/interrupt` il comando in corso finisce comunque e il suo
//! `item/completed` arriva secondi dopo, col `turnId` vecchio, quando «Ferma e manda ora» ha già aperto il turno nuovo: una notifica con un
//! `turnId` che non è quello del turno di adesso va solo nel log (`notifica`, `leggi`).
//!
//! «Automatico» (il modello lo manda la pagina, il primo di `codex debug models`): se in questo thread è stato mandato un
//! modello o un livello scelti, o il thread è ripreso, Codex terrebbe l'ultimo livello (anche `codex exec resume` lo tiene,
//! provato su 0.179): l'attore manda quello di `config.toml` (`model_reasoning_effort`, dalla `config/read`) o, se non c'è,
//! quello di serie del modello che dice la pagina (`effortDiSerie`). Senza nessuno dei due lo scrive nel registro.

use crate::agent::AgentLine;
use crate::parola;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Child;
use tokio::sync::{mpsc, oneshot};

/// Chi ascolta un turno (il `Channel` della pagina, uno per messaggio).
pub(crate) type Ascolto = Arc<dyn Fn(AgentLine) + Send + Sync>;

/// Quanto si aspetta la risposta a `initialize`: oltre, l'app-server «non risponde» e si ripiega su `exec`.
pub(crate) const ATTESA_INIZIO: Duration = Duration::from_secs(15);
/// Quanto si aspetta la risposta a `thread/start`, `thread/resume`, `turn/start` (nelle prove meno: il caso della risposta
/// che non arriva non deve durare un minuto).
#[cfg(not(test))]
const ATTESA_RICHIESTA: Duration = Duration::from_secs(60);
#[cfg(test)]
const ATTESA_RICHIESTA: Duration = Duration::from_secs(4);
/// Quanto si aspetta, prima del primo turno di un processo, che il server MCP di Reasonance (l'anteprima) sia collegato
/// (`mcpServer/startupStatus/updated`): Codex da solo aspetta circa un secondo, poi il turno parte senza i suoi strumenti. Oltre,
/// il turno parte lo stesso e il registro lo dice (nelle prove meno).
#[cfg(not(test))]
const ATTESA_MCP: Duration = Duration::from_secs(10);
#[cfg(test)]
const ATTESA_MCP: Duration = Duration::from_millis(1500);
/// Il nome del server MCP di Reasonance nella configurazione di Codex (`mcp_inject::codex_mcp_args`).
const NOME_MCP: &str = "reasonance_browser";
/// Quanto si aspetta `config/read` (una volta per processo; se non risponde, niente).
const ATTESA_CONFIG: Duration = Duration::from_secs(3);
/// Quanto ha un turno fermato per finire dopo `turn/interrupt`, prima che il processo si spenga.
const ATTESA_FINE_TURNO: Duration = Duration::from_secs(10);
/// Dopo `turn/completed` il turno ascolta ancora un poco: lo stderr che arriva subito dopo è suo.
const GRAZIA_FINE_TURNO: Duration = Duration::from_millis(500);
/// Quanto si aspetta che un processo spento sia uscito davvero, prima che un altro riprenda il suo thread.
const ATTESA_USCITA: Duration = Duration::from_secs(5);

const CLIENT_NAME: &str = "reasonance";

/// Tutto ciò che serve a un messaggio, da `agent_start` e dalla ricetta.
#[derive(Clone)]
pub(crate) struct Richiesta {
	pub chiave: String,
	pub riprendi: bool,
	pub programma: String,
	pub args: Vec<String>,
	pub min_version: String,
	pub autonomia: crate::recipe::Autonomia,
	pub versione: Option<String>,
	pub envs: Vec<(String, String)>,
	pub cwd: Option<String>,
	pub istruzioni: String,
	pub mcp_url: Option<String>,
	pub testo: String,
	pub immagini: Vec<String>,
	/// La cartella delle immagini di questo messaggio (`agent.rs`, `allega_per_il_messaggio`): la toglie l'attore a turno
	/// finito, o quando il messaggio va a `exec`.
	pub allegati: Option<std::path::PathBuf>,
	pub model: Option<String>,
	pub effort: Option<String>,
	/// Il livello di serie del modello che parte, come lo dice la pagina (`codex debug models`).
	pub effort_di_serie: Option<String>,
}

/// Il ripiego su `exec`, con il perché (per il registro).
#[derive(Debug, Clone)]
pub(crate) struct Ripiego(pub String);

type Risposta = oneshot::Sender<Result<(), Ripiego>>;

enum Msg {
	Invia(Box<Richiesta>, Ascolto, Risposta),
	Ferma,
	Chiudi(Option<oneshot::Sender<()>>),
	Riga(u64, String),
	Stderr(u64, String),
	Morto(u64),
	Grazia(u64),
	TempoFineTurno(u64),
	#[allow(dead_code)]
	Richiedi(String, Value, oneshot::Sender<Result<Value, String>>),
	/// Un messaggio scritto mentre il turno lavora (#396): `turn/steer`.
	Steer(Steer, oneshot::Sender<Result<EsitoSteer, String>>),
}

/// Un messaggio scritto mentre Codex lavora (#396): il testo, le immagini già scritte su disco e la loro cartella (si toglie a fine turno).
pub(crate) struct Steer {
	pub testo: String,
	pub immagini: Vec<String>,
	pub allegati: Option<std::path::PathBuf>,
}

/// Come è andato `turn/steer`: il messaggio è dentro il turno in corso, o non c'era un turno a cui darlo (la pagina lo manda come turno nuovo).
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum EsitoSteer {
	Preso,
	NessunTurno,
}

/// La maniglia di un attore: la sua coda, e il figlio (perché l'uscita dell'app lo possa spegnere senza aspettarlo).
#[derive(Clone)]
struct Maniglia {
	id: u64,
	tx: mpsc::UnboundedSender<Msg>,
	figlio: Arc<Mutex<Option<Child>>>,
	/// L'account del processo vivo: il valore di `CODEX_HOME` con cui è partito, o vuoto per quello di sempre (`casa_dell_account`). Vale
	/// finché `figlio` c'è: serve a `cli_limiti` per non accendere un secondo app-server sullo stesso account (#354).
	account: Arc<Mutex<Option<String>>>,
}

/// L'account di un processo, dall'ambiente con cui parte: `CODEX_HOME` di un account aggiunto (#373), vuoto per quello di sempre.
pub(crate) fn casa_dell_account(envs: &[(String, String)]) -> String {
	envs.iter().find(|(k, _)| k == "CODEX_HOME").map(|(_, v)| v.clone()).unwrap_or_default()
}

static PROSSIMO_ATTORE: AtomicU64 = AtomicU64::new(1);

/// Gli attori vivi, per chiave di chat (la provvisoria e l'id del thread portano allo stesso).
#[derive(Default)]
pub struct Sessioni {
	mappa: Arc<Mutex<HashMap<String, Maniglia>>>,
}

impl Sessioni {
	fn attore(&self, chiave: &str) -> Maniglia {
		let mut mappa = self.mappa.lock().unwrap();
		if let Some(m) = mappa.get(chiave).filter(|m| !m.tx.is_closed()) {
			return m.clone();
		}
		let (tx, rx) = mpsc::unbounded_channel();
		let m = Maniglia {
			id: PROSSIMO_ATTORE.fetch_add(1, Ordering::SeqCst),
			tx: tx.clone(),
			figlio: Arc::new(Mutex::new(None)),
			account: Arc::new(Mutex::new(None)),
		};
		mappa.insert(chiave.to_string(), m.clone());
		let attore = Attore::nuovo(chiave, rx, tx, self.mappa.clone(), m.clone());
		tokio::spawn(attore.vivi());
		m
	}

	/// Un messaggio della persona. Torna quando il turno è partito (o non partirà: fermato, rifiutato, chiuso: allora la pagina
	/// ha già ricevuto le sue righe e l'`Exit`); `Err` = ripiego su `exec`, e la pagina non ha ricevuto niente.
	pub(crate) async fn invia(&self, r: Richiesta, ascolto: Ascolto) -> Result<(), Ripiego> {
		for _ in 0..3 {
			let m = self.attore(&r.chiave);
			let (tx, rx) = oneshot::channel();
			if m.tx.send(Msg::Invia(Box::new(r.clone()), ascolto.clone(), tx)).is_err() {
				continue;
			}
			match rx.await {
				Ok(esito) => return esito,
				// l'attore stava chiudendo e il messaggio non l'ha visto: lo prende un attore nuovo
				Err(_) => continue,
			}
		}
		Err(Ripiego("l'attore della chat non risponde".into()))
	}

	/// C'è un processo di chat vivo per questo account (`casa_dell_account`)? Allora i limiti li dice già lui, a ogni turno (`account/rateLimits/read`
	/// e `updated`), e chi li chiede a parte (`cli_limiti`) non deve accendere un secondo `codex app-server` sulla stessa casa: due processi sullo
	/// stesso `CODEX_HOME` possono rinnovare l'accesso insieme, e il secondo invalida il primo.
	pub(crate) fn account_vivo(&self, casa: &str) -> bool {
		let tutte: Vec<Maniglia> = self.mappa.lock().unwrap().values().cloned().collect();
		tutte.iter().any(|m| {
			m.figlio.lock().unwrap().is_some() && m.account.lock().unwrap().as_deref() == Some(casa)
		})
	}

	/// Un messaggio scritto mentre Codex lavora (#396): entra nel turno in corso (`turn/steer`). `NessunTurno` se non c'è un turno, o non è più
	/// quello (appena finito, fermato): chi chiama lo manda come messaggio nuovo. `Err` = l'app-server ha rifiutato per altro, o è uscito.
	pub(crate) async fn steer(&self, chiave: &str, s: Steer) -> Result<EsitoSteer, String> {
		let m = self.mappa.lock().unwrap().get(chiave).cloned();
		let Some(m) = m else { return Ok(EsitoSteer::NessunTurno) };
		let (tx, rx) = oneshot::channel();
		if m.tx.send(Msg::Steer(s, tx)).is_err() {
			return Ok(EsitoSteer::NessunTurno);
		}
		rx.await.unwrap_or(Ok(EsitoSteer::NessunTurno))
	}

	/// «Ferma» per la chat di questa chiave: `true` se la chat ha un attore (allora non c'è un `exec` da fermare).
	pub(crate) fn ferma(&self, chiave: &str) -> bool {
		let m = self.mappa.lock().unwrap().get(chiave).cloned();
		m.is_some_and(|m| m.tx.send(Msg::Ferma).is_ok())
	}

	/// La chat lasciata: l'attore spegne il processo e se ne va. Idempotente.
	pub(crate) fn chiudi(&self, chiave: &str) -> bool {
		let m = self.mappa.lock().unwrap().get(chiave).cloned();
		m.is_some_and(|m| m.tx.send(Msg::Chiudi(None)).is_ok())
	}

	/// Come `chiudi`, e aspetta che l'attore abbia finito (le prove).
	#[cfg(test)]
	pub(crate) async fn chiudi_e_attendi(&self, chiave: &str) {
		let m = self.mappa.lock().unwrap().get(chiave).cloned();
		if let Some(m) = m {
			let (tx, rx) = oneshot::channel();
			if m.tx.send(Msg::Chiudi(Some(tx))).is_ok() {
				let _ = rx.await;
			}
		}
	}

	/// All'uscita dell'app: ogni processo si spegne con il suo albero, aspettando; poi gli attori se ne vanno.
	pub(crate) fn abbatti_tutte(&self) {
		let tutte: Vec<Maniglia> = self.mappa.lock().unwrap().drain().map(|(_, m)| m).collect();
		let mut viste = HashSet::new();
		for m in tutte {
			if !viste.insert(m.id) {
				continue;
			}
			if let Some(f) = m.figlio.lock().unwrap().take() {
				crate::processi::abbatti_albero_e_aspetta(f);
			}
			let _ = m.tx.send(Msg::Chiudi(None));
		}
	}

	#[cfg(test)]
	pub(crate) fn quante(&self) -> usize {
		self.mappa.lock().unwrap().values().map(|m| m.id).collect::<HashSet<_>>().len()
	}

	#[cfg(test)]
	pub(crate) fn pid(&self, chiave: &str) -> Option<u32> {
		let m = self.mappa.lock().unwrap().get(chiave).cloned()?;
		let f = m.figlio.lock().unwrap();
		f.as_ref().and_then(|c| c.id())
	}

	#[cfg(test)]
	pub(crate) async fn richiedi(&self, chiave: &str, metodo: &str, params: Value) -> Result<Value, String> {
		let m = self.mappa.lock().unwrap().get(chiave).cloned().ok_or("nessun attore")?;
		let (tx, rx) = oneshot::channel();
		m.tx.send(Msg::Richiedi(metodo.into(), params, tx)).map_err(|_| "attore finito")?;
		rx.await.map_err(|_| "attore finito".to_string())?
	}
}

/// Che cosa si aspetta dalla risposta a una richiesta.
enum Scopo {
	/// la aspetta l'attore stesso (`pompa`)
	Interno,
	/// i limiti dell'abbonamento: vanno alla pagina, se un turno ascolta
	Limiti,
	Esterna(oneshot::Sender<Result<Value, String>>),
}

struct Turno {
	seq: u64,
	ascolto: Ascolto,
	allegati: Option<std::path::PathBuf>,
	/// Le cartelle delle immagini dei messaggi che sono entrati con `turn/steer` (#396): si tolgono a fine turno come la sua.
	allegati_steer: Vec<std::path::PathBuf>,
	/// L'id di Codex, dalla risposta a `turn/start` o da `turn/started`.
	id: Option<String>,
	/// `turn/start` è partito.
	partito: bool,
	/// «Ferma» prima dell'id (o prima di `turn/start`).
	ferma: bool,
	/// Il suo `turn/completed` è arrivato: è nella grazia.
	finito: bool,
	/// `turn/interrupt` è partito (#396): il turno si sta chiudendo e non prende più messaggi.
	interrotto: bool,
	/// Un `turn/completed` arrivato prima che si sapesse l'id del turno: si confronta quando arriva la risposta a turn/start.
	completo_in_attesa: Option<(Option<String>, String)>,
}

struct InFila {
	r: Box<Richiesta>,
	ascolto: Ascolto,
	risposta: Risposta,
	ferma: bool,
}

struct Attore {
	chiave: String,
	rx: mpsc::UnboundedReceiver<Msg>,
	tx: mpsc::UnboundedSender<Msg>,
	mappa: Arc<Mutex<HashMap<String, Maniglia>>>,
	maniglia: Maniglia,
	scrivi: Option<mpsc::UnboundedSender<String>>,
	/// La generazione del processo: le righe di un processo spento non contano.
	generazione: u64,
	vivo: bool,
	prossimo: u64,
	attese: HashMap<u64, Scopo>,
	risposte: HashMap<u64, Result<Value, Value>>,
	thread: Option<String>,
	ripreso: bool,
	turni_nel_thread: u64,
	esplicito: bool,
	impronta: Option<u64>,
	livello_config: Option<String>,
	avvisato_livello: bool,
	limiti_chiesti: bool,
	turno: Option<Turno>,
	/// Gli id dei turni già finiti in questo processo: un loro `turn/completed` ripetuto va solo nel log.
	finiti: HashSet<String>,
	seq: u64,
	fila: VecDeque<InFila>,
	chiuso: bool,
	/// Lo stato di avvio del server MCP di Reasonance nel thread di questo processo (`starting`, `ready`, `failed`,
	/// `cancelled`); `None` finché Codex non lo dice.
	mcp: Option<String>,
}

/// L'impronta di ciò con cui un processo parte e apre il thread.
fn impronta(r: &Richiesta) -> u64 {
	use std::hash::{Hash, Hasher};
	let mut h = std::collections::hash_map::DefaultHasher::new();
	let mut envs: Vec<&(String, String)> = r.envs.iter().collect();
	envs.sort();
	envs.hash(&mut h);
	r.istruzioni.hash(&mut h);
	r.mcp_url.hash(&mut h);
	r.cwd.hash(&mut h);
	r.programma.hash(&mut h);
	h.finish()
}

fn scelto(v: &Option<String>) -> Option<String> {
	v.as_deref().filter(|v| !v.is_empty() && *v != "default").map(str::to_string)
}

impl Attore {
	fn nuovo(
		chiave: &str,
		rx: mpsc::UnboundedReceiver<Msg>,
		tx: mpsc::UnboundedSender<Msg>,
		mappa: Arc<Mutex<HashMap<String, Maniglia>>>,
		maniglia: Maniglia,
	) -> Attore {
		Attore {
			chiave: chiave.into(),
			rx,
			tx,
			mappa,
			maniglia,
			scrivi: None,
			generazione: 0,
			vivo: false,
			prossimo: 1,
			attese: HashMap::new(),
			risposte: HashMap::new(),
			thread: None,
			ripreso: false,
			turni_nel_thread: 0,
			esplicito: false,
			impronta: None,
			livello_config: None,
			avvisato_livello: false,
			limiti_chiesti: false,
			turno: None,
			finiti: HashSet::new(),
			seq: 0,
			fila: VecDeque::new(),
			chiuso: false,
			mcp: None,
		}
	}

	async fn vivi(mut self) {
		while !self.chiuso {
			if self.turno.is_none()
				&& let Some(x) = self.fila.pop_front()
			{
				self.esegui(x).await;
				continue;
			}
			let Some(m) = self.rx.recv().await else { break };
			self.tratta(m).await;
		}
		self.chiudi_tutto();
		// prima la coda si chiude e l'attore esce dalle chiavi; le `Invia` rimaste senza risposta le riprende `invia` con un
		// attore nuovo (la loro risposta cade qui)
		self.rx.close();
		let id = self.maniglia.id;
		self.mappa.lock().unwrap().retain(|_, m| m.id != id);
		while self.rx.try_recv().is_ok() {}
	}

	// ── il processo ──

	fn manda(&self, msg: Value) {
		if let Some(s) = &self.scrivi {
			let _ = s.send(msg.to_string());
		}
	}

	fn richiesta(&mut self, metodo: &str, params: Value, scopo: Scopo) -> u64 {
		let id = self.prossimo;
		self.prossimo += 1;
		self.attese.insert(id, scopo);
		self.manda(json!({ "method": metodo, "id": id, "params": params }));
		id
	}

	/// Aspetta la risposta `id`, trattando intanto ogni altro messaggio della coda (le `Invia` vanno in fila).
	async fn pompa(&mut self, id: u64, entro: Duration) -> Result<Value, Mancata> {
		let scadenza = tokio::time::Instant::now() + entro;
		loop {
			if let Some(r) = self.risposte.remove(&id) {
				return r.map_err(|e| {
					Mancata::Errore(e.get("message").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| e.to_string()))
				});
			}
			if !self.vivo {
				return Err(Mancata::Errore("l'app-server è uscito".into()));
			}
			if self.chiuso {
				return Err(Mancata::Errore("la chat è stata chiusa".into()));
			}
			match tokio::time::timeout_at(scadenza, self.rx.recv()).await {
				Ok(Some(m)) => self.tratta(m).await,
				Ok(None) => return Err(Mancata::Errore("coda chiusa".into())),
				Err(_) => {
					self.attese.remove(&id);
					return Err(Mancata::Scaduta(format!("nessuna risposta in {} s", entro.as_secs())));
				}
			}
		}
	}

	fn accendi(&mut self, r: &Richiesta) -> Result<(), Ripiego> {
		let mut comando = crate::processi::comando_tokio_albero(&r.programma);
		comando
			.args(&r.args)
			.envs(r.envs.iter().map(|(k, v)| (k.as_str(), v.as_str())))
			.stdin(Stdio::piped())
			.stdout(Stdio::piped())
			.stderr(Stdio::piped())
			.kill_on_drop(true);
		if let Some(dir) = &r.cwd {
			comando.current_dir(dir);
		}
		let mut figlio = comando
			.spawn()
			.map_err(|e| Ripiego(format!("`{} {}` non parte: {e}", r.programma, r.args.join(" "))))?;
		let stdin = figlio.stdin.take().ok_or_else(|| Ripiego("nessuno stdin".into()))?;
		let stdout = figlio.stdout.take().ok_or_else(|| Ripiego("nessuno stdout".into()))?;
		let stderr = figlio.stderr.take().ok_or_else(|| Ripiego("nessuno stderr".into()))?;
		*self.maniglia.figlio.lock().unwrap() = Some(figlio);
		*self.maniglia.account.lock().unwrap() = Some(casa_dell_account(&r.envs));
		self.generazione += 1;
		let generazione = self.generazione;
		let (scrivi, mut da_scrivere) = mpsc::unbounded_channel::<String>();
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
		let tx = self.tx.clone();
		tokio::spawn(async move {
			let mut righe = BufReader::new(stderr).lines();
			while let Ok(Some(l)) = righe.next_line().await {
				if tx.send(Msg::Stderr(generazione, l)).is_err() {
					break;
				}
			}
		});
		let tx = self.tx.clone();
		tokio::spawn(async move {
			let mut righe = BufReader::new(stdout).lines();
			while let Ok(Some(l)) = righe.next_line().await {
				if tx.send(Msg::Riga(generazione, l)).is_err() {
					break;
				}
			}
			let _ = tx.send(Msg::Morto(generazione));
		});
		self.scrivi = Some(scrivi);
		self.vivo = true;
		self.prossimo = 1;
		self.attese.clear();
		self.risposte.clear();
		self.limiti_chiesti = false;
		self.livello_config = None;
		Ok(())
	}

	/// Spegne il processo senza aspettare (le sue righe dopo non contano più).
	fn spegni(&mut self) {
		if let Some(f) = self.maniglia.figlio.lock().unwrap().take() {
			crate::processi::abbatti_albero(f);
		}
		self.dimentica_il_processo();
	}

	/// Spegne il processo e aspetta che sia uscito: chi riprende il thread subito dopo non lo trova ancora aperto.
	async fn spegni_e_attendi(&mut self) {
		let f = self.maniglia.figlio.lock().unwrap().take();
		if let Some(f) = f {
			crate::processi::abbatti_albero_e_attendi(f, ATTESA_USCITA).await;
		}
		self.dimentica_il_processo();
	}

	fn dimentica_il_processo(&mut self) {
		self.vivo = false;
		self.scrivi = None;
		self.generazione += 1;
		self.impronta = None;
		self.finiti.clear();
		for (_, s) in self.attese.drain() {
			if let Scopo::Esterna(tx) = s {
				let _ = tx.send(Err("l'app-server è uscito".into()));
			}
		}
	}

	/// La chat nuova il cui primo turno non è partito: il thread non ha turni, per la pagina non esiste; il processo si spegne.
	fn dimentica_il_thread_vuoto(&mut self) {
		if !self.ripreso && self.turni_nel_thread == 0 {
			if let Some(t) = self.thread.take() {
				let id = self.maniglia.id;
				let chiave = self.chiave.clone();
				self.mappa.lock().unwrap().retain(|k, m| !(m.id == id && *k == t && *k != chiave));
			}
			self.spegni();
		}
	}

	fn thread_per_l_uscita(&self) -> Option<String> {
		if self.ripreso || self.turni_nel_thread > 0 { self.thread.clone() } else { None }
	}

	fn chiudi_il_turno(&mut self, code: Option<i32>) {
		if let Some(t) = self.turno.take() {
			togli_gli_allegati(&t.allegati);
			for a in &t.allegati_steer {
				let _ = std::fs::remove_dir_all(a);
			}
			(t.ascolto)(AgentLine::Exit { code, thread: self.thread_per_l_uscita(), chat: true });
		}
	}

	fn chiudi_tutto(&mut self) {
		self.spegni();
		self.chiudi_il_turno(None);
		while let Some(x) = self.fila.pop_front() {
			togli_gli_allegati(&x.r.allegati);
			(x.ascolto)(AgentLine::Exit { code: None, thread: self.thread_per_l_uscita(), chat: true });
			let _ = x.risposta.send(Ok(()));
		}
	}

	// ── un messaggio della persona ──

	async fn esegui(&mut self, x: InFila) {
		let InFila { r, ascolto, risposta, ferma } = x;
		self.seq += 1;
		self.turno = Some(Turno {
			seq: self.seq,
			ascolto: ascolto.clone(),
			allegati: r.allegati.clone(),
			allegati_steer: Vec::new(),
			id: None,
			partito: false,
			ferma,
			finito: false,
			interrotto: false,
			completo_in_attesa: None,
		});
		let impronta = impronta(&r);
		if self.vivo && self.impronta != Some(impronta) {
			// partito con altro (ambiente, istruzioni, server MCP): si riaccende e si riprende il thread
			self.spegni_e_attendi().await;
		}
		if !self.vivo {
			if let Err(ripiego) = self.apri(&r).await {
				if self.chiuso {
					// la chat è stata chiusa mentre il processo si accendeva: il turno ha già avuto la sua uscita (non è un ripiego)
					let _ = risposta.send(Ok(()));
					return;
				}
				// il turno va a `exec`: qui non riceve niente, e l'attore se ne va (Ferma e Chiudi tornano a `exec`). Se ha avuto
				// «Ferma», non va da nessuna parte: riceve la sua uscita, fermato
				let fermato = self.turno.as_ref().is_some_and(|t| t.ferma);
				if fermato {
					self.chiudi_il_turno(None);
				} else if let Some(t) = self.turno.take() {
					togli_gli_allegati(&t.allegati);
				}
				self.spegni();
				self.chiuso = true;
				let _ = risposta.send(if fermato { Ok(()) } else { Err(ripiego.clone()) });
				// i messaggi in fila dietro di lui (un doppio clic, «Riprova»: la pagina non manda mentre l'AI lavora, #396) non
				// partono: la riga del turno non partito con il perché, e la loro uscita; quelli con «Ferma», l'uscita e basta
				while let Some(x) = self.fila.pop_front() {
					togli_gli_allegati(&x.r.allegati);
					if !x.ferma {
						(x.ascolto)(AgentLine::Stdout { line: parola!("rust_codex_turno_non_partito", e = &ripiego.0) });
					}
					let thread = if x.r.riprendi { Some(x.r.chiave.clone()) } else { self.thread_per_l_uscita() };
					(x.ascolto)(AgentLine::Exit { code: None, thread, chat: true });
					let _ = x.risposta.send(Ok(()));
				}
				return;
			}
			self.impronta = Some(impronta);
			// il primo turno del processo parte quando gli strumenti dell'anteprima ci sono (o non ci saranno)
			if r.mcp_url.is_some() {
				self.aspetta_il_server_mcp(&ascolto).await;
			}
		}
		if self.chiuso || self.turno.is_none() {
			let _ = risposta.send(Ok(()));
			return;
		}
		// «Ferma» arrivata mentre il messaggio partiva: il turno non parte
		if self.turno.as_ref().is_some_and(|t| t.ferma) {
			self.dimentica_il_thread_vuoto();
			self.chiudi_il_turno(None);
			let _ = risposta.send(Ok(()));
			return;
		}
		let thread = self.thread.clone().unwrap_or_default();
		let model = scelto(&r.model);
		let mut effort = scelto(&r.effort);
		// «Automatico» su un thread che ha già avuto un modello o un livello mandati, o ripreso: il livello di serie, in chiaro
		let serve_il_livello = effort.is_none() && (self.esplicito || self.ripreso);
		if model.is_some() || effort.is_some() {
			self.esplicito = true;
		}
		if serve_il_livello {
			effort = self.livello_config.clone().or_else(|| scelto(&r.effort_di_serie));
			if effort.is_none() && !self.avvisato_livello {
				self.avvisato_livello = true;
				ascolto(AgentLine::Registro { testo: parola!("rust_codex_livello_di_serie_sconosciuto") });
			}
		}
		let mut input = vec![testo_utente(&r.testo)];
		input.extend(r.immagini.iter().map(|p| immagine_locale(p)));
		if let Some(t) = self.turno.as_mut() {
			t.partito = true;
		}
		let id = self.richiesta("turn/start", parametri_turno(&thread, input, model.as_deref(), effort.as_deref()), Scopo::Interno);
		// la risposta a turn/start porta l'id del turno: senza, è un errore di protocollo (il turno non è partito)
		let esito = match self.pompa(id, ATTESA_RICHIESTA).await {
			Ok(v) => match v.pointer("/turn/id").and_then(Value::as_str) {
				Some(id) => Ok(id.to_string()),
				None => Err(Mancata::Protocollo("la risposta a turn/start non dice l'id del turno".into())),
			},
			Err(e) => Err(e),
		};
		match esito {
			Ok(dalla_risposta) => {
				let da_fermare = match self.turno.as_mut() {
					Some(t) if !t.finito => {
						if t.id.is_none() {
							t.id = Some(dalla_risposta.clone());
						}
						if t.ferma { t.id.clone().map(|id| (id, t.seq)) } else { None }
					}
					_ => None,
				};
				if let Some((id, seq)) = da_fermare {
					self.interrompi(&id, seq);
				}
				// il turno è partito: conta prima che la sua uscita possa partire (porta il thread)
				self.turni_nel_thread += 1;
				// un turn/completed arrivato prima di questa risposta, tenuto da parte: vale solo se è di questo turno
				let tenuto = self.turno.as_mut().and_then(|t| t.completo_in_attesa.take());
				if let Some((id_suo, riga)) = tenuto {
					if id_suo.as_deref() == Some(dalla_risposta.as_str()) {
						self.completa_il_turno(id_suo, riga);
					} else {
						eprintln!("[codex app-server] turn/completed di un altro turno ({id_suo:?}): solo nel log");
					}
				}
				let _ = risposta.send(Ok(()));
				if !self.limiti_chiesti {
					self.limiti_chiesti = true;
					self.richiesta("account/rateLimits/read", Value::Null, Scopo::Limiti);
				}
			}
			Err(e) => {
				// il turno non è partito; un completamento tenuto da parte si scarta (limite noto, in cima al file)
				if let Some(t) = self.turno.as_mut() {
					t.completo_in_attesa = None;
				}
				// nessuna risposta in tempo (Codex potrebbe farlo partire dopo) o una risposta senza l'id del turno (il processo non
				// segue il protocollo): il processo si spegne (aspettando che esca) e il messaggio dopo riprende il thread in uno
				// nuovo. Un errore vero, invece, vuol dire che il turno non è partito: il processo resta
				if matches!(e, Mancata::Scaduta(_) | Mancata::Protocollo(_)) && self.vivo && !self.chiuso {
					self.spegni_e_attendi().await;
				}
				// il turno non è partito: come quando `codex exec` usciva subito (se è già chiuso, l'ha chiuso la morte)
				if let Some(t) = self.turno.as_ref()
					&& !self.chiuso
				{
					(t.ascolto)(AgentLine::Stdout { line: parola!("rust_codex_turno_non_partito", e = e) });
				}
				if self.turno.is_some() {
					self.dimentica_il_thread_vuoto();
					self.chiudi_il_turno(None);
				}
				let _ = risposta.send(Ok(()));
			}
		}
	}

	/// Accende il processo e apre il thread. Ciò che va storto è un ripiego.
	async fn apri(&mut self, r: &Richiesta) -> Result<(), Ripiego> {
		if let Some(v) = r.versione.as_deref().filter(|v| crate::versione::troppo_vecchia(v, &r.min_version)) {
			return Err(Ripiego(format!(
				"{} {v} è più vecchia di {}, la prima con `{}`",
				r.programma,
				r.min_version,
				r.args.join(" ")
			)));
		}
		let segno = format!("{}@{}", r.programma, r.versione.as_deref().unwrap_or("?"));
		if non_parte(&segno) {
			return Err(Ripiego(format!(
				"`{} {}` non è partito prima: niente nuovi tentativi fino al riavvio",
				r.programma,
				r.args.join(" ")
			)));
		}
		self.accendi(r)?;
		let id = self.richiesta(
			"initialize",
			json!({
				"clientInfo": { "name": CLIENT_NAME, "title": "Reasonance", "version": env!("CARGO_PKG_VERSION") },
				"capabilities": { "experimentalApi": false, "requestAttestation": false }
			}),
			Scopo::Interno,
		);
		if let Err(e) = self.pompa(id, ATTESA_INIZIO).await {
			self.spegni();
			if !self.chiuso {
				segna_non_parte(&segno);
			}
			return Err(Ripiego(format!("`{} {}` non risponde a initialize: {e}", r.programma, r.args.join(" "))));
		}
		self.manda(json!({ "method": "initialized" }));
		// il livello di `config.toml`, per «Automatico» (una volta per processo; se non risponde, niente)
		let id = self.richiesta("config/read", json!({ "cwd": r.cwd }), Scopo::Interno);
		if let Ok(c) = self.pompa(id, ATTESA_CONFIG).await {
			self.livello_config = c.pointer("/config/model_reasoning_effort").and_then(Value::as_str).map(str::to_string);
		}
		if !self.vivo {
			return Err(Ripiego("l'app-server è uscito dopo initialize".into()));
		}
		let riprendi = self.thread.clone().or_else(|| r.riprendi.then(|| r.chiave.clone()));
		let opzioni = OpzioniThread {
			cwd: r.cwd.as_deref(),
			istruzioni: &r.istruzioni,
			mcp_url: r.mcp_url.as_deref(),
			autonomia: &r.autonomia,
		};
		let metodo = if riprendi.is_some() { "thread/resume" } else { "thread/start" };
		self.mcp = None;
		let id = self.richiesta(metodo, parametri_thread(riprendi.as_deref(), &opzioni), Scopo::Interno);
		let t = match self.pompa(id, ATTESA_RICHIESTA).await {
			Ok(t) => t,
			Err(e) => {
				self.spegni();
				return Err(Ripiego(format!("{metodo}: {e}")));
			}
		};
		let Some(thread) = t.pointer("/thread/id").and_then(Value::as_str).map(str::to_string) else {
			self.spegni();
			return Err(Ripiego(format!("{metodo}: nessun thread nella risposta")));
		};
		if self.thread.as_deref() != Some(thread.as_str()) {
			self.turni_nel_thread = 0;
		}
		self.ripreso = riprendi.is_some();
		self.thread = Some(thread.clone());
		self.mappa.lock().unwrap().insert(thread, self.maniglia.clone());
		Ok(())
	}

	/// Aspetta che Codex dica com'è andato l'avvio del server MCP di Reasonance (`ready`, `failed`, `cancelled`), al più
	/// `ATTESA_MCP`, trattando intanto la coda: «Ferma» e `Chiudi` non aspettano. Scaduto il tempo, lo scrive nel registro.
	async fn aspetta_il_server_mcp(&mut self, ascolto: &Ascolto) {
		let scadenza = tokio::time::Instant::now() + ATTESA_MCP;
		while matches!(self.mcp.as_deref(), None | Some("starting")) {
			if !self.vivo || self.chiuso || self.turno.as_ref().is_none_or(|t| t.ferma) {
				return;
			}
			match tokio::time::timeout_at(scadenza, self.rx.recv()).await {
				Ok(Some(m)) => self.tratta(m).await,
				Ok(None) => return,
				Err(_) => {
					eprintln!("[codex app-server] il server MCP di Reasonance non è pronto dopo {ATTESA_MCP:?}");
					ascolto(AgentLine::Registro {
						testo: parola!("rust_codex_mcp_non_pronto", s = ATTESA_MCP.as_secs().max(1)),
					});
					return;
				}
			}
		}
		if self.mcp.as_deref() != Some("ready") {
			eprintln!("[codex app-server] il server MCP di Reasonance: {:?}", self.mcp);
		}
	}

	// ── la coda ──

	async fn tratta(&mut self, m: Msg) {
		match m {
			Msg::Invia(r, ascolto, risposta) => self.fila.push_back(InFila { r, ascolto, risposta, ferma: false }),
			Msg::Ferma => self.ferma(),
			Msg::Chiudi(fatto) => {
				self.chiudi_tutto();
				self.chiuso = true;
				if let Some(f) = fatto {
					let _ = f.send(());
				}
			}
			Msg::Riga(g, riga) if g == self.generazione => self.leggi(riga),
			Msg::Stderr(g, riga) if g == self.generazione => match self.turno.as_ref() {
				Some(t) if t.partito => (t.ascolto)(AgentLine::Stderr { line: riga }),
				_ => eprintln!("[codex app-server] {riga}"),
			},
			Msg::Morto(g) if g == self.generazione => self.morto().await,
			Msg::Grazia(seq) => {
				if self.turno.as_ref().is_some_and(|t| t.seq == seq && t.finito) {
					self.chiudi_il_turno(Some(0));
				}
			}
			Msg::TempoFineTurno(seq) => {
				if self.turno.as_ref().is_some_and(|t| t.seq == seq && t.partito && !t.finito) {
					// fermato, e non finisce: il processo si spegne (aspettando), il turno riceve la sua uscita
					self.spegni_e_attendi().await;
					self.chiudi_il_turno(None);
				}
			}
			Msg::Steer(s, tx) => self.steer(s, tx),
			Msg::Richiedi(metodo, params, tx) => {
				if self.vivo {
					self.richiesta(&metodo, params, Scopo::Esterna(tx));
				} else {
					let _ = tx.send(Err("nessun processo".into()));
				}
			}
			// righe, stderr e morte di un processo già spento
			_ => {}
		}
	}

	/// `turn/steer` (#396): il messaggio entra nel turno in corso. Il turno deve esserci, essere partito (con l'id che Codex ha dato), non
	/// finito e non fermato: altrimenti `NessunTurno`, senza scrivere niente. La risposta dell'app-server decide il resto.
	fn steer(&mut self, s: Steer, risposta: oneshot::Sender<Result<EsitoSteer, String>>) {
		let dove = match (self.thread.as_ref(), self.turno.as_mut()) {
			(Some(thread), Some(t)) if self.vivo && t.partito && !t.finito && !t.ferma && !t.interrotto => {
				t.id.clone().map(|id| (thread.clone(), id, t))
			}
			_ => None,
		};
		let Some((thread, turn_id, t)) = dove else {
			let _ = risposta.send(Ok(EsitoSteer::NessunTurno));
			return;
		};
		if let Some(a) = &s.allegati {
			t.allegati_steer.push(a.clone());
		}
		let mut input = vec![testo_utente(&s.testo)];
		input.extend(s.immagini.iter().map(|p| immagine_locale(p)));
		let (tx, rx) = oneshot::channel();
		self.richiesta(
			"turn/steer",
			json!({ "threadId": thread, "expectedTurnId": turn_id, "input": input }),
			Scopo::Esterna(tx),
		);
		tokio::spawn(async move {
			// Nessun tempo (#396, terzo giro): lo steer si risolve con la risposta dell'app-server, o con il suo errore, o con la sua fine (il canale si chiude). La pagina tiene il
			// messaggio finché una di queste non arriva
			let esito = match rx.await {
				Ok(Ok(_)) => Ok(EsitoSteer::Preso),
				// «no active turn to steer», «expected active turn id … but found …»: il turno è finito, o non è più quello
				Ok(Err(e)) if e.contains("no active turn") || e.contains("expected active turn id") => Ok(EsitoSteer::NessunTurno),
				Ok(Err(e)) => Err(e),
				Err(_) => Err("l'app-server è uscito".to_string()),
			};
			let _ = risposta.send(esito);
		});
	}

	fn ferma(&mut self) {
		for x in self.fila.iter_mut() {
			x.ferma = true;
		}
		let da_interrompere = match self.turno.as_mut() {
			Some(t) if !t.finito => match (t.id.clone(), t.partito) {
				(Some(id), true) => Some((id, t.seq)),
				_ => {
					t.ferma = true;
					None
				}
			},
			_ => None,
		};
		if let Some((id, seq)) = da_interrompere {
			self.interrompi(&id, seq);
		}
	}

	fn interrompi(&mut self, turn_id: &str, seq: u64) {
		if let Some(t) = self.turno.as_mut().filter(|t| t.seq == seq) {
			t.interrotto = true;
		}
		if let Some(thread) = self.thread.clone() {
			self.richiesta("turn/interrupt", json!({ "threadId": thread, "turnId": turn_id }), Scopo::Interno);
			let tx = self.tx.clone();
			tokio::spawn(async move {
				tokio::time::sleep(ATTESA_FINE_TURNO).await;
				let _ = tx.send(Msg::TempoFineTurno(seq));
			});
		}
	}

	async fn morto(&mut self) {
		let figlio = self.maniglia.figlio.lock().unwrap().take();
		let code = match figlio {
			Some(mut f) => match f.try_wait() {
				Ok(Some(s)) => s.code(),
				// lo stdout si è chiuso ma il processo è vivo: si spegne con l'albero, aspettando che esca
				_ => {
					crate::processi::abbatti_albero_e_attendi(f, ATTESA_USCITA).await;
					None
				}
			},
			None => None,
		};
		self.dimentica_il_processo();
		// un turno partito finisce con l'uscita; uno che sta partendo lo vede `esegui` (la sua attesa fallisce)
		if self.turno.as_ref().is_some_and(|t| t.partito) {
			self.chiudi_il_turno(code);
		}
	}

	/// Il `turn/completed` del turno di adesso: passa alla pagina, e dopo la grazia il turno riceve la sua uscita.
	fn completa_il_turno(&mut self, id_turno: Option<String>, riga: String) {
		let Some(t) = self.turno.as_mut() else { return };
		t.finito = true;
		let seq = t.seq;
		(t.ascolto)(AgentLine::Stdout { line: riga });
		if let Some(i) = id_turno {
			self.finiti.insert(i);
		}
		let tx = self.tx.clone();
		tokio::spawn(async move {
			tokio::time::sleep(GRAZIA_FINE_TURNO).await;
			let _ = tx.send(Msg::Grazia(seq));
		});
	}

	fn leggi(&mut self, riga: String) {
		let Ok(msg) = serde_json::from_str::<Value>(&riga) else {
			if let Some(t) = self.turno.as_ref().filter(|t| t.partito) {
				(t.ascolto)(AgentLine::Stdout { line: riga });
			}
			return;
		};
		let metodo = msg.get("method").and_then(Value::as_str).map(str::to_string);
		let ha_id = msg.get("id").is_some_and(|i| !i.is_null());
		match (metodo, ha_id) {
			(None, true) => {
				let id = msg.get("id").and_then(Value::as_u64).unwrap_or(0);
				let esito = match msg.get("error") {
					Some(e) => Err(e.clone()),
					None => Ok(msg.get("result").cloned().unwrap_or(Value::Null)),
				};
				match self.attese.remove(&id) {
					Some(Scopo::Interno) => {
						self.risposte.insert(id, esito);
					}
					Some(Scopo::Limiti) => {
						if let (Ok(result), Some(t)) = (esito, self.turno.as_ref()) {
							let riga = json!({ "risposta": "account/rateLimits/read", "result": result }).to_string();
							(t.ascolto)(AgentLine::Stdout { line: riga });
						}
					}
					Some(Scopo::Esterna(tx)) => {
						let _ = tx.send(esito.map_err(|e| e.to_string()));
					}
					None => {}
				}
			}
			(Some(m), true) => {
				let params = msg.get("params").cloned().unwrap_or(Value::Null);
				let risposta = match risposta_alla_richiesta(&m, &params) {
					Ok(result) => json!({ "id": msg["id"], "result": result }),
					Err((code, message)) => json!({ "id": msg["id"], "error": { "code": code, "message": message } }),
				};
				self.manda(risposta);
				let params = msg.get("params");
				if let Some(t) = self.turno.as_ref().filter(|t| t.partito && !estraneo_al_turno(params, t.id.as_deref(), &self.finiti)) {
					(t.ascolto)(AgentLine::Stdout { line: riga });
				}
			}
			(Some(m), false) => self.notifica(&m, &msg, riga),
			_ => {}
		}
	}

	fn notifica(&mut self, metodo: &str, msg: &Value, riga: String) {
		let params = msg.get("params");
		// l'avvio del server MCP di Reasonance: si guarda anche prima che si sappia il thread (un thread per processo)
		if metodo == "mcpServer/startupStatus/updated"
			&& params.and_then(|p| p.get("name")).and_then(Value::as_str) == Some(NOME_MCP)
		{
			self.mcp = params.and_then(|p| p.get("status")).and_then(Value::as_str).map(str::to_string);
		}
		let del = params.and_then(|p| p.get("threadId")).and_then(Value::as_str);
		if del.is_some_and(|t| self.thread.as_deref() != Some(t)) {
			return;
		}
		let id_turno = params.and_then(|p| p.pointer("/turn/id")).and_then(Value::as_str).map(str::to_string);
		let Some(t) = self.turno.as_mut().filter(|t| t.partito) else {
			if metodo == "turn/completed" {
				eprintln!("[codex app-server] turn/completed senza un turno in corso: solo nel log");
			}
			return;
		};
		let ascolto = t.ascolto.clone();
		// gli eventi si attribuiscono per `turnId` (#396): dopo `turn/interrupt` il comando in corso finisce comunque e il suo `item/completed`
		// arriva col `turnId` del turno di prima, quando «Ferma e manda ora» ha già aperto il nuovo. Solo nel log
		if estraneo_al_turno(params, t.id.as_deref(), &self.finiti) {
			eprintln!("[codex app-server] {metodo} di un altro turno ({:?}): solo nel log", turno_della_notifica(params));
			return;
		}
		match metodo {
			"turn/started" => {
				if t.finito {
					return;
				}
				if t.id.is_some() {
					// l'id è già arrivato con la risposta a turn/start: la riga passa se è la sua
					if t.id == id_turno {
						ascolto(AgentLine::Stdout { line: riga });
					}
					return;
				}
				t.id = id_turno.clone();
				let (ferma, seq) = (t.ferma, t.seq);
				ascolto(AgentLine::Stdout { line: riga });
				if let (true, Some(id)) = (ferma, id_turno) {
					self.interrompi(&id, seq);
				}
			}
			"turn/completed" => {
				// solo il suo: un turn/completed vecchio va solo nel log; uno arrivato prima che si sappia l'id (né dalla
				// risposta a turn/start né da turn/started) si tiene da parte finché la risposta lo dice
				let vecchio = id_turno.as_ref().is_some_and(|i| self.finiti.contains(i));
				if t.finito || vecchio {
					eprintln!("[codex app-server] turn/completed di un altro turno ({id_turno:?}): solo nel log");
					return;
				}
				match &t.id {
					// l'id non c'è ancora (né da turn/started né dalla risposta a turn/start): si tiene da parte finché la risposta lo dice
					None => t.completo_in_attesa = Some((id_turno, riga)),
					Some(id) if Some(id) == id_turno.as_ref() => self.completa_il_turno(id_turno, riga),
					Some(_) => eprintln!("[codex app-server] turn/completed di un altro turno ({id_turno:?}): solo nel log"),
				}
			}
			_ => ascolto(AgentLine::Stdout { line: riga }),
		}
	}
}

/// Il `turnId` di una notifica o richiesta dell'app-server (`item/*`, `thread/tokenUsage/updated`…), se lo porta.
fn turno_della_notifica(params: Option<&Value>) -> Option<&str> {
	params.and_then(|p| p.get("turnId")).and_then(Value::as_str)
}

/// La notifica è di un turno che non è quello di adesso (#396)? Solo se porta un `turnId` e il turno di adesso ha già il suo: finché
/// l'id non si sa, la riga passa come prima, tranne se è di un turno già finito.
///
/// Prima che il turno di adesso abbia il suo id (fra `turn/start` e la risposta che lo porta) una notifica che porta il `turnId` di un turno già finito (`finiti`: lo ha
/// chiuso `turn/completed`) è comunque estranea: è l'`item/completed` del comando fermato che arriva tardi (#396).
fn estraneo_al_turno(params: Option<&Value>, turno_di_adesso: Option<&str>, finiti: &HashSet<String>) -> bool {
	match (turno_della_notifica(params), turno_di_adesso) {
		(Some(suo), Some(adesso)) => suo != adesso,
		(Some(suo), None) => finiti.contains(suo),
		_ => false,
	}
}

/// Perché una richiesta non ha avuto la sua risposta: il tempo è scaduto (la richiesta può ancora avere effetto), o è
/// arrivato un errore (o il processo è uscito, o la chat è chiusa).
#[derive(Debug)]
enum Mancata {
	Scaduta(String),
	Errore(String),
	/// La risposta è arrivata ma non dice ciò che il protocollo vuole (turn/start senza l'id del turno).
	Protocollo(String),
}

impl std::fmt::Display for Mancata {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		match self {
			Mancata::Scaduta(e) | Mancata::Errore(e) | Mancata::Protocollo(e) => write!(f, "{e}"),
		}
	}
}

/// Toglie la cartella delle immagini di un messaggio finito.
fn togli_gli_allegati(cartella: &Option<std::path::PathBuf>) {
	if let Some(c) = cartella {
		let _ = std::fs::remove_dir_all(c);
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
		p["config"] = json!({
			"mcp_servers.reasonance_browser.url": url,
			// la persona che scrive una chiave (#398) può metterci minuti: `mcp_inject::ATTESA_MS`
			"mcp_servers.reasonance_browser.tool_timeout_sec": crate::mcp_inject::ATTESA_MS / 1000
		});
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
/// risolvono al suo posto (#356): non sono disponibili, come con `codex exec`. Il resto non è disponibile.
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

/// Gli app-server che non sono partiti, per programma e versione: per tutta la vita dell'app usano `exec` senza riprovare.
static NON_PARTITI: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

pub(crate) fn non_parte(chiave: &str) -> bool {
	NON_PARTITI.lock().unwrap().contains(chiave)
}

pub(crate) fn segna_non_parte(chiave: &str) {
	NON_PARTITI.lock().unwrap().insert(chiave.to_string());
}

#[cfg(test)]
mod tests;
