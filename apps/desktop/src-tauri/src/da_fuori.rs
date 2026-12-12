//! Una cartella che arriva da fuori (#404): `reasonance /percorso/del/progetto`, dal terminale, da vibedrive o da un altro
//! programma. All'avvio la schermata la chiede una volta (`da_fuori_iniziale`); se Reasonance è già aperta, la seconda
//! chiamata non apre un'altra finestra: il plugin dell'istanza unica passa i suoi argomenti a questa, che porta avanti la
//! finestra e manda la cartella alla schermata con l'evento `da-fuori-cartella`.
//!
//! Il percorso viene dal sistema, non dalla pagina: si risolve rispetto alla cartella di chi ha chiamato, si
//! canonicalizza e deve essere una cartella. La pagina riceve solo il percorso già controllato, o la frase del problema.
//! Senza un bus di sessione (un contenitore senza D-Bus) il plugin lascia partire una seconda finestra: è il suo
//! comportamento documentato, non un errore nostro.

use crate::parola;
use serde::Serialize;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

/// L'evento verso la schermata quando la cartella arriva da una seconda chiamata.
pub const EVENTO: &str = "da-fuori-cartella";
const FINESTRA: &str = "main";

/// Che cosa è arrivato da fuori: la cartella controllata, oppure il percorso chiesto e la frase che dice perché non si apre.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Arrivo {
	pub cartella: Option<String>,
	pub chiesto: String,
	pub problema: Option<String>,
}

/// Il primo argomento che non è un'opzione, dopo il nome del programma. Le opzioni (`-qualcosa`, come `-psn_…` che macOS
/// può aggiungere) si ignorano; un argomento vuoto anche.
pub fn percorso_chiesto<I: IntoIterator<Item = OsString>>(argomenti: I) -> Option<OsString> {
	argomenti
		.into_iter()
		.skip(1)
		.find(|a| !a.is_empty() && !a.to_string_lossy().starts_with('-'))
}

/// Il percorso chiesto, controllato: relativo alla cartella di chi ha chiamato, canonicalizzato, una cartella.
pub fn controlla(chiesto: &OsString, cartella_di_chi_chiama: &Path) -> Arrivo {
	let grezzo = PathBuf::from(chiesto);
	let assoluto = if grezzo.is_absolute() {
		grezzo
	} else {
		cartella_di_chi_chiama.join(grezzo)
	};
	let chiesto_testo = assoluto.to_string_lossy().into_owned();
	let problema = |p: String| Arrivo { cartella: None, chiesto: chiesto_testo.clone(), problema: Some(p) };
	// `dunce::canonicalize`, non `std::fs::canonicalize`: su Windows questa dà la forma verbatim (`\\?\C:\…`), e quella
	// cartella diventerebbe la cartella di lavoro delle chat, il percorso degli allegati dati a Codex e ciò che il
	// controllo del dev-server confronta con la cwd di un processo (#274, #304). Su Unix è la stessa cosa.
	match dunce::canonicalize(&assoluto) {
		Err(_) if !assoluto.exists() => problema(parola!("rust_da_fuori_non_esiste")),
		Err(_) => problema(parola!("rust_da_fuori_non_si_legge")),
		Ok(vero) if !vero.is_dir() => problema(parola!("rust_da_fuori_non_e_cartella")),
		Ok(vero) => match std::fs::read_dir(&vero) {
			Ok(_) => Arrivo { cartella: Some(vero.to_string_lossy().into_owned()), chiesto: chiesto_testo, problema: None },
			Err(_) => problema(parola!("rust_da_fuori_non_si_legge")),
		},
	}
}

/// Dagli argomenti di un avvio alla cosa da aprire; `None` se nessuna cartella è stata chiesta.
pub fn da_argomenti<I: IntoIterator<Item = OsString>>(argomenti: I, cartella_di_chi_chiama: &Path) -> Option<Arrivo> {
	percorso_chiesto(argomenti).map(|p| controlla(&p, cartella_di_chi_chiama))
}

/// La cartella dell'avvio, finché la schermata non la prende (una volta sola).
#[derive(Default)]
pub struct DaFuoriState(Mutex<Option<Arrivo>>);

impl DaFuoriState {
	/// Legge gli argomenti di questo processo. Da chiamare una volta, all'avvio.
	pub fn dall_avvio() -> Self {
		let qui = std::env::current_dir().unwrap_or_default();
		Self(Mutex::new(da_argomenti(std::env::args_os(), &qui)))
	}
}

/// La cartella chiesta all'avvio, se c'era; dopo la prima lettura non c'è più (un ricaricamento non la riapre).
#[tauri::command]
pub fn da_fuori_iniziale(
	webview: tauri::Webview,
	stato: tauri::State<'_, DaFuoriState>,
) -> Result<Option<Arrivo>, String> {
	crate::webview_guard::ensure_main(&webview)?;
	Ok(stato.0.lock().map_err(|e| e.to_string())?.take())
}

/// La seconda chiamata (dal plugin dell'istanza unica): finestra davanti e, se ha chiesto una cartella, la schermata la apre.
pub fn seconda_chiamata(app: &AppHandle, argomenti: Vec<String>, cartella_di_chi_chiama: String) {
	crate::notifiche::porta_davanti(app);
	let argomenti = argomenti.into_iter().map(OsString::from);
	if let Some(arrivo) = da_argomenti(argomenti, Path::new(&cartella_di_chi_chiama)) {
		let _ = app.emit_to(FINESTRA, EVENTO, arrivo);
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	fn os(v: &[&str]) -> Vec<OsString> {
		v.iter().map(OsString::from).collect()
	}

	fn tmp(nome: &str) -> PathBuf {
		let p = std::env::temp_dir().join(format!("reasonance-da-fuori-{}-{nome}", std::process::id()));
		let _ = std::fs::remove_dir_all(&p);
		std::fs::create_dir_all(&p).unwrap();
		p
	}

	#[test]
	fn il_primo_argomento_che_non_e_un_opzione() {
		assert_eq!(percorso_chiesto(os(&["reasonance"])), None, "senza argomenti non si chiede niente");
		assert_eq!(percorso_chiesto(os(&["reasonance", "/a/b"])), Some("/a/b".into()));
		assert_eq!(
			percorso_chiesto(os(&["reasonance", "-psn_0_12345", "--verbose", "", "progetto", "altro"])),
			Some("progetto".into()),
			"le opzioni e gli argomenti vuoti si saltano, vale il primo"
		);
		assert_eq!(percorso_chiesto(os(&["/usr/bin/reasonance", "--solo-opzioni"])), None);
	}

	#[test]
	fn una_cartella_relativa_si_risolve_dove_ha_chiamato_e_si_canonicalizza() {
		let base = tmp("relativa");
		std::fs::create_dir_all(base.join("sito")).unwrap();
		let a = controlla(&"sito/../sito".into(), &base);
		assert_eq!(a.problema, None);
		assert_eq!(a.cartella.as_deref(), Some(dunce::canonicalize(base.join("sito")).unwrap().to_str().unwrap()));
		let assoluta = controlla(&base.join("sito").into_os_string(), Path::new("/"));
		assert_eq!(assoluta.cartella, a.cartella, "un percorso assoluto non dipende da chi chiama");
		std::fs::remove_dir_all(&base).ok();
	}

	/// Solo su Windows, dove il difetto esiste: la cartella che si apre non è mai nella forma verbatim. Fallisce se
	/// qualcuno rimette `std::fs::canonicalize` (#274, #304).
	#[cfg(windows)]
	#[test]
	fn su_windows_la_cartella_aperta_non_e_nella_forma_verbatim() {
		let base = tmp("verbatim");
		let a = controlla(&base.clone().into_os_string(), Path::new("C:\\"));
		let cartella = a.cartella.expect("la cartella c'è");
		assert!(!cartella.starts_with(r"\\?\"), "forma verbatim: {cartella}");
		std::fs::remove_dir_all(&base).ok();
	}

	#[cfg(unix)]
	#[test]
	fn un_collegamento_porta_alla_cartella_vera() {
		let base = tmp("collegamento");
		std::fs::create_dir_all(base.join("vera")).unwrap();
		std::os::unix::fs::symlink(base.join("vera"), base.join("scorciatoia")).unwrap();
		let a = controlla(&"scorciatoia".into(), &base);
		assert_eq!(a.cartella.as_deref(), Some(dunce::canonicalize(base.join("vera")).unwrap().to_str().unwrap()));
		std::fs::remove_dir_all(&base).ok();
	}

	#[test]
	fn cio_che_non_si_apre_lo_dice_con_una_frase() {
		let base = tmp("problemi");
		std::fs::write(base.join("file.txt"), "x").unwrap();
		let manca = controlla(&"non-c-e".into(), &base);
		assert_eq!(manca.cartella, None);
		assert_eq!(manca.problema.as_deref(), Some(parola!("rust_da_fuori_non_esiste").as_str()));
		assert_eq!(manca.chiesto, base.join("non-c-e").to_string_lossy(), "si dice quale percorso, già intero");
		let file = controlla(&"file.txt".into(), &base);
		assert_eq!(file.problema.as_deref(), Some(parola!("rust_da_fuori_non_e_cartella").as_str()));
		std::fs::remove_dir_all(&base).ok();
	}

	#[test]
	fn senza_cartella_chiesta_non_arriva_niente() {
		assert_eq!(da_argomenti(os(&["reasonance", "--qualcosa"]), Path::new("/")), None);
	}
}
