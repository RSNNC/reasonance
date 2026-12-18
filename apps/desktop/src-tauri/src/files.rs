//! Comandi READ-ONLY per la scheda "Code" del pannello di lavoro: elenco e lettura dei file
//! di una cartella scelta dall'utente. Nessuna scrittura; ogni path è blindato alla base
//! (canonicalize → niente `..` né symlink che scappano fuori).

use crate::parola;
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Serialize)]
pub struct FsEntry {
	pub name: String,
	pub is_dir: bool,
}

/// Il viewer è un'anteprima, non un editor: cap per non caricare file enormi nel webview. Era 256 KiB (#199): un file di
/// codice più lungo — un `package-lock.json`, un dato, un bundle — non si apriva affatto, e il Codice non si apre mai col
/// programma del computer. Ora si apre fino a 8 MiB; il lettore lo disegna a blocchi di righe e non lo colora oltre i
/// 256 KiB (`Cartella.svelte`, `code/highlight.ts`), così non si ferma. Lo stesso numero sta in `comEra.svelte.ts`
/// (`TESTO_MAX`).
const MAX_FILE_BYTES: u64 = 8 * 1024 * 1024; // 8 MiB

/// Risolve `base/rel` e verifica che resti DENTRO la base.
pub(crate) fn resolve_guarded(base: &str, rel: &str) -> Result<PathBuf, String> {
	let base = Path::new(base)
		.canonicalize()
		.map_err(|e| parola!("rust_files_cartella_non_accessibile", e = e))?;
	let joined = if rel.is_empty() { base.clone() } else { base.join(rel) };
	let target = joined
		.canonicalize()
		.map_err(|e| parola!("rust_files_percorso_non_accessibile", e = e))?;
	if !target.starts_with(&base) {
		return Err(parola!("rust_files_fuori_dalla_cartella"));
	}
	Ok(target)
}

/// Elenca una directory (cartelle prima, poi file, alfabetico case-insensitive).
/// Comando: guardia webview + delega alla logica pura ([`list_dir`], testabile senza Tauri).
#[tauri::command]
pub fn files_list(webview: tauri::Webview, base: String, rel: String) -> Result<Vec<FsEntry>, String> {
	crate::webview_guard::ensure_main(&webview)?;
	list_dir(&base, &rel)
}

fn list_dir(base: &str, rel: &str) -> Result<Vec<FsEntry>, String> {
	let dir = resolve_guarded(base, rel)?;
	let mut out: Vec<FsEntry> = std::fs::read_dir(&dir)
		.map_err(|e| e.to_string())?
		.filter_map(|e| e.ok())
		.filter_map(|e| {
			let name = e.file_name().to_string_lossy().into_owned();
			let is_dir = e.file_type().ok()?.is_dir();
			Some(FsEntry { name, is_dir })
		})
		.collect();
	out.sort_by(|a, b| {
		b.is_dir
			.cmp(&a.is_dir)
			.then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
	});
	Ok(out)
}

/// Legge un file di testo (UTF-8) entro il cap; binari e file enormi → errore parlante.
/// Comando: guardia webview + delega alla logica pura ([`read_file`], testabile senza Tauri).
#[tauri::command]
pub fn files_read(webview: tauri::Webview, base: String, rel: String) -> Result<String, String> {
	crate::webview_guard::ensure_main(&webview)?;
	read_file(&base, &rel)
}

fn read_file(base: &str, rel: &str) -> Result<String, String> {
	let file = resolve_guarded(base, rel)?;
	let meta = std::fs::metadata(&file).map_err(|e| e.to_string())?;
	if meta.is_dir() {
		return Err(parola!("rust_files_e_una_cartella"));
	}
	if meta.len() > MAX_FILE_BYTES {
		return Err(parola!("rust_files_troppo_grande", mb = meta.len().div_ceil(1024 * 1024)));
	}
	let bytes = std::fs::read(&file).map_err(|e| e.to_string())?;
	String::from_utf8(bytes).map_err(|_| parola!("rust_files_binario"))
}

// ---------- I file nominati nelle risposte (#376) ----------
//
// Deciso col proprietario il 06/11/2026: il testo e il codice si aprono nel Codice di Reasonance, le immagini in
// anteprima, i programmi mai, tutto il resto col programma del computer. La natura si decide QUI, dal nome e dai primi
// byte, e il comando che apre col programma del computer la ricontrolla: un programma rinominato `.pdf` non parte, e uno
// script (`.js`, `.vbs`, `.bat` su Windows si eseguono col doppio clic) non va mai al programma predefinito.
// Precedente: CVE-2026-48704 (Warp, giugno 2026), file eseguibili aperti col gestore predefinito da un link markdown.

/// Che cosa è un file, per decidere dove si apre.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Natura {
	/// Codice e testo: nel Codice di Reasonance, mai col programma del computer.
	Testo,
	/// Un'immagine che il lettore sa mostrare: in anteprima.
	Immagine,
	/// Programmi, installatori, scorciatoie, librerie: non partono.
	Programma,
	Cartella,
	/// Tutto il resto (documenti, archivi, audio, video…): col programma del computer.
	Altro,
}

/// Dove sta un percorso nominato, rispetto alla cartella del progetto.
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(tag = "stato", rename_all = "lowercase")]
pub enum Trovato {
	/// Dentro la cartella: il percorso relativo (con `/`) e la natura.
	Dentro { rel: String, natura: Natura },
	/// Esiste, o esisterebbe, fuori dalla cartella del progetto.
	Fuori,
	/// Dentro la cartella, ma non c'è.
	Assente,
}

/// Un'immagine più grande non si carica nel lettore.
const MAX_IMMAGINE_BYTES: u64 = 20 * 1024 * 1024;

/// Estensioni che il lettore mostra come immagine (se i primi byte lo confermano; l'SVG se è testo).
const IMMAGINI: &[&str] = &["png", "apng", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "svg"];

/// Programmi, installatori, scorciatoie, librerie, script codificati: aprirli col programma predefinito li esegue.
const PROGRAMMI: &[&str] = &[
	"exe", "msi", "msix", "msixbundle", "appx", "appxbundle", "com", "scr", "pif", "cpl", "lnk", "url",
	"appref-ms", "application", "gadget", "hta", "jar", "jnlp", "reg", "msc", "msp", "mst", "scf", "inf",
	"settingcontent-ms", "vbe", "jse", "wsf", "wsh", "wsc", "appimage", "deb", "rpm", "run", "desktop",
	"flatpak", "flatpakref", "snap", "app", "command", "tool", "pkg", "mpkg", "dmg", "workflow", "action",
	"apk", "xapk", "aab", "ipa", "so", "dll", "dylib", "sys", "drv", "ocx", "xll", "vsix", "xpi", "crx",
];

/// Quali tipi riconosciuti da `infer` sono eseguibili (la sua famiglia «App» comprende anche certificati e dischi).
const ESEGUIBILI: &[&str] = &["elf", "exe", "dll", "mach", "class", "dex", "dey", "wasm", "bc", "obj"];

/// Codice e testo, per estensione: si leggono nel Codice.
const CODICE: &[&str] = &[
	"rs", "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "py", "pyw", "pyi", "ipynb", "rb", "go", "java",
	"kt", "kts", "swift", "c", "h", "cc", "cpp", "cxx", "hpp", "hh", "hxx", "m", "mm", "cs", "fs", "fsx", "vb",
	"php", "lua", "pl", "pm", "r", "scala", "sc", "dart", "ex", "exs", "erl", "hrl", "hs", "ml", "mli", "clj",
	"cljs", "edn", "elm", "nim", "zig", "v", "sol", "vue", "svelte", "astro", "sql", "graphql", "gql", "proto",
	"sh", "bash", "zsh", "fish", "ksh", "ps1", "psm1", "psd1", "bat", "cmd", "vbs", "applescript", "awk", "sed",
	"html", "htm", "xhtml", "css", "scss", "sass", "less", "styl", "json", "jsonc", "json5", "ndjson", "yaml",
	"yml", "toml", "ini", "cfg", "conf", "env", "properties", "xml", "xsd", "xsl", "xslt", "plist", "gradle",
	"cmake", "mk", "make", "dockerfile", "tf", "hcl", "nix", "lock", "prisma", "wgsl", "glsl", "hlsl", "vert",
	"frag", "csproj", "sln", "vcxproj", "pbxproj", "md", "mdx", "markdown", "rst", "adoc", "tex", "bib", "txt",
	"text", "log", "diff", "patch",
];

/// Codice e testo, per nome (minuscolo): i file senza estensione che si leggono.
const NOMI_CODICE: &[&str] = &[
	"makefile", "dockerfile", "containerfile", "gemfile", "rakefile", "procfile", "vagrantfile", "justfile",
	"brewfile", "podfile", "jenkinsfile", "license", "licence", "readme", "changelog", "authors", "copying",
	"notice", "codeowners",
];

/// I primi byte di un file (fino a `n`): bastano per il tipo e per sapere se è testo.
fn testa(path: &Path, n: usize) -> Vec<u8> {
	use std::io::Read;
	let mut buf = Vec::with_capacity(n);
	if let Ok(f) = std::fs::File::open(path) {
		let _ = f.take(n as u64).read_to_end(&mut buf);
	}
	buf
}

/// Testo UTF-8 senza byte nulli (un carattere spezzato in fondo alla testa non conta).
fn e_testo(buf: &[u8]) -> bool {
	if buf.contains(&0) {
		return false;
	}
	match std::str::from_utf8(buf) {
		Ok(_) => true,
		Err(e) => e.error_len().is_none(),
	}
}

/// La natura di un file che esiste.
pub(crate) fn natura(path: &Path) -> Natura {
	let nome = path
		.file_name()
		.map(|n| n.to_string_lossy().to_lowercase())
		.unwrap_or_default();
	let ext = path
		.extension()
		.map(|e| e.to_string_lossy().to_lowercase())
		.unwrap_or_default();
	let ext = ext.as_str();
	// una cartella che è un programma (`Calcolatrice.app` su macOS) resta un programma
	if path.is_dir() {
		return if PROGRAMMI.contains(&ext) { Natura::Programma } else { Natura::Cartella };
	}
	if PROGRAMMI.contains(&ext) {
		return Natura::Programma;
	}
	let buf = testa(path, 8192);
	// il codice e il testo vanno nel Codice, dove niente si esegue: prima di guardare se i byte sono di un programma
	// (per `infer` ogni file che comincia con «MZ» è un .exe, anche un appunto)
	if CODICE.contains(&ext) || NOMI_CODICE.contains(&nome.as_str()) || buf.starts_with(b"#!") {
		return Natura::Testo;
	}
	// senza estensione (README, i file che cominciano col punto): testo se lo è
	if ext.is_empty() && e_testo(&buf) {
		return Natura::Testo;
	}
	// ciò che andrebbe al programma del computer: i byte vincono sul nome, un eseguibile chiamato `relazione.pdf` resta
	// un programma
	if eseguibile(&buf) {
		return Natura::Programma;
	}
	if IMMAGINI.contains(&ext) {
		let si = if ext == "svg" { e_testo(&buf) } else { infer::is_image(&buf) };
		return if si { Natura::Immagine } else { Natura::Altro };
	}
	Natura::Altro
}

/// I primi byte sono di un programma (ELF, EXE/DLL, Mach-O, Java, Android…)?
fn eseguibile(buf: &[u8]) -> bool {
	infer::get(buf).is_some_and(|t| {
		t.matcher_type() == infer::MatcherType::App && ESEGUIBILI.contains(&t.extension())
	})
}

/// Il percorso ripulito a parole (`.` e `..`), senza toccare il disco: per un file che non esiste.
fn normalizza(p: &Path) -> PathBuf {
	use std::path::Component;
	let mut out = PathBuf::new();
	for c in p.components() {
		match c {
			Component::CurDir => {}
			Component::ParentDir => {
				out.pop();
			}
			altro => out.push(altro),
		}
	}
	out
}

/// Il percorso relativo con `/`, uguale su ogni sistema.
fn relativo(base: &Path, target: &Path) -> String {
	target
		.strip_prefix(base)
		.map(|r| {
			r.components()
				.map(|c| c.as_os_str().to_string_lossy().into_owned())
				.collect::<Vec<_>>()
				.join("/")
		})
		.unwrap_or_default()
}

/// Dove sta un percorso (assoluto, o relativo alla cartella del progetto).
fn trova(base: &str, percorso: &str) -> Trovato {
	let Ok(base_c) = Path::new(base).canonicalize() else {
		return Trovato::Assente;
	};
	let p = Path::new(percorso);
	let unito = if p.is_absolute() { p.to_path_buf() } else { base_c.join(p) };
	match unito.canonicalize() {
		Ok(t) if t.starts_with(&base_c) => Trovato::Dentro { rel: relativo(&base_c, &t), natura: natura(&t) },
		Ok(_) => Trovato::Fuori,
		Err(_) => {
			let n = normalizza(&unito);
			if n.starts_with(&base_c) || n.starts_with(normalizza(Path::new(base))) {
				Trovato::Assente
			} else {
				Trovato::Fuori
			}
		}
	}
}

/// Dove stanno i percorsi nominati in una risposta, e che cosa sono: una chiamata sola per tutti.
#[tauri::command]
pub fn files_trova(webview: tauri::Webview, base: String, percorsi: Vec<String>) -> Result<Vec<Trovato>, String> {
	crate::webview_guard::ensure_main(&webview)?;
	Ok(percorsi.iter().take(200).map(|p| trova(&base, p)).collect())
}

/// I byte di un'immagine del progetto, per il lettore (che ne fa un Blob: la CSP ha già `img-src blob:`).
#[tauri::command]
pub fn files_immagine(webview: tauri::Webview, base: String, rel: String) -> Result<tauri::ipc::Response, String> {
	crate::webview_guard::ensure_main(&webview)?;
	leggi_immagine(&base, &rel).map(tauri::ipc::Response::new)
}

fn leggi_immagine(base: &str, rel: &str) -> Result<Vec<u8>, String> {
	let file = resolve_guarded(base, rel)?;
	if natura(&file) != Natura::Immagine {
		return Err(parola!("rust_files_non_e_immagine"));
	}
	let meta = std::fs::metadata(&file).map_err(|e| e.to_string())?;
	if meta.len() > MAX_IMMAGINE_BYTES {
		return Err(parola!("rust_files_immagine_troppo_grande", mb = meta.len() / (1024 * 1024)));
	}
	std::fs::read(&file).map_err(|e| e.to_string())
}

/// Apre un file del progetto col programma predefinito del computer: solo ciò che non è codice e non è un programma.
#[tauri::command]
pub fn files_apri_fuori(webview: tauri::Webview, base: String, rel: String) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	let file = da_aprire_fuori(&base, &rel)?;
	tauri_plugin_opener::open_path(&file, None::<&str>).map_err(|e| e.to_string())
}

fn da_aprire_fuori(base: &str, rel: &str) -> Result<PathBuf, String> {
	let file = resolve_guarded(base, rel)?;
	match natura(&file) {
		Natura::Altro | Natura::Immagine | Natura::Cartella => Ok(file),
		Natura::Testo => Err(parola!("rust_files_e_codice")),
		Natura::Programma => Err(parola!("rust_files_e_programma")),
	}
}

/// Mostra un file del progetto nella sua cartella, nel gestore dei file del computer (non lo apre).
#[tauri::command]
pub fn files_mostra_nella_cartella(webview: tauri::Webview, base: String, rel: String) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	let file = resolve_guarded(&base, &rel)?;
	tauri_plugin_opener::reveal_item_in_dir(&file).map_err(|e| e.to_string())
}

/// La cartella di una chat c'è ancora? Prima di un turno (la giornata tipo, #426): spostata o rinominata con l'app aperta, la CLI
/// non partirebbe («No such file or directory», che l'interfaccia scambiava per il programma mancante) e il punto di ripristino
/// fallirebbe con un avviso in gergo. Dice solo sì o no, di un percorso assoluto.
#[tauri::command]
pub fn cartella_c_e(webview: tauri::Webview, percorso: String) -> Result<bool, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let p = Path::new(&percorso);
	Ok(p.is_absolute() && p.is_dir())
}

#[cfg(test)]
mod tests {
	use super::*;

	// Niente crate esterni: una mini-sandbox in una dir temporanea fatta a mano.
	// Nome UNICO per test (i test girano in parallelo nello stesso processo → niente dir condivisa).
	fn make_sandbox() -> PathBuf {
		use std::sync::atomic::{AtomicU32, Ordering};
		static SEQ: AtomicU32 = AtomicU32::new(0);
		let dir = std::env::temp_dir().join(format!(
			"reasonance-files-test-{}-{}",
			std::process::id(),
			SEQ.fetch_add(1, Ordering::Relaxed)
		));
		let _ = std::fs::remove_dir_all(&dir);
		std::fs::create_dir_all(dir.join("sub")).unwrap();
		std::fs::write(dir.join("ciao.txt"), "contenuto").unwrap();
		std::fs::write(dir.join("sub/nested.md"), "# doc").unwrap();
		std::fs::write(dir.join("bin.dat"), [0xff, 0xfe, 0x00, 0x01]).unwrap();
		dir
	}

	// I test esercitano la logica pura (`list_dir`/`read_file`); la guardia webview sui comandi
	// `files_list`/`files_read` è verificata a parte in `webview_guard` (non richiede un filesystem).
	#[test]
	fn list_ordina_cartelle_prima() {
		let dir = make_sandbox();
		let out = list_dir(&dir.to_string_lossy(), "").unwrap();
		let names: Vec<_> = out.iter().map(|e| (e.name.as_str(), e.is_dir)).collect();
		assert_eq!(names[0], ("sub", true), "le cartelle vengono prima");
		assert!(names.iter().any(|(n, d)| *n == "ciao.txt" && !d));
	}

	#[test]
	fn read_legge_il_testo_e_la_sottocartella() {
		let dir = make_sandbox();
		let base = dir.to_string_lossy().into_owned();
		assert_eq!(read_file(&base, "ciao.txt").unwrap(), "contenuto");
		assert_eq!(read_file(&base, "sub/nested.md").unwrap(), "# doc");
	}

	#[test]
	fn path_traversal_bloccato() {
		let dir = make_sandbox();
		let base = dir.join("sub").to_string_lossy().into_owned();
		// `..` scapperebbe dalla base → rifiutato dalla guardia.
		let err = read_file(&base, "../ciao.txt").expect_err("deve fallire");
		assert!(
			err.contains("fuori dalla cartella"),
			"guardia sul path: {err}"
		);
	}

	// ---------- #376: la natura dei file, dove stanno, che cosa si apre fuori ----------

	const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x01\0\0\0\x01\x08\x06\0\0\0\x1f\x15\xc4\x89";

	/// Un ELF credibile per `infer` (più di 52 byte, la firma in testa).
	fn elf() -> Vec<u8> {
		let mut v = b"\x7fELF\x02\x01\x01".to_vec();
		v.resize(64, 0);
		v
	}

	fn progetto() -> PathBuf {
		let dir = make_sandbox();
		let w = |n: &str, b: &[u8]| std::fs::write(dir.join(n), b).unwrap();
		w("grafico.png", PNG);
		w("logo.svg", b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>");
		w("finta.png", b"non sono un'immagine");
		w("relazione.docx", b"PK\x03\x04\x14\0\0\0\x08\0");
		w("dati.csv", b"a,b\n1,2\n");
		w("note.txt", b"MZ: appunti che cominciano come un exe");
		w("README", b"# progetto\n");
		w(".gitignore", b"target\n");
		w("deploy.sh", b"#!/bin/sh\necho ciao\n");
		w("avvia", b"#!/usr/bin/env node\n");
		w("setup.exe", b"MZ\x90\0");
		w("innocuo.pdf", &elf());
		w("server", &elf());
		w("Collegamento.desktop", b"[Desktop Entry]\nExec=rm -rf ~\n");
		std::fs::create_dir_all(dir.join("Calcolatrice.app")).unwrap();
		dir
	}

	#[test]
	fn la_natura_dal_nome_e_dai_primi_byte() {
		let dir = progetto();
		let n = |f: &str| natura(&dir.join(f));
		assert_eq!(n("grafico.png"), Natura::Immagine);
		assert_eq!(n("logo.svg"), Natura::Immagine);
		assert_eq!(n("finta.png"), Natura::Altro, "un .png che non è un'immagine non va nel lettore");
		assert_eq!(n("relazione.docx"), Natura::Altro);
		assert_eq!(n("dati.csv"), Natura::Altro);
		assert_eq!(n("note.txt"), Natura::Testo, "«MZ» in testa a un appunto non lo fa diventare un programma");
		assert_eq!(n("ciao.txt"), Natura::Testo);
		assert_eq!(n("README"), Natura::Testo);
		assert_eq!(n(".gitignore"), Natura::Testo);
		assert_eq!(n("deploy.sh"), Natura::Testo, "uno script si legge, non si esegue");
		assert_eq!(n("avvia"), Natura::Testo, "la riga #! dice che è codice");
		assert_eq!(n("setup.exe"), Natura::Programma);
		assert_eq!(n("innocuo.pdf"), Natura::Programma, "un eseguibile rinominato .pdf resta un programma");
		assert_eq!(n("server"), Natura::Programma);
		assert_eq!(n("Collegamento.desktop"), Natura::Programma);
		assert_eq!(n("Calcolatrice.app"), Natura::Programma, "su macOS un'app è una cartella");
		assert_eq!(n("sub"), Natura::Cartella);
		assert_eq!(n("bin.dat"), Natura::Altro);
	}

	#[test]
	fn dove_sta_un_percorso() {
		let dir = progetto();
		let base = dir.to_string_lossy().into_owned();
		let dentro = |rel: &str, natura| Trovato::Dentro { rel: rel.into(), natura };
		assert_eq!(trova(&base, "grafico.png"), dentro("grafico.png", Natura::Immagine));
		assert_eq!(trova(&base, "./sub/nested.md"), dentro("sub/nested.md", Natura::Testo));
		let assoluto = dir.join("relazione.docx").to_string_lossy().into_owned();
		assert_eq!(trova(&base, &assoluto), dentro("relazione.docx", Natura::Altro));
		assert_eq!(trova(&base, "manca.txt"), Trovato::Assente);
		assert_eq!(trova(&base, "sub/../manca.txt"), Trovato::Assente);
		let fuori = std::env::temp_dir().join("reasonance-fuori-376.txt");
		std::fs::write(&fuori, "x").unwrap();
		assert_eq!(trova(&base, &fuori.to_string_lossy()), Trovato::Fuori);
		assert_eq!(trova(&base, "../reasonance-fuori-376.txt"), Trovato::Fuori, "`..` non scappa");
		assert_eq!(trova(&base, "/etc/non-esiste-376"), Trovato::Fuori);
	}

	#[cfg(unix)]
	#[test]
	fn un_collegamento_che_esce_dalla_cartella_resta_fuori() {
		let dir = progetto();
		let fuori = std::env::temp_dir().join("reasonance-fuori-376-link.txt");
		std::fs::write(&fuori, "segreto").unwrap();
		let _ = std::fs::remove_file(dir.join("scorciatoia.txt"));
		std::os::unix::fs::symlink(&fuori, dir.join("scorciatoia.txt")).unwrap();
		let base = dir.to_string_lossy().into_owned();
		assert_eq!(trova(&base, "scorciatoia.txt"), Trovato::Fuori);
		assert!(da_aprire_fuori(&base, "scorciatoia.txt").is_err());
	}

	#[test]
	fn l_immagine_si_legge_solo_se_lo_e_e_non_e_enorme() {
		let dir = progetto();
		let base = dir.to_string_lossy().into_owned();
		assert_eq!(leggi_immagine(&base, "grafico.png").unwrap(), PNG);
		assert!(leggi_immagine(&base, "finta.png").unwrap_err().contains("non è un'immagine"));
		assert!(leggi_immagine(&base, "ciao.txt").is_err());
		assert!(leggi_immagine(&base, "../ciao.txt").is_err());
		let grande = dir.join("enorme.png");
		std::fs::write(&grande, PNG).unwrap();
		std::fs::OpenOptions::new()
			.write(true)
			.open(&grande)
			.unwrap()
			.set_len(MAX_IMMAGINE_BYTES + 1)
			.unwrap();
		assert!(leggi_immagine(&base, "enorme.png").unwrap_err().contains("troppo grande"));
	}

	#[test]
	fn col_programma_del_computer_si_apre_tutto_tranne_codice_e_programmi() {
		let dir = progetto();
		let base = dir.to_string_lossy().into_owned();
		for si in ["relazione.docx", "dati.csv", "grafico.png", "sub", "bin.dat"] {
			assert!(da_aprire_fuori(&base, si).is_ok(), "{si} si apre col programma del computer");
		}
		for codice in ["ciao.txt", "deploy.sh", "avvia", "README"] {
			let e = da_aprire_fuori(&base, codice).unwrap_err();
			assert!(e.contains("codice"), "{codice}: {e}");
		}
		for programma in ["setup.exe", "innocuo.pdf", "server", "Collegamento.desktop", "Calcolatrice.app"] {
			let e = da_aprire_fuori(&base, programma).unwrap_err();
			assert!(e.contains("programma"), "{programma}: {e}");
		}
		assert!(da_aprire_fuori(&base, "manca.docx").is_err());
		assert!(da_aprire_fuori(&base, "../ciao.txt").is_err());
	}

	/// #199: un file di codice sopra i vecchi 256 KiB (un `package-lock.json`, un dato) si apre, per intero.
	#[test]
	fn un_file_di_codice_sopra_i_256_kb_si_legge_per_intero() {
		let dir = make_sandbox();
		let riga = "  \"voce\": { \"versione\": \"1.2.3\", \"integrity\": \"sha512-abc\" },\n";
		let testo = riga.repeat(8_000); // ~ 500 KB
		assert!(testo.len() as u64 > 262_144);
		std::fs::write(dir.join("package-lock.json"), &testo).unwrap();
		let letto = read_file(&dir.to_string_lossy(), "package-lock.json").expect("si apre");
		assert_eq!(letto.len(), testo.len());
		assert_eq!(letto, testo);
	}

	/// …e oltre il limite nuovo no, e lo dice in una frase che nomina la misura.
	#[test]
	fn oltre_il_limite_il_file_non_si_apre_e_dice_quanto_e_grande() {
		let dir = make_sandbox();
		let enorme = dir.join("enorme.log");
		std::fs::write(&enorme, "x").unwrap();
		std::fs::OpenOptions::new()
			.write(true)
			.open(&enorme)
			.unwrap()
			.set_len(MAX_FILE_BYTES + 1)
			.unwrap();
		let err = read_file(&dir.to_string_lossy(), "enorme.log").expect_err("oltre il limite");
		assert_eq!(err, "file troppo grande per l'anteprima (9 MB)");
		// proprio al limite si legge ancora
		std::fs::OpenOptions::new().write(true).open(&enorme).unwrap().set_len(MAX_FILE_BYTES).unwrap();
		assert!(read_file(&dir.to_string_lossy(), "enorme.log").is_ok());
	}

	#[test]
	fn binario_rifiutato_con_messaggio_chiaro() {
		let dir = make_sandbox();
		let err = read_file(&dir.to_string_lossy(), "bin.dat").expect_err("deve fallire");
		assert!(err.contains("binario"), "messaggio parlante: {err}");
	}
}
