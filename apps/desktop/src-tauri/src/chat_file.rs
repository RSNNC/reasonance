//! Il file della chat dentro il progetto (#345): `.reasonance/chat/<nome>.md`.
//!
//! Quando la chat passa a un'altra AI, la chat intera sta in questo file e l'AI nuova lo rilegge da sé per ciò che la scelta fatta da
//! Reasonance non le ha dato; la persona lo apre con «Apri la chat salvata». Il contenuto lo scrive il frontend (Markdown nella lingua
//! dell'app, `chat/fileChat.ts`); qui lo si scrive sul disco, e solo qui:
//!
//! - **dentro la cartella del progetto e basta**: il nome arriva dalla pagina e non è mai un percorso, solo minuscole, cifre e
//!   trattini; `.reasonance/` e `.reasonance/chat/` devono essere cartelle vere, mai collegamenti che portano altrove;
//! - **in modo atomico**: un file accanto, scritto per intero, e poi rinominato sopra quello di prima: chi lo legge nel frattempo (l'AI
//!   che lo rilegge, la persona che lo apre) vede il vecchio o il nuovo, mai una metà;
//! - **fuori da git**: se la cartella sta in un repository, `.reasonance/` va in `.git/info/exclude`, mai nel `.gitignore` della persona
//!   (`istruzioni::nascondi_a_git`, una volta sola). Senza git non si fa niente.
//!
//! Il punto di ripristino (`ripristino.rs`) non lo vede: è un file di Reasonance, non del progetto.
use crate::parola;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

/// La cartella di Reasonance dentro il progetto, e la voce che si nasconde a git.
pub const RADICE: &str = ".reasonance";
const SOTTOCARTELLA: &str = "chat";
const NASCONDI: &str = "**/.reasonance/";
/// Un nome di file accettato: minuscole, cifre e trattini, non più lungo di così.
const NOME_MAX: usize = 80;

/// Il nome è fatto solo di minuscole, cifre e trattini, e comincia con una lettera o una cifra: niente separatori, niente punti.
fn nome_valido(nome: &str) -> bool {
	!nome.is_empty()
		&& nome.len() <= NOME_MAX
		&& nome.chars().next().is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
		&& nome.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// Una cartella vera, creata se manca: un collegamento (anche verso un'altra cartella) non vale.
fn cartella_vera(percorso: &Path) -> Result<(), String> {
	match fs::symlink_metadata(percorso) {
		Ok(m) if m.is_dir() => Ok(()),
		Ok(_) => Err(parola!("rust_files_fuori_dalla_cartella")),
		Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
			fs::create_dir(percorso).map_err(|e| parola!("rust_files_percorso_non_accessibile", e = e))
		}
		Err(e) => Err(parola!("rust_files_percorso_non_accessibile", e = e)),
	}
}

/// Scrive il file della chat e dice dove sta, relativo al progetto (`.reasonance/chat/<nome>.md`).
pub fn scrivi(cartella: &str, nome: &str, contenuto: &str) -> Result<String, String> {
	if !nome_valido(nome) {
		return Err(parola!("rust_files_fuori_dalla_cartella"));
	}
	let progetto = Path::new(cartella)
		.canonicalize()
		.map_err(|e| parola!("rust_files_cartella_non_accessibile", e = e))?;
	if !progetto.is_dir() {
		return Err(parola!("rust_files_cartella_non_accessibile", e = "non è una cartella"));
	}
	let radice = progetto.join(RADICE);
	cartella_vera(&radice)?;
	let dir: PathBuf = radice.join(SOTTOCARTELLA);
	cartella_vera(&dir)?;
	// qualunque cosa sia successa nel frattempo, il file finisce dentro il progetto
	if !dir.canonicalize().is_ok_and(|d| d.starts_with(&progetto)) {
		return Err(parola!("rust_files_fuori_dalla_cartella"));
	}
	let relativo = format!("{RADICE}/{SOTTOCARTELLA}/{nome}.md");
	let finale = dir.join(format!("{nome}.md"));
	let provvisorio = dir.join(format!(".{nome}.md.{}.tmp", std::process::id()));
	let scritto = (|| -> std::io::Result<()> {
		let mut f = fs::File::create(&provvisorio)?;
		f.write_all(contenuto.as_bytes())?;
		f.sync_all()?;
		fs::rename(&provvisorio, &finale)
	})();
	if let Err(e) = scritto {
		let _ = fs::remove_file(&provvisorio);
		return Err(parola!("rust_files_percorso_non_accessibile", e = e));
	}
	crate::istruzioni::nascondi_a_git(&progetto, &[NASCONDI]);
	Ok(relativo)
}

/// Scrive (o riscrive) il file della chat del progetto `cartella`. Torna il percorso relativo al progetto.
#[tauri::command]
pub fn chat_file_scrivi(
	webview: tauri::Webview,
	cartella: String,
	nome: String,
	contenuto: String,
) -> Result<String, String> {
	crate::webview_guard::ensure_main(&webview)?;
	scrivi(&cartella, &nome, &contenuto)
}

#[cfg(test)]
mod tests {
	use super::*;

	struct Tmp(PathBuf);
	impl Tmp {
		fn nuova(nome: &str) -> Self {
			let d = std::env::temp_dir().join(format!("reasonance-chat-file-{nome}-{}", std::process::id()));
			let _ = fs::remove_dir_all(&d);
			fs::create_dir_all(&d).unwrap();
			Tmp(d)
		}
		fn s(&self) -> &str {
			self.0.to_str().unwrap()
		}
	}
	impl Drop for Tmp {
		fn drop(&mut self) {
			let _ = fs::remove_dir_all(&self.0);
		}
	}

	#[test]
	fn scrive_dentro_il_progetto_e_dice_dove() {
		let t = Tmp::nuova("dove");
		let rel = scrivi(t.s(), "pagina-ab12cd34", "# Pagina\n\nciao\n").unwrap();
		assert_eq!(rel, ".reasonance/chat/pagina-ab12cd34.md");
		assert_eq!(fs::read_to_string(t.0.join(&rel)).unwrap(), "# Pagina\n\nciao\n");
	}

	#[test]
	fn riscrive_per_intero_e_non_lascia_file_provvisori() {
		let t = Tmp::nuova("riscrive");
		scrivi(t.s(), "x1", "primo contenuto, più lungo del secondo").unwrap();
		scrivi(t.s(), "x1", "secondo").unwrap();
		assert_eq!(fs::read_to_string(t.0.join(".reasonance/chat/x1.md")).unwrap(), "secondo");
		let nomi: Vec<String> = fs::read_dir(t.0.join(".reasonance/chat"))
			.unwrap()
			.flatten()
			.map(|v| v.file_name().to_string_lossy().into_owned())
			.collect();
		assert_eq!(nomi, vec!["x1.md".to_string()], "nessun file provvisorio resta");
	}

	#[test]
	fn il_nome_non_e_mai_un_percorso() {
		let t = Tmp::nuova("nome");
		for cattivo in ["", "../fuori", "a/b", "a\\b", ".nascosto", "-no", "Maiuscola", "con.punto", "a b", "è", &"x".repeat(81)] {
			assert!(scrivi(t.s(), cattivo, "x").is_err(), "{cattivo:?} dovrebbe essere rifiutato");
		}
		assert!(!t.0.join(".reasonance").exists(), "un nome rifiutato non crea niente");
		assert!(scrivi(t.s(), &"x".repeat(80), "x").is_ok());
	}

	#[test]
	fn la_cartella_deve_esserci() {
		assert!(scrivi("/non/c/e/proprio", "x", "x").is_err());
		let t = Tmp::nuova("filetto");
		let file = t.0.join("un-file");
		fs::write(&file, "x").unwrap();
		assert!(scrivi(file.to_str().unwrap(), "x", "x").is_err());
	}

	#[cfg(unix)]
	#[test]
	fn un_collegamento_che_porta_fuori_dal_progetto_non_si_segue() {
		use std::os::unix::fs::symlink;
		let t = Tmp::nuova("fuori");
		let fuori = Tmp::nuova("fuori-altrove");
		// `.reasonance` è un collegamento a un'altra cartella
		symlink(&fuori.0, t.0.join(".reasonance")).unwrap();
		assert!(scrivi(t.s(), "x", "segreto").is_err());
		assert!(fs::read_dir(&fuori.0).unwrap().next().is_none(), "fuori dal progetto non si scrive");
		// e così `.reasonance/chat`
		let u = Tmp::nuova("fuori2");
		fs::create_dir(u.0.join(".reasonance")).unwrap();
		symlink(&fuori.0, u.0.join(".reasonance/chat")).unwrap();
		assert!(scrivi(u.s(), "x", "segreto").is_err());
		assert!(fs::read_dir(&fuori.0).unwrap().next().is_none());
	}

	#[cfg(unix)]
	#[test]
	fn un_file_che_e_un_collegamento_viene_sostituito_non_seguito() {
		use std::os::unix::fs::symlink;
		let t = Tmp::nuova("collegamento");
		let altrove = Tmp::nuova("collegamento-altrove");
		let bersaglio = altrove.0.join("del-proprietario.txt");
		fs::write(&bersaglio, "mio").unwrap();
		fs::create_dir_all(t.0.join(".reasonance/chat")).unwrap();
		symlink(&bersaglio, t.0.join(".reasonance/chat/x.md")).unwrap();
		scrivi(t.s(), "x", "nuovo").unwrap();
		assert_eq!(fs::read_to_string(&bersaglio).unwrap(), "mio", "il file puntato non si tocca");
		assert_eq!(fs::read_to_string(t.0.join(".reasonance/chat/x.md")).unwrap(), "nuovo");
	}

	#[test]
	fn in_un_repository_si_nasconde_a_git_una_volta_sola_senza_toccare_il_gitignore() {
		let t = Tmp::nuova("git");
		fs::create_dir_all(t.0.join(".git/info")).unwrap();
		fs::write(t.0.join(".gitignore"), "node_modules/\n").unwrap();
		scrivi(t.s(), "a", "1").unwrap();
		scrivi(t.s(), "a", "2").unwrap();
		scrivi(t.s(), "b", "3").unwrap();
		let exclude = fs::read_to_string(t.0.join(".git/info/exclude")).unwrap();
		assert_eq!(exclude.matches("**/.reasonance/\n").count(), 1, "una riga sola, anche scrivendo più volte");
		assert_eq!(fs::read_to_string(t.0.join(".gitignore")).unwrap(), "node_modules/\n");
	}

	#[test]
	fn senza_git_non_si_fa_altro() {
		let t = Tmp::nuova("senza-git");
		scrivi(t.s(), "a", "1").unwrap();
		assert!(!t.0.join(".git").exists());
		assert!(!t.0.join(".gitignore").exists());
	}
}
