//! Cartelle di progetto per le chat (decisione 2026-07-03, vale CLI + API-diretta).
//!
//! Alla prima interazione di una chat nuova si crea una cartella di progetto sotto una
//! RADICE (default: la cartella-dati dell'app; override dell'utente nelle Impostazioni).
//! La cartella è la `current_dir` della CLI e la base CONFINATA dei tool dell'agentico
//! API. Rinominabile dopo (dentro la stessa radice: niente traversal fuori).
//!
//! Logica pura e testabile (radice come parametro, niente Tauri) + comandi Tauri sottili.

use crate::parola;
use std::path::{Path, PathBuf};

/// Sanifica un nome cartella da un testo libero (titolo chat / rinomina utente):
/// tiene lettere/cifre/spazi/`-`/`_`, comprime gli spazi in `-`, taglia a 48 char.
/// Vuoto o tutto-simboli → `progetto`.
pub fn sanitize_folder_name(raw: &str) -> String {
	let mut out = String::new();
	let mut last_sep = false;
	for ch in raw.trim().chars() {
		if ch.is_alphanumeric() || ch == '_' || ch == '-' {
			// Conserva lettere/cifre e i separatori "buoni" (_ e -) così come sono.
			out.push(ch);
			last_sep = ch == '_' || ch == '-';
		} else if ch.is_whitespace() && !out.is_empty() && !last_sep {
			// Spazio interno → un solo trattino (niente run di separatori).
			out.push('-');
			last_sep = true;
		}
		if out.chars().count() >= 48 {
			break;
		}
	}
	let cleaned = out.trim_matches(['-', '_']).to_string();
	if cleaned.is_empty() {
		"progetto".into()
	} else {
		cleaned
	}
}

/// Crea una cartella di progetto univoca sotto `root` a partire da `desired`.
/// Se il nome è occupato aggiunge `-2`, `-3`, … Ritorna il path assoluto creato.
pub fn create_project_dir(root: &Path, desired: &str) -> Result<PathBuf, String> {
	std::fs::create_dir_all(root).map_err(|e| parola!("rust_project_radice_non_creabile", e = e))?;
	let base = sanitize_folder_name(desired);
	for n in 1..=9999 {
		let name = if n == 1 { base.clone() } else { format!("{base}-{n}") };
		let candidate = root.join(&name);
		match std::fs::create_dir(&candidate) {
			Ok(()) => return Ok(candidate),
			Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
			Err(e) => return Err(parola!("rust_project_cartella_non_creabile", e = e)),
		}
	}
	Err(parola!("rust_project_troppe_cartelle"))
}

/// Rinomina una cartella di progetto DENTRO la stessa radice (confinata: il nuovo nome
/// non può contenere separatori o `..`). Ritorna il nuovo path; se il nome collide,
/// aggiunge un suffisso numerico.
pub fn rename_project_dir(current: &Path, new_name: &str) -> Result<PathBuf, String> {
	let root = current
		.parent()
		.ok_or_else(|| parola!("rust_project_senza_radice"))?
		.to_path_buf();
	let base = sanitize_folder_name(new_name);
	// Già col nome giusto? No-op (evita un errore AlreadyExists su se stessa).
	if current.file_name().and_then(|n| n.to_str()) == Some(base.as_str()) {
		return Ok(current.to_path_buf());
	}
	for n in 1..=9999 {
		let name = if n == 1 { base.clone() } else { format!("{base}-{n}") };
		let target = root.join(&name);
		if target.exists() {
			continue;
		}
		std::fs::rename(current, &target).map_err(|e| parola!("rust_project_rinomina_fallita", e = e))?;
		return Ok(target);
	}
	Err(parola!("rust_project_troppe_cartelle"))
}

/// Elimina una cartella di progetto (e tutto il suo contenuto), CONFINATA alla radice
/// dei progetti: rifiuta qualunque path fuori dalla radice o la radice stessa, così un
/// `remove_dir_all` non può mai colpire una cartella arbitraria del sistema.
pub fn delete_project_dir(root: &Path, target: &Path) -> Result<(), String> {
	let root = root
		.canonicalize()
		.map_err(|e| parola!("rust_project_radice_non_accessibile", e = e))?;
	let target = target
		.canonicalize()
		.map_err(|e| parola!("rust_project_cartella_non_accessibile", e = e))?;
	if target == root {
		return Err(parola!("rust_project_non_elimino_radice"));
	}
	if !target.starts_with(&root) {
		return Err(parola!("rust_project_fuori_dalla_radice"));
	}
	std::fs::remove_dir_all(&target).map_err(|e| parola!("rust_project_eliminazione_fallita", e = e))?;
	Ok(())
}

// ── Comandi Tauri (guardia webview; la radice la risolve il comando, la logica è pura) ──

/// Chiave della preferenza (nel keychain? no: non è segreta) — la radice scelta
/// dall'utente vive in un file di config dell'app. Semplice: un file `projects-root`
/// nella cartella-config. `None` → default = app_data_dir/projects.
fn root_config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
	use tauri::Manager;
	let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
	Ok(dir.join("projects-root"))
}

/// Radice effettiva delle cartelle di progetto: override utente se impostato,
/// altrimenti `app_data_dir/projects`.
fn resolve_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
	if let Ok(p) = root_config_path(app)
		&& let Ok(saved) = std::fs::read_to_string(&p)
	{
		let trimmed = saved.trim();
		if !trimmed.is_empty() {
			return Ok(PathBuf::from(trimmed));
		}
	}
	use tauri::Manager;
	let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
	Ok(data.join("projects"))
}

/// Crea la cartella di progetto per una chat (dal suo titolo/primo messaggio).
#[tauri::command]
pub fn project_create(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	desired_name: String,
) -> Result<String, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let root = resolve_root(&app)?;
	let path = create_project_dir(&root, &desired_name)?;
	Ok(path.to_string_lossy().into_owned())
}

/// Rinomina la cartella di progetto di una chat.
#[tauri::command]
pub fn project_rename(
	webview: tauri::Webview,
	current_path: String,
	new_name: String,
) -> Result<String, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let path = rename_project_dir(Path::new(&current_path), &new_name)?;
	Ok(path.to_string_lossy().into_owned())
}

/// Elimina la cartella di progetto di una chat (quando l'utente sceglie di rimuovere
/// anche i file su disco). Confinata alla radice dei progetti.
#[tauri::command]
pub fn project_delete(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	path: String,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	let root = resolve_root(&app)?;
	delete_project_dir(&root, Path::new(&path))
}

/// Legge la radice configurata (per le Impostazioni). Stringa vuota = default.
#[tauri::command]
pub fn project_root_get(webview: tauri::Webview, app: tauri::AppHandle) -> Result<String, String> {
	crate::webview_guard::ensure_main(&webview)?;
	Ok(resolve_root(&app)?.to_string_lossy().into_owned())
}

/// Imposta la radice delle cartelle di progetto (vuota = torna al default).
#[tauri::command]
pub fn project_root_set(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	root: String,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	let cfg = root_config_path(&app)?;
	if let Some(parent) = cfg.parent() {
		std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
	}
	let trimmed = root.trim();
	if trimmed.is_empty() {
		let _ = std::fs::remove_file(&cfg); // torna al default
		return Ok(());
	}
	// La radice scelta deve essere creabile (fail-fast con messaggio chiaro).
	std::fs::create_dir_all(trimmed).map_err(|e| parola!("rust_project_non_utilizzabile", e = e))?;
	std::fs::write(&cfg, trimmed).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
	use super::*;

	fn tmp_root() -> PathBuf {
		let p = std::env::temp_dir().join(format!(
			"reasonance-proj-test-{}-{}",
			std::process::id(),
			// contatore monotono per unicità tra chiamate nello stesso processo
			COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
		));
		p
	}
	static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

	#[test]
	fn sanitize_regole() {
		assert_eq!(sanitize_folder_name("Il mio Sito!"), "Il-mio-Sito");
		assert_eq!(sanitize_folder_name("  spazi   multipli  "), "spazi-multipli");
		assert_eq!(sanitize_folder_name("///"), "progetto");
		assert_eq!(sanitize_folder_name(""), "progetto");
		assert_eq!(sanitize_folder_name("già-ok_2"), "già-ok_2");
		// niente separatori di path né traversal nel nome sanificato
		let s = sanitize_folder_name("../../etc/passwd");
		assert!(!s.contains('/') && !s.contains(".."), "sanificato: {s}");
	}

	#[test]
	fn crea_e_gestisce_le_collisioni() {
		let root = tmp_root();
		let a = create_project_dir(&root, "Sito").unwrap();
		assert!(a.is_dir());
		assert_eq!(a.file_name().unwrap(), "Sito");
		let b = create_project_dir(&root, "Sito").unwrap();
		assert_eq!(b.file_name().unwrap(), "Sito-2", "collisione → suffisso");
		let c = create_project_dir(&root, "Sito").unwrap();
		assert_eq!(c.file_name().unwrap(), "Sito-3");
		std::fs::remove_dir_all(&root).ok();
	}

	#[test]
	fn rinomina_confinata_e_no_op() {
		let root = tmp_root();
		let p = create_project_dir(&root, "Vecchio").unwrap();
		std::fs::write(p.join("f.txt"), "x").unwrap();
		let renamed = rename_project_dir(&p, "Nuovo Nome").unwrap();
		assert_eq!(renamed.file_name().unwrap(), "Nuovo-Nome");
		assert!(renamed.join("f.txt").is_file(), "il contenuto segue la rinomina");
		assert!(!p.exists(), "il vecchio path non esiste più");
		// tentativo di traversal nel nome → sanificato, resta sotto la radice
		let sneaky = rename_project_dir(&renamed, "../fuori").unwrap();
		assert_eq!(sneaky.parent().unwrap(), root, "resta sotto la radice");
		assert_eq!(sneaky.file_name().unwrap(), "fuori");
		// rinomina allo stesso nome = no-op senza errore
		let same = rename_project_dir(&sneaky, "fuori").unwrap();
		assert_eq!(same, sneaky);
		std::fs::remove_dir_all(&root).ok();
	}

	#[test]
	fn elimina_confinata_alla_radice() {
		let root = tmp_root();
		let p = create_project_dir(&root, "DaEliminare").unwrap();
		std::fs::write(p.join("f.txt"), "x").unwrap();
		assert!(p.is_dir());
		// Eliminazione normale: cartella e contenuto spariscono.
		delete_project_dir(&root, &p).unwrap();
		assert!(!p.exists(), "cartella e contenuto rimossi");

		// Una cartella FUORI dalla radice non si tocca.
		let outside = std::env::temp_dir().join(format!(
			"reasonance-outside-{}-{}",
			std::process::id(),
			COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
		));
		std::fs::create_dir_all(&outside).unwrap();
		let err = delete_project_dir(&root, &outside).unwrap_err();
		assert!(err.contains("fuori dalla radice"), "confinamento: {err}");
		assert!(outside.exists(), "niente eliminazioni fuori radice");

		// La radice stessa è protetta.
		assert!(delete_project_dir(&root, &root).unwrap_err().contains("non posso eliminare la cartella dei progetti"));

		std::fs::remove_dir_all(&outside).ok();
		std::fs::remove_dir_all(&root).ok();
	}

	#[test]
	fn rinomina_collisione_aggiunge_suffisso() {
		let root = tmp_root();
		let a = create_project_dir(&root, "A").unwrap();
		let _b = create_project_dir(&root, "B").unwrap();
		let renamed = rename_project_dir(&a, "B").unwrap();
		assert_eq!(renamed.file_name().unwrap(), "B-2", "non sovrascrive B");
		std::fs::remove_dir_all(&root).ok();
	}
}

/// La scelta di una cartella con il dialogo del sistema (la colonna dei progetti, la frase «Lavoriamo in …», la scheda
/// Codice, l'anteprima di una cartella, Impostazioni → Progetti). Era in `publish.rs` ed è sparito con lui (d3bbed8,
/// 18/07/2026): la UI lo chiamava ancora in quattro punti e nell'app vera non succedeva niente
/// (docs/design-system/funzioni-esistenti.md, «già rotto»). `None` = annullato.
#[tauri::command]
pub async fn pick_project_folder(
	webview: tauri::Webview,
	app: tauri::AppHandle,
) -> Result<Option<String>, String> {
	use tauri_plugin_dialog::DialogExt;
	crate::webview_guard::ensure_main(&webview)?;
	let (tx, rx) = tokio::sync::oneshot::channel();
	app.dialog().file().pick_folder(move |scelta| {
		let _ = tx.send(scelta);
	});
	let scelta = rx.await.map_err(|e| e.to_string())?;
	Ok(scelta
		.and_then(|fp| fp.into_path().ok())
		.map(|pb| pb.to_string_lossy().into_owned()))
}
