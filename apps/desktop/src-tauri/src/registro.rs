//! Il registro (D23, D25, #384; design system `percorso-v1.5.2`, #registro).
//!
//! - **Su disco, gli ultimi 7 giorni** (D25): un file JSONL al giorno in `<app_data_dir>/registro/AAAA-MM-GG.jsonl`
//!   (o in `REASONANCE_REGISTRO_DIR`, per le prove sull'app vera). L'interfaccia manda le righe a gruppi
//!   (`registro_aggiungi`, mai una scrittura per riga) con il giorno di ciascuna nel fuso del computer, e il primo giorno da
//!   tenere (`dal`): i file più vecchi si cancellano all'avvio (`registro_carica`) e alla prima scrittura di ogni giorno
//!   nuovo (l'interfaccia scrive almeno una volta l'ora, anche senza righe). Le date le calcola l'interfaccia, che conosce
//!   il fuso: qui i nomi dei file si confrontano come testo («2026-11-24» < «2026-11-25»).
//! - **Chiavi e token**: le righe arrivano già pulite da `togliSegreti()` di `registro.svelte.ts`, la funzione di ogni
//!   riga. Prima di scrivere sul disco qui si ripassano le stesse forme (`togli_segreti`): se una riga arrivasse sporca da
//!   un errore di chi la scrive, sul disco non resta lo stesso.
//! - «Salva in un file…»: la finestra del sistema per scegliere dove, poi il testo del registro (già pulito) nel file.

use crate::parola;
use serde::{Deserialize, Serialize};
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

/// Un file di un giorno non cresce oltre (una CLI impazzita che riempie il disco): le righe in più non si scrivono.
const MAX_FILE: u64 = 8 * 1024 * 1024;
/// Il dettaglio di una riga non va oltre (l'uscita intera di un comando): si tronca, detto.
const MAX_DETTAGLIO: usize = 16 * 1024;
/// Ciò che si legge dove c'era una chiave o un token (come `TOLTO` in `registro.svelte.ts`).
const TOLTO: &str = "‹tolto›";

/// Una riga, come la tiene l'interfaccia (`VoceRegistro`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Voce {
	pub id: u64,
	pub quando: u64,
	pub area: String,
	pub livello: String,
	pub testo: String,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	pub dettaglio: Option<String>,
	/// Il giorno della riga nel fuso del computer («2026-12-01»): dice il file. Non si scrive dentro la riga.
	#[serde(default, skip_serializing)]
	pub giorno: String,
}

/// «AAAA-MM-GG», solo cifre: diventa il nome di un file, quindi niente altro.
fn giorno_valido(g: &str) -> bool {
	let b = g.as_bytes();
	b.len() == 10
		&& b[4] == b'-'
		&& b[7] == b'-'
		&& b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

/// Il giorno del file `AAAA-MM-GG.jsonl`, se è un file del registro.
fn giorno_del_file(p: &Path) -> Option<String> {
	let nome = p.file_name()?.to_str()?;
	let g = nome.strip_suffix(".jsonl")?;
	giorno_valido(g).then(|| g.to_string())
}

/// Le forme dei segreti di `registro.svelte.ts` (`FORME`), nello stesso ordine.
static FORME: LazyLock<Vec<(regex::Regex, &'static str)>> = LazyLock::new(|| {
	let r = |s: &str| regex::Regex::new(s).expect("forma del registro");
	vec![
		(r(r"(?i)\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}"), "$1 ‹tolto›"),
		// la forma con il nome davanti è più sotto (`annunciati`): ha bisogno di guardare il valore
		(
			r(r#"(?i)([?&#](?:code|token|access_token|refresh_token|id_token|key|api_key|client_secret|password)=)[^&\s#"']+"#),
			"${1}‹tolto›",
		),
		(r(r"\bsk-(?:ant-|proj-|or-)?[A-Za-z0-9_-]{12,}"), TOLTO),
		(r(r"\bAIza[0-9A-Za-z_-]{20,}"), TOLTO),
		(r(r"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})"), TOLTO),
		(r(r"\bxox[abpr]-[A-Za-z0-9-]{10,}"), TOLTO),
		(r(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}"), TOLTO),
		(r(r"\b4/0A[A-Za-z0-9_-]{10,}"), TOLTO),
	]
});
/// «api_key=xxx», «"access_token": "xxx"», «x-api-key: xxx»: il nome resta, il valore no (se non è già «Bearer …» o tolto).
static ANNUNCIATI: LazyLock<regex::Regex> = LazyLock::new(|| {
	regex::Regex::new(
		r#"(?i)\b(authorization|x-api-key|x-goog-api-key|api[-_ ]?key|apikey|access[-_]?token|refresh[-_]?token|id[-_]?token|client[-_]?secret|secret|password|passwd|token|session[-_]?key)(["']?\s*[:=]\s*["']?)([^\s"',;&)}\]]{4,})"#,
	)
	.expect("forma del registro")
});

/// Toglie chiavi e token (le forme di `togliSegreti()` in `registro.svelte.ts`).
pub fn togli_segreti(testo: &str) -> String {
	let mut t = testo.to_string();
	if let Some((prima, resto)) = FORME.split_first() {
		t = prima.0.replace_all(&t, prima.1).into_owned();
		t = ANNUNCIATI
			.replace_all(&t, |c: &regex::Captures| {
				let valore = &c[3];
				let gia = valore.starts_with('‹')
					|| valore.eq_ignore_ascii_case("bearer")
					|| valore.eq_ignore_ascii_case("basic");
				if gia { c[0].to_string() } else { format!("{}{}{TOLTO}", &c[1], &c[2]) }
			})
			.into_owned();
		for (forma, con) in resto {
			t = forma.replace_all(&t, *con).into_owned();
		}
	}
	t
}

/// La riga come va sul disco: senza segreti, con il dettaglio non oltre `MAX_DETTAGLIO`.
fn pulita(mut v: Voce) -> Voce {
	v.testo = togli_segreti(&v.testo);
	v.dettaglio = v.dettaglio.map(|d| {
		let d = togli_segreti(&d);
		if d.len() <= MAX_DETTAGLIO {
			return d;
		}
		let mut fine = MAX_DETTAGLIO;
		while !d.is_char_boundary(fine) {
			fine -= 1;
		}
		parola!("rust_registro_tagliato", testo = &d[..fine], byte = d.len())
	});
	v
}

/// Cancella i file dei giorni prima di `dal`. Ritorna quanti.
pub fn pota(base: &Path, dal: &str) -> usize {
	let Ok(voci) = std::fs::read_dir(base) else { return 0 };
	let mut tolti = 0;
	for e in voci.flatten() {
		let p = e.path();
		if giorno_del_file(&p).is_some_and(|g| g.as_str() < dal) && std::fs::remove_file(&p).is_ok() {
			tolti += 1;
		}
	}
	tolti
}

/// Aggiunge le righe ai file dei loro giorni, una scrittura per file.
pub fn aggiungi(base: &Path, voci: Vec<Voce>) -> Result<(), String> {
	if voci.is_empty() {
		return Ok(());
	}
	std::fs::create_dir_all(base).map_err(|e| format!("{}: {e}", base.display()))?;
	let mut per_giorno: std::collections::BTreeMap<String, Vec<u8>> = Default::default();
	for v in voci {
		if !giorno_valido(&v.giorno) {
			continue;
		}
		let giorno = v.giorno.clone();
		let mut riga = serde_json::to_vec(&pulita(v)).map_err(|e| e.to_string())?;
		riga.push(b'\n');
		per_giorno.entry(giorno).or_default().extend(riga);
	}
	for (giorno, byte) in per_giorno {
		let p = base.join(format!("{giorno}.jsonl"));
		if std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0) >= MAX_FILE {
			continue;
		}
		let mut f = std::fs::OpenOptions::new()
			.create(true)
			.append(true)
			.open(&p)
			.map_err(|e| format!("{}: {e}", p.display()))?;
		f.write_all(&byte).map_err(|e| format!("{}: {e}", p.display()))?;
	}
	Ok(())
}

/// Ciò che `registro_carica` restituisce: le righe dei giorni tenuti, le ultime `max`, in ordine di tempo.
#[derive(Debug, Serialize)]
pub struct Carico {
	pub voci: Vec<Voce>,
	/// Le righe che non si leggono (un file tagliato a metà da uno spegnimento): si saltano.
	pub illeggibili: usize,
}

/// Toglie i giorni prima di `dal`, poi legge gli altri.
pub fn carica(base: &Path, dal: &str, max: usize) -> Carico {
	pota(base, dal);
	let mut file: Vec<(String, PathBuf)> = std::fs::read_dir(base)
		.map(|d| d.flatten().filter_map(|e| Some((giorno_del_file(&e.path())?, e.path()))).collect())
		.unwrap_or_default();
	file.sort();
	let mut voci = Vec::new();
	let mut illeggibili = 0;
	for (_, p) in file {
		let Ok(f) = std::fs::File::open(&p) else { continue };
		for riga in std::io::BufReader::new(f).lines() {
			let Ok(riga) = riga else {
				illeggibili += 1;
				break;
			};
			if riga.trim().is_empty() {
				continue;
			}
			match serde_json::from_str::<Voce>(&riga) {
				Ok(v) => voci.push(v),
				Err(_) => illeggibili += 1,
			}
		}
	}
	voci.sort_by_key(|v| (v.quando, v.id));
	if voci.len() > max {
		voci.drain(..voci.len() - max);
	}
	Carico { voci, illeggibili }
}

/// La cartella del registro: `<app_data_dir>/registro`, oppure `REASONANCE_REGISTRO_DIR` (le prove sull'app vera).
fn radice(app: &tauri::AppHandle) -> Result<PathBuf, String> {
	if let Some(dir) = std::env::var_os("REASONANCE_REGISTRO_DIR").filter(|d| !d.is_empty()) {
		return Ok(PathBuf::from(dir));
	}
	use tauri::Manager;
	Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("registro"))
}

/// L'ultimo `dal` per cui si è potato: si pota di nuovo quando cambia (un giorno nuovo).
static POTATO: Mutex<String> = Mutex::new(String::new());

/// All'avvio: toglie i giorni oltre i 7, poi dà le righe dei giorni tenuti (le ultime `max`).
#[tauri::command]
pub async fn registro_carica(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	dal: String,
	max: usize,
) -> Result<Carico, String> {
	crate::webview_guard::ensure_main(&webview)?;
	if !giorno_valido(&dal) {
		return Err(format!("giorno non valido: {dal}"));
	}
	let base = radice(&app)?;
	if let Ok(mut p) = POTATO.lock() {
		p.clone_from(&dal);
	}
	tauri::async_runtime::spawn_blocking(move || carica(&base, &dal, max.min(20_000)))
		.await
		.map_err(|e| e.to_string())
}

/// Un gruppo di righe da aggiungere (anche vuoto: allora serve solo a potare quando comincia un giorno nuovo).
#[tauri::command]
pub async fn registro_aggiungi(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	voci: Vec<Voce>,
	dal: String,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	if !giorno_valido(&dal) {
		return Err(format!("giorno non valido: {dal}"));
	}
	let base = radice(&app)?;
	let da_potare = POTATO
		.lock()
		.map(|mut p| {
			let nuovo = *p != dal;
			if nuovo {
				p.clone_from(&dal);
			}
			nuovo
		})
		.unwrap_or(true);
	tauri::async_runtime::spawn_blocking(move || {
		if da_potare {
			pota(&base, &dal);
		}
		aggiungi(&base, voci)
	})
	.await
	.map_err(|e| e.to_string())?
}

/// Apre la finestra «Salva» con il nome proposto e scrive `testo` nel file scelto. `None` = annullato.
#[tauri::command]
pub async fn registro_salva(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	nome: String,
	testo: String,
) -> Result<Option<String>, String> {
	use tauri_plugin_dialog::DialogExt;
	crate::webview_guard::ensure_main(&webview)?;
	let nome = nome_sicuro(&nome);
	let (tx, rx) = tokio::sync::oneshot::channel();
	app.dialog()
		.file()
		.set_file_name(&nome)
		.add_filter("Testo", &["txt"])
		.save_file(move |scelta| {
			let _ = tx.send(scelta);
		});
	let Some(scelta) = rx.await.map_err(|e| e.to_string())? else {
		return Ok(None);
	};
	let percorso = scelta.into_path().map_err(|e| e.to_string())?;
	std::fs::write(&percorso, testo.as_bytes()).map_err(|e| format!("{}: {e}", percorso.display()))?;
	Ok(Some(percorso.to_string_lossy().into_owned()))
}

/// Il nome proposto senza pezzi di percorso (lo sceglie l'interfaccia, ma un nome non deve uscire dalla cartella).
fn nome_sicuro(nome: &str) -> String {
	let n: String = nome
		.chars()
		.map(|c| if matches!(c, '/' | '\\' | ':' | '\0') { '-' } else { c })
		.collect();
	let n = n.trim().trim_start_matches('.');
	if n.is_empty() { "reasonance-registro.txt".into() } else { n.to_string() }
}

#[cfg(test)]
mod tests {
	use super::*;
	use std::sync::atomic::{AtomicU64, Ordering};

	/// Una cartella temporanea che si cancella da sola.
	struct Tmp(PathBuf);
	impl Tmp {
		fn new(nome: &str) -> Self {
			static N: AtomicU64 = AtomicU64::new(0);
			let p = std::env::temp_dir().join(format!(
				"reasonance-registro-{nome}-{}-{}",
				std::process::id(),
				N.fetch_add(1, Ordering::Relaxed)
			));
			let _ = std::fs::remove_dir_all(&p);
			Tmp(p)
		}
	}
	impl Drop for Tmp {
		fn drop(&mut self) {
			let _ = std::fs::remove_dir_all(&self.0);
		}
	}

	fn voce(giorno: &str, quando: u64, testo: &str, dettaglio: Option<&str>) -> Voce {
		Voce {
			id: quando * 1000,
			quando,
			area: "Reasonance".into(),
			livello: "info".into(),
			testo: testo.into(),
			dettaglio: dettaglio.map(Into::into),
			giorno: giorno.into(),
		}
	}

	#[test]
	fn restano_gli_ultimi_7_giorni_e_i_piu_vecchi_si_cancellano() {
		let t = Tmp::new("sette");
		// dieci giorni di righe, dal 22/11 al 01/12, due per giorno
		let giorni: Vec<String> = (22..=30).map(|g| format!("2026-11-{g}")).chain(["2026-12-01".to_string()]).collect();
		let mut voci = Vec::new();
		for (i, g) in giorni.iter().enumerate() {
			voci.push(voce(g, 1000 + i as u64 * 10, &format!("riga {g} a"), None));
			voci.push(voce(g, 1001 + i as u64 * 10, &format!("riga {g} b"), Some("dettaglio")));
		}
		aggiungi(&t.0, voci).unwrap();
		assert_eq!(std::fs::read_dir(&t.0).unwrap().count(), 10);
		// un file che non è del registro non si tocca
		std::fs::write(t.0.join("note.txt"), "x").unwrap();
		// oggi è il 01/12: si tiene dal 25/11 (7 giorni con oggi)
		let c = carica(&t.0, "2026-11-25", 1000);
		assert_eq!(c.illeggibili, 0);
		assert_eq!(c.voci.len(), 14);
		assert_eq!(c.voci.first().unwrap().testo, "riga 2026-11-25 a");
		assert_eq!(c.voci.last().unwrap().testo, "riga 2026-12-01 b");
		assert_eq!(c.voci.last().unwrap().dettaglio.as_deref(), Some("dettaglio"));
		assert!(c.voci.windows(2).all(|w| w[0].quando <= w[1].quando));
		let mut restano: Vec<String> =
			std::fs::read_dir(&t.0).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
		restano.sort();
		assert_eq!(restano.len(), 8);
		assert_eq!(restano.first().unwrap(), "2026-11-25.jsonl");
		assert!(restano.contains(&"note.txt".to_string()));
		// il giorno dopo, alla prima scrittura, se ne va un altro giorno
		assert_eq!(pota(&t.0, "2026-11-26"), 1);
		assert!(!t.0.join("2026-11-25.jsonl").exists());
		// al massimo `max` righe, le ultime
		let c = carica(&t.0, "2026-11-26", 3);
		assert_eq!(c.voci.iter().map(|v| v.testo.as_str()).collect::<Vec<_>>(), [
			"riga 2026-11-30 b",
			"riga 2026-12-01 a",
			"riga 2026-12-01 b"
		]);
	}

	#[test]
	fn le_righe_rotte_si_saltano_e_i_giorni_falsi_non_diventano_file() {
		let t = Tmp::new("rotte");
		aggiungi(&t.0, vec![voce("2026-12-01", 5, "buona", None), voce("../../etc", 6, "cattiva", None)]).unwrap();
		let p = t.0.join("2026-12-01.jsonl");
		// uno spegnimento a metà riga
		std::fs::OpenOptions::new().append(true).open(&p).unwrap().write_all(b"{\"id\":7,\"quan").unwrap();
		let c = carica(&t.0, "2026-11-25", 100);
		assert_eq!(c.voci.len(), 1);
		assert_eq!(c.voci[0].testo, "buona");
		assert_eq!(c.illeggibili, 1);
		assert_eq!(std::fs::read_dir(&t.0).unwrap().count(), 1);
		assert!(!giorno_valido("2026-1a-01") && giorno_valido("2026-12-01"));
	}

	#[test]
	fn chiavi_e_token_non_arrivano_nel_file() {
		let t = Tmp::new("segreti");
		// le stesse forme della prova dell'interfaccia (`tests/registro.test.ts`)
		let segreti = [
			"sk-ant-api03-AbCdEf0123456789_xyzXYZ-0987654321",
			"sk-proj-Q1w2E3r4T5y6U7i8O9p0",
			"AIzaSyD-1234567890abcdefghijklmnopqrstu",
			"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
			"ghp_abcdefghijklmnopqrstuvwxyz0123456789",
			"abc.def-ghi_jklmnopqrstuvwxyz",
			"4/0AeanS0bXk2QzzYYxxWWvv",
			"xoxb-1234567890-abcdefghij",
			"segretissima-password-99",
		];
		let dettaglio = [
			format!("401 Unauthorized {{\"error\":{{\"message\":\"Incorrect API key provided: {}\"}}}}", segreti[1]),
			format!("x-api-key: {}", segreti[0]),
			format!("Authorization: Bearer {}", segreti[5]),
			format!("POST https://generativelanguage.googleapis.com/v1beta/models?key={}", segreti[2]),
			format!("api_key={}&mode=x", segreti[0]),
			format!("\"access_token\": \"{}\"", segreti[3]),
			format!("GITHUB_TOKEN={}", segreti[4]),
			format!("callback http://localhost:54545/cb?code={}&state=xyz", segreti[6]),
			format!("slack {}", segreti[7]),
			format!("password: {}", segreti[8]),
		]
		.join("\n");
		// una riga arrivata sporca (chi l'ha scritta ha dimenticato `togliSegreti`): sul disco esce pulita lo stesso
		aggiungi(&t.0, vec![voce("2026-12-01", 9, &format!("La chiave {} non va.", segreti[1]), Some(&dettaglio))]).unwrap();
		let file = std::fs::read_to_string(t.0.join("2026-12-01.jsonl")).unwrap();
		for s in segreti {
			assert!(!file.contains(s), "{s} è nel file:\n{file}");
		}
		assert!(file.contains("x-api-key: ‹tolto›"), "{file}");
		assert!(file.contains("Authorization: Bearer ‹tolto›"), "{file}");
		assert!(file.contains("&state=xyz"), "{file}");
		// una riga già pulita non cambia, e niente di innocuo viene tolto
		let innocua = "claude auth login · PID 52310 · ~/Reasonance/Ciclofficina Rossi";
		assert_eq!(togli_segreti(innocua), innocua);
		assert_eq!(togli_segreti("Authorization: Bearer ‹tolto›"), "Authorization: Bearer ‹tolto›");
		assert_eq!(togli_segreti("api_key=‹tolto›"), "api_key=‹tolto›");
	}

	#[test]
	fn un_dettaglio_enorme_si_tronca_detto() {
		let t = Tmp::new("lungo");
		let lungo = "è".repeat(MAX_DETTAGLIO);
		aggiungi(&t.0, vec![voce("2026-12-01", 1, "lunga", Some(&lungo))]).unwrap();
		let c = carica(&t.0, "2026-11-25", 10);
		let d = c.voci[0].dettaglio.as_deref().unwrap();
		assert!(d.len() < MAX_DETTAGLIO + 100);
		assert!(d.ends_with("byte)"), "{}", &d[d.len() - 60..]);
	}

	#[test]
	fn il_nome_proposto_non_esce_dalla_cartella() {
		assert_eq!(nome_sicuro("reasonance-registro-2026-11-30.txt"), "reasonance-registro-2026-11-30.txt");
		assert_eq!(nome_sicuro("../../etc/passwd"), "-..-etc-passwd");
		assert_eq!(nome_sicuro("  "), "reasonance-registro.txt");
	}
}
