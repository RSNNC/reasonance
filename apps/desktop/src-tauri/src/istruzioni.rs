//! Che cosa Reasonance dice a ogni modello: dove lavora e che cosa può usare (#261).
//!
//! Il testo sta QUI, in un posto solo, e in inglese (#264: ciò che va ai modelli è in inglese; lo tiene la guardia di
//! `verso_i_modelli.rs`). Ogni ricetta dichiara solo la PORTA della sua CLI (`systemInstructions`): questo modulo la
//! apre. Le porte si AGGIUNGONO alle istruzioni della CLI e ai file di regole della persona, non li sostituiscono, e
//! non toccano mai un file della persona (deciso col proprietario il 06/11/2026: niente CLAUDE.md o AGENTS.md scritti
//! da noi; un file nel progetto solo se è nostro, nascosto a Git).
//!
//! Il testo è DESCRITTIVO, non imperativo: provato nella #261 (luglio 2026), un «IMPORTANTE: fai così» Claude lo scarta
//! come una prompt injection, e ha ragione; un testo che dice che cosa è vero (che cosa vede la persona, perché un
//! browser proprio non sarebbe quella pagina) il modello lo fa suo.
//!
//! Verificato il 06/11/2026 col finto server che registra le richieste (`e2e-tauri/finto-modello.mjs`,
//! `finto-gemini.mjs`): il testo arriva nel prompt di sistema di claude 2.1.318, qwen 0.19.9, opencode 1.17.13 e
//! antigravity 1.5.1, e come messaggio `developer` a codex 0.166.0. Rifatto il 03/12/2026 su antigravity 1.5.23 e qwen 0.29.3
//! (#262): il testo e gli strumenti dell'anteprima arrivano; Antigravity dichiara `call_mcp_tool` fra gli strumenti della
//! richiesta e elenca il server nel blocco `<mcp_servers>` del prompt (strumenti «Lazy»), non più nel testo.

use std::collections::HashMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

/// Ciò che il nucleo sa al lancio, e che cambia il testo.
pub(crate) struct Contesto<'a> {
	/// La cartella del progetto della chat (la cartella di lavoro della CLI), se c'è.
	pub cartella: Option<&'a str>,
	/// Il modello ha davvero gli strumenti dell'anteprima (`browser_*`) in questa sessione.
	pub anteprima: bool,
	/// Lo strumento delle chiavi (`ask_secret`, #398) è davvero offerto: l'indirizzo MCP di questa chat è per-chat (c'è una cartella) e la CLI è fra quelle che aspettano
	/// la persona (`chiavi::cli_che_aspettano`). Il canale API e le altre CLI non lo hanno, e il testo non lo nomina.
	pub chiavi: bool,
}

const TITOLO: &str = "# Working inside Reasonance";

const DOVE: &str = "You are running inside Reasonance, a desktop app. The user talks with you in its chat window, \
where they also see the tools you call and what they return.";

/// Le domande (#356, il proprietario 03/11/2026: «perché il modello dovrebbe prendere una decisione da solo?»). Descrive
/// com'è fatta la chat, non ordina: dice che nessuno può rispondere mentre lavora, che non ci sono finestre né pulsanti
/// per le domande, e che cosa fa Reasonance con una risposta che finisce su una domanda (la mostra come domanda e
/// aspetta). Provato sul comportamento di Codex, il cui testo di base spinge a decidere da sé («strongly prefer making
/// reasonable assumptions»): senza questo paragrafo, la domanda non arriva.
const DOMANDE: &str = "Nobody can answer while you are working, and this chat has no dialogs, buttons or option pickers \
for questions. When a choice is the user's to make, write the question in plain words as the last paragraph of your \
reply: Reasonance shows a reply that ends on a question to the user as a question, and your turn ends there. Their next \
message is the answer. A question that you then answer with a guess of your own leaves the user with a decision they \
never made.";

/// L'anteprima quando gli strumenti ci sono: il testo provato nella #261, con i nomi dei parametri di #264.
const ANTEPRIMA: &str = "Next to the chat, Reasonance has a Preview panel showing the user's own application running. \
The `browser_*` tools drive exactly that page, the same one the user is looking at right now: every click and every \
keystroke happens in front of their eyes, and `browser_see` returns the very frame they are seeing.

How to work the page: `browser_snapshot` captures it as an accessibility tree and gives every interactive element a \
reference like `@eN`; `browser_click`, `browser_type` and `browser_upload` take that reference. For text that is not \
interactive (error messages, banners, content) there is `browser_read`. After an action that loads data, \
`browser_wait` with `network_idle` waits for the page to settle.

If the preview is not open, the tools say so: that is a normal condition, not a failure.

When the address of a local server (`http://localhost:PORT`) appears in a command you run or in your reply, Reasonance \
opens that page in the Preview by itself. For a plain static `index.html`, a simple static server such as \
`python3 -m http.server` is enough.

A browser you start on your own (Playwright, curl, a headless one) would not be this page: the user would see nothing \
happen, and what you observed would not match their screen.

The Preview shows only the user's project. When the user wants to see a website on the internet, \
`open_in_system_browser` opens it in the user's own web browser, outside Reasonance. Reading, searching or filling in \
external sites is work for your own web or browser tools, if you have any: that browser window is the user's.";

/// L'anteprima quando gli strumenti NON ci sono (una CLI che non li riceve ancora, #262): meglio dirlo che lasciare
/// che il modello si apra un browser suo credendo di guardare la pagina della persona.
const ANTEPRIMA_SENZA_STRUMENTI: &str = "Next to the chat, Reasonance has a Preview panel that can show the user's \
application running. In this session there are no tools to look at that page or drive it: the user is the one who \
sees it, so when a change needs checking there, the useful thing is to say what to look at. A browser you start on \
your own would not be that page. When the address of a local server (`http://localhost:PORT`) appears in a command \
you run or in your reply, Reasonance opens that page in the Preview by itself; for a plain static `index.html`, a \
simple static server such as `python3 -m http.server` is enough. A website on the internet opens in the user's own \
web browser: a link in your reply opens it there.";

/// Le istruzioni di sistema per una CLI (dalla porta della sua ricetta) e per il canale API.
/// Le chiavi (#398): lo strumento c'è dove c'è il server di Reasonance e una cartella (`chiavi::url_della_chat`).
const CHIAVI: &str = "## Secrets\n\nWhen the project needs a secret value (an API key, a password, a token), call the `ask_secret` tool: \
the person types it in a private field outside the chat and Reasonance writes it to the project's `.env`, kept out of git. Never ask \
the person to paste a secret in the chat, and never print or read the value: use it from the environment in code.";

pub(crate) fn per_il_modello(c: &Contesto<'_>) -> String {
	let mut parti = vec![TITOLO.to_string(), DOVE.to_string()];
	if let Some(dir) = c.cartella {
		parti.push(format!("The folder you are working in is the user's project: `{dir}`."));
	}
	parti.push(DOMANDE.to_string());
	parti.push(if c.anteprima { ANTEPRIMA } else { ANTEPRIMA_SENZA_STRUMENTI }.to_string());
	if c.chiavi {
		parti.push(CHIAVI.to_string());
	}
	parti.join("\n\n")
}

/// Il campo `instructions` del nostro server MCP: il server dice da sé che cosa sono i suoi strumenti. Lo leggono
/// claude, codex, opencode (dalla 1.17.10) e qwen; antigravity (1.5.23) lo scrive in un file della sua cartella
/// (`mcp/<server>/instructions.md`) che il suo prompt nomina, non nel prompt; per qoder non è documentato.
pub(crate) fn del_server_mcp() -> String {
	format!(
		"This server is Reasonance's handle on the live preview. Reasonance is the desktop app you are running inside.\n\n{}",
		ANTEPRIMA
	)
}

// ── Le porte ────────────────────────────────────────────────────────────────────────────────────────────────────────

/// `--append-system-prompt <testo>`: claude, qwen (dalla 0.13), qoder. Si aggiunge al prompt della CLI.
pub(crate) fn args_append_system_prompt(testo: &str) -> Vec<String> {
	vec!["--append-system-prompt".into(), testo.to_string()]
}

/// Codex: `-c developer_instructions="<testo>"`, che diventa un messaggio `developer`. Il valore di `-c` si legge come
/// TOML se può: una stringa TOML tra virgolette, con le sequenze di escape, arriva intatta (provato: virgolette e a capo
/// passano). ⚠️ Sostituisce un `developer_instructions` scritto dalla persona nel suo `config.toml` per questa chat
/// (raro: le regole di progetto di Codex stanno in AGENTS.md, che resta letto).
pub(crate) fn args_developer_instructions(testo: &str) -> Vec<String> {
	vec!["-c".into(), format!("developer_instructions={}", stringa_toml(testo))]
}

/// Una stringa TOML «di base» (tra virgolette doppie), con gli escape che la specifica chiede.
fn stringa_toml(s: &str) -> String {
	let mut out = String::with_capacity(s.len() + 2);
	out.push('"');
	for c in s.chars() {
		match c {
			'"' => out.push_str("\\\""),
			'\\' => out.push_str("\\\\"),
			'\n' => out.push_str("\\n"),
			'\r' => out.push_str("\\r"),
			'\t' => out.push_str("\\t"),
			c if (c as u32) < 0x20 || c as u32 == 0x7f => out.push_str(&format!("\\u{:04X}", c as u32)),
			c => out.push(c),
		}
	}
	out.push('"');
	out
}

/// opencode: le istruzioni per file, elencate in `instructions` della config inline (`OPENCODE_CONFIG_CONTENT`). Il
/// file sta nella cartella di Reasonance, mai nel progetto; il nome viene dal contenuto, così lo stesso testo non
/// moltiplica i file. opencode unisce questa lista a quella della persona (provato il 06/11/2026).
pub(crate) fn file_per_opencode(cartella_nostra: &Path, testo: &str) -> io::Result<PathBuf> {
	use std::hash::{Hash, Hasher};
	let mut h = std::collections::hash_map::DefaultHasher::new();
	testo.hash(&mut h);
	std::fs::create_dir_all(cartella_nostra)?;
	let file = cartella_nostra.join(format!("istruzioni-{:016x}.md", h.finish()));
	if std::fs::read_to_string(&file).ok().as_deref() != Some(testo) {
		std::fs::write(&file, testo)?;
	}
	Ok(file)
}

/// Il nome della nostra cartella-plugin di Antigravity, dentro `<progetto>/.agents/plugins/`.
const PLUGIN: &str = "reasonance";

/// Quante sessioni di Antigravity stanno usando la cartella-plugin di ciascun progetto: l'ultima che finisce la toglie.
static PLUGIN_IN_USO: LazyLock<Mutex<HashMap<PathBuf, usize>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// La cartella-plugin di Antigravity, finché la sessione è viva. Antigravity non ha una porta per una sola chat:
/// legge i plugin dalla cartella del progetto, anche senza schermo e senza chiedere fiducia (provato su agy 1.5.1).
/// Allora Reasonance scrive la SUA cartella, `.agents/plugins/reasonance/` (le istruzioni e il server MCP), la nasconde
/// a Git, e la toglie quando il turno finisce: un `agy` lanciato a mano fuori da Reasonance non trova istruzioni che lì
/// non valgono, né un server spento a cui collegarsi (un server MCP che non risponde blocca agy senza schermo,
/// changelog 1.1.9). Si tolgono solo i file nostri e le cartelle rimaste vuote: niente della persona.
pub(crate) struct PluginAntigravity {
	progetto: PathBuf,
}

impl PluginAntigravity {
	/// Scrive la cartella: le regole (le istruzioni, #261) e il server MCP (`mcp_config.json`, #262), ciò che c'è.
	pub(crate) fn scrivi(progetto: &Path, regole: Option<&str>, mcp: Option<&str>) -> io::Result<Self> {
		let dir = cartella_plugin(progetto);
		std::fs::create_dir_all(&dir)?;
		std::fs::write(dir.join("plugin.json"), format!("{{\"name\":\"{PLUGIN}\"}}\n"))?;
		// AGENTS.md dentro `rules/`: la forma che la guida di agy consiglia, sempre attiva, senza intestazioni
		if let Some(testo) = regole {
			std::fs::create_dir_all(dir.join("rules"))?;
			std::fs::write(dir.join("rules").join("AGENTS.md"), testo)?;
		}
		// il server degli strumenti dell'anteprima: agy lo elenca sotto `call_mcp_tool` (provato su 1.5.1)
		if let Some(config) = mcp {
			std::fs::write(dir.join("mcp_config.json"), config)?;
		}
		nascondi_a_git(progetto, &[&format!("**/.agents/plugins/{PLUGIN}/")]);
		*PLUGIN_IN_USO.lock().unwrap().entry(progetto.to_path_buf()).or_insert(0) += 1;
		Ok(Self {
			progetto: progetto.to_path_buf(),
		})
	}
}

impl Drop for PluginAntigravity {
	fn drop(&mut self) {
		let ultima = {
			let mut mappa = PLUGIN_IN_USO.lock().unwrap();
			match mappa.get_mut(&self.progetto) {
				Some(n) if *n > 1 => {
					*n -= 1;
					false
				}
				_ => {
					mappa.remove(&self.progetto);
					true
				}
			}
		};
		if ultima {
			togli_plugin(&self.progetto);
		}
	}
}

pub(crate) fn cartella_plugin(progetto: &Path) -> PathBuf {
	progetto.join(".agents").join("plugins").join(PLUGIN)
}

/// Toglie i file nostri, poi le cartelle solo se sono rimaste vuote (`remove_dir` non cancella ciò che contiene).
fn togli_plugin(progetto: &Path) {
	let dir = cartella_plugin(progetto);
	let _ = std::fs::remove_file(dir.join("rules").join("AGENTS.md"));
	let _ = std::fs::remove_file(dir.join("mcp_config.json"));
	let _ = std::fs::remove_file(dir.join("plugin.json"));
	for vuota in [
		dir.join("rules"),
		dir.clone(),
		progetto.join(".agents").join("plugins"),
		progetto.join(".agents"),
	] {
		let _ = std::fs::remove_dir(vuota);
	}
}

/// Aggiunge delle voci a `info/exclude` del repository che contiene il progetto, se c'è: Git le ignora senza toccare il
/// `.gitignore` della persona, e non compaiono tra le sue modifiche. Funziona solo sui file che Git non segue già, ed è
/// quello che serve: i nostri file sono nuovi. Senza Git (o se qualcosa non va) non fa niente: è una cortesia, non una
/// condizione per lavorare. Il repository si trova risalendo le cartelle, anche per i worktree e i sottomoduli (dove
/// `.git` è un file), senza bisogno del programma `git`.
pub(crate) fn nascondi_a_git(progetto: &Path, voci: &[&str]) {
	let Some(exclude) = file_exclude(progetto) else {
		return;
	};
	let presenti = std::fs::read_to_string(&exclude).unwrap_or_default();
	let mancanti: Vec<&str> = voci
		.iter()
		.copied()
		.filter(|v| !presenti.lines().any(|l| l.trim() == *v))
		.collect();
	if mancanti.is_empty() {
		return;
	}
	let mut nuovo = presenti;
	if !nuovo.is_empty() && !nuovo.ends_with('\n') {
		nuovo.push('\n');
	}
	nuovo.push_str("# Reasonance: its own working files, not part of the project\n");
	for v in mancanti {
		nuovo.push_str(v);
		nuovo.push('\n');
	}
	if let Some(info) = exclude.parent() {
		let _ = std::fs::create_dir_all(info);
	}
	let _ = std::fs::write(&exclude, nuovo);
}

/// `info/exclude` del repository che contiene `dir`, risalendo fino a trovare `.git`.
fn file_exclude(dir: &Path) -> Option<PathBuf> {
	let mut cur = Some(dir);
	while let Some(d) = cur {
		let git = d.join(".git");
		if git.is_dir() {
			return Some(git.join("info").join("exclude"));
		}
		if git.is_file() {
			// worktree o sottomodulo: «gitdir: <percorso>»; nei worktree le regole stanno nella cartella comune
			let riga = std::fs::read_to_string(&git).ok()?;
			let gitdir = riga.trim().strip_prefix("gitdir:")?.trim();
			let gitdir = if Path::new(gitdir).is_absolute() {
				PathBuf::from(gitdir)
			} else {
				d.join(gitdir)
			};
			let comune = match std::fs::read_to_string(gitdir.join("commondir")) {
				Ok(c) => gitdir.join(c.trim()),
				Err(_) => gitdir,
			};
			return Some(comune.join("info").join("exclude"));
		}
		cur = d.parent();
	}
	None
}

#[cfg(test)]
mod tests {
	use super::*;

	fn cartella_di_prova(nome: &str) -> PathBuf {
		let d = std::env::temp_dir().join(format!("reasonance-istruzioni-{nome}-{}", std::process::id()));
		let _ = std::fs::remove_dir_all(&d);
		std::fs::create_dir_all(&d).unwrap();
		d
	}

	#[test]
	fn il_testo_dice_dove_lavora_e_che_cosa_ha() {
		let con = per_il_modello(&Contesto { cartella: Some("/home/a/sito"), anteprima: true, chiavi: true });
		assert!(con.contains("inside Reasonance"));
		assert!(con.contains("`/home/a/sito`"));
		for strumento in ["browser_snapshot", "browser_click", "browser_type", "browser_upload", "browser_read", "browser_wait", "browser_see", "open_in_system_browser"] {
			assert!(con.contains(strumento), "manca {strumento}");
			assert!(crate::pilot_bridge::is_pilot_tool(strumento), "{strumento} non è uno strumento vero");
		}
		assert!(con.contains("network_idle"));
		// RSNNC/reasonance#3: i siti esterni nel browser della persona, e la pagina della cartella senza un server
		for c in [con.as_str(), del_server_mcp().as_str()] {
			assert!(c.contains("user's own web browser"), "manca dove si aprono i siti esterni");
			assert!(c.contains("python3 -m http.server"), "manca come la pagina statica arriva nell'anteprima");
			assert!(!c.contains("no server to start"), "la cartella non si serve da sola: non va promesso (15/12/2026)");
		}
		let senza = per_il_modello(&Contesto { cartella: None, anteprima: false, chiavi: false });
		assert!(senza.contains("user's own web browser") && senza.contains("python3 -m http.server"));
	}

	/// #356: la domanda a parole, in fondo alla risposta, e il turno finisce lì. Sta con e senza anteprima, con e senza
	/// cartella, perché vale per ogni CLI e anche per il canale API; è in inglese e descrive (niente grida).
	#[test]
	fn il_testo_dice_come_si_chiede_una_cosa_alla_persona() {
		for c in [
			Contesto { cartella: Some("/p"), anteprima: true, chiavi: true },
			Contesto { cartella: None, anteprima: false, chiavi: false },
		] {
			let t = per_il_modello(&c);
			assert!(t.contains("last paragraph of your reply"), "manca dove va la domanda");
			assert!(t.contains("your turn ends there"), "manca che il turno finisce");
			assert!(t.contains("no dialogs, buttons or option pickers"), "manca che non ci sono pulsanti");
			assert!(t.contains("decision they never made"), "manca perché non si decide da soli");
		}
		// il server MCP parla solo dell'anteprima: la domanda non è affar suo
		assert!(!del_server_mcp().contains("last paragraph"));
	}

	/// #398: lo strumento delle chiavi si nomina solo dove c'è (server di Reasonance e cartella).
	#[test]
	fn le_chiavi_si_chiedono_con_lo_strumento_solo_dove_c_e() {
		let con = per_il_modello(&Contesto { cartella: Some("/p"), anteprima: true, chiavi: true });
		assert!(con.contains("`ask_secret`") && con.contains("Never ask the person to paste a secret in the chat"));
		// con la cartella e l'anteprima ma senza lo strumento (il canale API, Antigravity, Qwen: l'indirizzo non è per-chat, o la CLI non aspetta) il testo non lo nomina
		for c in [
			Contesto { cartella: None, anteprima: true, chiavi: false },
			Contesto { cartella: Some("/p"), anteprima: false, chiavi: false },
			Contesto { cartella: Some("/p"), anteprima: true, chiavi: false },
		] {
			assert!(!per_il_modello(&c).contains("ask_secret"));
		}
	}

	#[test]
	fn senza_strumenti_non_promette_strumenti_che_non_ci_sono() {
		let senza = per_il_modello(&Contesto { cartella: None, anteprima: false, chiavi: false });
		assert!(!senza.contains("browser_"), "parla di strumenti che questa sessione non ha");
		assert!(senza.contains("no tools"));
		assert!(!senza.contains("folder you are working in"), "senza cartella non ne inventa una");
	}

	#[test]
	fn il_testo_descrive_e_non_ordina() {
		// la lezione della #261: l'imperativo gridato sembra una prompt injection e il modello lo scarta
		for testo in [per_il_modello(&Contesto { cartella: Some("/p"), anteprima: true, chiavi: true }), del_server_mcp()] {
			for grido in ["IMPORTANT", "MUST", "NEVER", "ALWAYS", "You must"] {
				assert!(!testo.contains(grido), "«{grido}» nel testo per il modello");
			}
		}
	}

	#[test]
	fn il_server_mcp_spiega_i_suoi_strumenti() {
		let t = del_server_mcp();
		assert!(t.starts_with("This server is Reasonance's handle on the live preview."));
		assert!(t.contains("browser_snapshot") && t.contains("browser_see"));
	}

	#[test]
	fn la_stringa_toml_tiene_virgolette_a_capo_e_barre() {
		assert_eq!(stringa_toml("a \"b\"\nc\\d\te"), r#""a \"b\"\nc\\d\te""#);
		assert_eq!(stringa_toml("\u{1}"), r#""\u0001""#);
		let a = args_developer_instructions("x \"y\"");
		assert_eq!(a, vec!["-c".to_string(), r#"developer_instructions="x \"y\"""#.to_string()]);
	}

	#[test]
	fn il_file_di_opencode_sta_da_noi_e_non_si_moltiplica() {
		let d = cartella_di_prova("opencode");
		let a = file_per_opencode(&d, "testo uno").unwrap();
		let b = file_per_opencode(&d, "testo uno").unwrap();
		let c = file_per_opencode(&d, "testo due").unwrap();
		assert_eq!(a, b);
		assert_ne!(a, c);
		assert!(a.starts_with(&d));
		assert_eq!(std::fs::read_to_string(&c).unwrap(), "testo due");
		let _ = std::fs::remove_dir_all(&d);
	}

	#[test]
	fn il_plugin_di_antigravity_si_scrive_si_nasconde_e_sparisce_con_l_ultima_sessione() {
		let p = cartella_di_prova("plugin");
		std::fs::create_dir_all(p.join(".git")).unwrap();
		let uno = PluginAntigravity::scrivi(&p, Some("regole"), Some("{}")).unwrap();
		let due = PluginAntigravity::scrivi(&p, Some("regole"), Some("{}")).unwrap();
		let regola = p.join(".agents/plugins/reasonance/rules/AGENTS.md");
		assert_eq!(std::fs::read_to_string(&regola).unwrap(), "regole");
		assert!(p.join(".agents/plugins/reasonance/plugin.json").is_file());
		assert_eq!(std::fs::read_to_string(p.join(".agents/plugins/reasonance/mcp_config.json")).unwrap(), "{}");
		let exclude = std::fs::read_to_string(p.join(".git/info/exclude")).unwrap();
		assert_eq!(exclude.matches("**/.agents/plugins/reasonance/").count(), 1, "una riga sola, anche scritta due volte");
		drop(uno);
		assert!(regola.is_file(), "un'altra sessione la sta ancora usando");
		drop(due);
		assert!(!p.join(".agents").exists(), "finito tutto, non resta niente di nostro");
		let _ = std::fs::remove_dir_all(&p);
	}

	#[test]
	fn togliendo_il_plugin_non_si_tocca_niente_della_persona() {
		let p = cartella_di_prova("persona");
		std::fs::create_dir_all(p.join(".agents/rules")).unwrap();
		std::fs::write(p.join(".agents/rules/sue.md"), "sue regole").unwrap();
		drop(PluginAntigravity::scrivi(&p, Some("regole"), Some("{}")).unwrap());
		assert_eq!(std::fs::read_to_string(p.join(".agents/rules/sue.md")).unwrap(), "sue regole");
		assert!(!p.join(".agents/plugins").exists());
		let _ = std::fs::remove_dir_all(&p);
	}

	#[test]
	fn git_trovato_risalendo_e_nei_worktree() {
		let r = cartella_di_prova("repo");
		std::fs::create_dir_all(r.join(".git")).unwrap();
		std::fs::create_dir_all(r.join("sotto/progetto")).unwrap();
		nascondi_a_git(&r.join("sotto/progetto"), &["**/x/"]);
		assert!(std::fs::read_to_string(r.join(".git/info/exclude")).unwrap().contains("**/x/\n"));

		// worktree: `.git` è un file che punta a `<comune>/worktrees/w`, con `commondir` = `../..`
		let w = r.join("albero");
		std::fs::create_dir_all(r.join(".git/worktrees/w")).unwrap();
		std::fs::write(r.join(".git/worktrees/w/commondir"), "../..\n").unwrap();
		std::fs::create_dir_all(&w).unwrap();
		std::fs::write(w.join(".git"), format!("gitdir: {}\n", r.join(".git/worktrees/w").display())).unwrap();
		nascondi_a_git(&w, &["**/y/"]);
		assert!(std::fs::read_to_string(r.join(".git/info/exclude")).unwrap().contains("**/y/\n"));

		// senza Git: niente, e nessun errore
		let senza = cartella_di_prova("senza-git");
		nascondi_a_git(&senza, &["**/z/"]);
		assert!(!senza.join(".git").exists());
		let _ = std::fs::remove_dir_all(&r);
		let _ = std::fs::remove_dir_all(&senza);
	}
}
