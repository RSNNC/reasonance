//! L'archivio delle chat su disco (#308 P-03, #305 E-01).
//!
//! Prima tutte le chat stavano in UNA voce di `localStorage`, riscritta per intero a ogni tasto:
//! circa 5 MB di quota sia in WebKit sia in WebView2, e una sola foto da telefono bastava a
//! superarla. Da lì ogni salvataggio falliva in silenzio. Ora:
//!
//! - una cartella per chat, `<archivio>/<id>/chat.json`, riscritta solo quando cambia QUELLA chat;
//! - le immagini allegate come file a parte, nominati dal loro contenuto
//!   (`<id>/allegati/<sha256>.<ext>`): nel JSON resta `{ mediaType, ref }`, e la UI legge il file
//!   solo quando lo mostra ([`archivio_allegato`]);
//! - le bozze del composer in `bozze.json`, piccolo: digitare non riscrive nessuna chat;
//! - ogni scrittura è atomica (file temporaneo, `fsync`, rinomina): un'interruzione a metà lascia
//!   la versione di prima, mai un file troncato.
//!
//! Perché file e non IndexedDB: i maintainer di Tauri lo sconsigliano per i dati dell'app, perché
//! il percorso dell'origine è già cambiato una volta (Windows, Tauri 1→2, tauri#11252) azzerando
//! localStorage e IndexedDB. Jan e Claude Code tengono anch'essi un file per conversazione.
//!
//! Il JSON di una chat qui è opaco (`serde_json::Value`): il formato è del frontend, e di lui si
//! toccano solo l'`id`, la `draft` (che vive in `bozze.json`) e le immagini.

use crate::parola;
use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

const FILE_CHAT: &str = "chat.json";
const FILE_BOZZE: &str = "bozze.json";
const CARTELLA_ALLEGATI: &str = "allegati";

/// Ciò che il frontend riceve all'avvio.
#[derive(Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Carico {
	/// Le chat, in ordine qualsiasi (il frontend le ordina).
	pub chats: Vec<Value>,
	/// Bozza del composer per id di chat.
	pub bozze: BTreeMap<String, String>,
	/// File che non si sono potuti leggere: si DICONO e si lasciano dove sono, mai cancellati.
	pub illeggibili: Vec<String>,
}

/// Esito della migrazione da `localStorage`.
#[derive(Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Migrazione {
	/// Chat scritte (nuove, o più recenti della copia già su disco).
	pub scritte: usize,
	/// Chat già su disco in una versione uguale o più recente: lasciate com'erano.
	pub gia_presenti: usize,
	/// Voci senza un id valido: non scritte (restano nella copia di sicurezza).
	pub scartate: usize,
}

/// L'id di una chat diventa il nome di una cartella: solo lettere, cifre e trattini (gli UUID e il
/// ripiego `chat-<n>-<n>` del frontend), mai `/`, `\`, `.` o `..`.
fn id_valido(id: &str) -> bool {
	(1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// `<id>/<sha256>.<ext>`: l'unica forma di riferimento a un allegato che si accetta da fuori.
fn rif_valido(rif: &str) -> Option<(&str, &str)> {
	let (id, file) = rif.split_once('/')?;
	let (hash, ext) = file.split_once('.')?;
	let ok = id_valido(id)
		&& hash.len() == 64
		&& hash.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
		&& (1..=5).contains(&ext.len())
		&& ext.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
	ok.then_some((id, file))
}

fn estensione(media_type: &str) -> &'static str {
	match media_type {
		"image/png" => "png",
		"image/jpeg" | "image/jpg" => "jpg",
		"image/webp" => "webp",
		"image/gif" => "gif",
		_ => "bin",
	}
}

/// Scrive `byte` in `percorso` in modo atomico: file temporaneo accanto, `fsync`, rinomina sopra.
/// Chi legge vede la versione vecchia o quella nuova, mai una a metà.
fn scrivi_atomico(percorso: &Path, byte: &[u8]) -> std::io::Result<()> {
	static PROGRESSIVO: AtomicU64 = AtomicU64::new(0);
	let nome = percorso.file_name().and_then(|n| n.to_str()).unwrap_or("file");
	let tmp = percorso.with_file_name(format!(
		".{nome}.{}-{}.tmp",
		std::process::id(),
		PROGRESSIVO.fetch_add(1, Ordering::Relaxed)
	));
	let esito = (|| {
		let mut f = std::fs::File::create(&tmp)?;
		f.write_all(byte)?;
		f.sync_all()?;
		std::fs::rename(&tmp, percorso)
	})();
	if esito.is_err() {
		let _ = std::fs::remove_file(&tmp);
		return esito;
	}
	// Anche la rinomina va resa durevole: su Unix si sincronizza la cartella. Su Windows non si
	// può aprire una cartella così, e `MoveFileEx` è già scritto nel journal di NTFS.
	#[cfg(unix)]
	if let Some(cartella) = percorso.parent()
		&& let Ok(d) = std::fs::File::open(cartella)
	{
		let _ = d.sync_all();
	}
	Ok(())
}

/// Porta fuori dal JSON le immagini ancora in base64: ognuna diventa un file nominato dal suo
/// SHA-256 (la stessa immagine due volte è un file solo) e nel JSON resta `{ mediaType, ref }`.
fn estrai_immagini(base: &Path, id: &str, chat: &mut Value) -> Result<(), String> {
	use base64::Engine as _;
	let Some(messaggi) = chat.get_mut("messages").and_then(Value::as_array_mut) else {
		return Ok(());
	};
	for m in messaggi {
		let Some(blocchi) = m.get_mut("blocks").and_then(Value::as_array_mut) else { continue };
		for b in blocchi {
			if b.get("kind").and_then(Value::as_str) != Some("image") {
				continue;
			}
			let Some(immagini) = b.get_mut("images").and_then(Value::as_array_mut) else { continue };
			for img in immagini {
				let Some(dati) = img.get("data").and_then(Value::as_str) else { continue };
				let media_type = img.get("mediaType").and_then(Value::as_str).unwrap_or("").to_string();
				let byte = base64::engine::general_purpose::STANDARD
					.decode(dati)
					.map_err(|e| parola!("rust_archivio_immagine_non_valida", e = e))?;
				let hash: String = Sha256::digest(&byte).iter().map(|b| format!("{b:02x}")).collect();
				let file = format!("{hash}.{}", estensione(&media_type));
				let cartella = base.join(id).join(CARTELLA_ALLEGATI);
				let percorso = cartella.join(&file);
				if !percorso.is_file() {
					std::fs::create_dir_all(&cartella).map_err(|e| e.to_string())?;
					scrivi_atomico(&percorso, &byte).map_err(|e| e.to_string())?;
				}
				*img = serde_json::json!({ "mediaType": media_type, "ref": format!("{id}/{file}") });
			}
		}
	}
	Ok(())
}

fn id_di(chat: &Value) -> Result<&str, String> {
	let id = chat.get("id").and_then(Value::as_str).unwrap_or("");
	if id_valido(id) {
		Ok(id)
	} else {
		Err(parola!("rust_archivio_id_non_valido", id = format!("{id:?}")))
	}
}

/// Salva UNA chat: le immagini nuove diventano file, la bozza si toglie (sta in `bozze.json`).
pub fn salva_chat(base: &Path, mut chat: Value) -> Result<(), String> {
	let id = id_di(&chat)?.to_string();
	if let Some(o) = chat.as_object_mut() {
		o.remove("draft");
	}
	let cartella = base.join(&id);
	std::fs::create_dir_all(&cartella).map_err(|e| e.to_string())?;
	estrai_immagini(base, &id, &mut chat)?;
	let json = serde_json::to_vec(&chat).map_err(|e| e.to_string())?;
	scrivi_atomico(&cartella.join(FILE_CHAT), &json).map_err(|e| e.to_string())
}

/// Legge tutte le chat e le bozze. Un archivio che non esiste ancora è un archivio vuoto.
pub fn carica(base: &Path) -> Result<Carico, String> {
	let mut carico = Carico::default();
	let voci = match std::fs::read_dir(base) {
		Ok(v) => v,
		Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(carico),
		Err(e) => return Err(parola!("rust_archivio_illeggibile", e = e)),
	};
	for voce in voci.flatten() {
		let nome = voce.file_name().to_string_lossy().into_owned();
		if !id_valido(&nome) || !voce.path().is_dir() {
			continue;
		}
		let percorso = voce.path().join(FILE_CHAT);
		match std::fs::read(&percorso) {
			Ok(byte) => match serde_json::from_slice::<Value>(&byte) {
				Ok(chat) if chat.get("id").and_then(Value::as_str) == Some(nome.as_str()) => {
					carico.chats.push(chat)
				}
				_ => carico.illeggibili.push(format!("{nome}/{FILE_CHAT}")),
			},
			// Una cartella senza chat.json (es. solo allegati di un salvataggio interrotto).
			Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
			Err(_) => carico.illeggibili.push(format!("{nome}/{FILE_CHAT}")),
		}
	}
	match std::fs::read(base.join(FILE_BOZZE)) {
		Ok(byte) => match serde_json::from_slice(&byte) {
			Ok(bozze) => carico.bozze = bozze,
			Err(_) => carico.illeggibili.push(FILE_BOZZE.to_string()),
		},
		Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
		Err(_) => carico.illeggibili.push(FILE_BOZZE.to_string()),
	}
	Ok(carico)
}

/// Elimina una chat con i suoi allegati. Eliminare una chat che non c'è non è un errore.
pub fn elimina_chat(base: &Path, id: &str) -> Result<(), String> {
	if !id_valido(id) {
		return Err(parola!("rust_archivio_id_non_valido", id = format!("{id:?}")));
	}
	match std::fs::remove_dir_all(base.join(id)) {
		Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
		_ => Ok(()),
	}
}

/// Riscrive le bozze (tutte: è un file piccolo). Le bozze vuote e gli id non validi non si salvano.
pub fn salva_bozze(base: &Path, bozze: BTreeMap<String, String>) -> Result<(), String> {
	let bozze: BTreeMap<_, _> =
		bozze.into_iter().filter(|(id, testo)| id_valido(id) && !testo.is_empty()).collect();
	std::fs::create_dir_all(base).map_err(|e| e.to_string())?;
	let json = serde_json::to_vec(&bozze).map_err(|e| e.to_string())?;
	scrivi_atomico(&base.join(FILE_BOZZE), &json).map_err(|e| e.to_string())
}

/// I byte di un allegato, dato il suo riferimento `<id>/<sha256>.<ext>`.
pub fn leggi_allegato(base: &Path, rif: &str) -> Result<Vec<u8>, String> {
	let (id, file) =
		rif_valido(rif).ok_or_else(|| parola!("rust_archivio_riferimento_non_valido", rif = format!("{rif:?}")))?;
	std::fs::read(base.join(id).join(CARTELLA_ALLEGATI).join(file))
		.map_err(|e| parola!("rust_archivio_allegato_non_trovato", rif = rif, e = e))
}

fn aggiornata(chat: &Value) -> f64 {
	chat.get("updatedAt").and_then(Value::as_f64).unwrap_or(0.0)
}

/// Porta su disco le chat di `localStorage` (il JSON della vecchia voce `reasonance.chats.v1`).
///
/// - Prima di tutto ne salva una **copia di sicurezza** intera, così com'è.
/// - È idempotente, e unisce invece di sostituire: una chat già su disco si riscrive solo se la
///   copia di `localStorage` è più recente. Così rilanciarla dopo un'interruzione, o dopo che una
///   build vecchia ha scritto di nuovo in `localStorage`, non perde niente.
pub fn migra(base: &Path, json: &str) -> Result<Migrazione, String> {
	let chats: Vec<Value> = serde_json::from_str(json)
		.map_err(|e| parola!("rust_archivio_json_non_valido", e = e))?;
	std::fs::create_dir_all(base).map_err(|e| e.to_string())?;
	let ms = std::time::SystemTime::now()
		.duration_since(std::time::UNIX_EPOCH)
		.map(|d| d.as_millis())
		.unwrap_or(0);
	scrivi_atomico(&base.join(format!("migrazione-localstorage-{ms}.json")), json.as_bytes())
		.map_err(|e| parola!("rust_archivio_copia_non_scritta", e = e))?;

	let su_disco: BTreeMap<String, f64> = carica(base)?
		.chats
		.iter()
		.filter_map(|c| Some((c.get("id")?.as_str()?.to_string(), aggiornata(c))))
		.collect();
	let mut bozze = carica(base)?.bozze;
	let mut esito = Migrazione::default();
	for chat in chats {
		let Ok(id) = id_di(&chat).map(str::to_string) else {
			esito.scartate += 1;
			continue;
		};
		if su_disco.get(&id).is_some_and(|&t| t >= aggiornata(&chat)) {
			esito.gia_presenti += 1;
			continue;
		}
		if let Some(testo) = chat.get("draft").and_then(Value::as_str).filter(|t| !t.is_empty()) {
			bozze.insert(id.clone(), testo.to_string());
		}
		salva_chat(base, chat)?;
		esito.scritte += 1;
	}
	salva_bozze(base, bozze)?;
	Ok(esito)
}

// ── comandi Tauri ──────────────────────────────────────────────────────────────────────────────

/// La cartella dell'archivio: `<app_data_dir>/chat`, oppure `REASONANCE_ARCHIVIO_DIR` se impostata.
/// La variabile esiste per gli e2e sull'app vera: ogni giro su una cartella sua, e i test non
/// toccano MAI le chat vere di chi li lancia.
fn radice(app: &tauri::AppHandle) -> Result<PathBuf, String> {
	if let Some(dir) = std::env::var_os("REASONANCE_ARCHIVIO_DIR").filter(|d| !d.is_empty()) {
		return Ok(PathBuf::from(dir));
	}
	use tauri::Manager;
	Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("chat"))
}

/// Il lavoro su disco gira fuori dal runtime async (una chat con foto può pesare MB).
async fn su_disco<T: Send + 'static>(
	lavoro: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
	tauri::async_runtime::spawn_blocking(lavoro).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn archivio_carica(webview: tauri::Webview, app: tauri::AppHandle) -> Result<Carico, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let base = radice(&app)?;
	su_disco(move || carica(&base)).await
}

#[tauri::command]
pub async fn archivio_salva_chat(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	chat: Value,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	let base = radice(&app)?;
	su_disco(move || salva_chat(&base, chat)).await
}

#[tauri::command]
pub async fn archivio_elimina_chat(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	id: String,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	let base = radice(&app)?;
	su_disco(move || elimina_chat(&base, &id)).await
}

#[tauri::command]
pub async fn archivio_salva_bozze(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	bozze: BTreeMap<String, String>,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	let base = radice(&app)?;
	su_disco(move || salva_bozze(&base, bozze)).await
}

/// I byte grezzi di un allegato (niente base64 né JSON nell'IPC): il frontend ne fa un `blob:`.
#[tauri::command]
pub async fn archivio_allegato(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	rif: String,
) -> Result<tauri::ipc::Response, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let base = radice(&app)?;
	su_disco(move || leggi_allegato(&base, &rif)).await.map(tauri::ipc::Response::new)
}

#[tauri::command]
pub async fn archivio_migra(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	json: String,
) -> Result<Migrazione, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let base = radice(&app)?;
	su_disco(move || migra(&base, &json)).await
}

#[cfg(test)]
mod tests {
	use super::*;
	use base64::Engine as _;
	use serde_json::json;

	/// Una cartella temporanea che si cancella da sola.
	struct Tmp(PathBuf);
	impl Tmp {
		fn new(nome: &str) -> Self {
			static N: AtomicU64 = AtomicU64::new(0);
			let p = std::env::temp_dir().join(format!(
				"reasonance-archivio-{nome}-{}-{}",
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

	fn b64(byte: &[u8]) -> String {
		base64::engine::general_purpose::STANDARD.encode(byte)
	}

	fn chat_con_immagine(id: &str, byte: &[u8], aggiornata: u64) -> Value {
		json!({
			"id": id, "title": "Prova", "createdAt": 1, "updatedAt": aggiornata, "draft": "a metà",
			"messages": [
				{ "id": "u1", "role": "user", "blocks": [
					{ "kind": "text", "id": "t", "role": "user", "sentences": ["guarda"], "draft": "" },
					{ "kind": "image", "id": "i", "images": [ { "mediaType": "image/png", "data": b64(byte) } ] }
				] }
			]
		})
	}

	#[test]
	fn salva_e_ricarica_con_le_immagini_fuori_dal_json() {
		let t = Tmp::new("giro");
		let png = b"\x89PNG finta, ma sono byte veri";
		salva_chat(&t.0, chat_con_immagine("c1", png, 5)).unwrap();

		let carico = carica(&t.0).unwrap();
		assert_eq!(carico.chats.len(), 1);
		let c = &carico.chats[0];
		assert_eq!(c["title"], "Prova");
		assert!(c.get("draft").is_none(), "la bozza vive in bozze.json, non nella chat");
		let img = &c["messages"][0]["blocks"][1]["images"][0];
		assert!(img.get("data").is_none(), "niente base64 nel JSON");
		assert_eq!(img["mediaType"], "image/png");
		let rif = img["ref"].as_str().unwrap();
		assert_eq!(leggi_allegato(&t.0, rif).unwrap(), png, "il file ha i byte dell'immagine");
	}

	#[test]
	fn la_stessa_immagine_due_volte_e_un_file_solo() {
		let t = Tmp::new("dedup");
		let mut chat = chat_con_immagine("c1", b"uguale", 1);
		let img = chat["messages"][0]["blocks"][1]["images"][0].clone();
		chat["messages"][0]["blocks"][1]["images"].as_array_mut().unwrap().push(img);
		salva_chat(&t.0, chat).unwrap();
		let n = std::fs::read_dir(t.0.join("c1").join(CARTELLA_ALLEGATI)).unwrap().count();
		assert_eq!(n, 1);
	}

	/// Il motivo di tutto: oltre i ~5 MB di localStorage. Qui una chat da 8 MB di immagine.
	#[test]
	fn una_chat_oltre_la_vecchia_quota_si_salva_e_si_rilegge() {
		let t = Tmp::new("grande");
		let foto: Vec<u8> = (0..8 * 1024 * 1024).map(|i| (i % 251) as u8).collect();
		salva_chat(&t.0, chat_con_immagine("grande", &foto, 1)).unwrap();
		let carico = carica(&t.0).unwrap();
		let rif = carico.chats[0]["messages"][0]["blocks"][1]["images"][0]["ref"].as_str().unwrap().to_string();
		assert_eq!(leggi_allegato(&t.0, &rif).unwrap().len(), foto.len());
		let json = std::fs::metadata(t.0.join("grande").join(FILE_CHAT)).unwrap().len();
		assert!(json < 4096, "il JSON resta piccolo: {json} byte");
	}

	#[test]
	fn la_scrittura_atomica_sostituisce_e_non_lascia_temporanei() {
		let t = Tmp::new("atomica");
		std::fs::create_dir_all(&t.0).unwrap();
		let f = t.0.join("x.json");
		scrivi_atomico(&f, b"vecchio").unwrap();
		scrivi_atomico(&f, b"nuovo").unwrap();
		assert_eq!(std::fs::read(&f).unwrap(), b"nuovo");
		let resti: Vec<_> = std::fs::read_dir(&t.0)
			.unwrap()
			.flatten()
			.map(|e| e.file_name().to_string_lossy().into_owned())
			.collect();
		assert_eq!(resti, vec!["x.json".to_string()]);
	}

	#[test]
	fn id_e_riferimenti_non_escono_dall_archivio() {
		let t = Tmp::new("confini");
		for id in ["", "..", "../fuori", "a/b", "a\\b", "c.d", &"x".repeat(65)] {
			assert!(salva_chat(&t.0, json!({ "id": id })).is_err(), "id {id:?} accettato");
			assert!(elimina_chat(&t.0, id).is_err(), "elimina {id:?} accettato");
		}
		let hash = "a".repeat(64);
		for rif in [
			format!("../{hash}.png"),
			format!("c1/../{hash}.png"),
			format!("c1/{hash}.png/.."),
			format!("c1/{}.png", "a".repeat(63)),
			format!("c1/{}.png", "G".repeat(64)),
			"c1/x.png".to_string(),
		] {
			assert!(leggi_allegato(&t.0, &rif).is_err(), "riferimento {rif:?} accettato");
		}
	}

	#[test]
	fn una_chat_rotta_si_dice_e_non_si_tocca() {
		let t = Tmp::new("rotta");
		salva_chat(&t.0, chat_con_immagine("buona", b"x", 1)).unwrap();
		std::fs::create_dir_all(t.0.join("rotta")).unwrap();
		std::fs::write(t.0.join("rotta").join(FILE_CHAT), b"{ non e' json").unwrap();
		let carico = carica(&t.0).unwrap();
		assert_eq!(carico.chats.len(), 1);
		assert_eq!(carico.illeggibili, vec![format!("rotta/{FILE_CHAT}")]);
		assert!(t.0.join("rotta").join(FILE_CHAT).is_file(), "il file rotto resta dov'è");
	}

	#[test]
	fn elimina_toglie_chat_e_allegati_ed_e_idempotente() {
		let t = Tmp::new("elimina");
		salva_chat(&t.0, chat_con_immagine("via", b"x", 1)).unwrap();
		elimina_chat(&t.0, "via").unwrap();
		assert!(!t.0.join("via").exists());
		elimina_chat(&t.0, "via").unwrap();
		assert!(carica(&t.0).unwrap().chats.is_empty());
	}

	#[test]
	fn le_bozze_vuote_e_gli_id_strani_non_si_salvano() {
		let t = Tmp::new("bozze");
		let bozze = BTreeMap::from([
			("c1".to_string(), "ciao".to_string()),
			("c2".to_string(), String::new()),
			("../x".to_string(), "no".to_string()),
		]);
		salva_bozze(&t.0, bozze).unwrap();
		assert_eq!(carica(&t.0).unwrap().bozze, BTreeMap::from([("c1".to_string(), "ciao".to_string())]));
	}

	#[test]
	fn la_migrazione_copia_unisce_ed_e_idempotente() {
		let t = Tmp::new("migra");
		// Su disco c'è già una versione PIÙ RECENTE di «b» (scritta da questa build).
		salva_chat(&t.0, json!({ "id": "b", "title": "da disco", "updatedAt": 20, "messages": [] })).unwrap();
		let ls = json!([
			chat_con_immagine("a", b"foto", 10),
			{ "id": "b", "title": "da localStorage", "updatedAt": 10, "messages": [] },
			{ "id": "../cattivo", "title": "x", "updatedAt": 1, "messages": [] }
		])
		.to_string();

		let esito = migra(&t.0, &ls).unwrap();
		assert_eq!(esito, Migrazione { scritte: 1, gia_presenti: 1, scartate: 1 });
		let carico = carica(&t.0).unwrap();
		let titolo = |id: &str| carico.chats.iter().find(|c| c["id"] == id).map(|c| c["title"].clone());
		assert_eq!(titolo("a"), Some(json!("Prova")));
		assert_eq!(titolo("b"), Some(json!("da disco")), "la copia più recente su disco non si perde");
		assert_eq!(carico.bozze.get("a").map(String::as_str), Some("a metà"), "la bozza segue la chat");
		let copie = std::fs::read_dir(&t.0)
			.unwrap()
			.flatten()
			.filter(|e| e.file_name().to_string_lossy().starts_with("migrazione-localstorage-"))
			.count();
		assert_eq!(copie, 1, "copia di sicurezza scritta");

		// Seconda volta (es. interrotta prima di togliere la voce di localStorage): niente da fare.
		let di_nuovo = migra(&t.0, &ls).unwrap();
		assert_eq!(di_nuovo.scritte, 0);
		assert_eq!(di_nuovo.gia_presenti, 2);
	}

	#[test]
	fn la_migrazione_rifiuta_cio_che_non_e_un_elenco() {
		let t = Tmp::new("migra-no");
		assert!(migra(&t.0, "{\"id\":\"a\"}").is_err());
		assert!(migra(&t.0, "non json").is_err());
	}
}
