//! Le frasi del lato Rust che la persona legge o sente (#383, l'interfaccia in inglese).
//!
//! Stanno in `parole/it.json` (la lingua di base, una voce per frase: `rust_<file>_<senso>` → testo, con i pezzi
//! variabili come `{nome}`) e in `parole/en.json` (lo stesso schema, che si riempie con la traduzione). Le due liste
//! entrano nel binario con `include_str!`: niente file da trovare a runtime.
//!
//! La lingua la dice il frontend: all'avvio chiama `parole_imposta_lingua` con `getLocale()` (`+layout.svelte`). Dove la
//! lingua scelta non ha la voce, si usa l'italiano (come fa Paraglide per i messaggi dell'interfaccia): l'app resta
//! funzionante mentre le traduzioni mancano. Una voce che non c'è nemmeno in italiano dà la chiave stessa, e la prova
//! `ogni_chiave_usata_esiste` lo impedisce prima che arrivi alla persona.
//!
//! Dentro i messaggi NON stanno: i testi per i modelli (`istruzioni.rs`, `agent_tools.rs`, `pilot_bridge.rs`, in inglese),
//! i testi solo per i log e per chi sviluppa (`eprintln!`, `[diagnosi]`, i messaggi dei `panic`/`expect`), i nomi propri,
//! i comandi.

use std::collections::HashMap;
use std::sync::{OnceLock, RwLock};

const IT: &str = include_str!("../parole/it.json");
const EN: &str = include_str!("../parole/en.json");

/// La lingua di base: ciò che si usa quando la lingua scelta non ha la voce.
pub const LINGUA_DI_BASE: &str = "it";

static LINGUA: RwLock<String> = RwLock::new(String::new());

fn leggi(json: &str, nome: &str) -> HashMap<String, String> {
	serde_json::from_str(json).unwrap_or_else(|e| panic!("parole/{nome}.json non si legge: {e}"))
}

fn in_italiano() -> &'static HashMap<String, String> {
	static MAPPA: OnceLock<HashMap<String, String>> = OnceLock::new();
	MAPPA.get_or_init(|| leggi(IT, "it"))
}

fn in_inglese() -> &'static HashMap<String, String> {
	static MAPPA: OnceLock<HashMap<String, String>> = OnceLock::new();
	MAPPA.get_or_init(|| leggi(EN, "en"))
}

/// Le voci di una lingua (`None`: non è una lingua che conosciamo).
fn voci(lingua: &str) -> Option<&'static HashMap<String, String>> {
	match lingua {
		"it" => Some(in_italiano()),
		"en" => Some(in_inglese()),
		_ => None,
	}
}

/// La lingua corrente (`it` finché il frontend non dice un'altra).
pub fn lingua() -> String {
	let l = LINGUA.read().map(|l| l.clone()).unwrap_or_default();
	if l.is_empty() { LINGUA_DI_BASE.to_string() } else { l }
}

/// Dice al lato Rust la lingua dell'interfaccia. Una lingua che non conosciamo vale come l'italiano (le voci mancanti
/// cadono comunque lì); il codice con la regione («en-US») conta per la sua lingua.
pub fn imposta(lingua: &str) {
	if let Ok(mut l) = LINGUA.write() {
		*l = base_della(lingua);
	}
}

/// La lingua senza la regione, in minuscolo: «en-US» → «en».
fn base_della(lingua: &str) -> String {
	lingua.split(['-', '_']).next().unwrap_or("").to_lowercase()
}

/// La frase di una chiave nella lingua corrente, con ripiego sull'italiano; la chiave stessa se non c'è da nessuna parte.
pub fn testo(chiave: &str) -> String {
	testo_in(&lingua(), chiave)
}

/// Come `testo`, in una lingua data (per le prove).
pub fn testo_in(lingua: &str, chiave: &str) -> String {
	voci(lingua)
		.and_then(|v| v.get(chiave))
		.or_else(|| in_italiano().get(chiave))
		.cloned()
		.unwrap_or_else(|| chiave.to_string())
}

/// La frase con i pezzi variabili: ogni `{nome}` diventa il suo valore. Un segnaposto che non ha valore resta com'è
/// (si nota), un valore senza segnaposto non fa niente (una traduzione può non usarlo).
pub fn testo_con(chiave: &str, valori: &[(&str, &str)]) -> String {
	testo_con_in(&lingua(), chiave, valori)
}

/// Come `testo_con`, in una lingua data (per le prove).
pub fn testo_con_in(lingua: &str, chiave: &str, valori: &[(&str, &str)]) -> String {
	let frase = testo_in(lingua, chiave);
	// una passata sola: ciò che si inserisce non si rilegge (un valore può contenere «{altro}» senza che diventi un segnaposto)
	let mut fuori = String::with_capacity(frase.len() + 16);
	let mut resto = frase.as_str();
	while let Some(inizio) = resto.find('{') {
		fuori.push_str(&resto[..inizio]);
		let dopo = &resto[inizio + 1..];
		match dopo.find('}') {
			Some(fine) => {
				let nome = &dopo[..fine];
				match valori.iter().find(|(n, _)| *n == nome) {
					Some((_, valore)) => fuori.push_str(valore),
					None => {
						fuori.push('{');
						fuori.push_str(nome);
						fuori.push('}');
					}
				}
				resto = &dopo[fine + 1..];
			}
			None => {
				fuori.push('{');
				resto = dopo;
			}
		}
	}
	fuori.push_str(resto);
	fuori
}

/// `parola!("rust_x")` o `parola!("rust_x", nome = valore, altro = valore)`: la frase nella lingua corrente. I valori
/// possono essere qualunque cosa che si scrive (`Display`). La chiave è sempre un letterale: la prova
/// `ogni_chiave_usata_esiste` le legge dal sorgente.
#[macro_export]
macro_rules! parola {
	($chiave:literal) => {
		$crate::parole::testo($chiave)
	};
	($chiave:literal, $($nome:ident = $valore:expr),+ $(,)?) => {
		$crate::parole::testo_con($chiave, &[$((stringify!($nome), $valore.to_string().as_str())),+])
	};
}

/// La lingua dell'interfaccia, detta dal frontend all'avvio (`getLocale()`): da qui in poi gli errori, i titoli delle
/// finestre e i testi letti escono in quella lingua.
#[tauri::command]
pub fn parole_imposta_lingua(webview: tauri::Webview, lingua: String) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	imposta(&lingua);
	Ok(())
}

#[cfg(test)]
mod tests {
	use super::*;
	use std::collections::BTreeSet;
	use std::path::{Path, PathBuf};

	fn sorgenti(dir: &Path, fuori: &mut Vec<PathBuf>) {
		for voce in std::fs::read_dir(dir).expect("la cartella dei sorgenti") {
			let p = voce.expect("una voce").path();
			if p.is_dir() {
				sorgenti(&p, fuori);
			} else if p.extension().is_some_and(|e| e == "rs") {
				fuori.push(p);
			}
		}
	}

	/// Le chiavi usate nel codice: `parola!("…")` (o `parole::testo("…")`) dei sorgenti, senza i commenti e senza questo file (che le cita per
	/// spiegare).
	fn chiavi_usate() -> BTreeSet<String> {
		let radice = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
		let mut file = Vec::new();
		sorgenti(&radice, &mut file);
		let re = regex::Regex::new(r#"(?:parola!|parole::testo(?:_con)?)\(\s*"([a-z0-9_]+)""#).unwrap();
		let mut chiavi = BTreeSet::new();
		for f in file.iter().filter(|f| !f.ends_with("parole.rs")) {
			let src = std::fs::read_to_string(f).expect("un sorgente");
			// senza le righe di commento, e sul testo intero: una chiamata può andare a capo dopo `parola!(`
			let codice: String =
				src.lines().filter(|r| !r.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
			for c in re.captures_iter(&codice) {
				chiavi.insert(c[1].to_string());
			}
		}
		chiavi
	}

	#[test]
	fn ogni_chiave_usata_esiste() {
		let usate = chiavi_usate();
		assert!(usate.len() > 20, "le chiavi usate non si leggono più dal sorgente: {usate:?}");
		let mancanti: Vec<_> = usate.iter().filter(|c| !in_italiano().contains_key(*c)).collect();
		assert!(mancanti.is_empty(), "chiavi usate nel codice e assenti da parole/it.json: {mancanti:?}");
	}

	#[test]
	fn ogni_voce_italiana_e_usata() {
		let usate = chiavi_usate();
		let orfane: Vec<_> = in_italiano().keys().filter(|c| !usate.contains(*c)).collect();
		assert!(orfane.is_empty(), "voci di parole/it.json che nessun codice usa: {orfane:?}");
	}

	#[test]
	fn l_inglese_non_ha_chiavi_che_l_italiano_non_ha() {
		let in_piu: Vec<_> = in_inglese().keys().filter(|c| !in_italiano().contains_key(*c)).collect();
		assert!(in_piu.is_empty(), "chiavi di parole/en.json assenti da parole/it.json: {in_piu:?}");
	}

	#[test]
	fn le_chiavi_hanno_il_prefisso_rust() {
		let senza: Vec<_> = in_italiano().keys().filter(|c| !c.starts_with("rust_")).collect();
		assert!(senza.is_empty(), "chiavi senza il prefisso rust_: {senza:?}");
	}

	#[test]
	fn l_inglese_ha_gli_stessi_segnaposto_dell_italiano() {
		let re = regex::Regex::new(r"\{([a-z_0-9]+)\}").unwrap();
		let nomi = |t: &str| -> BTreeSet<String> { re.captures_iter(t).map(|c| c[1].to_string()).collect() };
		let diverse: Vec<_> = in_inglese()
			.iter()
			.filter(|(c, t)| in_italiano().get(*c).is_some_and(|it| nomi(it) != nomi(t)))
			.map(|(c, _)| c)
			.collect();
		assert!(diverse.is_empty(), "traduzioni con segnaposto diversi dall'italiano: {diverse:?}");
	}

	#[test]
	fn il_valore_inserito_non_si_rilegge_come_segnaposto() {
		// un valore che contiene «{b}» resta com'è: il segnaposto «{b}» vero prende il suo
		let re = regex::Regex::new(r"\{([a-z_0-9]+)\}.*\{([a-z_0-9]+)\}").unwrap();
		if let Some((chiave, a, b)) = in_italiano().iter().find_map(|(c, t)| {
			re.captures(t).filter(|k| k[1] != k[2]).map(|k| (c, k[1].to_string(), k[2].to_string()))
		}) {
			let fatta = testo_con_in("it", chiave, &[(a.as_str(), &format!("{{{b}}}")), (b.as_str(), "ZZ")]);
			assert!(fatta.contains(&format!("{{{b}}}")), "il valore del primo segnaposto è stato riletto: {fatta}");
			assert!(fatta.contains("ZZ"));
		}
	}

	#[test]
	fn senza_la_voce_nella_lingua_si_ripiega_sull_italiano() {
		// la prima voce italiana, in inglese (dove manca) e in una lingua che non conosciamo
		let (chiave, frase) = in_italiano().iter().next().expect("almeno una voce");
		assert_eq!(testo_in("it", chiave), *frase);
		if !in_inglese().contains_key(chiave) {
			assert_eq!(testo_in("en", chiave), *frase);
		}
		assert_eq!(testo_in("zz", chiave), *frase);
		assert_eq!(testo_in("it", "rust_questa_non_esiste"), "rust_questa_non_esiste");
	}

	#[test]
	fn i_segnaposto_si_sostituiscono_e_la_regione_si_toglie() {
		// una voce che ha un segnaposto, provata nella lingua di base (senza toccare la lingua corrente: le prove girano insieme)
		let re = regex::Regex::new(r"\{([a-z_0-9]+)\}").unwrap();
		let (chiave, frase, nome) = in_italiano()
			.iter()
			.find_map(|(c, t)| re.captures(t).map(|k| (c, t, k[1].to_string())))
			.expect("una voce con un segnaposto");
		let fatta = testo_con_in("it", chiave, &[(nome.as_str(), "ZZ")]);
		assert_eq!(fatta, frase.replace(&format!("{{{nome}}}"), "ZZ"));
		assert!(fatta.contains("ZZ"));
		assert_eq!(base_della("en-US"), "en");
		assert_eq!(base_della("it_IT"), "it");
		assert_eq!(base_della("IT"), "it");
	}
}
