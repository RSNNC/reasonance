//! I crash (#414, deciso dal proprietario il 12/12/2026). Un panico di Rust, nel binario che si installa
//! (`panic = "abort"`), chiude l'app: prima l'errore finiva solo nel terminale, che chi usa l'app non vede (il 12/12
//! il secondo messaggio di una chat con chiave chiudeva l'app, e il registro non ne sapeva niente).
//!
//! - **Mentre muore**: il gancio dei panici scrive un file solo, `ultimo-crash.json` nella cartella dei dati
//!   (messaggio, posto nel codice, thread, versione, sistema, ora), poi passa la mano al gancio di prima (la riga nel
//!   terminale resta). Un processo che sta morendo fa il meno possibile: niente registro, niente fusi orari, niente
//!   finestre; il file si scrive accanto e si rinomina, così non resta mai a metà.
//! - **Alla riapertura**: `crash_precedente` dà il file (una volta sola: lo rinomina in `ultimo-crash-letto.json`) e
//!   l'interfaccia scrive la riga nel registro, che conosce il fuso, e dice che l'ultima volta si è chiusa per un
//!   errore, con «Segnala»: una issue di GitHub già scritta, che la persona legge e manda lei. **Mai un invio
//!   automatico** (la telemetria vuole un consenso a parte, da vedere col legale).
//! - **I segreti**: il messaggio di un panico può citare un valore; passa da `registro::togli_segreti` come ogni riga.
//!
//! Con `panic = "abort"` (il binario che si installa) ogni panico chiude l'app, anche dentro un compito di Tokio.
//! Senza (le prove) Tokio raccoglie il panico dei suoi compiti e l'app va avanti: allora si scrive con `chiusa: false`,
//! perché è comunque un errore da correggere.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const FILE: &str = "ultimo-crash.json";
const LETTO: &str = "ultimo-crash-letto.json";
/// Un messaggio di panico non va oltre (un `Debug` di una struttura enorme).
const MAX_MESSAGGIO: usize = 4_000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Crash {
	/// Millisecondi dall'epoca (l'interfaccia ne fa il giorno nel suo fuso).
	pub quando: u64,
	pub messaggio: String,
	/// `file.rs:riga:colonna` nel codice di Reasonance (o di una libreria).
	pub posto: Option<String>,
	pub thread: String,
	pub versione: String,
	/// `linux x86_64`, `windows x86_64`…
	pub sistema: String,
	/// true se l'app si è chiusa: sempre col binario che si installa (`panic = "abort"`), altrimenti solo per un panico
	/// sul thread principale.
	pub chiusa: bool,
}

/// Il testo del panico, qualunque sia il suo tipo (`panic!("…")` dà `&str`, `panic!("{x}")` dà `String`).
fn messaggio(payload: &(dyn std::any::Any + Send)) -> String {
	let m = payload
		.downcast_ref::<&str>()
		.map(|s| (*s).to_string())
		.or_else(|| payload.downcast_ref::<String>().cloned())
		.unwrap_or_else(|| "(panic without a text message)".into());
	let mut m = crate::registro::togli_segreti(&m);
	if m.len() > MAX_MESSAGGIO {
		let mut fine = MAX_MESSAGGIO;
		while !m.is_char_boundary(fine) {
			fine -= 1;
		}
		m.truncate(fine);
		m.push('…');
	}
	m
}

fn ora_ms() -> u64 {
	std::time::SystemTime::now()
		.duration_since(std::time::UNIX_EPOCH)
		.map(|d| d.as_millis() as u64)
		.unwrap_or(0)
}

/// Scrive il file accanto e lo rinomina: un processo che muore a metà non lascia un file tagliato.
fn scrivi(cartella: &Path, c: &Crash) -> std::io::Result<()> {
	std::fs::create_dir_all(cartella)?;
	let tmp = cartella.join(format!("{FILE}.tmp"));
	std::fs::write(&tmp, serde_json::to_vec_pretty(c).unwrap_or_default())?;
	std::fs::rename(tmp, cartella.join(FILE))
}

/// Il crash che il gancio ha scritto, per chi lo legge la prima volta: dopo la lettura il file diventa
/// `ultimo-crash-letto.json` (resta l'ultimo, per chi lo cerca a mano), così la riapertura dopo non lo ridice.
pub fn leggi_una_volta(cartella: &Path) -> Option<Crash> {
	let p = cartella.join(FILE);
	let testo = std::fs::read_to_string(&p).ok()?;
	let _ = std::fs::rename(&p, cartella.join(LETTO));
	serde_json::from_str(&testo).ok()
}

/// Mette il gancio: da qui ogni panico lascia `ultimo-crash.json` in `cartella`, poi fa ciò che faceva prima.
pub fn installa(cartella: PathBuf) {
	let prima = std::panic::take_hook();
	std::panic::set_hook(Box::new(move |info| {
		let thread = std::thread::current();
		let c = Crash {
			quando: ora_ms(),
			messaggio: messaggio(info.payload()),
			posto: info.location().map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column())),
			thread: thread.name().unwrap_or("?").to_string(),
			versione: env!("CARGO_PKG_VERSION").to_string(),
			sistema: format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
			// col binario che si installa (`panic = "abort"`) ogni panico chiude l'app, su qualunque thread; senza
			// (le prove, `cargo test`) solo quello del thread principale
			chiusa: cfg!(panic = "abort") || thread.name() == Some("main"),
		};
		// il gancio non deve mai fare un secondo panico: un errore di scrittura si dice nel terminale e basta
		if let Err(e) = scrivi(&cartella, &c) {
			eprintln!("[crash] non riesco a scrivere {}: {e}", cartella.join(FILE).display());
		}
		prima(info);
	}));
}

/// La cartella dei dati dell'app, o `REASONANCE_CRASH_DIR` (le prove sull'app vera).
pub fn cartella(app: &tauri::AppHandle) -> Option<PathBuf> {
	if let Some(d) = std::env::var_os("REASONANCE_CRASH_DIR").filter(|d| !d.is_empty()) {
		return Some(PathBuf::from(d));
	}
	use tauri::Manager;
	app.path().app_data_dir().ok()
}

/// Alla riapertura: il crash dell'ultima volta, se c'è e nessuno l'ha ancora letto.
#[tauri::command]
pub fn crash_precedente(webview: tauri::Webview, app: tauri::AppHandle) -> Result<Option<Crash>, String> {
	crate::webview_guard::ensure_main(&webview)?;
	Ok(cartella(&app).and_then(|c| leggi_una_volta(&c)))
}

#[cfg(test)]
mod tests {
	use super::*;

	fn cartella_di_prova(nome: &str) -> PathBuf {
		let d = std::env::temp_dir().join(format!("reasonance-crash-{nome}-{}", std::process::id()));
		let _ = std::fs::remove_dir_all(&d);
		d
	}

	/// Il gancio vero, con un panico vero in un altro thread: il file c'è, dice che cosa e dove, e si legge una volta.
	/// (Un test solo mette il gancio: è globale al processo.)
	#[test]
	fn un_panico_lascia_il_file_e_si_legge_una_volta() {
		let d = cartella_di_prova("gancio");
		installa(d.clone());
		let esito = std::thread::Builder::new()
			.name("lavoro".into())
			.spawn(|| {
				let chiave = "sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
				panic!("there is no reactor running ({chiave})");
			})
			.unwrap()
			.join();
		assert!(esito.is_err());
		let _ = std::panic::take_hook(); // il gancio non resta per gli altri test

		let c = leggi_una_volta(&d).expect("il file del crash");
		assert!(c.messaggio.starts_with("there is no reactor running"));
		assert!(!c.messaggio.contains("sk-ant-api03"), "la chiave si toglie: {}", c.messaggio);
		assert!(c.posto.as_deref().unwrap().contains("crash.rs:"));
		assert_eq!(c.thread, "lavoro");
		assert_eq!(c.chiusa, cfg!(panic = "abort"), "senza abort un thread secondario non chiude l'app");
		assert_eq!(c.versione, env!("CARGO_PKG_VERSION"));
		assert!(c.quando > 0);
		// letto: la seconda volta non c'è più, e resta come «letto»
		assert_eq!(leggi_una_volta(&d), None);
		assert!(d.join(LETTO).exists());
		let _ = std::fs::remove_dir_all(&d);
	}

	#[test]
	fn messaggio_lungo_si_taglia_senza_spezzare_una_lettera() {
		let lungo: Box<dyn std::any::Any + Send> = Box::new("è".repeat(MAX_MESSAGGIO));
		let m = messaggio(lungo.as_ref());
		assert!(m.len() <= MAX_MESSAGGIO + '…'.len_utf8());
		assert!(m.ends_with('…'));
	}

	#[test]
	fn un_file_rovinato_non_rompe_la_riapertura() {
		let d = cartella_di_prova("rovinato");
		std::fs::create_dir_all(&d).unwrap();
		std::fs::write(d.join(FILE), "{ tagliato").unwrap();
		assert_eq!(leggi_una_volta(&d), None);
		assert_eq!(leggi_una_volta(&d), None);
		let _ = std::fs::remove_dir_all(&d);
	}
}
