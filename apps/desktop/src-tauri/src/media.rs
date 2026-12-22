//! Allegati immagine (FR1.9 · #58): forma condivisa fra i trasporti CLI e API, più i
//! costruttori dei blocchi-immagine nei formati richiesti dai vari provider.

use crate::parola;
use serde::Deserialize;
use serde_json::Value;

/// Un'immagine allegata a un messaggio utente. `data` è base64 SENZA prefisso data-URL
/// (arriva dal frontend come `{ mediaType, data }`).
#[derive(Clone, Debug, Deserialize)]
pub struct ImageAttachment {
	#[serde(rename = "mediaType")]
	pub media_type: String,
	pub data: String,
}

impl ImageAttachment {
	/// `data:<mime>;base64,<data>` — la forma che vogliono OpenAI (Responses + Chat Completions).
	pub fn data_url(&self) -> String {
		format!("data:{};base64,{}", self.media_type, self.data)
	}

	/// Blocco immagine nel formato Anthropic Messages (e dello stream-json della CLI, che
	/// inoltra ad Anthropic): `{"type":"image","source":{"type":"base64", …}}`.
	pub fn anthropic_block(&self) -> Value {
		serde_json::json!({
			"type": "image",
			"source": { "type": "base64", "media_type": self.media_type, "data": self.data }
		})
	}

	/// L'estensione giusta per il media type. Serve perché **le CLI riconoscono le immagini
	/// dall'estensione**: un PNG salvato come `.bin` viene ignorato.
	fn estensione(&self) -> &'static str {
		match self.media_type.as_str() {
			"image/jpeg" | "image/jpg" => "jpg",
			"image/webp" => "webp",
			"image/gif" => "gif",
			_ => "png",
		}
	}

	/// Scrive l'immagine su disco e ne restituisce il percorso.
	///
	/// ## Perché su disco, se Claude le prende in base64
	/// Perché **non tutte le CLI le prendono nel messaggio**. Claude e Qwen ricevono un blocco base64
	/// (`anthropic_block`) e non toccano il disco. Ma **Codex vuole un file** (`codex exec -i <FILE>`)
	/// e **Antigravity pure** (lo referenzia nel testo con `@percorso`: il suo flusso in ingresso porta solo testo).
	/// Verificato dal vivo su Codex e su Gemini CLI, che Antigravity ha sostituito (#359): gli si dava un'immagine
	/// con dentro una parola, e la ripetevano. Su agy va verificato con l'account vero.
	///
	/// ## ⚠️ Perché nella cartella del PROGETTO e non in /tmp
	/// Gemini CLI leggeva i file col suo strumento `read_file`, che **non esce dalla cartella di lavoro**: da
	/// `/tmp` falliva con «Error executing tool read_file». La cartella di progetto della chat È la cwd
	/// della CLI, quindi è l'unico posto da cui la vede. (Codex invece accetta anche `/tmp`, ma teniamo
	/// una strada sola: due strade divergono al primo cambio.)
	pub fn scrivi_su_disco(&self, dir: &std::path::Path, indice: usize) -> std::io::Result<std::path::PathBuf> {
		use base64::Engine as _;
		std::fs::create_dir_all(dir)?;
		let bytes = base64::engine::general_purpose::STANDARD
			.decode(self.data.as_bytes())
			.map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
		let path = dir.join(format!("immagine-{}.{}", indice + 1, self.estensione()));
		std::fs::write(&path, bytes)?;
		Ok(path)
	}
}

/// La cartella dove finiscono le immagini da passare alle CLI che le vogliono come FILE.
/// Sta **dentro il progetto della chat** (la cartella di lavoro della CLI), ha il punto davanti ed è nascosta a Git
/// (`info/exclude`, #261): gli allegati sono di quel messaggio, non del progetto.
pub const CARTELLA_ALLEGATI: &str = ".reasonance-allegati";

/// Cancella gli allegati di un turno di prima (i file della cartella). Chiamata PRIMA di scrivere quelli di un turno nuovo
/// (fino ad allora restano, e la CLI può ancora rileggerli); nel frattempo Git non li vede, così nessuno li salva per
/// sbaglio. Le sottocartelle no: sono dei messaggi di Codex col processo della chat, che le toglie a turno finito (#421).
pub fn pulisci_allegati(progetto: &std::path::Path) {
	let dir = progetto.join(CARTELLA_ALLEGATI);
	let Ok(voci) = std::fs::read_dir(&dir) else { return };
	for v in voci.flatten() {
		if v.file_type().is_ok_and(|t| !t.is_dir()) {
			let _ = std::fs::remove_file(v.path());
		}
	}
}

/// Un documento allegato inviato come BLOCCO nativo del provider (oggi: solo PDF · #58).
/// `data` è base64 senza prefisso data-URL; `name` è il nome file mostrato al modello.
/// I file di testo NON passano di qui: il frontend li piega nel prompt come testo.
#[derive(Clone, Debug, Deserialize)]
pub struct DocumentAttachment {
	#[serde(rename = "mediaType")]
	pub media_type: String,
	pub data: String,
	pub name: String,
}

impl DocumentAttachment {
	/// `data:<mime>;base64,<data>` — la forma dei file per OpenAI (Responses `input_file`).
	pub fn data_url(&self) -> String {
		format!("data:{};base64,{}", self.media_type, self.data)
	}

	/// Blocco documento nel formato Anthropic Messages (e stream-json della CLI):
	/// `{"type":"document","source":{"type":"base64", …},"title": name}`.
	pub fn anthropic_doc_block(&self) -> Value {
		serde_json::json!({
			"type": "document",
			"source": { "type": "base64", "media_type": self.media_type, "data": self.data },
			"title": self.name
		})
	}

	/// Part Gemini `inline_data` (accetta anche application/pdf oltre alle immagini).
	pub fn gemini_part(&self) -> Value {
		serde_json::json!({
			"inline_data": { "mime_type": self.media_type, "data": self.data }
		})
	}

	/// Parte OpenAI Responses `input_file` (PDF via data-URL + nome file).
	pub fn openai_input_file(&self) -> Value {
		serde_json::json!({
			"type": "input_file",
			"filename": self.name,
			"file_data": self.data_url()
		})
	}
}

/// Output serializzabile del comando drag (camelCase per il frontend: `{ mediaType, data }`).
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageAttachmentOut {
	pub media_type: String,
	pub data: String,
}

/// Media type immagine dall'estensione del file (solo i formati vision comuni), o None.
fn media_type_from_ext(path: &std::path::Path) -> Option<&'static str> {
	match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
		"png" => Some("image/png"),
		"jpg" | "jpeg" => Some("image/jpeg"),
		"webp" => Some("image/webp"),
		"gif" => Some("image/gif"),
		_ => None,
	}
}

/// Base64 standard (senza dipendenze): evita di introdurre un crate solo per questo.
fn base64_encode(bytes: &[u8]) -> String {
	const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
	let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
	for chunk in bytes.chunks(3) {
		let b0 = chunk[0] as u32;
		let b1 = *chunk.get(1).unwrap_or(&0) as u32;
		let b2 = *chunk.get(2).unwrap_or(&0) as u32;
		let n = (b0 << 16) | (b1 << 8) | b2;
		out.push(T[((n >> 18) & 63) as usize] as char);
		out.push(T[((n >> 12) & 63) as usize] as char);
		out.push(if chunk.len() > 1 { T[((n >> 6) & 63) as usize] as char } else { '=' });
		out.push(if chunk.len() > 2 { T[(n & 63) as usize] as char } else { '=' });
	}
	out
}

/// Legge un file immagine dal disco → `ImageAttachment` (per il DRAG-AND-DROP nativo #58; il
/// path assoluto arriva dall'evento drag di Tauri). Accetta solo estensioni immagine note e
/// impone il tetto di 10 MB. Errore silenzioso lato UI se il file non è un'immagine valida.
#[tauri::command]
pub fn read_image_path(
	webview: tauri::Webview,
	path: String,
) -> Result<ImageAttachmentOut, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let p = std::path::Path::new(&path);
	let media_type = media_type_from_ext(p).ok_or_else(|| parola!("rust_media_immagine_non_supportata"))?;
	let bytes = leggi_allegato(p)?;
	if bytes.len() > 10 * 1024 * 1024 {
		return Err(parola!("rust_media_immagine_grande"));
	}
	Ok(ImageAttachmentOut { media_type: media_type.to_string(), data: base64_encode(&bytes) })
}

/// Tetti degli allegati letti da disco (drag-and-drop): 10 MB per immagini/PDF, 512 KB per
/// il testo (che finisce NEL PROMPT, quindi pesa nel contesto).
const MAX_ATTACHMENT_BYTES: usize = 10 * 1024 * 1024;
const MAX_TEXT_BYTES: usize = 512 * 1024;

/// Estensione testuale nota (mirror dell'elenco frontend). Alcuni file di testo non hanno
/// estensione ma un nome noto (Dockerfile/Makefile…): quello lo gestisce il chiamante.
fn is_text_ext(ext: &str) -> bool {
	matches!(
		ext,
		"txt" | "md" | "markdown" | "csv" | "tsv" | "log" | "json" | "jsonc" | "ndjson"
			| "yaml" | "yml" | "toml" | "ini" | "cfg" | "conf" | "env" | "xml" | "html"
			| "htm" | "css" | "scss" | "sass" | "js" | "jsx" | "mjs" | "cjs" | "ts" | "tsx"
			| "svelte" | "vue" | "py" | "rb" | "go" | "rs" | "java" | "kt" | "kts" | "c" | "h"
			| "cpp" | "hpp" | "cc" | "cs" | "php" | "swift" | "sh" | "bash" | "zsh" | "fish"
			| "ps1" | "sql" | "graphql" | "gql" | "proto" | "lua" | "r" | "dart" | "ex" | "exs"
			| "erl" | "clj" | "diff" | "patch"
	)
}

/// Esito serializzabile di `read_attachment_path` (camelCase per il frontend). Immagini e
/// PDF portano `data` (base64); il testo porta `text`.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadAttachmentOut {
	pub kind: &'static str, // "image" | "pdf" | "text"
	pub media_type: String,
	pub name: String,
	pub size: u64,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub data: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub text: Option<String>,
}

/// Legge i byte di un file trascinato, con il motivo detto per bene quando non si può: il messaggio del sistema
/// («No such file or directory (os error 2)») non lo capisce nessuno.
fn leggi_allegato(p: &std::path::Path) -> Result<Vec<u8>, String> {
	std::fs::read(p).map_err(|e| match e.kind() {
		std::io::ErrorKind::NotFound => parola!("rust_media_non_si_trova"),
		std::io::ErrorKind::PermissionDenied => parola!("rust_media_senza_permesso"),
		_ => parola!("rust_media_non_si_legge", e = e),
	})
}

/// Legge un file trascinato (immagine, PDF o testo/codice · #58) e lo prepara per l'allegato.
/// Il tipo è dedotto dall'estensione. Quando non si può, l'errore dice il motivo, e l'interfaccia lo mostra così com'è
/// (prima diceva sempre «tipo non gestito o troppo grande», anche per un file che non si trovava).
#[tauri::command]
pub fn read_attachment_path(
	webview: tauri::Webview,
	path: String,
) -> Result<ReadAttachmentOut, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let p = std::path::Path::new(&path);
	let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
	let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();

	// Immagine (stesse estensioni vision del drag storico).
	if let Some(mt) = media_type_from_ext(p) {
		let bytes = leggi_allegato(p)?;
		if bytes.len() > MAX_ATTACHMENT_BYTES {
			return Err(parola!("rust_media_immagine_grande"));
		}
		let size = bytes.len() as u64;
		return Ok(ReadAttachmentOut {
			kind: "image",
			media_type: mt.to_string(),
			name,
			size,
			data: Some(base64_encode(&bytes)),
			text: None,
		});
	}

	// PDF.
	if ext == "pdf" {
		let bytes = leggi_allegato(p)?;
		if bytes.len() > MAX_ATTACHMENT_BYTES {
			return Err(parola!("rust_media_pdf_grande"));
		}
		let size = bytes.len() as u64;
		return Ok(ReadAttachmentOut {
			kind: "pdf",
			media_type: "application/pdf".into(),
			name,
			size,
			data: Some(base64_encode(&bytes)),
			text: None,
		});
	}

	// Testo/codice: per estensione nota o per nome noto senza estensione (Dockerfile…).
	let name_lc = name.to_ascii_lowercase();
	let is_known_noext = matches!(name_lc.as_str(), "dockerfile" | "makefile" | ".gitignore");
	if is_text_ext(&ext) || is_known_noext {
		let bytes = leggi_allegato(p)?;
		if bytes.len() > MAX_TEXT_BYTES {
			return Err(parola!("rust_media_testo_grande"));
		}
		let size = bytes.len() as u64;
		let text = String::from_utf8(bytes).map_err(|_| parola!("rust_media_non_e_utf8"))?;
		return Ok(ReadAttachmentOut {
			kind: "text",
			media_type: "text/plain".into(),
			name,
			size,
			data: None,
			text: Some(text),
		});
	}

	Err(parola!("rust_media_tipo_non_supportato"))
}

#[cfg(test)]
mod tests {
	#[test]
	fn allegato_che_non_si_trova_dice_il_motivo() {
		let e = leggi_allegato(std::path::Path::new("/non/esiste/immagine.jpg")).unwrap_err();
		assert_eq!(e, "il file non si trova (forse è stato spostato o rinominato)");
	}

	use super::*;

	#[test]
	fn base64_di_riferimento() {
		// Vettori standard (RFC 4648).
		assert_eq!(base64_encode(b""), "");
		assert_eq!(base64_encode(b"f"), "Zg==");
		assert_eq!(base64_encode(b"fo"), "Zm8=");
		assert_eq!(base64_encode(b"foo"), "Zm9v");
		assert_eq!(base64_encode(b"foobar"), "Zm9vYmFy");
	}

	#[test]
	fn media_type_dalle_estensioni() {
		let m = |s: &str| media_type_from_ext(std::path::Path::new(s));
		assert_eq!(m("/x/a.PNG"), Some("image/png"));
		assert_eq!(m("/x/a.jpg"), Some("image/jpeg"));
		assert_eq!(m("/x/a.webp"), Some("image/webp"));
		assert_eq!(m("/x/a.txt"), None);
	}

	#[test]
	fn data_url_e_blocco_anthropic() {
		let img = ImageAttachment { media_type: "image/png".into(), data: "AAAB".into() };
		assert_eq!(img.data_url(), "data:image/png;base64,AAAB");
		let b = img.anthropic_block();
		assert_eq!(b["type"], "image");
		assert_eq!(b["source"]["type"], "base64");
		assert_eq!(b["source"]["media_type"], "image/png");
		assert_eq!(b["source"]["data"], "AAAB");
	}

	#[test]
	fn documento_pdf_blocchi_per_provider() {
		let d = DocumentAttachment {
			media_type: "application/pdf".into(),
			data: "UERG".into(),
			name: "spec.pdf".into(),
		};
		// Anthropic: blocco document base64 col titolo = nome file.
		let a = d.anthropic_doc_block();
		assert_eq!(a["type"], "document");
		assert_eq!(a["source"]["type"], "base64");
		assert_eq!(a["source"]["media_type"], "application/pdf");
		assert_eq!(a["source"]["data"], "UERG");
		assert_eq!(a["title"], "spec.pdf");
		// Gemini: inline_data col mime pdf.
		let g = d.gemini_part();
		assert_eq!(g["inline_data"]["mime_type"], "application/pdf");
		assert_eq!(g["inline_data"]["data"], "UERG");
		// OpenAI Responses: input_file con data-URL + filename.
		let o = d.openai_input_file();
		assert_eq!(o["type"], "input_file");
		assert_eq!(o["filename"], "spec.pdf");
		assert_eq!(o["file_data"], "data:application/pdf;base64,UERG");
	}

	#[test]
	fn estensioni_testuali_riconosciute() {
		assert!(is_text_ext("rs"));
		assert!(is_text_ext("md"));
		assert!(is_text_ext("json"));
		assert!(is_text_ext("csv"));
		assert!(!is_text_ext("png"));
		assert!(!is_text_ext("pdf"));
		assert!(!is_text_ext("exe"));
	}
}
