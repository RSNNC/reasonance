//! Le chiavi che l'AI chiede (#398): la persona le scrive in un riquadro privato e vanno **solo** nel file `.env` del
//! progetto, mai nella chat.
//!
//! ## Il giro
//! 1. Al lancio, una chat con una cartella riceve un indirizzo MCP suo (`/mcp/c/<codice>`): il codice dice al server a quale
//!    chat e a quale cartella appartiene la richiesta (`url_della_chat`). L'indirizzo semplice `/mcp` non ha lo strumento.
//! 2. La CLI chiama `ask_secret` (nome della variabile, a che cosa serve, dove si trova). Il server manda all'interfaccia
//!    l'evento `chiave-richiesta` e **aspetta** la risposta della persona (`chiedi`). Le CLI aspettano con lui: i limiti
//!    li alza il lancio (`mcp_inject`), provati il 26/12/2026 con 400 s su Claude Code 2.1.358, Codex e opencode 1.19.6.
//! 3. L'interfaccia risponde con `chiave_rispondi`: con un valore lo si scrive nel `.env` (e `.env` va in `.gitignore`
//!    se git non lo ignora già), senza valore è «Non ora». All'AI torna una frase senza il valore.
//!
//! Il valore non passa mai per un registro, un evento o una risposta: entra da `chiave_rispondi` ed esce solo nel file.

use std::collections::HashMap;
use std::hash::{BuildHasher, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;

/// Il nome dello strumento, come lo vede l'AI.
pub const STRUMENTO: &str = "ask_secret";

/// Quanto aspetta il server prima di dire all'AI che la persona non ha risposto. Le CLI hanno 30 minuti (`mcp_inject`):
/// il server risponde prima, così la CLI riceve una frase e non un errore.
const ATTESA: Duration = Duration::from_secs(25 * 60);

static APP: OnceLock<AppHandle> = OnceLock::new();

pub fn init(app: AppHandle) {
	let _ = APP.set(app);
}

/// Una chat che può chiedere chiavi: la sua cartella.
#[derive(Clone)]
struct Chat {
	sessione: String,
	cartella: PathBuf,
}

/// Una richiesta che aspetta la persona.
struct Attesa {
	chat: Chat,
	nome: String,
	risposta: oneshot::Sender<Esito>,
}

#[derive(Debug, PartialEq)]
enum Esito {
	Salvata,
	NonOra,
	Fermata,
}

#[derive(Default)]
struct Stato {
	/// codice dell'indirizzo → chat
	chat: HashMap<String, Chat>,
	/// cartella → codice (una cartella ha un codice solo, lo stesso a ogni lancio, qualunque sessione la lanci)
	codici: HashMap<String, String>,
	/// id della richiesta → chi aspetta
	attese: HashMap<String, Attesa>,
}

fn stato() -> &'static Mutex<Stato> {
	static S: OnceLock<Mutex<Stato>> = OnceLock::new();
	S.get_or_init(|| Mutex::new(Stato::default()))
}

/// 128 bit a caso, in esadecimale: le chiavi del `RandomState` della libreria standard vengono dal sistema.
fn casuale() -> String {
	let a = std::collections::hash_map::RandomState::new().build_hasher().finish();
	let mut h = std::collections::hash_map::RandomState::new().build_hasher();
	h.write_u64(a);
	format!("{a:016x}{:016x}", h.finish())
}

/// L'indirizzo MCP di una chat con la sua cartella. Lo stesso codice a ogni lancio nella stessa cartella: Codex tiene il server nel
/// thread e un indirizzo che cambia riavvierebbe il processo della chat (#421), e la sessione che Reasonance passa alle CLI che
/// assegnano da sole l'id (Codex, opencode, Antigravity) cambia dal primo messaggio al secondo (la chiave provvisoria, poi l'id
/// vero). Due chat nella stessa cartella non lavorano insieme (lasciare una chat ferma la sua AI), quindi il codice può essere
/// della cartella; la sessione si aggiorna a ogni lancio.
pub fn url_della_chat(base: &str, sessione: &str, cartella: &str) -> String {
	let mut s = stato().lock().unwrap();
	let codice = s.codici.get(cartella).cloned().unwrap_or_else(casuale);
	s.codici.insert(cartella.to_string(), codice.clone());
	s.chat.insert(codice.clone(), Chat { sessione: sessione.to_string(), cartella: PathBuf::from(cartella) });
	format!("{base}/c/{codice}")
}

/// Il codice nell'indirizzo della richiesta (`/mcp/c/<codice>`), se è di una chat nota.
pub fn chat_del_percorso(percorso: &str) -> Option<String> {
	let codice = percorso.strip_prefix("/mcp/c/")?.trim_end_matches('/');
	stato().lock().unwrap().chat.contains_key(codice).then(|| codice.to_string())
}

/// Lo strumento nel formato MCP. La descrizione la legge il modello: inglese, e dice che il valore non lo vedrà.
pub fn specifica() -> Value {
	json!({
		"name": STRUMENTO,
		"description": "Ask the person for a secret value (an API key, a password, a token) that the project needs. \
Reasonance shows the person a private field outside the chat; the value is written to the project's .env file \
(kept out of git) and is never shown to you. Use this instead of asking the person to paste a secret in the chat. \
One secret per call. Afterwards read it from the environment in code (for example process.env.NAME); \
do not print, echo or read the value from .env.",
		"inputSchema": {
			"type": "object",
			"properties": {
				"name": { "type": "string", "description": "The environment variable name, for example STRIPE_SECRET_KEY." },
				"purpose": { "type": "string", "description": "What the project needs it for, in one short sentence, in the person's language." },
				"where": { "type": "string", "description": "Optional: the https link where the person can find or create it." }
			},
			"required": ["name", "purpose"]
		}
	})
}

/// Il nome di una variabile d'ambiente ammesso: lettere, cifre e `_`, non comincia con una cifra.
fn nome_valido(n: &str) -> bool {
	let mut c = n.chars();
	matches!(c.next(), Some(p) if p.is_ascii_alphabetic() || p == '_')
		&& c.all(|x| x.is_ascii_alphanumeric() || x == '_')
		&& n.len() <= 100
}

/// Solo un link `https://` (o `http://`) e corto: l'interfaccia lo apre nel browser del sistema.
fn link_valido(l: &str) -> bool {
	(l.starts_with("https://") || l.starts_with("http://")) && l.len() <= 500 && !l.chars().any(char::is_whitespace)
}

/// Che cosa riceve l'interfaccia: tutto tranne il valore, che non c'è ancora.
#[derive(Clone, Serialize)]
pub struct Richiesta {
	pub id: String,
	/// la chat (`session_id` di `agent_start`)
	pub sessione: String,
	pub nome: String,
	pub scopo: String,
	pub dove: Option<String>,
	/// nel `.env` c'è già una variabile con questo nome: «Salva» la sostituisce
	pub esiste: bool,
	/// il `.env` è già tracciato da git: la chiave finirebbe nei commit
	pub tracciato: bool,
	/// dopo quanti minuti senza risposta la richiesta si chiude da sé (la carta lo dice)
	pub minuti: u64,
}

/// La chiamata di `ask_secret` da una chat: aspetta la persona. Torna il testo per il modello e se è un errore.
pub async fn chiedi(codice: &str, args: &Value) -> (String, bool) {
	let Some(chat) = stato().lock().unwrap().chat.get(codice).cloned() else {
		return ("This chat has no project folder: there is nowhere to keep a secret.".into(), true);
	};
	let nome = args.get("name").and_then(Value::as_str).unwrap_or("").trim().to_string();
	if !nome_valido(&nome) {
		return ("`name` must be an environment variable name: letters, digits and _, not starting with a digit.".into(), true);
	}
	let scopo: String = args.get("purpose").and_then(Value::as_str).unwrap_or("").trim().chars().take(300).collect();
	let dove = args.get("where").and_then(Value::as_str).map(str::trim).filter(|l| link_valido(l)).map(String::from);
	let Some(app) = APP.get() else {
		return ("Reasonance cannot show the private field right now.".into(), true);
	};

	let id = casuale();
	let (tx, rx) = oneshot::channel();
	let richiesta = Richiesta {
		id: id.clone(),
		sessione: chat.sessione.clone(),
		esiste: c_e_gia(&chat.cartella, &nome),
		tracciato: tracciato_da_git(&chat.cartella),
		nome: nome.clone(),
		scopo,
		dove,
		minuti: ATTESA.as_secs() / 60,
	};
	stato().lock().unwrap().attese.insert(id.clone(), Attesa { chat, nome: nome.clone(), risposta: tx });
	if app.emit("chiave-richiesta", &richiesta).is_err() {
		stato().lock().unwrap().attese.remove(&id);
		return ("Reasonance cannot show the private field right now.".into(), true);
	}

	// scaduta, o la CLI se n'è andata (il server lascia cadere questa attesa quando la connessione si chiude): la carta si chiude
	let chiudi = ChiudiSeAperta { id: &id, app, motivo: std::cell::Cell::new(MOTIVO_CHIUSA) };
	let esito = tokio::time::timeout(ATTESA, rx).await;
	if esito.is_err() {
		chiudi.motivo.set(MOTIVO_SCADUTA);
	}
	match esito {
		Ok(Ok(Esito::Salvata)) => (
			format!(
				"The person saved {nome} in the project's .env file (kept out of git). Read it from the environment in code; \
do not print, echo or read its value."
			),
			false,
		),
		Ok(Ok(Esito::NonOra)) => (
			format!("The person chose not to give {nome} now. Go on without it, and say what is left to do once they have it."),
			false,
		),
		Ok(Ok(Esito::Fermata)) | Ok(Err(_)) => (format!("The request for {nome} was closed without an answer."), true),
		Err(_) => (format!("The person did not answer the request for {nome}."), true),
	}
}

/// Perché una carta si chiude senza la persona: i 25 minuti sono passati, o la CLI se n'è andata («Ferma», la chat che finisce).
/// L'interfaccia scrive la riga giusta (`chiave-chiusa` porta `motivo`).
const MOTIVO_SCADUTA: &str = "scaduta";
const MOTIVO_CHIUSA: &str = "chiusa";

/// Alla fine dell'attesa, comunque finisca: se la richiesta è ancora aperta si toglie e l'interfaccia chiude la carta.
struct ChiudiSeAperta<'a> {
	id: &'a str,
	app: &'a AppHandle,
	motivo: std::cell::Cell<&'static str>,
}

impl Drop for ChiudiSeAperta<'_> {
	fn drop(&mut self) {
		if stato().lock().unwrap().attese.remove(self.id).is_some() {
			let _ = self.app.emit("chiave-chiusa", json!({ "id": self.id, "motivo": self.motivo.get() }));
		}
	}
}

/// La risposta della persona. Con `valore` lo scrive nel `.env`; senza è «Non ora»; con `fermata` la richiesta si chiude
/// senza risposta («Ferma», la chat che finisce). Un errore di scrittura lascia la richiesta aperta: la carta lo dice e si
/// può riprovare.
#[tauri::command]
pub async fn chiave_rispondi(id: String, valore: Option<String>, fermata: Option<bool>) -> Result<RispostaChiave, String> {
	let (cartella, nome) = {
		let s = stato().lock().unwrap();
		let a = s.attese.get(&id).ok_or("questa richiesta non c'è più")?;
		(a.chat.cartella.clone(), a.nome.clone())
	};
	let mut ignorato_ora = false;
	let esito = if fermata.unwrap_or(false) {
		Esito::Fermata
	} else if let Some(v) = valore.as_deref().map(|v| v.trim()).filter(|v| !v.is_empty()) {
		let c = cartella.clone();
		let (n, v) = (nome.clone(), v.to_string());
		ignorato_ora = tokio::task::spawn_blocking(move || salva(&c, &n, &v))
			.await
			.map_err(|e| e.to_string())?
			.map_err(|e| e.to_string())?;
		Esito::Salvata
	} else {
		Esito::NonOra
	};
	if let Some(a) = stato().lock().unwrap().attese.remove(&id) {
		let _ = a.risposta.send(esito);
	}
	Ok(RispostaChiave { ignorato_ora })
}

/// Che cosa torna all'interfaccia dopo una risposta: se Reasonance ha appena aggiunto `.env` al `.gitignore` (la riga dopo «Salva» lo dice).
/// Mai il valore.
#[derive(Serialize)]
pub struct RispostaChiave {
	pub ignorato_ora: bool,
}

/// Chiude le richieste aperte di una chat senza risposta (la chat si è fermata o è finita). Torna gli id chiusi.
pub fn chiudi_della_chat(sessione: &str) -> Vec<String> {
	let mut s = stato().lock().unwrap();
	let ids: Vec<String> = s.attese.iter().filter(|(_, a)| a.chat.sessione == sessione).map(|(id, _)| id.clone()).collect();
	for id in &ids {
		if let Some(a) = s.attese.remove(id) {
			let _ = a.risposta.send(Esito::Fermata);
		}
		if let Some(app) = APP.get() {
			let _ = app.emit("chiave-chiusa", json!({ "id": id, "motivo": MOTIVO_CHIUSA }));
		}
	}
	ids
}

// ── il file `.env` ──────────────────────────────────────────────────────────────────────────────────────────────────

/// La riga del `.env` che assegna `nome` (anche con `export` davanti)?
fn assegna(riga: &str, nome: &str) -> bool {
	let r = riga.trim_start();
	let r = r.strip_prefix("export ").map(str::trim_start).unwrap_or(r);
	r.strip_prefix(nome).is_some_and(|resto| resto.trim_start().starts_with('='))
}

fn c_e_gia(cartella: &Path, nome: &str) -> bool {
	std::fs::read_to_string(cartella.join(".env")).is_ok_and(|t| t.lines().any(|r| assegna(r, nome)))
}

/// Il valore come lo leggono dotenv (Node), python-dotenv e Docker Compose: così com'è se è semplice; fra apici singoli
/// (niente `$` espansi) se ha altri caratteri; fra doppi apici con `\n` se va a capo (una chiave PEM).
fn valore_per_il_file(v: &str) -> String {
	let semplice = |c: char| c.is_ascii_alphanumeric() || "_-./+=:@,".contains(c);
	if v.chars().all(semplice) {
		v.to_string()
	} else if !v.contains('\'') && !v.contains('\n') && !v.contains('\r') {
		format!("'{v}'")
	} else {
		let mut s = String::from("\"");
		for c in v.replace("\r\n", "\n").chars() {
			match c {
				'\\' => s.push_str("\\\\"),
				'"' => s.push_str("\\\""),
				'\n' => s.push_str("\\n"),
				'$' => s.push_str("\\$"),
				c => s.push(c),
			}
		}
		s.push('"');
		s
	}
}

/// Il testo nuovo del `.env`: la riga di `nome` sostituita al suo posto (le altre con lo stesso nome tolte), o in fondo.
fn env_con(prima: &str, nome: &str, valore: &str) -> String {
	let riga = format!("{nome}={}", valore_per_il_file(valore));
	let mut fuori = Vec::new();
	let mut messa = false;
	for r in prima.lines() {
		if assegna(r, nome) {
			if !messa {
				fuori.push(riga.clone());
				messa = true;
			}
		} else {
			fuori.push(r.to_string());
		}
	}
	if !messa {
		fuori.push(riga);
	}
	let mut t = fuori.join("\n");
	t.push('\n');
	t
}

/// Scrive la chiave nel `.env` della cartella (un file nuovo è leggibile solo dalla persona) e fa ignorare `.env` da git.
/// Torna vero se ha appena aggiunto `.env` al `.gitignore`.
fn salva(cartella: &Path, nome: &str, valore: &str) -> std::io::Result<bool> {
	let file = cartella.join(".env");
	let prima = match std::fs::read_to_string(&file) {
		Ok(t) => t,
		Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
		Err(e) => return Err(e),
	};
	let nuovo = env_con(&prima, nome, valore);
	let collegamento = std::fs::symlink_metadata(&file).is_ok_and(|m| m.file_type().is_symlink());
	if collegamento {
		// un collegamento si segue: si scrive dove punta, non lo si sostituisce con un file
		std::fs::write(&file, nuovo)?;
	} else {
		let tmp = cartella.join(format!(".env.reasonance-{}", casuale()));
		scrivi_privato(&tmp, &nuovo, std::fs::metadata(&file).ok())?;
		if let Err(e) = std::fs::rename(&tmp, &file) {
			let _ = std::fs::remove_file(&tmp);
			return Err(e);
		}
	}
	fai_ignorare(cartella)
}

#[cfg(unix)]
fn scrivi_privato(p: &Path, testo: &str, prima: Option<std::fs::Metadata>) -> std::io::Result<()> {
	use std::io::Write;
	use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
	// i permessi del file di prima restano; un file nuovo è solo della persona
	let modo = prima.map(|m| m.permissions().mode() & 0o777).unwrap_or(0o600);
	let mut f = std::fs::OpenOptions::new().write(true).create_new(true).mode(modo).open(p)?;
	f.write_all(testo.as_bytes())?;
	f.sync_all()
}

#[cfg(not(unix))]
fn scrivi_privato(p: &Path, testo: &str, _prima: Option<std::fs::Metadata>) -> std::io::Result<()> {
	std::fs::write(p, testo)
}

fn git(cartella: &Path, args: &[&str]) -> Option<i32> {
	crate::processi::comando_std("git")
		.arg("-C")
		.arg(cartella)
		.args(args)
		.stdin(std::process::Stdio::null())
		.stdout(std::process::Stdio::null())
		.stderr(std::process::Stdio::null())
		.status()
		.ok()
		.and_then(|s| s.code())
}

/// Il `.env` è già nei file di git (allora ignorarlo non basta).
fn tracciato_da_git(cartella: &Path) -> bool {
	git(cartella, &["ls-files", "--error-unmatch", ".env"]) == Some(0)
}

/// Se la cartella è in un repository git e `.env` non è ignorato, si aggiunge `.env` al `.gitignore` della cartella.
/// Torna vero solo se la riga è stata aggiunta adesso.
fn fai_ignorare(cartella: &Path) -> std::io::Result<bool> {
	match git(cartella, &["check-ignore", "-q", ".env"]) {
		Some(0) => return Ok(false),  // già ignorato
		Some(1) => {}                 // nel repository e non ignorato
		_ => {
			// non è un repository, o git non c'è: si guarda se c'è una `.git` sopra
			if !cartella.ancestors().any(|d| d.join(".git").exists()) {
				return Ok(false);
			}
		}
	}
	let gi = cartella.join(".gitignore");
	let prima = std::fs::read_to_string(&gi).unwrap_or_default();
	if prima.lines().any(|r| matches!(r.trim(), ".env" | "/.env" | ".env*" | "*.env")) {
		return Ok(false);
	}
	let mut t = prima;
	if !t.is_empty() && !t.ends_with('\n') {
		t.push('\n');
	}
	t.push_str(".env\n");
	std::fs::write(gi, t)?;
	Ok(true)
}

#[cfg(test)]
mod tests {
	use super::*;

	fn cartella() -> PathBuf {
		let d = std::env::temp_dir().join(format!("reasonance-chiavi-{}", casuale()));
		std::fs::create_dir_all(&d).unwrap();
		d
	}

	#[test]
	fn i_nomi_ammessi_sono_quelli_delle_variabili() {
		for n in ["STRIPE_SECRET_KEY", "_X", "a1"] {
			assert!(nome_valido(n), "{n}");
		}
		for n in ["", "1A", "A-B", "A B", "A=B", "$(rm)", "A\nB"] {
			assert!(!nome_valido(n), "{n:?}");
		}
	}

	#[test]
	fn solo_link_del_web() {
		assert!(link_valido("https://dashboard.stripe.com/apikeys"));
		assert!(!link_valido("javascript:alert(1)"));
		assert!(!link_valido("file:///etc/passwd"));
		assert!(!link_valido("https://a b"));
	}

	#[test]
	fn i_valori_si_leggono_come_li_hanno_scritti() {
		assert_eq!(valore_per_il_file("sk_live_123"), "sk_live_123");
		assert_eq!(valore_per_il_file("a b$HOME#x"), "'a b$HOME#x'");
		assert_eq!(valore_per_il_file("l'altra"), "\"l'altra\"");
		assert_eq!(valore_per_il_file("-----BEGIN\nAB\n-----END"), "\"-----BEGIN\\nAB\\n-----END\"");
	}

	#[test]
	fn la_riga_si_sostituisce_al_suo_posto_e_i_doppioni_se_ne_vanno() {
		let prima = "# chiavi\nA=1\nexport STRIPE=vecchia\nB=2\nSTRIPE = altra\nSTRIPE_X=3";
		assert_eq!(env_con(prima, "STRIPE", "nuova"), "# chiavi\nA=1\nSTRIPE=nuova\nB=2\nSTRIPE_X=3\n");
		assert_eq!(env_con("", "K", "v"), "K=v\n");
		assert_eq!(env_con("A=1", "K", "v"), "A=1\nK=v\n");
	}

	#[test]
	fn salva_scrive_il_file_e_lo_fa_ignorare_da_git() {
		let d = cartella();
		assert_eq!(git(&d, &["init", "-q"]), Some(0));
		std::fs::write(d.join(".gitignore"), "node_modules").unwrap();
		assert!(salva(&d, "STRIPE_SECRET_KEY", "sk_test_1").unwrap(), "aggiunto adesso: lo dice");
		assert_eq!(std::fs::read_to_string(d.join(".env")).unwrap(), "STRIPE_SECRET_KEY=sk_test_1\n");
		assert_eq!(std::fs::read_to_string(d.join(".gitignore")).unwrap(), "node_modules\n.env\n");
		assert_eq!(git(&d, &["check-ignore", "-q", ".env"]), Some(0));
		#[cfg(unix)]
		{
			use std::os::unix::fs::PermissionsExt;
			assert_eq!(std::fs::metadata(d.join(".env")).unwrap().permissions().mode() & 0o777, 0o600);
		}
		// una seconda volta: la riga cambia, il .gitignore no, nessun file temporaneo resta
		assert!(!salva(&d, "STRIPE_SECRET_KEY", "sk_test_2").unwrap(), "già ignorato: non c'è niente da dire");
		assert_eq!(std::fs::read_to_string(d.join(".env")).unwrap(), "STRIPE_SECRET_KEY=sk_test_2\n");
		assert_eq!(std::fs::read_to_string(d.join(".gitignore")).unwrap(), "node_modules\n.env\n");
		let resti: Vec<_> = std::fs::read_dir(&d)
			.unwrap()
			.filter_map(|e| e.ok())
			.filter(|e| e.file_name().to_string_lossy().starts_with(".env.reasonance"))
			.collect();
		assert!(resti.is_empty());
		assert!(c_e_gia(&d, "STRIPE_SECRET_KEY"));
		assert!(!c_e_gia(&d, "STRIPE"));
		std::fs::remove_dir_all(d).unwrap();
	}

	#[test]
	fn fuori_da_git_non_si_crea_un_gitignore() {
		let d = cartella();
		assert!(!salva(&d, "K", "v").unwrap());
		assert!(!d.join(".gitignore").exists());
		std::fs::remove_dir_all(d).unwrap();
	}

	#[test]
	fn un_env_gia_tracciato_si_riconosce() {
		let d = cartella();
		git(&d, &["init", "-q"]);
		std::fs::write(d.join(".env"), "A=1\n").unwrap();
		assert!(!tracciato_da_git(&d));
		git(&d, &["add", ".env"]);
		assert!(tracciato_da_git(&d));
		std::fs::remove_dir_all(d).unwrap();
	}

	#[test]
	fn ogni_chat_ha_un_indirizzo_suo_e_sempre_lo_stesso() {
		let a = url_della_chat("http://127.0.0.1:1/mcp", "chat-a", "/tmp/a");
		let b = url_della_chat("http://127.0.0.1:1/mcp", "chat-b", "/tmp/b");
		assert_ne!(a, b);
		// Codex: la sessione cambia dal primo messaggio al secondo (chiave provvisoria, poi id vero), la cartella no: l'indirizzo resta
		// quello, o il processo della chat ripartirebbe (#421)
		assert_eq!(a, url_della_chat("http://127.0.0.1:1/mcp", "thread-vero-di-chat-a", "/tmp/a"));
		let codice = a.rsplit('/').next().unwrap();
		assert_eq!(codice.len(), 32);
		assert_eq!(chat_del_percorso(&format!("/mcp/c/{codice}")).as_deref(), Some(codice));
		assert!(chat_del_percorso("/mcp/c/sconosciuto").is_none());
		assert!(chat_del_percorso("/mcp").is_none());
	}

	#[tokio::test]
	async fn una_chat_sconosciuta_o_un_nome_sbagliato_non_aprono_niente() {
		let (t, errore) = chiedi("nessuno", &json!({ "name": "K", "purpose": "x" })).await;
		assert!(errore && t.contains("no project folder"));
		let url = url_della_chat("http://127.0.0.1:1/mcp", "chat-nome", "/tmp");
		let codice = url.rsplit('/').next().unwrap();
		let (t, errore) = chiedi(codice, &json!({ "name": "A B", "purpose": "x" })).await;
		assert!(errore && t.contains("environment variable name"));
	}

	#[tokio::test]
	async fn una_risposta_a_una_richiesta_che_non_c_e_e_un_errore() {
		assert!(chiave_rispondi("nessuna".into(), Some("v".into()), None).await.is_err());
	}

	#[tokio::test]
	async fn chiudere_una_chat_chiude_le_sue_richieste() {
		let (tx, rx) = oneshot::channel();
		stato().lock().unwrap().attese.insert(
			"r1".into(),
			Attesa { chat: Chat { sessione: "chat-z".into(), cartella: "/tmp".into() }, nome: "K".into(), risposta: tx },
		);
		assert_eq!(chiudi_della_chat("chat-z"), vec!["r1".to_string()]);
		assert_eq!(rx.await.unwrap(), Esito::Fermata);
		assert!(chiudi_della_chat("chat-z").is_empty());
	}

	#[test]
	fn un_gitignore_che_ignora_gia_env_non_si_tocca_e_non_lo_dice() {
		let d = cartella();
		assert_eq!(git(&d, &["init", "-q"]), Some(0));
		std::fs::write(d.join(".gitignore"), "# segreti\n.env\n").unwrap();
		assert!(!salva(&d, "K", "v").unwrap());
		assert_eq!(std::fs::read_to_string(d.join(".gitignore")).unwrap(), "# segreti\n.env\n");
		std::fs::remove_dir_all(d).unwrap();
	}

	#[tokio::test]
	async fn la_risposta_dice_se_env_e_stato_aggiunto_al_gitignore_e_non_porta_mai_il_valore() {
		let d = cartella();
		assert_eq!(git(&d, &["init", "-q"]), Some(0));
		let attesa = |id: &str, nome: &str| {
			let (tx, rx) = oneshot::channel();
			stato().lock().unwrap().attese.insert(
				id.into(),
				Attesa { chat: Chat { sessione: "chat-r".into(), cartella: d.clone() }, nome: nome.into(), risposta: tx },
			);
			rx
		};
		let rx = attesa("r-si", "K");
		let r = chiave_rispondi("r-si".into(), Some("sk_test_finta_398".into()), None).await.unwrap();
		assert!(r.ignorato_ora);
		assert_eq!(rx.await.unwrap(), Esito::Salvata);
		// il valore non sta nella risposta all'interfaccia
		assert!(!serde_json::to_string(&r).unwrap().contains("sk_test_finta_398"));
		// la seconda volta `.env` è già ignorato
		let rx = attesa("r-no", "K");
		let r = chiave_rispondi("r-no".into(), Some("sk_test_finta_398_bis".into()), None).await.unwrap();
		assert!(!r.ignorato_ora);
		assert_eq!(rx.await.unwrap(), Esito::Salvata);
		// «Non ora» e «Ferma» non scrivono niente e non dicono altro
		let rx = attesa("r-non-ora", "K");
		assert!(!chiave_rispondi("r-non-ora".into(), None, None).await.unwrap().ignorato_ora);
		assert_eq!(rx.await.unwrap(), Esito::NonOra);
		let rx = attesa("r-ferma", "K");
		assert!(!chiave_rispondi("r-ferma".into(), Some("non-scritto".into()), Some(true)).await.unwrap().ignorato_ora);
		assert_eq!(rx.await.unwrap(), Esito::Fermata);
		assert_eq!(std::fs::read_to_string(d.join(".env")).unwrap(), "K=sk_test_finta_398_bis\n");
		std::fs::remove_dir_all(d).unwrap();
	}

	#[tokio::test]
	async fn un_errore_di_scrittura_lascia_la_richiesta_aperta_per_riprovare() {
		let d = cartella();
		let (tx, _rx) = oneshot::channel();
		stato().lock().unwrap().attese.insert(
			"r-errore".into(),
			Attesa { chat: Chat { sessione: "chat-e".into(), cartella: d.join("non-esiste") }, nome: "K".into(), risposta: tx },
		);
		let e = chiave_rispondi("r-errore".into(), Some("sk_test_finta_398".into()), None).await.err().unwrap();
		assert!(!e.contains("sk_test_finta_398"), "l'errore non porta il valore");
		assert!(stato().lock().unwrap().attese.contains_key("r-errore"), "la richiesta resta aperta");
		stato().lock().unwrap().attese.remove("r-errore");
		std::fs::remove_dir_all(d).unwrap();
	}
}
