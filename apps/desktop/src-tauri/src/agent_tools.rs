//! Tool agentici del trasporto API-diretta (Fetta B, issue #102).
//!
//! In abbonamento è la CLI `claude` a eseguire i tool; sul trasporto API-diretta
//! non c'è nessuna CLI, quindi il loop agentico (in `api_transport::session`) esegue
//! i tool QUI. Ogni tool è **confinato alla cartella di progetto della chat** (la
//! `cwd` della sessione): niente path assoluti, niente `..`, niente symlink che
//! scappano fuori dalla base.
//!
//! Questo modulo è logica pura e testabile (nessuna dipendenza da Tauri): prende una
//! base `&Path` + argomenti già deserializzati e ritorna testo. Il wiring nel loop
//! (iniezione delle `specs` nel body della richiesta, dispatch delle `tool_use`,
//! permessi/diff) è la sotto-fetta successiva.
//!
// L'API pubblica (`dispatch`/`specs`/`ToolResult`/`ToolSpec`) è oggi consumata solo
// dai test: il loop agentico che la userà a runtime arriva nella prossima sotto-fetta.
#![allow(dead_code)]

use std::path::{Component, Path, PathBuf};

use serde_json::{json, Value};

/// Testo di un file letto: cap come il viewer read-only (`files.rs`), i file enormi
/// non servono al modello e inondano il contesto.
const MAX_READ_BYTES: u64 = 262_144; // 256 KiB
/// Output di `bash` troncato: un comando ciarliero non deve riempire la finestra.
const MAX_BASH_OUTPUT: usize = 65_536; // 64 KiB
/// Numero massimo di righe che `grep` riporta in un colpo.
const MAX_GREP_HITS: usize = 200;

/// Esito di un tool: `output` è ciò che torna al modello come `tool_result`;
/// `is_error` segna gli errori d'uso (file mancante, match non unico, comando
/// fallito) così il modello può correggersi — NON è un errore fatale del turno.
pub struct ToolResult {
	pub output: String,
	pub is_error: bool,
	/// Screenshot PNG (base64, senza prefisso `data:`) da mostrare AL modello — solo per il tool
	/// `vedi` (#249). Gli altri tool non producono immagini: `None`.
	pub image: Option<String>,
}

impl ToolResult {
	pub fn ok(output: String) -> Self {
		Self {
			output,
			is_error: false,
			image: None,
		}
	}
	pub fn err(output: String) -> Self {
		Self {
			output,
			is_error: true,
			image: None,
		}
	}
	/// Esito con un'immagine da far VEDERE al modello (`vedi`).
	pub fn ok_image(output: String, image: String) -> Self {
		Self {
			output,
			is_error: false,
			image: Some(image),
		}
	}
}

/// Unisce `base/rel` bloccando ogni fuga dalla base a livello di componenti del path:
/// niente path assoluti, niente prefissi/root, niente `..`. Il risultato è ancora
/// dentro `base` per costruzione (i symlink li ri-controlla chi canonicalizza dopo).
fn guarded_join(base: &Path, rel: &str) -> Result<PathBuf, String> {
	let rel_path = Path::new(rel);
	for comp in rel_path.components() {
		match comp {
			Component::ParentDir => return Err("path outside the project folder".into()),
			Component::Prefix(_) | Component::RootDir => {
				return Err("use a path relative to the project folder".into())
			}
			Component::CurDir | Component::Normal(_) => {}
		}
	}
	Ok(base.join(rel_path))
}

/// Risolve un percorso che DEVE già esistere (read/list/grep): canonicalizza e
/// verifica il confinamento anche contro symlink interni che puntano fuori.
fn resolve_existing(base: &Path, rel: &str) -> Result<PathBuf, String> {
	let base = base
		.canonicalize()
		.map_err(|e| format!("project folder not accessible: {e}"))?;
	let joined = guarded_join(&base, rel)?;
	let target = joined
		.canonicalize()
		.map_err(|e| format!("path not accessible: {e}"))?;
	if !target.starts_with(&base) {
		return Err("path outside the project folder".into());
	}
	Ok(target)
}

/// Risolve un percorso da SCRIVERE (può non esistere ancora): crea le cartelle
/// intermedie e verifica che il genitore canonico resti dentro la base (difesa
/// contro symlink interni). Il blocco dei `..` è già in `guarded_join`.
fn resolve_new(base: &Path, rel: &str) -> Result<PathBuf, String> {
	let base = base
		.canonicalize()
		.map_err(|e| format!("project folder not accessible: {e}"))?;
	let joined = guarded_join(&base, rel)?;
	if joined.file_name().is_none() {
		return Err("path without a file name".into());
	}
	if let Some(parent) = joined.parent() {
		std::fs::create_dir_all(parent)
			.map_err(|e| format!("could not create the folder: {e}"))?;
		let parent_canon = parent
			.canonicalize()
			.map_err(|e| format!("folder not accessible: {e}"))?;
		if !parent_canon.starts_with(&base) {
			return Err("path outside the project folder".into());
		}
	}
	Ok(joined)
}

fn read_file(base: &Path, path: &str) -> Result<String, String> {
	let file = resolve_existing(base, path)?;
	let meta = std::fs::metadata(&file).map_err(|e| e.to_string())?;
	if meta.is_dir() {
		return Err(format!("{path} is a folder, not a file"));
	}
	if meta.len() > MAX_READ_BYTES {
		return Err(format!(
			"File is too large to read all at once ({} KB, max {} KB)",
			meta.len() / 1024,
			MAX_READ_BYTES / 1024
		));
	}
	let bytes = std::fs::read(&file).map_err(|e| e.to_string())?;
	String::from_utf8(bytes).map_err(|_| "binary file (not readable as text)".to_string())
}

fn list_dir(base: &Path, path: &str) -> Result<String, String> {
	let dir = resolve_existing(base, path)?;
	if !dir.is_dir() {
		return Err(format!("{path} is not a folder"));
	}
	let mut entries: Vec<(String, bool)> = std::fs::read_dir(&dir)
		.map_err(|e| e.to_string())?
		.filter_map(|e| e.ok())
		.filter_map(|e| {
			let name = e.file_name().to_string_lossy().into_owned();
			let is_dir = e.file_type().ok()?.is_dir();
			Some((name, is_dir))
		})
		.collect();
	entries.sort_by(|a, b| {
		b.1.cmp(&a.1)
			.then_with(|| a.0.to_lowercase().cmp(&b.0.to_lowercase()))
	});
	if entries.is_empty() {
		return Ok("(empty folder)".into());
	}
	Ok(entries
		.into_iter()
		.map(|(name, is_dir)| if is_dir { format!("{name}/") } else { name })
		.collect::<Vec<_>>()
		.join("\n"))
}

/// Percorso relativo da mostrare al modello con separatori `/` su ogni OS. Su
/// Windows i componenti del path usano `\`, che confonde il modello e rompe i
/// percorsi che poi rimanda ai tool (issue #191). Su Unix `\` è un carattere
/// legittimo nei nomi file, quindi lì non si tocca nulla.
#[cfg(windows)]
fn rel_path_display(p: &Path) -> String {
	p.to_string_lossy().replace('\\', "/")
}

#[cfg(not(windows))]
fn rel_path_display(p: &Path) -> String {
	p.to_string_lossy().into_owned()
}

/// Cerca una sottostringa (case-sensitive) in tutti i file di testo sotto `path`
/// (default = base). Ritorna righe `percorso:numero:testo`, capate a `MAX_GREP_HITS`.
fn grep(base: &Path, pattern: &str, path: &str) -> Result<String, String> {
	if pattern.is_empty() {
		return Err("the search pattern is empty".into());
	}
	let root = resolve_existing(base, path)?;
	let base_canon = base.canonicalize().map_err(|e| e.to_string())?;
	let mut hits: Vec<String> = Vec::new();
	let mut stack: Vec<PathBuf> = vec![root];
	let mut truncated = false;
	while let Some(dir) = stack.pop() {
		let read = match std::fs::read_dir(&dir) {
			Ok(r) => r,
			Err(_) => continue,
		};
		for entry in read.filter_map(|e| e.ok()) {
			let p = entry.path();
			let file_type = match entry.file_type() {
				Ok(t) => t,
				Err(_) => continue,
			};
			// `.git` è enorme e non interessa mai al modello: saltala.
			if file_type.is_dir() {
				if entry.file_name() == ".git" {
					continue;
				}
				stack.push(p);
				continue;
			}
			if !file_type.is_file() {
				continue;
			}
			let Ok(text) = std::fs::read_to_string(&p) else {
				continue; // binario o non-UTF8: salta
			};
			let rel = rel_path_display(p.strip_prefix(&base_canon).unwrap_or(&p));
			for (i, line) in text.lines().enumerate() {
				if line.contains(pattern) {
					hits.push(format!("{rel}:{}:{}", i + 1, line.trim_end()));
					if hits.len() >= MAX_GREP_HITS {
						truncated = true;
						break;
					}
				}
			}
			if truncated {
				break;
			}
		}
		if truncated {
			break;
		}
	}
	if hits.is_empty() {
		return Ok(format!("no matches for {pattern:?}"));
	}
	if truncated {
		hits.push(format!("… (truncated to {MAX_GREP_HITS} results)"));
	}
	Ok(hits.join("\n"))
}

fn write_file(base: &Path, path: &str, content: &str) -> Result<String, String> {
	let file = resolve_new(base, path)?;
	std::fs::write(&file, content).map_err(|e| e.to_string())?;
	Ok(format!("wrote {path} ({} bytes)", content.len()))
}

/// Sostituisce l'UNICA occorrenza di `old` con `new` nel file (come l'Edit tool):
/// zero o più occorrenze = errore, così il modello disambigua invece di editare a caso.
fn edit_file(base: &Path, path: &str, old: &str, new: &str) -> Result<String, String> {
	if old == new {
		return Err("the old text and the new text are identical".into());
	}
	let file = resolve_existing(base, path)?;
	let content = std::fs::read_to_string(&file)
		.map_err(|_| "binary file or not readable as text".to_string())?;
	let count = content.matches(old).count();
	match count {
		0 => Err("the text to replace was not found in the file".into()),
		1 => {
			let updated = content.replacen(old, new, 1);
			std::fs::write(&file, updated).map_err(|e| e.to_string())?;
			Ok(format!("edited {path}"))
		}
		n => Err(format!(
			"the text to replace appears {n} times: make it unique (add surrounding context)"
		)),
	}
}

/// Costruisce il `Command` per la shell del sistema: `sh -c` su Unix, `cmd /C` su
/// Windows — dove `sh` non esiste su un'installazione pulita e il tool non partirebbe
/// nemmeno, lasciando la UI bloccata (issue #192).
#[cfg(not(windows))]
fn shell_command(command: &str) -> std::process::Command {
	let mut cmd = crate::processi::comando_std("sh");
	cmd.arg("-c").arg(command);
	cmd
}

#[cfg(windows)]
fn shell_command(command: &str) -> std::process::Command {
	let mut cmd = crate::processi::comando_std("cmd");
	cmd.arg("/C").arg(command);
	cmd
}

/// Esegue un comando shell con `current_dir` = base del progetto. Il comando può
/// comunque uscire dalla base con path assoluti (stesso rischio del trasporto CLI):
/// il confinamento forte è per gli altri tool; qui la protezione è il gate permessi
/// (sotto-fetta successiva), non l'esecuzione.
fn bash(base: &Path, command: &str) -> Result<String, String> {
	let output = shell_command(command)
		.current_dir(base)
		.output()
		.map_err(|e| format!("could not start the shell: {e}"))?;

	let mut combined = String::new();
	combined.push_str(&String::from_utf8_lossy(&output.stdout));
	let stderr = String::from_utf8_lossy(&output.stderr);
	if !stderr.trim().is_empty() {
		if !combined.is_empty() && !combined.ends_with('\n') {
			combined.push('\n');
		}
		combined.push_str(&stderr);
	}
	if combined.len() > MAX_BASH_OUTPUT {
		combined.truncate(MAX_BASH_OUTPUT);
		combined.push_str("\n… (output truncated)");
	}
	let code = output.status.code();
	if !output.status.success() {
		let tag = code
			.map(|c| c.to_string())
			.unwrap_or_else(|| "signal".into());
		if combined.trim().is_empty() {
			return Err(format!("command failed (exit {tag}), no output"));
		}
		return Err(format!("command failed (exit {tag}):\n{combined}"));
	}
	if combined.trim().is_empty() {
		return Ok("(no output)".into());
	}
	Ok(combined)
}

/// Estrae un argomento stringa obbligatorio dal JSON di input della `tool_use`.
fn str_arg<'a>(input: &'a Value, key: &str) -> Result<&'a str, String> {
	input
		.get(key)
		.and_then(Value::as_str)
		.ok_or_else(|| format!("missing or non-string argument: {key}"))
}

/// Esegue una `tool_use` per nome, deserializzando gli argomenti dal suo JSON.
/// Questo è il seam che il loop agentico chiamerà per ogni tool richiesto dal modello.
pub fn dispatch(base: &Path, name: &str, input: &Value) -> ToolResult {
	let result = match name {
		"read_file" => str_arg(input, "path").and_then(|p| read_file(base, p)),
		"list_dir" => {
			let path = input.get("path").and_then(Value::as_str).unwrap_or("");
			list_dir(base, path)
		}
		"grep" => str_arg(input, "pattern").and_then(|pat| {
			let path = input.get("path").and_then(Value::as_str).unwrap_or("");
			grep(base, pat, path)
		}),
		"write_file" => str_arg(input, "path")
			.and_then(|p| str_arg(input, "content").map(|c| (p, c)))
			.and_then(|(p, c)| write_file(base, p, c)),
		"edit_file" => str_arg(input, "path")
			.and_then(|p| str_arg(input, "old_text").map(|o| (p, o)))
			.and_then(|(p, o)| str_arg(input, "new_text").map(|n| (p, o, n)))
			.and_then(|(p, o, n)| edit_file(base, p, o, n)),
		"bash" => str_arg(input, "command").and_then(|c| bash(base, c)),
		other => Err(format!("unknown tool: {other}")),
	};
	match result {
		Ok(output) => ToolResult::ok(output),
		Err(output) => ToolResult::err(output),
	}
}

/// Definizione neutra di un tool (nome + descrizione + schema JSON degli argomenti).
/// Ogni `ProviderOps` la trasformerà nel formato del suo protocollo (Anthropic
/// `input_schema`, Chat Completions `function.parameters`, Gemini `parameters`).
pub struct ToolSpec {
	pub name: &'static str,
	pub description: &'static str,
	pub input_schema: Value,
}

/// I tool disponibili all'agente in modalità API-diretta. Confinati alla cartella
/// di progetto; i percorsi sono sempre relativi a essa.
pub fn specs() -> Vec<ToolSpec> {
	vec![
		ToolSpec {
			name: "read_file",
			description: "Read a text file from the project folder. The path is relative to the project folder.",
			input_schema: json!({
				"type": "object",
				"properties": {
					"path": { "type": "string", "description": "File path relative to the project folder." }
				},
				"required": ["path"]
			}),
		},
		ToolSpec {
			name: "list_dir",
			description: "List the contents of a folder (relative to the project folder; empty = the root).",
			input_schema: json!({
				"type": "object",
				"properties": {
					"path": { "type": "string", "description": "Folder relative to the project folder. Omit it, or leave it empty, for the root." }
				}
			}),
		},
		ToolSpec {
			name: "grep",
			description: "Search for a substring (case-sensitive) in the text files of the project folder. Returns lines as path:line:text.",
			input_schema: json!({
				"type": "object",
				"properties": {
					"pattern": { "type": "string", "description": "Text to search for." },
					"path": { "type": "string", "description": "Subfolder or file to search in. Omit it to search the whole project folder." }
				},
				"required": ["pattern"]
			}),
		},
		ToolSpec {
			name: "write_file",
			description: "Create or overwrite a text file in the project folder (creates missing folders).",
			input_schema: json!({
				"type": "object",
				"properties": {
					"path": { "type": "string", "description": "File path relative to the project folder." },
					"content": { "type": "string", "description": "The complete file content." }
				},
				"required": ["path", "content"]
			}),
		},
		ToolSpec {
			name: "edit_file",
			description: "Replace a single occurrence of text in a file. The text to find must appear exactly once.",
			input_schema: json!({
				"type": "object",
				"properties": {
					"path": { "type": "string", "description": "File path relative to the project folder." },
					"old_text": { "type": "string", "description": "The exact text to replace (it must be unique in the file)." },
					"new_text": { "type": "string", "description": "The new text." }
				},
				"required": ["path", "old_text", "new_text"]
			}),
		},
		ToolSpec {
			name: "bash",
			description: "Run a shell command in the project folder and return its output. Use it for builds, tests, git and anything the other tools do not cover.",
			input_schema: json!({
				"type": "object",
				"properties": {
					"command": { "type": "string", "description": "Shell command to run (sh -c on Unix, cmd /C on Windows)." }
				},
				"required": ["command"]
			}),
		},
	]
}

#[cfg(test)]
mod tests {
	use super::*;

	// Sandbox unica per test (i test girano in parallelo nello stesso processo).
	fn sandbox() -> PathBuf {
		use std::sync::atomic::{AtomicU32, Ordering};
		static SEQ: AtomicU32 = AtomicU32::new(0);
		let dir = std::env::temp_dir().join(format!(
			"reasonance-agent-tools-{}-{}",
			std::process::id(),
			SEQ.fetch_add(1, Ordering::Relaxed)
		));
		let _ = std::fs::remove_dir_all(&dir);
		std::fs::create_dir_all(dir.join("src")).unwrap();
		std::fs::write(dir.join("README.md"), "# Progetto\nciao mondo\n").unwrap();
		std::fs::write(
			dir.join("src/main.rs"),
			"fn main() { println!(\"ciao\"); }\n",
		)
		.unwrap();
		dir
	}

	#[test]
	fn read_e_list_leggono_dentro_la_base() {
		let dir = sandbox();
		assert!(read_file(&dir, "README.md").unwrap().contains("ciao mondo"));
		let listing = list_dir(&dir, "").unwrap();
		assert!(listing.contains("src/"), "cartelle con slash: {listing}");
		assert!(listing.contains("README.md"));
	}

	#[test]
	fn traversal_e_path_assoluti_bloccati() {
		let dir = sandbox();
		let base = dir.join("src");
		assert!(read_file(&base, "../README.md")
			.unwrap_err()
			.contains("outside the project folder"));
		assert!(read_file(&base, "/etc/hostname")
			.unwrap_err()
			.contains("relative to the project folder"));
		// Anche in scrittura: nessun `..`.
		assert!(write_file(&base, "../fuori.txt", "x")
			.unwrap_err()
			.contains("outside the project folder"));
		assert!(
			!dir.join("fuori.txt").exists(),
			"niente file creati fuori base"
		);
	}

	#[test]
	fn write_crea_cartelle_e_read_rilegge() {
		let dir = sandbox();
		let msg = write_file(&dir, "docs/nested/note.txt", "contenuto").unwrap();
		assert!(msg.contains("wrote"));
		assert_eq!(
			read_file(&dir, "docs/nested/note.txt").unwrap(),
			"contenuto"
		);
	}

	#[test]
	fn edit_richiede_match_univoco() {
		let dir = sandbox();
		std::fs::write(dir.join("a.txt"), "uno due uno").unwrap();
		// Due occorrenze → rifiutato.
		assert!(edit_file(&dir, "a.txt", "uno", "X")
			.unwrap_err()
			.contains("2 times"));
		// Match univoco → sostituito.
		edit_file(&dir, "a.txt", "due", "TRE").unwrap();
		assert_eq!(read_file(&dir, "a.txt").unwrap(), "uno TRE uno");
		// Assente → errore.
		assert!(edit_file(&dir, "a.txt", "zzz", "Y")
			.unwrap_err()
			.contains("not found"));
	}

	#[test]
	fn grep_trova_con_percorso_e_numero_riga() {
		let dir = sandbox();
		let out = grep(&dir, "ciao", "").unwrap();
		assert!(
			out.contains("README.md:2:ciao mondo"),
			"atteso hit README: {out}"
		);
		assert!(out.contains("src/main.rs:1:"), "atteso hit main.rs: {out}");
		assert!(grep(&dir, "inesistente_xyz", "")
			.unwrap()
			.contains("no matches"));
	}

	#[test]
	fn bash_gira_nella_base_e_riporta_errori() {
		let dir = sandbox();
		// Comando di lettura file portabile: `cat` su Unix, `type` su Windows —
		// così il test esercita la shell del sistema su ogni OS (issue #192).
		#[cfg(not(windows))]
		let read_cmd = "cat README.md";
		#[cfg(windows)]
		let read_cmd = "type README.md";
		let out = bash(&dir, read_cmd).unwrap();
		assert!(out.contains("ciao mondo"), "bash legge nella base: {out}");
		// Comando che fallisce → is_error via dispatch.
		let r = dispatch(&dir, "bash", &json!({ "command": "exit 3" }));
		assert!(r.is_error);
		assert!(r.output.contains("exit 3"), "{}", r.output);
	}

	#[test]
	fn rel_path_display_usa_sempre_forward_slash() {
		// Il percorso mostrato al modello usa `/` su ogni OS, mai `\` (issue #191).
		let joined: PathBuf = ["src", "nested", "main.rs"].iter().collect();
		assert_eq!(rel_path_display(&joined), "src/nested/main.rs");
		assert!(!rel_path_display(&joined).contains('\\'));
	}

	#[test]
	fn dispatch_instrada_per_nome_e_segna_gli_errori() {
		let dir = sandbox();
		let r = dispatch(&dir, "read_file", &json!({ "path": "README.md" }));
		assert!(!r.is_error && r.output.contains("ciao mondo"));
		// Argomento mancante → errore d'uso (non panico).
		let r = dispatch(&dir, "read_file", &json!({}));
		assert!(r.is_error && r.output.contains("missing"));
		// Tool inesistente.
		let r = dispatch(&dir, "vola", &json!({}));
		assert!(r.is_error && r.output.contains("unknown tool"));
	}

	#[test]
	fn specs_coprono_i_sei_tool_con_schema_valido() {
		let specs = specs();
		let names: Vec<_> = specs.iter().map(|s| s.name).collect();
		for expected in [
			"read_file",
			"list_dir",
			"grep",
			"write_file",
			"edit_file",
			"bash",
		] {
			assert!(names.contains(&expected), "manca lo spec di {expected}");
		}
		// Ogni schema è un oggetto JSON con "type":"object".
		for s in &specs {
			assert_eq!(s.input_schema["type"], "object", "schema di {}", s.name);
		}
	}
}
