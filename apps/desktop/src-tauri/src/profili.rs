//! Gli account della stessa AI (#373, D27, `percorso-v1.8.7`).
//!
//! Chi usa tre account Claude vuole vedere con quale è collegato e scegliere con quale lavora ogni chat. Ogni CLI tiene il
//! suo accesso in una **cartella di configurazione**, e la ricetta dice con quale variabile d'ambiente si sceglie
//! (`profiles.env`: `CLAUDE_CONFIG_DIR` per Claude, `CODEX_HOME` per Codex; verificato sulle CLI vere, senza account, il
//! 03/12/2026). Un **account aggiunto** è una cartella nostra, `<dati dell'app>/profili/<cli>/<id>/`, creata vuota: la CLI ci
//! scrive il suo login e le sue sessioni, e due account non condividono niente. L'account che c'è già sul computer (la cartella
//! di serie della CLI, `~/.claude`, `~/.codex`) resta **il suo**: Reasonance non lo tocca e non lo rimuove, e una chat che non
//! dice niente usa quello (le chat di prima non si migrano, e non si rompono).
//!
//! Qui sta l'elenco degli account aggiunti (`profili.json`, un file piccolo scritto in modo atomico), le cartelle, e l'ambiente
//! da dare alla CLI. Il webview non passa mai un percorso né il nome di una variabile: passa la CLI (l'allowlist è il registro
//! delle ricette) e l'id di un account, che deve stare nell'elenco. Mai le credenziali su disco: l'account lo dice la CLI stessa
//! (`account` nella ricetta), con un comando che non spende e non apre il browser.

use crate::parola;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

const FILE: &str = "profili.json";
/// La lunghezza massima del nome che la persona dà a un account.
const NOME_MAX: usize = 40;
/// Quanto si aspetta la risposta di «chi sei» della CLI (un comando locale, senza rete).
const ATTESA_ACCOUNT: Duration = Duration::from_secs(20);

/// Un account aggiunto da Reasonance.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Profilo {
	/// `p-` e otto cifre esadecimali: sta nel nome di una cartella, quindi mai altro.
	pub id: String,
	/// Il nome che gli ha dato la persona; senza, il nome lo sceglie l'interfaccia (l'indirizzo, «Account 2»).
	#[serde(default)]
	pub nome: Option<String>,
	/// Il numero che dà il nome di serie («Account 2», «Account 3»…): fissato quando l'account nasce, così togliere
	/// «Account 2» non rinomina «Account 3». Il primo è il 2: l'«Account 1» è quello che c'era già sul computer.
	#[serde(default)]
	pub numero: u32,
}

/// Gli account di una CLI: quello che c'è già sul computer (di cui si ricorda solo il nome dato) e quelli aggiunti.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ElencoCli {
	#[serde(default)]
	pub base: Option<String>,
	#[serde(default)]
	pub profili: Vec<Profilo>,
}

type Registro = BTreeMap<String, ElencoCli>;

/// Chi sono, secondo la CLI: ciò che dice, mai ciò che si legge nei suoi file.
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Account {
	pub email: Option<String>,
	pub plan: Option<String>,
	pub organization: Option<String>,
}

static BLOCCO: Mutex<()> = Mutex::new(());
static CONTATORE: AtomicU64 = AtomicU64::new(0);

/// Un id si riconosce da com'è fatto: è il nome di una cartella, e un nome fatto male non deve mai uscire dalla radice.
pub(crate) fn id_valido(id: &str) -> bool {
	id.len() == 10 && id.starts_with("p-") && id[2..].bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn nuovo_id() -> String {
	let ora = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
	let mut h = Sha256::new();
	h.update(ora.to_le_bytes());
	h.update(CONTATORE.fetch_add(1, Ordering::Relaxed).to_le_bytes());
	h.update(std::process::id().to_le_bytes());
	let d = h.finalize();
	format!("p-{:02x}{:02x}{:02x}{:02x}", d[0], d[1], d[2], d[3])
}

/// Il nome che la persona dà a un account: senza spazi ai lati, né a capo né segni di controllo, da 1 a 40 caratteri.
pub(crate) fn nome_valido(nome: &str) -> Result<String, String> {
	let n = nome.trim();
	if n.is_empty() {
		return Err(parola!("rust_profili_nome_vuoto"));
	}
	if n.chars().count() > NOME_MAX {
		return Err(parola!("rust_profili_nome_lungo", max = NOME_MAX));
	}
	if n.chars().any(char::is_control) {
		return Err(parola!("rust_profili_nome_a_capo"));
	}
	Ok(n.to_string())
}

/// La CLI ha una ricetta che dice come si sceglie la sua cartella di configurazione? Se no, niente account aggiunti.
fn variabile_di(cli: &str) -> Result<&'static str, String> {
	crate::recipe::get(cli)?
		.profiles
		.as_ref()
		.map(|p| p.env.as_str())
		.ok_or_else(|| parola!("rust_profili_ai_senza_account", cli = cli))
}

fn cartella(radice: &Path, cli: &str, id: &str) -> PathBuf {
	radice.join(cli).join(id)
}

fn leggi(radice: &Path) -> Result<Registro, String> {
	match std::fs::read_to_string(radice.join(FILE)) {
		Ok(t) if t.trim().is_empty() => Ok(Registro::new()),
		Ok(t) => serde_json::from_str(&t).map_err(|e| parola!("rust_profili_elenco_non_si_legge", e = e)),
		Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Registro::new()),
		Err(e) => Err(parola!("rust_profili_elenco_non_si_apre", e = e)),
	}
}

/// Scrittura atomica: file temporaneo, `fsync`, rinomina. Un'interruzione lascia l'elenco di prima, mai uno troncato.
fn scrivi(radice: &Path, r: &Registro) -> Result<(), String> {
	std::fs::create_dir_all(radice).map_err(|e| e.to_string())?;
	let json = serde_json::to_string_pretty(r).map_err(|e| e.to_string())?;
	let tmp = radice.join(format!("{FILE}.{}.tmp", CONTATORE.fetch_add(1, Ordering::Relaxed)));
	let mut f = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
	f.write_all(json.as_bytes()).map_err(|e| e.to_string())?;
	f.sync_all().map_err(|e| e.to_string())?;
	drop(f);
	std::fs::rename(&tmp, radice.join(FILE)).map_err(|e| {
		let _ = std::fs::remove_file(&tmp);
		e.to_string()
	})
}

fn con_blocco<T>(lavoro: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
	let _g = BLOCCO.lock().unwrap_or_else(|e| e.into_inner());
	lavoro()
}

/// Gli account di una CLI. Una CLI senza ricetta di account ne ha zero (non è un errore: l'interfaccia non mostra niente).
pub(crate) fn elenco(radice: &Path, cli: &str) -> Result<ElencoCli, String> {
	crate::recipe::get(cli)?;
	con_blocco(|| Ok(leggi(radice)?.remove(cli).unwrap_or_default()))
}

/// Il numero del nome di serie di un account nuovo: il più piccolo libero, da 2 (l'«Account 1» è quello che c'era già sul
/// computer). Lo tiene un account che c'è già col suo numero di nascita, e un nome scelto dalla persona che somiglia a «Account 3»:
/// il nome non deve uguagliare quello di un altro (F21). Togliere un account libera il suo numero, e le chat di un account
/// tolto non mostrano più il suo nome, quindi riusarlo non confonde nessuno (giudizio del 03/12/2026, parere 1: prima era il
/// massimo più uno, e con «Aggiungi» lasciato a metà si arrivava a «Account 4» con due account veri).
fn numero_libero(voce: &ElencoCli) -> u32 {
	let scelti: Vec<String> =
		voce.base.iter().chain(voce.profili.iter().filter_map(|p| p.nome.as_ref())).map(|n| n.trim().to_lowercase()).collect();
	let mut n = 2;
	// «account N» è il nome di serie che il frontend dice con `transport_profili_account_numero`: in ogni lingua si scrive «Account N»
	// (la parola è la stessa, e la traduzione la tiene), quindi qui lo si confronta com'è
	while voce.profili.iter().any(|p| p.numero == n) || scelti.iter().any(|s| *s == format!("account {n}")) {
		n += 1;
	}
	n
}

/// Un account nuovo: una cartella vuota sua (riservata a chi l'ha creata) e il suo posto nell'elenco.
pub(crate) fn crea(radice: &Path, cli: &str) -> Result<Profilo, String> {
	variabile_di(cli)?;
	con_blocco(|| {
		let mut reg = leggi(radice)?;
		let voce = reg.entry(cli.to_string()).or_default();
		let id = loop {
			let id = nuovo_id();
			if !voce.profili.iter().any(|p| p.id == id) && !cartella(radice, cli, &id).exists() {
				break id;
			}
		};
		let dir = cartella(radice, cli, &id);
		std::fs::create_dir_all(&dir).map_err(|e| parola!("rust_profili_cartella_non_preparata", e = e))?;
		#[cfg(unix)]
		{
			use std::os::unix::fs::PermissionsExt;
			std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
		}
		let numero = numero_libero(voce);
		let p = Profilo { id, nome: None, numero };
		voce.profili.push(p.clone());
		if let Err(e) = scrivi(radice, &reg) {
			let _ = std::fs::remove_dir(&dir);
			return Err(parola!("rust_profili_elenco_non_salvato", e = e));
		}
		Ok(p)
	})
}

/// Cambia il nome di un account (`profilo` `None` = quello che c'è già sul computer); `nome` `None` torna al nome di serie.
/// Due account della stessa AI non hanno lo stesso nome (senza badare alle maiuscole).
pub(crate) fn rinomina(radice: &Path, cli: &str, profilo: Option<&str>, nome: Option<&str>) -> Result<(), String> {
	variabile_di(cli)?;
	let nome = nome.map(nome_valido).transpose()?;
	con_blocco(|| {
		let mut reg = leggi(radice)?;
		let voce = reg.entry(cli.to_string()).or_default();
		if let Some(n) = &nome {
			let uguale = |altro: &Option<String>| altro.as_deref().is_some_and(|a| a.to_lowercase() == n.to_lowercase());
			let usato = (profilo.is_some() && uguale(&voce.base))
				|| voce.profili.iter().any(|p| Some(p.id.as_str()) != profilo && uguale(&p.nome));
			if usato {
				return Err(parola!("rust_profili_nome_gia_usato"));
			}
		}
		match profilo {
			None => voce.base = nome,
			Some(id) => {
				voce.profili.iter_mut().find(|p| p.id == id).ok_or_else(|| parola!("rust_profili_account_non_c_e_piu"))?.nome = nome;
			}
		}
		scrivi(radice, &reg)
	})
}

/// Toglie un account: prima la sua cartella (con dentro il login), poi il suo posto nell'elenco. Se la cartella non si
/// cancella lo si dice e l'account resta in elenco: l'accesso non deve restare su disco senza che la persona lo sappia.
pub(crate) fn togli(radice: &Path, cli: &str, id: &str) -> Result<(), String> {
	variabile_di(cli)?;
	if !id_valido(id) {
		return Err(parola!("rust_profili_account_non_valido"));
	}
	con_blocco(|| {
		let mut reg = leggi(radice)?;
		let voce = reg.entry(cli.to_string()).or_default();
		let i = voce.profili.iter().position(|p| p.id == id).ok_or_else(|| parola!("rust_profili_account_non_c_e_piu"))?;
		let dir = cartella(radice, cli, id);
		if dir.exists() {
			std::fs::remove_dir_all(&dir).map_err(|e| parola!("rust_profili_cartella_non_cancellata", e = e))?;
		}
		voce.profili.remove(i);
		scrivi(radice, &reg)
	})
}

/// Le variabili d'ambiente da dare alla CLI perché lavori con un account. `None` (o vuoto) = quello di sempre: niente da
/// aggiungere. Un id che non sta nell'elenco è un errore, mai un ripiego su un altro account: l'abbonamento che risponde
/// è quello che la persona ha scelto, o non risponde nessuno.
pub(crate) fn ambiente(radice: &Path, cli: &str, profilo: Option<&str>) -> Result<Vec<(String, String)>, String> {
	let Some(id) = profilo.filter(|p| !p.is_empty()) else {
		return Ok(Vec::new());
	};
	let var = variabile_di(cli)?;
	if !id_valido(id) {
		return Err(parola!("rust_profili_account_non_valido"));
	}
	con_blocco(|| {
		let reg = leggi(radice)?;
		if !reg.get(cli).is_some_and(|v| v.profili.iter().any(|p| p.id == id)) {
			return Err(parola!("rust_profili_account_non_c_e_piu"));
		}
		let dir = cartella(radice, cli, id);
		if !dir.is_dir() {
			return Err(parola!("rust_profili_cartella_non_c_e_piu"));
		}
		Ok(vec![(var.to_string(), dir.to_string_lossy().into_owned())])
	})
}

/// Il campo di un JSON per percorso (`a.b`): una frase non vuota, ripulita dai segni di controllo e non più lunga di 120.
fn campo(v: &Value, percorso: &str) -> Option<String> {
	let punto = format!("/{}", percorso.replace('.', "/"));
	let t: String = v.pointer(&punto)?.as_str()?.chars().filter(|c| !c.is_control()).take(120).collect();
	let t = t.trim().to_string();
	(!t.is_empty()).then_some(t)
}

/// Chi dice di essere l'account, dall'uscita del comando della ricetta. Funzione pura: le uscite vere stanno nei test.
pub(crate) fn account_da_uscita(sonda: &crate::recipe::AccountProbe, stdout: &str) -> Option<Account> {
	use crate::recipe::AccountReader as L;
	match sonda.reader {
		L::JsonFields => {
			let v: Value = serde_json::from_str(stdout.trim()).ok()?;
			let dire = |p: &Option<String>| p.as_deref().and_then(|p| campo(&v, p));
			let a = Account {
				email: dire(&sonda.fields.email),
				plan: dire(&sonda.fields.plan),
				organization: dire(&sonda.fields.organization),
			};
			(a != Account::default()).then_some(a)
		}
	}
}

// ── comandi Tauri ──────────────────────────────────────────────────────────────────────────────

/// La radice degli account: `<dati dell'app>/profili`, oppure `REASONANCE_PROFILI_DIR` (le prove, in una casa di prova: non
/// toccano mai gli account veri di chi le lancia).
pub(crate) fn radice(app: &tauri::AppHandle) -> Result<PathBuf, String> {
	if let Some(dir) = std::env::var_os("REASONANCE_PROFILI_DIR").filter(|d| !d.is_empty()) {
		return Ok(PathBuf::from(dir));
	}
	use tauri::Manager;
	Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("profili"))
}

async fn su_disco<T: Send + 'static>(lavoro: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
	tauri::async_runtime::spawn_blocking(lavoro).await.map_err(|e| e.to_string())?
}

/// L'ambiente di un account per i comandi che lo vogliono (`cli_access`, `cli_models`, il login, l'avvio di una chat).
pub(crate) async fn ambiente_per(
	app: &tauri::AppHandle,
	cli: &str,
	profilo: Option<&str>,
) -> Result<Vec<(String, String)>, String> {
	if profilo.is_none_or(str::is_empty) {
		return Ok(Vec::new());
	}
	let base = radice(app)?;
	let (cli, profilo) = (cli.to_string(), profilo.map(str::to_string));
	su_disco(move || ambiente(&base, &cli, profilo.as_deref())).await
}

#[tauri::command]
pub async fn cli_profili(webview: tauri::Webview, app: tauri::AppHandle, cli: String) -> Result<ElencoCli, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let base = radice(&app)?;
	su_disco(move || elenco(&base, &cli)).await
}

#[tauri::command]
pub async fn cli_profilo_nuovo(webview: tauri::Webview, app: tauri::AppHandle, cli: String) -> Result<Profilo, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let base = radice(&app)?;
	su_disco(move || crea(&base, &cli)).await
}

#[tauri::command]
pub async fn cli_profilo_nome(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	cli: String,
	profile: Option<String>,
	nome: Option<String>,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	let base = radice(&app)?;
	su_disco(move || rinomina(&base, &cli, profile.as_deref(), nome.as_deref())).await
}

#[tauri::command]
pub async fn cli_profilo_togli(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	cli: String,
	profile: String,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	let base = radice(&app)?;
	su_disco(move || togli(&base, &cli, &profile)).await
}

/// Chi è l'account, secondo la CLI: `None` se la CLI non lo dice (Codex), o se non c'è accesso. Il comando lo dà la ricetta
/// (`account.args`: per Claude `auth status --json`, che non spende e non apre il browser).
#[tauri::command]
pub async fn cli_account(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	cli: String,
	profile: Option<String>,
) -> Result<Option<Account>, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let ricetta = crate::recipe::get(&cli)?;
	let Some(sonda) = ricetta.account.as_ref() else {
		return Ok(None);
	};
	let env = ambiente_per(&app, &cli, profile.as_deref()).await?;
	let exe = crate::claude::resolve_program(&ricetta.binary).await;
	let mut cmd = crate::processi::comando_tokio(&exe);
	cmd.args(&sonda.args)
		.envs(env)
		.stdin(Stdio::null())
		.stdout(Stdio::piped())
		.stderr(Stdio::null())
		.current_dir(std::env::temp_dir())
		.env("NO_BROWSER", "true")
		.kill_on_drop(true);
	let uscita = match tokio::time::timeout(ATTESA_ACCOUNT, cmd.output()).await {
		Ok(Ok(o)) => o,
		Ok(Err(e)) => return Err(e.to_string()),
		Err(_) => return Err("timeout".into()),
	};
	Ok(account_da_uscita(sonda, &String::from_utf8_lossy(&uscita.stdout)))
}

#[cfg(test)]
mod tests {
	use super::*;

	/// Una radice nuova per ogni prova: sotto la cartella temporanea, mai dove stanno gli account veri.
	fn radice_di_prova(nome: &str) -> PathBuf {
		let d = std::env::temp_dir().join(format!("reasonance-profili-{nome}-{}-{}", std::process::id(), CONTATORE.fetch_add(1, Ordering::Relaxed)));
		let _ = std::fs::remove_dir_all(&d);
		std::fs::create_dir_all(&d).unwrap();
		d
	}

	#[test]
	fn un_id_e_fatto_solo_cosi() {
		assert!(id_valido("p-0123abcd"));
		for sbagliato in ["", "p-", "p-0123abc", "p-0123abcde", "p-0123ABCD", "x-0123abcd", "../0123abcd", "p-../../ab", "p-0123abc/", "p-0123abcg"] {
			assert!(!id_valido(sbagliato), "{sbagliato}");
		}
		for _ in 0..50 {
			assert!(id_valido(&nuovo_id()));
		}
	}

	#[test]
	fn il_nome_e_una_frase_corta_senza_segni_di_controllo() {
		assert_eq!(nome_valido("  Lavoro  ").unwrap(), "Lavoro");
		assert!(nome_valido("   ").is_err());
		assert!(nome_valido("a\nb").is_err());
		assert!(nome_valido(&"x".repeat(41)).is_err());
		assert!(nome_valido(&"x".repeat(40)).is_ok());
	}

	#[test]
	fn si_crea_un_account_con_la_sua_cartella_e_non_si_ripete() {
		let r = radice_di_prova("crea");
		let a = crea(&r, "claude").unwrap();
		let b = crea(&r, "claude").unwrap();
		assert_ne!(a.id, b.id);
		assert!(cartella(&r, "claude", &a.id).is_dir());
		let e = elenco(&r, "claude").unwrap();
		assert_eq!(e.profili.len(), 2);
		assert!(e.base.is_none());
		#[cfg(unix)]
		{
			use std::os::unix::fs::PermissionsExt;
			let m = std::fs::metadata(cartella(&r, "claude", &a.id)).unwrap().permissions().mode() & 0o777;
			assert_eq!(m, 0o700, "la cartella con il login è solo di chi la usa");
		}
		// le altre CLI non ne hanno
		assert_eq!(elenco(&r, "codex").unwrap(), ElencoCli::default());
	}

	#[test]
	fn il_numero_di_serie_e_il_piu_piccolo_libero_e_non_cambia_agli_altri() {
		let r = radice_di_prova("numero");
		let a = crea(&r, "claude").unwrap();
		let b = crea(&r, "claude").unwrap();
		assert_eq!((a.numero, b.numero), (2, 3), "il primo è l'«Account 2»: l'1 è quello del computer");
		togli(&r, "claude", &a.id).unwrap();
		let c = crea(&r, "claude").unwrap();
		assert_eq!(c.numero, 2, "togliere il 2 libera il 2: il nuovo è il più piccolo libero, non il massimo più uno");
		assert_eq!(
			elenco(&r, "claude").unwrap().profili.iter().map(|p| p.numero).collect::<Vec<_>>(),
			vec![3, 2],
			"e l'«Account 3» non cambia: le chat lo chiamano così"
		);
		// un nome scelto che somiglia a «Account 4» (anche del computer) tiene il 4: due account non si chiamano uguale
		rinomina(&r, "claude", Some(&b.id), Some("Account 4")).unwrap();
		rinomina(&r, "claude", None, Some("account 5")).unwrap();
		togli(&r, "claude", &c.id).unwrap();
		assert_eq!(crea(&r, "claude").unwrap().numero, 2);
		assert_eq!(crea(&r, "claude").unwrap().numero, 6, "il 3 lo tiene il suo account, il 4 e il 5 i nomi scelti");
		// un elenco scritto prima (senza numero) si legge, e il successivo riparte da 2
		std::fs::write(r.join(FILE), r#"{"claude":{"base":null,"profili":[{"id":"p-0123abcd","nome":"Vecchio"}]}}"#).unwrap();
		assert_eq!(elenco(&r, "claude").unwrap().profili[0].numero, 0);
		assert_eq!(crea(&r, "claude").unwrap().numero, 2);
	}

	#[test]
	fn una_cli_senza_ricetta_di_account_non_ne_ha() {
		let r = radice_di_prova("senza");
		for cli in ["antigravity", "qwen", "opencode", "qoder"] {
			assert!(crea(&r, cli).is_err(), "{cli}: la sua cartella di configurazione non è verificata");
			assert!(ambiente(&r, cli, Some("p-0123abcd")).is_err());
		}
		assert!(crea(&r, "gemini").is_err(), "una CLI che non c'è");
		assert!(crea(&r, "../etc").is_err());
	}

	#[test]
	fn l_ambiente_e_la_variabile_della_ricetta_con_la_cartella_dell_account() {
		let r = radice_di_prova("ambiente");
		assert_eq!(ambiente(&r, "claude", None).unwrap(), vec![], "di sempre: niente da aggiungere");
		assert_eq!(ambiente(&r, "claude", Some("")).unwrap(), vec![]);
		let c = crea(&r, "claude").unwrap();
		let x = crea(&r, "codex").unwrap();
		assert_eq!(
			ambiente(&r, "claude", Some(&c.id)).unwrap(),
			vec![("CLAUDE_CONFIG_DIR".to_string(), cartella(&r, "claude", &c.id).to_string_lossy().into_owned())]
		);
		assert_eq!(ambiente(&r, "codex", Some(&x.id)).unwrap()[0].0, "CODEX_HOME");
		// l'account di una CLI non vale per un'altra
		assert!(ambiente(&r, "codex", Some(&c.id)).is_err());
		assert!(ambiente(&r, "claude", Some(&x.id)).is_err());
	}

	#[test]
	fn un_account_che_non_c_e_non_ripiega_su_un_altro() {
		let r = radice_di_prova("manca");
		let _ = crea(&r, "claude").unwrap();
		assert!(ambiente(&r, "claude", Some("p-00000000")).is_err());
		assert!(ambiente(&r, "claude", Some("../..")).is_err());
		assert!(ambiente(&r, "claude", Some("/etc")).is_err());
	}

	#[test]
	fn rinominare_non_ammette_due_nomi_uguali_e_si_puo_tornare_al_nome_di_serie() {
		let r = radice_di_prova("nome");
		let a = crea(&r, "claude").unwrap();
		let b = crea(&r, "claude").unwrap();
		rinomina(&r, "claude", Some(&a.id), Some("Lavoro")).unwrap();
		assert_eq!(rinomina(&r, "claude", Some(&b.id), Some("lavoro")).unwrap_err(), "un altro account si chiama già così");
		assert!(rinomina(&r, "claude", Some(&b.id), Some("")).is_err());
		// lo stesso nome, allo stesso account: va bene
		rinomina(&r, "claude", Some(&a.id), Some("Lavoro")).unwrap();
		// quello di sempre ha il suo nome, e vale anche contro gli aggiunti
		rinomina(&r, "claude", None, Some("Casa")).unwrap();
		assert!(rinomina(&r, "claude", Some(&b.id), Some("CASA")).is_err());
		let e = elenco(&r, "claude").unwrap();
		assert_eq!(e.base.as_deref(), Some("Casa"));
		assert_eq!(e.profili[0].nome.as_deref(), Some("Lavoro"));
		rinomina(&r, "claude", Some(&a.id), None).unwrap();
		assert!(elenco(&r, "claude").unwrap().profili[0].nome.is_none());
		assert!(rinomina(&r, "claude", Some("p-00000000"), Some("X")).is_err());
	}

	#[test]
	fn togliere_un_account_cancella_la_sua_cartella_e_non_tocca_gli_altri() {
		let r = radice_di_prova("togli");
		let a = crea(&r, "claude").unwrap();
		let b = crea(&r, "claude").unwrap();
		let dentro = cartella(&r, "claude", &a.id).join(".credentials.json");
		std::fs::write(&dentro, "{}").unwrap();
		togli(&r, "claude", &a.id).unwrap();
		assert!(!cartella(&r, "claude", &a.id).exists(), "il login se ne va con l'account");
		assert!(cartella(&r, "claude", &b.id).is_dir());
		assert_eq!(elenco(&r, "claude").unwrap().profili, vec![b.clone()]);
		assert!(togli(&r, "claude", &a.id).is_err(), "già tolto");
		assert!(togli(&r, "claude", "../x").is_err());
		assert!(togli(&r, "qwen", &b.id).is_err());
	}

	#[test]
	fn l_elenco_rovinato_si_dice_e_non_si_butta() {
		let r = radice_di_prova("rovinato");
		let a = crea(&r, "claude").unwrap();
		std::fs::write(r.join(FILE), "{ non è json").unwrap();
		assert!(elenco(&r, "claude").unwrap_err().contains("non si legge"));
		assert!(crea(&r, "claude").is_err(), "non si sovrascrive un elenco che non si capisce");
		assert!(cartella(&r, "claude", &a.id).is_dir(), "e le cartelle restano");
	}

	/// Le uscite vere di `claude auth status --json` (2.1.335): senza accesso (cartella vuota, verificato il 03/12/2026) e con
	/// l'abbonamento (la forma che `claude.rs` già legge nei suoi test).
	#[test]
	fn chi_e_l_account_lo_dice_la_cli_e_basta() {
		let ricetta = crate::recipe::get("claude").unwrap();
		let sonda = ricetta.account.as_ref().expect("Claude dice chi è");
		let fuori = r#"{"loggedIn":false,"authMethod":"none","apiProvider":"firstParty","analyticsDisabled":false,"projectsDirectory":"/x/projects","configDirectory":"/x","loginExpiresAt":null,"consoleProfileSignInOffered":true}"#;
		assert_eq!(account_da_uscita(sonda, fuori), None);
		let dentro = r#"{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"max","email":"lavoro@studio.it","orgName":"Studio Rossi"}"#;
		assert_eq!(
			account_da_uscita(sonda, dentro),
			Some(Account { email: Some("lavoro@studio.it".into()), plan: Some("max".into()), organization: Some("Studio Rossi".into()) })
		);
		let solo_abbonamento = r#"{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"pro"}"#;
		assert_eq!(account_da_uscita(sonda, solo_abbonamento).unwrap().email, None);
		for rovinata in ["", "non json", "[]", r#"{"email":42}"#, r#"{"email":"   "}"#] {
			assert_eq!(account_da_uscita(sonda, rovinata), None, "{rovinata:?}");
		}
		let lungo = format!(r#"{{"email":"{}"}}"#, "a".repeat(300));
		assert_eq!(account_da_uscita(sonda, &lungo).unwrap().email.unwrap().chars().count(), 120);
	}

	#[test]
	fn codex_non_dice_chi_e_e_non_si_leggono_i_suoi_file() {
		assert!(crate::recipe::get("codex").unwrap().account.is_none());
	}

	/// La CLI vera segue la variabile: `claude auth status --json` con due cartelle diverse dice due `configDirectory` diversi.
	/// Costa zero (nessun messaggio, nessun account): `cargo test profili::tests::dal_vivo -- --ignored`.
	#[cfg(unix)]
	#[tokio::test]
	#[ignore]
	async fn dal_vivo_la_cli_segue_la_cartella_dell_account() {
		let r = radice_di_prova("vivo");
		let ricetta = crate::recipe::get("claude").unwrap();
		let a = crea(&r, "claude").unwrap();
		let b = crea(&r, "claude").unwrap();
		let exe = crate::claude::resolve_program(&ricetta.binary).await;
		for p in [&a, &b] {
			let env = ambiente(&r, "claude", Some(&p.id)).unwrap();
			let out = crate::processi::comando_tokio(&exe)
				.args(&ricetta.account.as_ref().unwrap().args)
				.envs(env.clone())
				.env_remove("CLAUDECODE")
				.stdin(Stdio::null())
				.output()
				.await
				.unwrap();
			let v: Value = serde_json::from_slice(&out.stdout).unwrap();
			assert_eq!(v["configDirectory"].as_str().unwrap(), env[0].1, "{v}");
			assert_eq!(v["loggedIn"], false);
		}
	}
}
