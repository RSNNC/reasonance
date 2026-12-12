//! Motore di dettatura (STT) locale — voce #5, Fetta 1.
//!
//! Runtime = sherpa-onnx (crate ufficiale k2-fsa, build statica): UN solo runtime per la
//! dettatura (qui) e la lettura neurale (`tts.rs`), come da `docs/product/voice-spec.md` §2.
//! Il modello arriva dal gestore modelli (`models.rs`: download dalla fonte originale + sha256).
//! Qui: la scelta del modello in base alla lingua (funzione pura, la stessa di `dictation.ts`) e la
//! trascrizione da campioni o da FILE WAV col motore del modello scelto.
//!
//! **Quale modello** (decisione dell'08/12/2026, RSNNC/reasonance#352; misure in `voice-spec.md` §3): la lingua la
//! decide l'app, che la conosce già. Per le 25 lingue europee di Parakeet TDT 0.6B v3 si usa Parakeet (trasduttore
//! NeMo); per tutte le altre lingue, e per quelle che nessuno dei due ha, Qwen3-ASR 0.6B. I Whisper di prima restano
//! solo come ripiego: se il modello della lingua non c'è ma un Whisper sì, la dettatura usa ancora quello.

use crate::models::{
	ModelSpec, PARAKEET_ID, QWEN3_ID, WHISPER_SMALL_ID, WHISPER_TINY_ID, model_installed, model_root, model_spec,
};
use crate::parola;
use crate::taglio::{meta_alla_pausa, pezzi_ai_silenzi, secondi_di_parlato};
use sherpa_onnx::{
	OfflineModelConfig, OfflineQwen3ASRModelConfig, OfflineRecognizer, OfflineRecognizerConfig,
	OfflineTransducerModelConfig, OfflineWhisperModelConfig, Wave,
};
use std::path::Path;

/// Le 25 lingue di Parakeet TDT 0.6B v3 (tutte europee), come codice di lingua a due lettere.
pub const LINGUE_PARAKEET: [&str; 25] = [
	"bg", "hr", "cs", "da", "nl", "en", "et", "fi", "fr", "de", "el", "hu", "it", "lv", "lt", "mt", "pl", "pt", "ro",
	"sk", "sl", "es", "sv", "ru", "uk",
];

/// I Whisper di prima, dal migliore al più leggero: il ripiego, in quest'ordine.
const WHISPER_DI_PRIMA: [&str; 2] = [WHISPER_SMALL_ID, WHISPER_TINY_ID];

/// Il codice di lingua a due lettere, in minuscolo: «it-IT», «IT», «pt_BR» e « de » diventano «it», «it», «pt», «de».
fn lingua_base(language: &str) -> String {
	language
		.trim()
		.split(['-', '_'])
		.next()
		.unwrap_or("")
		.to_lowercase()
}

/// Il modello di dettatura che serve a una lingua: Parakeet se è una delle 25 europee, Qwen3-ASR per tutte le altre
/// (anche per le lingue che nessuno dei due ha). Senza lingua (`""`) il modello delle lingue europee, quello che
/// l'app ha di serie. **Funzione pura, uguale a `dictationModelForLanguage` di `dictation.ts`**: la tabella condivisa
/// è `tests/fixtures/modello-dettatura.json`.
pub fn model_for_language(language: &str) -> &'static str {
	let lingua = lingua_base(language);
	if lingua.is_empty() || LINGUE_PARAKEET.contains(&lingua.as_str()) {
		PARAKEET_ID
	} else {
		QWEN3_ID
	}
}

/// Il modello con cui dettare, fra quelli `installed`: il modello della lingua se c'è; se no un Whisper di prima
/// (small, poi tiny), perché chi l'aveva già installato non resti senza dettatura; se no niente. Non si ripiega mai
/// sull'altro modello nuovo: Parakeet non sa il cinese e Qwen3 è più pesante (ci sarebbe una dettatura sbagliata o
/// lenta invece di «scarica la voce»). **Funzione pura, uguale a `pickDictationModel` di `dictation.ts`.**
pub fn pick_model(language: &str, installed: &[&str]) -> Option<&'static str> {
	let voluto = model_for_language(language);
	if installed.contains(&voluto) {
		return Some(voluto);
	}
	WHISPER_DI_PRIMA.into_iter().find(|id| installed.contains(id))
}

/// Il modello di dettatura da usare: quello che la pagina ha scelto (`model_id`) o, se non lo dice, quello che serve alla
/// lingua fra gli installati (`pick_model`). Errori parlanti: non è un modello di dettatura, non è installato.
pub fn resolve_dictation_model(
	base: &Path,
	model_id: Option<&str>,
	language: &str,
) -> Result<&'static ModelSpec, String> {
	let scelto = match model_id.filter(|id| !id.is_empty()) {
		Some(id) => id,
		None => {
			let installati: Vec<&str> = crate::models::MODELS
				.iter()
				.chain(crate::models::LEGACY_MODELS)
				.filter(|m| model_installed(base, m))
				.map(|m| m.id)
				.collect();
			match pick_model(language, &installati) {
				Some(id) => id,
				None => {
					return Err(parola!("rust_mic_modello_non_installato", model_id = model_for_language(language)));
				}
			}
		}
	};
	let spec = model_spec(scelto).ok_or_else(|| format!("modello sconosciuto: {scelto}"))?;
	if motore_di(spec.id).is_none() {
		return Err(format!("non è un modello di dettatura: {scelto}"));
	}
	if !model_installed(base, spec) {
		return Err(parola!("rust_mic_modello_non_installato", model_id = scelto));
	}
	Ok(spec)
}

/// La famiglia di motore con cui sherpa-onnx fa girare un modello di dettatura.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Motore {
	/// Whisper (encoder + decoder + tokens): i modelli di prima.
	Whisper,
	/// Trasduttore NeMo (encoder + decoder + joiner + tokens): Parakeet.
	TrasduttoreNemo,
	/// Qwen3-ASR (conv_frontend + encoder + decoder + tokenizer).
	Qwen3,
}

/// Il motore di un modello di dettatura, o `None` se il modello non è di dettatura (la voce di lettura).
pub fn motore_di(model_id: &str) -> Option<Motore> {
	match model_id {
		PARAKEET_ID => Some(Motore::TrasduttoreNemo),
		QWEN3_ID => Some(Motore::Qwen3),
		WHISPER_SMALL_ID | WHISPER_TINY_ID => Some(Motore::Whisper),
		_ => None,
	}
}

/// Qwen3-ASR parte con 512 posizioni in tutto e 128 token nuovi: bastano per una frase, non per 30 s di parlato. Misurato il
/// 08/12/2026 su parlato vero (`voice-spec.md` §3): l'audio da solo prende ~12,5 posizioni al secondo, cioè ~375 per un pezzo da
/// 30 s (`PEZZO_MAX_SECONDI`), più ~30 di prompt; con 1024 posizioni restano ~600 per il testo, più di quanto 30 s di parlato
/// producano in qualunque lingua. Una dettatura più lunga si spezza in pezzi (`pezzi_ai_silenzi`) e ogni pezzo sta in questi limiti:
/// la memoria non cresce più con la durata (con la dettatura intera da 124 s servivano 3072 posizioni e 6,8 GB). Costo: ~230 MB
/// ogni 1024 posizioni.
pub const QWEN3_MAX_TOTAL_LEN: i32 = 1024;
pub const QWEN3_MAX_NEW_TOKENS: i32 = 600;

fn thread_del_motore() -> i32 {
	(std::thread::available_parallelism()
		.map(|n| n.get())
		.unwrap_or(2)
		.min(4)) as i32
}

/// Un file del modello per nome esatto, o l'errore parlante se manca.
fn file_del_modello(root: &Path, nome: &str) -> Result<String, String> {
	let p = root.join(nome);
	if p.exists() {
		Ok(p.to_string_lossy().into_owned())
	} else {
		Err(parola!("rust_stt_file_mancante", suffisso = nome, cartella = root.display()))
	}
}

/// Un file del modello per suffisso (i Whisper hanno il prefisso taglia: `tiny-encoder…`).
fn file_per_suffisso(root: &Path, suffisso: &str) -> Result<String, String> {
	let entries = std::fs::read_dir(root).map_err(|e| e.to_string())?;
	for e in entries.flatten() {
		let name = e.file_name().to_string_lossy().into_owned();
		if name.ends_with(suffisso) && !name.ends_with(".part") {
			return Ok(e.path().to_string_lossy().into_owned());
		}
	}
	Err(parola!("rust_stt_file_mancante", suffisso = suffisso, cartella = root.display()))
}

/// La configurazione di sherpa-onnx per un modello di dettatura, con i suoi file in `root` (`models::model_root`).
/// `language` serve solo ai Whisper (gli altri due riconoscono la lingua da soli).
pub fn configurazione(spec: &ModelSpec, root: &Path, language: &str) -> Result<OfflineRecognizerConfig, String> {
	let motore = motore_di(spec.id).ok_or_else(|| format!("non è un modello di dettatura: {}", spec.id))?;
	let mut model_config = OfflineModelConfig { num_threads: thread_del_motore(), ..Default::default() };
	match motore {
		Motore::Whisper => {
			model_config.whisper = OfflineWhisperModelConfig {
				encoder: Some(file_per_suffisso(root, "-encoder.int8.onnx")?),
				decoder: Some(file_per_suffisso(root, "-decoder.int8.onnx")?),
				language: Some(language.to_string()),
				task: Some("transcribe".to_string()),
				..Default::default()
			};
			model_config.tokens = Some(file_per_suffisso(root, "-tokens.txt")?);
		}
		Motore::TrasduttoreNemo => {
			model_config.transducer = OfflineTransducerModelConfig {
				encoder: Some(file_del_modello(root, "encoder.int8.onnx")?),
				decoder: Some(file_del_modello(root, "decoder.int8.onnx")?),
				joiner: Some(file_del_modello(root, "joiner.int8.onnx")?),
			};
			model_config.tokens = Some(file_del_modello(root, "tokens.txt")?);
			model_config.model_type = Some("nemo_transducer".to_string());
		}
		Motore::Qwen3 => {
			model_config.qwen3_asr = OfflineQwen3ASRModelConfig {
				conv_frontend: Some(file_del_modello(root, "conv_frontend.onnx")?),
				encoder: Some(file_del_modello(root, "encoder.int8.onnx")?),
				decoder: Some(file_del_modello(root, "decoder.int8.onnx")?),
				tokenizer: Some(file_del_modello(root, "tokenizer")?),
				max_total_len: QWEN3_MAX_TOTAL_LEN,
				max_new_tokens: QWEN3_MAX_NEW_TOKENS,
				..Default::default()
			};
		}
	}
	Ok(OfflineRecognizerConfig { model_config, ..Default::default() })
}

/// Trascrive un WAV (PCM 16-bit; qualunque sample rate: sherpa ricampiona) col modello di dettatura `spec`, i cui file
/// stanno in `root`. `language` es. "it", "en"; vuoto = auto-rilevamento (conta solo per i Whisper).
pub fn transcribe_wav(spec: &ModelSpec, root: &Path, wav_path: &Path, language: &str) -> Result<String, String> {
	let wav = Wave::read(&wav_path.to_string_lossy())
		.ok_or_else(|| parola!("rust_stt_wav_non_leggibile", percorso = wav_path.display()))?;
	transcribe_samples(spec, root, wav.samples(), wav.sample_rate(), language)
}

/// Un pezzo di dettatura dura al più 30 s: oltre, la memoria e il tempo dei modelli crescono con l'audio (Qwen3-ASR: 124 s
/// chiedevano 6,8 GB e più di un minuto; Parakeet sbagliava di più su 130 s), e Whisper legge comunque solo 30 s per volta.
pub const PEZZO_MAX_SECONDI: usize = 30;

/// Il testo di tutta la dettatura: i testi dei pezzi, uno dopo l'altro, con uno spazio in mezzo; senza spazio dove la lingua non lo
/// scrive (cinese e giapponese, a cavallo del taglio). I pezzi senza testo non contano.
pub fn unisci_testi(testi: &[String]) -> String {
	// cinese e giapponese: ideogrammi, kana, punteggiatura e forme a larghezza piena
	let senza_spazi = |c: char| matches!(c, '\u{3000}'..='\u{30FF}' | '\u{3400}'..='\u{9FFF}' | '\u{F900}'..='\u{FAFF}' | '\u{FF00}'..='\u{FFEF}');
	let mut unito = String::new();
	for t in testi.iter().map(|t| t.trim()).filter(|t| !t.is_empty()) {
		let serve_lo_spazio = matches!(
			(unito.chars().last(), t.chars().next()),
			(Some(ultimo), Some(primo)) if !(senza_spazi(ultimo) || senza_spazi(primo))
		);
		if serve_lo_spazio {
			unito.push(' ');
		}
		unito.push_str(t);
	}
	unito
}

/// Trascrive campioni mono f32 (qualunque sample rate: sherpa ricampiona) — il cuore usato
/// sia dal file WAV sia dal microfono (`mic.rs`), che non passa mai dal disco. Una dettatura più lunga di
/// `PEZZO_MAX_SECONDI` si spezza ai silenzi e i testi si uniscono (`decodifica_a_pezzi`).
pub fn transcribe_samples(
	spec: &ModelSpec,
	root: &Path,
	samples: &[f32],
	sample_rate: i32,
	language: &str,
) -> Result<String, String> {
	decodifica_a_pezzi(&configurazione(spec, root, language)?, samples, sample_rate)
}

/// Carica il modello della configurazione UNA volta e trascrive i campioni pezzo per pezzo (`pezzi_ai_silenzi`). Un pezzo con molto
/// parlato e quasi nessun testo si ritrascrive in due metà (`ritrascrivi_se_quasi_vuoto`).
pub fn decodifica_a_pezzi(
	config: &OfflineRecognizerConfig,
	samples: &[f32],
	sample_rate: i32,
) -> Result<String, String> {
	let recognizer =
		OfflineRecognizer::create(config).ok_or_else(|| parola!("rust_stt_modello_non_caricabile"))?;
	let mut testi = Vec::new();
	for pezzo in pezzi_ai_silenzi(samples, sample_rate, PEZZO_MAX_SECONDI) {
		let campioni = &samples[pezzo];
		let testo = decodifica_pezzo(&recognizer, campioni, sample_rate)?;
		let ritrascritto = ritrascrivi_se_quasi_vuoto(campioni, sample_rate, &testo, |meta| {
			decodifica_pezzo(&recognizer, meta, sample_rate)
		})?;
		testi.push(ritrascritto.unwrap_or(testo));
	}
	Ok(unisci_testi(&testi))
}

/// Un pezzo con almeno tanti secondi di parlato (`taglio::secondi_di_parlato`)…
pub const PARLATO_MINIMO_SECONDI: f64 = 4.0;
/// …e meno di tanti caratteri (lettere e cifre) per ogni secondo di parlato è un pezzo che il modello ha lasciato (quasi) vuoto: il parlato
/// naturale sta sopra 2 caratteri al secondo nel cinese (la lingua più rada: coreano e giapponese 4, le lingue con l'alfabeto 7-17),
/// i pezzi vuoti di Qwen3 stanno sotto 0,4 (`voice-spec.md` §3).
pub const CARATTERI_MINIMI_AL_SECONDO: f64 = 1.0;

/// Le lettere e le cifre di un testo: la punteggiatura e gli spazi non dicono che il modello abbia sentito qualcosa.
fn caratteri_del_testo(testo: &str) -> usize {
	testo.chars().filter(|c| c.is_alphanumeric()).count()
}

/// Un pezzo con molto parlato e quasi nessun testo. Qwen3-ASR a volte, per un audio preciso al campione, scrive una parola o due («提纲»)
/// e si ferma: la persona perde una frase intera senza accorgersene. Succede o no secondo il punto in cui il pezzo comincia (basta
/// spostarlo di 0,1 s e il testo c'è), per questo si rimedia ritrascrivendo il pezzo in due metà (`ritrascrivi_se_quasi_vuoto`).
pub fn pezzo_quasi_vuoto(samples: &[f32], sample_rate: i32, testo: &str) -> bool {
	let parlato = secondi_di_parlato(samples, sample_rate);
	parlato >= PARLATO_MINIMO_SECONDI && (caratteri_del_testo(testo) as f64) < parlato * CARATTERI_MINIMI_AL_SECONDO
}

/// Se il pezzo è quasi vuoto lo divide in due metà alla pausa (`meta_alla_pausa`), le trascrive con `decodifica` e unisce i testi; il
/// risultato vale solo se ha più caratteri del primo tentativo (`None` = tieni il primo). Una volta sola per pezzo: le due metà non si
/// controllano di nuovo.
pub fn ritrascrivi_se_quasi_vuoto(
	samples: &[f32],
	sample_rate: i32,
	testo: &str,
	decodifica: impl Fn(&[f32]) -> Result<String, String>,
) -> Result<Option<String>, String> {
	if !pezzo_quasi_vuoto(samples, sample_rate, testo) {
		return Ok(None);
	}
	let taglio = meta_alla_pausa(samples, sample_rate);
	let nuovo = unisci_testi(&[decodifica(&samples[..taglio])?, decodifica(&samples[taglio..])?]);
	let (prima, dopo) = (caratteri_del_testo(testo), caratteri_del_testo(&nuovo));
	// solo i numeri, mai il testo: è ciò che la persona ha detto
	eprintln!(
		"[voce] pezzo di {:.1} s quasi vuoto ({prima} caratteri): ritrascritto in due metà, {dopo} caratteri{}",
		samples.len() as f64 / f64::from(sample_rate.max(1)),
		if dopo > prima { "" } else { " (tengo il primo)" }
	);
	Ok((dopo > prima).then_some(nuovo))
}

fn decodifica_pezzo(recognizer: &OfflineRecognizer, samples: &[f32], sample_rate: i32) -> Result<String, String> {
	let stream = recognizer.create_stream();
	stream.accept_waveform(sample_rate, samples);
	recognizer.decode(&stream);
	let result = stream
		.get_result()
		.ok_or_else(|| parola!("rust_stt_nessun_risultato"))?;
	Ok(result.text.trim().to_string())
}

/// Tutti i campioni in un colpo solo, senza spezzarli: com'era prima dei pezzi. Serve alle misure «prima e dopo» (`stt.rs`, prove dal vivo).
#[cfg(test)]
pub fn decodifica_intero(config: &OfflineRecognizerConfig, samples: &[f32], sample_rate: i32) -> Result<String, String> {
	let recognizer =
		OfflineRecognizer::create(config).ok_or_else(|| parola!("rust_stt_modello_non_caricabile"))?;
	decodifica_pezzo(&recognizer, samples, sample_rate)
}

/// Comando: trascrive un WAV con un modello installato. CPU-bound → `spawn_blocking`
/// (non blocca il runtime async di Tauri). Il ponte microfono è in `mic.rs`.
#[tauri::command]
pub async fn voice_transcribe_file(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	model_id: String,
	wav_path: String,
	language: Option<String>,
) -> Result<String, String> {
	use tauri::Manager;
	crate::webview_guard::ensure_main(&webview)?;
	let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
	let lang = language.unwrap_or_default();
	let spec = resolve_dictation_model(&base, Some(&model_id), &lang)?;
	let root = model_root(&base, spec);
	tauri::async_runtime::spawn_blocking(move || {
		transcribe_wav(spec, &root, Path::new(&wav_path), &lang)
	})
	.await
	.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::models::{LEGACY_MODELS, MODELS, model_dir};
	use std::ops::Range;
	use std::path::PathBuf;

	/// La tabella condivisa con `tests/dictation.test.ts`: le due funzioni (questa e `dictation.ts`) non possono dire cose diverse.
	fn tabella() -> serde_json::Value {
		serde_json::from_str(include_str!("../../tests/fixtures/modello-dettatura.json")).unwrap()
	}

	fn spec(id: &str) -> &'static ModelSpec {
		model_spec(id).expect("modello nel catalogo")
	}

	/// Una cartella di prova nuova, con un nome che non si ripete.
	fn cartella_di_prova(nome: &str) -> PathBuf {
		use std::sync::atomic::{AtomicU32, Ordering};
		static N: AtomicU32 = AtomicU32::new(0);
		let d = std::env::temp_dir().join(format!(
			"reasonance-stt-{nome}-{}-{}",
			std::process::id(),
			N.fetch_add(1, Ordering::Relaxed)
		));
		let _ = std::fs::remove_dir_all(&d);
		std::fs::create_dir_all(&d).unwrap();
		d
	}

	/// Installa «per finta» un modello: i file al peso giusto (sparsi, senza scrivere centinaia di MB) o, per un archivio,
	/// la sentinella e gli altri file dell'estrazione.
	fn installa_finto(base: &Path, id: &str) {
		let s = spec(id);
		let dir = model_dir(base, id);
		std::fs::create_dir_all(&dir).unwrap();
		for f in s.files {
			std::fs::File::create(dir.join(f.name)).unwrap().set_len(f.size).unwrap();
		}
		if let Some(a) = &s.archive {
			for f in std::iter::once(&a.sentinel).chain(a.others) {
				let p = dir.join(f);
				std::fs::create_dir_all(p.parent().unwrap()).unwrap();
				std::fs::write(p, b"finto").unwrap();
			}
		}
	}

	#[test]
	fn errori_parlanti_wav_illeggibile_e_modello_mancante() {
		let dir = cartella_di_prova("vuota");
		// WAV inesistente → errore sul WAV (il file si legge PRIMA di caricare il modello).
		let err = transcribe_wav(spec(WHISPER_TINY_ID), &dir, Path::new("/nessun/file.wav"), "it")
			.expect_err("deve fallire");
		assert!(err.contains("WAV non leggibile"), "errore parlante: {err}");
		// Cartella modello vuota → errore sul modello (campioni validi, modello assente), per ogni motore.
		for id in [WHISPER_TINY_ID, PARAKEET_ID, QWEN3_ID] {
			let err = transcribe_samples(spec(id), &dir, &[0.0f32; 16000], 16000, "it").expect_err("deve fallire");
			assert!(err.contains("mancante"), "{id}: errore parlante: {err}");
		}
		// La voce di lettura non è un modello di dettatura.
		let err = transcribe_samples(spec("supertonic-3-int8"), &dir, &[0.0f32; 16000], 16000, "it")
			.expect_err("deve fallire");
		assert!(err.contains("non è un modello di dettatura"), "errore parlante: {err}");
		let _ = std::fs::remove_dir_all(&dir);
	}

	// ----- la scelta del modello in base alla lingua (la stessa tabella di dictation.ts) -----

	#[test]
	fn le_lingue_di_parakeet_sono_le_25_della_tabella() {
		let t = tabella();
		let attese: Vec<&str> = t["lingueParakeet"].as_array().unwrap().iter().map(|l| l.as_str().unwrap()).collect();
		assert_eq!(attese.len(), 25);
		assert_eq!(LINGUE_PARAKEET.to_vec(), attese);
		let mut uniche = attese.clone();
		uniche.sort_unstable();
		uniche.dedup();
		assert_eq!(uniche.len(), 25, "nessuna lingua due volte");
		assert_eq!(t["parakeet"], PARAKEET_ID);
		assert_eq!(t["qwen3"], QWEN3_ID);
	}

	#[test]
	fn il_modello_della_lingua_come_dice_la_tabella() {
		for caso in tabella()["perLingua"].as_array().unwrap() {
			let (lingua, atteso) = (caso[0].as_str().unwrap(), caso[1].as_str().unwrap());
			assert_eq!(model_for_language(lingua), atteso, "lingua «{lingua}»");
		}
	}

	#[test]
	fn ogni_lingua_di_parakeet_prende_parakeet_e_le_altre_qwen3() {
		for l in LINGUE_PARAKEET {
			assert_eq!(model_for_language(l), PARAKEET_ID, "{l}");
			assert_eq!(model_for_language(&l.to_uppercase()), PARAKEET_ID, "{l} maiuscolo");
			assert_eq!(model_for_language(&format!("{l}-XX")), PARAKEET_ID, "{l} con la regione");
		}
		for l in ["zh", "ja", "ko", "vi", "ar", "hi", "tr", "th", "he", "id", "fa", "bn"] {
			assert_eq!(model_for_language(l), QWEN3_ID, "{l}");
		}
	}

	#[test]
	fn il_modello_da_usare_come_dice_la_tabella() {
		let t = tabella();
		assert_eq!(
			t["whisperDiPrima"].as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect::<Vec<_>>(),
			WHISPER_DI_PRIMA.to_vec()
		);
		for caso in t["scelta"].as_array().unwrap() {
			let lingua = caso["lingua"].as_str().unwrap();
			let installati: Vec<&str> = caso["installati"].as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
			assert_eq!(
				pick_model(lingua, &installati),
				caso["atteso"].as_str(),
				"lingua «{lingua}», installati {installati:?}"
			);
		}
	}

	// ----- dal catalogo al motore: il modello installato davvero -----

	#[test]
	fn resolve_usa_il_modello_della_lingua_e_ripiega_sul_whisper_installato() {
		let base = cartella_di_prova("resolve");
		// niente installato: errore parlante col modello che servirebbe
		let err = resolve_dictation_model(&base, None, "it").expect_err("niente installato");
		assert!(err.contains(PARAKEET_ID), "{err}");
		// solo un Whisper (chi l'aveva già): la dettatura lo usa ancora
		installa_finto(&base, WHISPER_TINY_ID);
		assert_eq!(resolve_dictation_model(&base, None, "it").unwrap().id, WHISPER_TINY_ID);
		installa_finto(&base, WHISPER_SMALL_ID);
		assert_eq!(resolve_dictation_model(&base, None, "it").unwrap().id, WHISPER_SMALL_ID);
		// arriva Parakeet: vince, e per il cinese no (Qwen3 non c'è: resta il Whisper)
		installa_finto(&base, PARAKEET_ID);
		assert_eq!(resolve_dictation_model(&base, None, "it").unwrap().id, PARAKEET_ID);
		assert_eq!(resolve_dictation_model(&base, None, "zh").unwrap().id, WHISPER_SMALL_ID);
		installa_finto(&base, QWEN3_ID);
		assert_eq!(resolve_dictation_model(&base, None, "zh").unwrap().id, QWEN3_ID);
		// il modello lo può dire la pagina: vale se è di dettatura e installato
		assert_eq!(resolve_dictation_model(&base, Some(PARAKEET_ID), "it").unwrap().id, PARAKEET_ID);
		assert_eq!(resolve_dictation_model(&base, Some(""), "zh").unwrap().id, QWEN3_ID, "vuoto = lo sceglie la lingua");
		assert!(resolve_dictation_model(&base, Some("supertonic-3-int8"), "it").unwrap_err().contains("non è un modello di dettatura"));
		assert!(resolve_dictation_model(&base, Some("non-esiste"), "it").unwrap_err().contains("sconosciuto"));
		let _ = std::fs::remove_dir_all(&base);
		let altra = cartella_di_prova("resolve-vuota");
		assert!(resolve_dictation_model(&altra, Some(QWEN3_ID), "zh").unwrap_err().contains("non installato"));
		let _ = std::fs::remove_dir_all(&altra);
	}

	#[test]
	fn i_motori_dei_modelli_di_dettatura_e_la_voce_non_ne_ha() {
		assert_eq!(motore_di(PARAKEET_ID), Some(Motore::TrasduttoreNemo));
		assert_eq!(motore_di(QWEN3_ID), Some(Motore::Qwen3));
		assert_eq!(motore_di(WHISPER_SMALL_ID), Some(Motore::Whisper));
		assert_eq!(motore_di(WHISPER_TINY_ID), Some(Motore::Whisper));
		assert_eq!(motore_di("supertonic-3-int8"), None);
		// ogni modello del catalogo è di dettatura o è la voce di lettura: nessuno resta senza motore per dimenticanza
		for m in MODELS.iter().chain(LEGACY_MODELS) {
			assert!(motore_di(m.id).is_some() || m.id == "supertonic-3-int8", "{} senza motore", m.id);
		}
	}

	#[test]
	fn la_configurazione_di_ogni_motore_ha_i_suoi_file_e_i_suoi_limiti() {
		let base = cartella_di_prova("config");
		for id in [PARAKEET_ID, QWEN3_ID] {
			installa_finto(&base, id);
		}
		let parakeet = spec(PARAKEET_ID);
		let c = configurazione(parakeet, &model_root(&base, parakeet), "it").unwrap().model_config;
		assert_eq!(c.model_type.as_deref(), Some("nemo_transducer"));
		assert!(c.transducer.encoder.unwrap().ends_with("sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/encoder.int8.onnx"));
		assert!(c.transducer.joiner.unwrap().ends_with("joiner.int8.onnx"));
		assert!(c.tokens.unwrap().ends_with("tokens.txt"));
		assert!(c.qwen3_asr.encoder.is_none() && c.whisper.encoder.is_none(), "una famiglia sola");

		let qwen3 = spec(QWEN3_ID);
		let c = configurazione(qwen3, &model_root(&base, qwen3), "zh").unwrap().model_config;
		assert!(c.qwen3_asr.conv_frontend.unwrap().ends_with("conv_frontend.onnx"));
		assert!(c.qwen3_asr.tokenizer.unwrap().ends_with("sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/tokenizer"));
		// i limiti di una dettatura lunga: i 128 token nuovi e le 512 posizioni di serie la taglierebbero
		assert_eq!(c.qwen3_asr.max_new_tokens, QWEN3_MAX_NEW_TOKENS);
		assert_eq!(c.qwen3_asr.max_total_len, QWEN3_MAX_TOTAL_LEN);
		assert!(c.qwen3_asr.max_new_tokens > OfflineQwen3ASRModelConfig::default().max_new_tokens);
		assert!(c.qwen3_asr.max_total_len > OfflineQwen3ASRModelConfig::default().max_total_len);
		assert!(c.qwen3_asr.max_total_len > c.qwen3_asr.max_new_tokens, "il totale comprende anche l'audio");
		assert!(c.transducer.encoder.is_none() && c.whisper.encoder.is_none(), "una famiglia sola");
		let _ = std::fs::remove_dir_all(&base);
	}

	/// Parole sbagliate su cento (o, a caratteri, caratteri: cinese, giapponese, coreano): distanza di Levenshtein fra il
	/// riferimento e la trascrizione, ripulite da maiuscole e punteggiatura, divisa per la lunghezza del riferimento.
	fn tasso_errore(riferimento: &str, trascritto: &str, a_caratteri: bool) -> f64 {
		let pezzi = |t: &str| -> Vec<String> {
			let pulito: String = t
				.to_lowercase()
				.chars()
				.map(|c| if c.is_alphanumeric() || c == '\'' { c } else { ' ' })
				.collect();
			if a_caratteri {
				pulito.chars().filter(|c| !c.is_whitespace()).map(|c| c.to_string()).collect()
			} else {
				pulito.split_whitespace().map(str::to_string).collect()
			}
		};
		let (r, h) = (pezzi(riferimento), pezzi(trascritto));
		let mut prima: Vec<usize> = (0..=h.len()).collect();
		for (i, rp) in r.iter().enumerate() {
			let mut ora = vec![i + 1];
			for (j, hp) in h.iter().enumerate() {
				ora.push((prima[j] + usize::from(rp != hp)).min(prima[j + 1] + 1).min(ora[j] + 1));
			}
			prima = ora;
		}
		prima[h.len()] as f64 / r.len().max(1) as f64
	}

	#[test]
	fn il_tasso_di_errore_della_prova_vera_conta_le_parole_e_i_caratteri() {
		assert_eq!(tasso_errore("il gatto dorme", "Il gatto dorme.", false), 0.0);
		assert!((tasso_errore("il gatto dorme", "il cane dorme", false) - 1.0 / 3.0).abs() < 1e-9);
		assert!((tasso_errore("il gatto dorme", "il gatto", false) - 1.0 / 3.0).abs() < 1e-9, "una parola mancante");
		assert_eq!(tasso_errore("今天天气很好", "今天天气很好。", true), 0.0);
		assert!((tasso_errore("今天天气很好", "今天天很好", true) - 1.0 / 6.0).abs() < 1e-9);
	}

	/// Picco di memoria del processo finora (VmHWM, KiB → MB): solo Linux, per riferire la memoria nelle prove vere.
	fn picco_memoria_mb() -> u64 {
		std::fs::read_to_string("/proc/self/status")
			.ok()
			.and_then(|s| {
				s.lines()
					.find(|l| l.starts_with("VmHWM:"))
					.and_then(|l| l.split_whitespace().nth(1)?.parse::<u64>().ok())
			})
			.map_or(0, |kib| kib / 1024)
	}

	/// Tempo di CPU del processo (utente + sistema, in secondi): con la macchina carica da altri l'orologio non dice quanto ha lavorato il modello.
	fn tempo_cpu_s() -> f64 {
		let s = std::fs::read_to_string("/proc/self/stat").unwrap_or_default();
		// dopo la parentesi che chiude il nome: lo stato, poi i campi (utime è il 14°, stime il 15°: indici 11 e 12 da qui)
		let campi: Vec<&str> = s.rsplit_once(')').map_or("", |(_, resto)| resto).split_whitespace().collect();
		let tick = |i: usize| campi.get(i).and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0);
		(tick(11) + tick(12)) / 100.0
	}

	fn variabile(nome: &str) -> Option<String> {
		std::env::var(nome).ok().filter(|v| !v.is_empty())
	}

	/// `REASONANCE_TEST_STT_LIMITI=totale/nuovi`: prova altri limiti di Qwen3 al posto dei nostri (per sceglierli: una misura per processo).
	fn limiti_dalla_variabile() -> Option<(i32, i32)> {
		variabile("REASONANCE_TEST_STT_LIMITI").map(|v| {
			let (t, n) = v.split_once('/').expect("totale/nuovi");
			(t.parse().expect("numero"), n.parse().expect("numero"))
		})
	}

	/// Il modello da provare per `lingua`, scaricato dalla fonte originale se manca (cache riusata), con la sua cartella.
	async fn modello_per_la_prova(lingua: &str) -> (&'static ModelSpec, PathBuf) {
		let base = variabile("REASONANCE_TEST_STT_DIR")
			.map(PathBuf::from)
			.unwrap_or_else(|| std::env::temp_dir().join("reasonance-stt-cache"));
		let id = variabile("REASONANCE_TEST_STT_MODEL").unwrap_or_else(|| model_for_language(lingua).to_string());
		let spec = model_spec(&id).expect("modello nel catalogo");
		let era_installato = model_installed(&base, spec);
		let inizio = std::time::Instant::now();
		crate::models::download_model(&base, spec, |r, t| {
			if r == t || r % (64 * 1024 * 1024) < 65536 {
				eprintln!("download: {}/{} MB", r / 1_048_576, t / 1_048_576);
			}
		})
		.await
		.expect("download del modello");
		assert!(model_installed(&base, spec));
		if !era_installato {
			// scaricato per davvero: peso e sha256 dell'archivio verificati dallo scaricatore (altrimenti sarebbe tornato un errore),
			// estratto, sentinella e altri file presenti
			eprintln!(
				"SCARICATO: {} in {:.0} s (peso e sha256 verificati, estratto, installato)",
				spec.id,
				inizio.elapsed().as_secs_f64()
			);
		}
		(spec, model_root(&base, spec))
	}

	/// COLLAUDO DAL VIVO (env-gated, come il collaudo Groq): trascrive un WAV vero col modello che la lingua chiede e lo
	/// confronta col testo di riferimento. Se il modello manca lo scarica dalla fonte originale (cache riusata: Parakeet
	/// 487 MB, Qwen3 879 MB). Richiede rete solo per il download.
	///   REASONANCE_TEST_STT=1
	///   REASONANCE_TEST_STT_WAV=/percorso/frase.wav              (obbligatorio)
	///   REASONANCE_TEST_STT_RIFERIMENTO="il testo detto"         (obbligatorio: ciò che la persona dice nel WAV)
	///   REASONANCE_TEST_STT_LANG=it                              (la lingua dell'app; default it: sceglie il modello)
	///   REASONANCE_TEST_STT_MAX_ERRORE=0.30                      (parole sbagliate per parola, a caratteri per zh/ja/ko)
	///   REASONANCE_TEST_STT_DIR=/cache/dir                       (base dei modelli: `models/<id>/…`; default temp)
	///   REASONANCE_TEST_STT_MODEL=whisper-small-int8             (opzionale: forza un modello invece di quello della lingua)
	///   REASONANCE_TEST_STT_LIMITI=2048/1024                     (opzionale, solo Qwen3: altri limiti al posto dei nostri)
	///   REASONANCE_TEST_STT_PEZZI=no                             (opzionale: tutto l'audio in un colpo solo, come prima dei pezzi)
	#[tokio::test(flavor = "multi_thread")]
	async fn collaudo_dal_vivo() {
		if std::env::var("REASONANCE_TEST_STT").is_err() {
			eprintln!("collaudo STT saltato (REASONANCE_TEST_STT non impostata)");
			return;
		}
		let wav = variabile("REASONANCE_TEST_STT_WAV").expect("REASONANCE_TEST_STT_WAV richiesta");
		let riferimento = variabile("REASONANCE_TEST_STT_RIFERIMENTO").expect("REASONANCE_TEST_STT_RIFERIMENTO richiesta");
		let lingua = variabile("REASONANCE_TEST_STT_LANG").unwrap_or_else(|| "it".to_string());
		let massimo: f64 = variabile("REASONANCE_TEST_STT_MAX_ERRORE").map_or(0.30, |v| v.parse().expect("numero"));
		let (spec, root) = modello_per_la_prova(&lingua).await;

		let mut config = configurazione(spec, &root, &lingua).expect("configurazione");
		if let Some((totale, nuovi)) = limiti_dalla_variabile() {
			config.model_config.qwen3_asr.max_total_len = totale;
			config.model_config.qwen3_asr.max_new_tokens = nuovi;
		}
		let onda = Wave::read(&wav).expect("WAV leggibile");
		// di serie come nell'app (a pezzi ai silenzi); `REASONANCE_TEST_STT_PEZZI=no` come prima dei pezzi (tutto in un colpo solo)
		let a_pezzi = variabile("REASONANCE_TEST_STT_PEZZI").as_deref() != Some("no");
		let pezzi = if a_pezzi {
			pezzi_ai_silenzi(onda.samples(), onda.sample_rate(), PEZZO_MAX_SECONDI).len()
		} else {
			1
		};
		let (inizio, cpu_prima) = (std::time::Instant::now(), tempo_cpu_s());
		let testo = if a_pezzi {
			decodifica_a_pezzi(&config, onda.samples(), onda.sample_rate())
		} else {
			decodifica_intero(&config, onda.samples(), onda.sample_rate())
		}
		.expect("trascrizione");
		let (secondi, cpu) = (inizio.elapsed().as_secs_f64(), tempo_cpu_s() - cpu_prima);
		let a_caratteri = matches!(lingua_base(&lingua).as_str(), "zh" | "ja" | "ko");
		let errore = tasso_errore(&riferimento, &testo, a_caratteri);
		eprintln!("MODELLO: {} (lingua «{lingua}»), {pezzi} pezz{}", spec.id, if pezzi == 1 { "o" } else { "i" });
		eprintln!("TRASCRITTO: {testo}");
		eprintln!("RIFERIMENTO: {riferimento}");
		eprintln!(
			"ERRORE: {:.1} % · {secondi:.1} s con il caricamento · CPU {cpu:.1} s · picco memoria del processo {} MB",
			errore * 100.0,
			picco_memoria_mb()
		);
		assert!(!testo.is_empty(), "trascrizione vuota");
		assert!(errore <= massimo, "troppi errori ({:.1} % > {:.1} %): {testo}", errore * 100.0, massimo * 100.0);
	}

	/// COLLAUDO DAL VIVO, dettatura lunga di Qwen3-ASR (env-gated): tutto l'audio in un colpo solo coi limiti di serie del motore (128
	/// token nuovi, 512 posizioni) si taglia; a pezzi ai silenzi (`PEZZO_MAX_SECONDI`) coi nostri limiti (`QWEN3_MAX_*`) arriva in fondo.
	/// Stesse variabili di `collaudo_dal_vivo` con un WAV lungo (almeno 60 s di parlato vero) e il suo riferimento.
	///   REASONANCE_TEST_STT_LUNGA=1
	///   REASONANCE_TEST_STT_LIMITI=2048/1024                     (opzionale: prova altri limiti al posto dei nostri)
	#[tokio::test(flavor = "multi_thread")]
	async fn collaudo_dal_vivo_qwen3_dettatura_lunga() {
		if std::env::var("REASONANCE_TEST_STT_LUNGA").is_err() {
			eprintln!("collaudo della dettatura lunga saltato (REASONANCE_TEST_STT_LUNGA non impostata)");
			return;
		}
		let wav = variabile("REASONANCE_TEST_STT_WAV").expect("REASONANCE_TEST_STT_WAV richiesta");
		let riferimento = variabile("REASONANCE_TEST_STT_RIFERIMENTO").expect("REASONANCE_TEST_STT_RIFERIMENTO richiesta");
		let lingua = variabile("REASONANCE_TEST_STT_LANG").unwrap_or_else(|| "zh".to_string());
		let massimo: f64 = variabile("REASONANCE_TEST_STT_MAX_ERRORE").map_or(0.30, |v| v.parse().expect("numero"));
		assert_eq!(model_for_language(&lingua), QWEN3_ID, "questa prova è per le lingue di Qwen3");
		let (spec, root) = modello_per_la_prova(&lingua).await;
		let onda = Wave::read(&wav).expect("WAV leggibile");
		let durata = onda.samples().len() as f64 / f64::from(onda.sample_rate());
		let a_caratteri = matches!(lingua_base(&lingua).as_str(), "zh" | "ja" | "ko");

		let prova = |limiti: Option<(i32, i32)>, a_pezzi: bool| {
			let mut config = configurazione(spec, &root, &lingua).expect("configurazione");
			if let Some((totale, nuovi)) = limiti {
				config.model_config.qwen3_asr.max_total_len = totale;
				config.model_config.qwen3_asr.max_new_tokens = nuovi;
			}
			let inizio = std::time::Instant::now();
			let testo = if a_pezzi {
				decodifica_a_pezzi(&config, onda.samples(), onda.sample_rate())
			} else {
				decodifica_intero(&config, onda.samples(), onda.sample_rate())
			}
			.expect("trascrizione");
			(testo, inizio.elapsed().as_secs_f64())
		};
		let (di_serie, t_serie) = prova(Some((512, 128)), false);
		let errore_serie = tasso_errore(&riferimento, &di_serie, a_caratteri);
		eprintln!("AUDIO: {durata:.1} s · riferimento {} caratteri", riferimento.chars().count());
		eprintln!(
			"TUTTO IN UN COLPO, LIMITI DI SERIE (512/128): {:.1} % di errore, {} caratteri, {t_serie:.1} s",
			errore_serie * 100.0,
			di_serie.chars().count()
		);
		let altri = limiti_dalla_variabile();
		let (nostro, t_nostro) = prova(altri, true);
		let errore = tasso_errore(&riferimento, &nostro, a_caratteri);
		let (totale, nuovi) = altri.unwrap_or((QWEN3_MAX_TOTAL_LEN, QWEN3_MAX_NEW_TOKENS));
		eprintln!(
			"A PEZZI ({} pezzi), LIMITI {totale}/{nuovi}: {:.1} % di errore, {} caratteri, {t_nostro:.1} s · picco memoria {} MB",
			pezzi_ai_silenzi(onda.samples(), onda.sample_rate(), PEZZO_MAX_SECONDI).len(),
			errore * 100.0,
			nostro.chars().count(),
			picco_memoria_mb()
		);
		eprintln!("TRASCRITTO: {nostro}");
		assert!(durata >= 60.0, "serve parlato di almeno 60 s (questo ne ha {durata:.1})");
		assert!(errore <= massimo, "troppi errori ({:.1} % > {:.1} %): {nostro}", errore * 100.0, massimo * 100.0);
		assert!(
			nostro.chars().count() >= di_serie.chars().count(),
			"a pezzi non si deve tagliare più che in un colpo solo coi limiti di serie"
		);
	}

	/// COLLAUDO DAL VIVO, IL PEZZO CHE QWEN3-ASR LASCIA VUOTO (env-gated): ogni `<nome>.wav` della cartella, col suo `<nome>.txt` (ciò che dice),
	/// si trascrive come l'app (`decodifica_a_pezzi`) e deve venire con poco errore e con più di 40 caratteri; e, se il primo tentativo del
	/// modello da solo è quasi vuoto (`pezzo_quasi_vuoto`: è il difetto, e dipende dall'audio al campione e dai fili), la rete deve averlo
	/// recuperato. I due pezzi veri (25 s di cinese con un rumore d'ufficio a 5 dB e di caffè a 10 dB, che Qwen3 trascrive «提纲» e «提问题：»)
	/// stanno in `documenti/misure-voce-2026-12/qwen3-pezzo-vuoto-2026-12-09/audio/`; con il pezzo pulito accanto, che non scatta.
	///   REASONANCE_TEST_STT_VUOTO=/cartella/con/i/wav
	///   REASONANCE_TEST_STT_DIR=/cache/dir                       (base dei modelli: `models/<id>/…`; il modello è quello del cinese)
	#[tokio::test(flavor = "multi_thread")]
	async fn collaudo_dal_vivo_qwen3_pezzo_vuoto() {
		let Some(cartella) = variabile("REASONANCE_TEST_STT_VUOTO") else {
			eprintln!("collaudo del pezzo vuoto saltato (REASONANCE_TEST_STT_VUOTO non impostata)");
			return;
		};
		let (spec, root) = modello_per_la_prova("zh").await;
		assert_eq!(spec.id, QWEN3_ID, "il difetto è di Qwen3");
		let config = configurazione(spec, &root, "zh").expect("configurazione");
		let recognizer = OfflineRecognizer::create(&config).expect("modello caricabile");
		let mut wav: Vec<PathBuf> = std::fs::read_dir(&cartella)
			.expect("cartella leggibile")
			.flatten()
			.map(|e| e.path())
			.filter(|p| p.extension().is_some_and(|x| x == "wav"))
			.collect();
		wav.sort();
		assert!(!wav.is_empty(), "nessun WAV in {cartella}");
		let mut recuperati = 0;
		for p in &wav {
			let onda = Wave::read(&p.to_string_lossy()).expect("WAV leggibile");
			let detto = std::fs::read_to_string(p.with_extension("txt")).expect("riferimento");
			let primo = decodifica_pezzo(&recognizer, onda.samples(), onda.sample_rate()).expect("primo tentativo");
			let vuoto = pezzo_quasi_vuoto(onda.samples(), onda.sample_rate(), &primo);
			let testo = decodifica_a_pezzi(&config, onda.samples(), onda.sample_rate()).expect("trascrizione");
			let errore = tasso_errore(&detto, &testo, true);
			eprintln!(
				"{}: primo tentativo {} caratteri{} → app {} caratteri, errore {:.1} %\n   «{primo}»\n   «{testo}»",
				p.file_name().unwrap().to_string_lossy(),
				caratteri_del_testo(&primo),
				if vuoto { " (QUASI VUOTO)" } else { "" },
				caratteri_del_testo(&testo),
				errore * 100.0
			);
			assert!(caratteri_del_testo(&testo) > 40, "{p:?}: il pezzo è rimasto vuoto: «{testo}»");
			assert!(errore < 0.25, "{p:?}: troppi errori ({:.1} %): {testo}", errore * 100.0);
			if vuoto {
				recuperati += 1;
				assert_ne!(testo, primo, "{p:?}: il pezzo era quasi vuoto e la rete non l'ha toccato");
			}
		}
		eprintln!("pezzi quasi vuoti recuperati dalla rete: {recuperati} su {}", wav.len());
	}

	/// COLLAUDO DAL VIVO, DETTATURA NEL RUMORE (env-gated): una lista di prove in un processo solo (il modello si carica una volta e i
	/// pezzi uguali non si trascrivono due volte). Ogni riga della lista, separata da tabulazioni: `id`, `metodo` (una etichetta che
	/// ricompare nell'uscita), `wav`, `riferimento.txt` (il testo detto), `tagli` (campioni dove spezzare, separati da virgole; vuoto =
	/// i tagli dell'app, `pezzi_ai_silenzi`). Per ogni riga scrive una riga JSON: tagli usati, testo, i testi dei singoli pezzi, errore (`tasso_errore`) e tempo.
	/// Serve a confrontare tagli diversi sullo stesso audio (parlato vero più rumore vero, `voice-spec.md` §3).
	///   REASONANCE_TEST_STT_LISTA=/percorso/lista.tsv          (obbligatoria)
	///   REASONANCE_TEST_STT_USCITA=/percorso/uscita.jsonl       (obbligatoria; si aggiunge in fondo, e le righe già fatte si saltano)
	///   REASONANCE_TEST_STT_LANG, _DIR, _MODEL                  (come `collaudo_dal_vivo`)
	///   REASONANCE_TEST_STT_PAROLE=1                            (opzionale: aggiunge i token con inizio e durata, se il modello li dà)
	///   REASONANCE_TEST_STT_RETE=no                             (opzionale: il testo senza la rete del pezzo quasi vuoto; di serie c'è, come nell'app)
	///
	/// Per ogni pezzo la prova trascrive come l'app e poi, se `pezzo_quasi_vuoto`, ritrascrive in due metà (`ritrascrivi_se_quasi_vuoto`): la
	/// riga JSON ha `testo` (con la rete, o senza se `RETE=no`), `testo_senza_rete`, `errore_senza_rete`, e `dettaglio` con un elemento per
	/// pezzo (caratteri e secondi del primo tentativo, `scattata`, caratteri e secondi della ritrascrizione), da cui si fanno prima e dopo.
	#[tokio::test(flavor = "multi_thread")]
	async fn collaudo_dal_vivo_nel_rumore() {
		let Some(lista) = variabile("REASONANCE_TEST_STT_LISTA") else {
			eprintln!("collaudo nel rumore saltato (REASONANCE_TEST_STT_LISTA non impostata)");
			return;
		};
		let uscita = variabile("REASONANCE_TEST_STT_USCITA").expect("REASONANCE_TEST_STT_USCITA richiesta");
		let lingua = variabile("REASONANCE_TEST_STT_LANG").unwrap_or_else(|| "it".to_string());
		let con_parole = variabile("REASONANCE_TEST_STT_PAROLE").is_some();
		let a_caratteri = matches!(lingua_base(&lingua).as_str(), "zh" | "ja" | "ko");
		let (spec, root) = modello_per_la_prova(&lingua).await;
		let config = configurazione(spec, &root, &lingua).expect("configurazione");
		let recognizer = OfflineRecognizer::create(&config).expect("modello caricabile");
		let gia: std::collections::HashSet<String> = std::fs::read_to_string(&uscita)
			.unwrap_or_default()
			.lines()
			.filter_map(|r| serde_json::from_str::<serde_json::Value>(r).ok())
			.filter_map(|v| Some(format!("{}\t{}", v["id"].as_str()?, v["metodo"].as_str()?)))
			.collect();
		let mut fuori = std::fs::OpenOptions::new().create(true).append(true).open(&uscita).expect("file di uscita");
		// il testo (e i token) di ogni pezzo già trascritto: (wav, da, a) → risultato
		struct Pezzo {
			testo: String,
			token: Vec<(String, f32, f32)>,
			secondi: f64,
			scattata: bool,
			rete: Option<String>,
			secondi_rete: f64,
		}
		let con_rete = variabile("REASONANCE_TEST_STT_RETE").as_deref() != Some("no");
		let mut memoria: std::collections::HashMap<(String, usize, usize), Pezzo> = Default::default();
		let mut onde: std::collections::HashMap<String, (Vec<f32>, i32)> = Default::default();
		let righe: Vec<String> = std::fs::read_to_string(&lista).expect("lista leggibile").lines().map(str::to_string).collect();
		eprintln!("LISTA: {} prove, modello {}", righe.len(), spec.id);
		for riga in righe {
			use std::io::Write;
			let c: Vec<&str> = riga.split('\t').collect();
			assert!(c.len() >= 4, "riga della lista: id, metodo, wav, riferimento[, tagli]: {riga}");
			let (id, metodo, wav, rif) = (c[0], c[1], c[2], c[3]);
			if gia.contains(&format!("{id}\t{metodo}")) {
				continue;
			}
			if !onde.contains_key(wav) {
				let w = Wave::read(wav).expect("WAV leggibile");
				onde.insert(wav.to_string(), (w.samples().to_vec(), w.sample_rate()));
			}
			let (campioni, rate) = &onde[wav];
			let pezzi: Vec<Range<usize>> = match c.get(4).filter(|t| !t.is_empty()) {
				None => pezzi_ai_silenzi(campioni, *rate, PEZZO_MAX_SECONDI),
				Some(t) => {
					let (mut v, mut inizio) = (Vec::new(), 0);
					for fine in t.split(',').map(|x| x.parse::<usize>().expect("campioni")) {
						v.push(inizio..fine);
						inizio = fine;
					}
					v.push(inizio..campioni.len());
					v
				}
			};
			let inizio = std::time::Instant::now();
			let (mut testi, mut testi_senza_rete, mut dettaglio) = (Vec::new(), Vec::new(), Vec::new());
			let mut parole = Vec::new();
			for p in &pezzi {
				let chiave = (wav.to_string(), p.start, p.end);
				if !memoria.contains_key(&chiave) {
					let t0 = std::time::Instant::now();
					let stream = recognizer.create_stream();
					stream.accept_waveform(*rate, &campioni[p.clone()]);
					recognizer.decode(&stream);
					let r = stream.get_result().expect("risultato");
					let secondi = t0.elapsed().as_secs_f64();
					let tempi = r.timestamps.clone().unwrap_or_default();
					let durate = r.durations.clone().unwrap_or_default();
					let token = r
						.tokens
						.iter()
						.enumerate()
						.map(|(i, t)| (t.clone(), tempi.get(i).copied().unwrap_or(-1.0), durate.get(i).copied().unwrap_or(-1.0)))
						.collect();
					let testo = r.text.trim().to_string();
					// la rete dell'app, sullo stesso pezzo e con lo stesso modello già caricato
					let t1 = std::time::Instant::now();
					let scattata = pezzo_quasi_vuoto(&campioni[p.clone()], *rate, &testo);
					let rete = ritrascrivi_se_quasi_vuoto(&campioni[p.clone()], *rate, &testo, |meta| decodifica_pezzo(&recognizer, meta, *rate))
						.expect("ritrascrizione");
					let secondi_rete = if scattata { t1.elapsed().as_secs_f64() } else { 0.0 };
					memoria.insert(chiave.clone(), Pezzo { testo, token, secondi, scattata, rete, secondi_rete });
				}
				let pezzo = &memoria[&chiave];
				testi_senza_rete.push(pezzo.testo.clone());
				testi.push(if con_rete { pezzo.rete.clone().unwrap_or_else(|| pezzo.testo.clone()) } else { pezzo.testo.clone() });
				dettaglio.push(serde_json::json!({
					"da": p.start, "a": p.end, "caratteri": caratteri_del_testo(&pezzo.testo), "secondi": pezzo.secondi,
					"scattata": pezzo.scattata, "ritrascritto": pezzo.rete.is_some(),
					"caratteri_dopo": pezzo.rete.as_deref().map(caratteri_del_testo), "secondi_rete": pezzo.secondi_rete,
					"testo_dopo": pezzo.rete,
				}));
				if con_parole {
					let da = p.start as f64 / f64::from(*rate);
					parole.extend(pezzo.token.iter().map(|(t, ts, d)| serde_json::json!([t, f64::from(*ts) + da, d])));
				}
			}
			let testo = unisci_testi(&testi);
			let riferimento = std::fs::read_to_string(rif).expect("riferimento leggibile");
			let errore = tasso_errore(&riferimento, &testo, a_caratteri);
			let testo_senza_rete = unisci_testi(&testi_senza_rete);
			let mut v = serde_json::json!({
				"id": id, "metodo": metodo, "pezzi": pezzi.len(), "tagli": pezzi.iter().skip(1).map(|p| p.start).collect::<Vec<_>>(),
				"testo": testo, "testi": testi, "errore": errore, "secondi": inizio.elapsed().as_secs_f64(), "modello": spec.id,
				"testo_senza_rete": testo_senza_rete, "errore_senza_rete": tasso_errore(&riferimento, &testo_senza_rete, a_caratteri),
				"dettaglio": dettaglio,
			});
			if con_parole {
				v["parole"] = serde_json::Value::Array(parole);
			}
			writeln!(fuori, "{v}").expect("scrittura");
			eprintln!("{id} [{metodo}] {} pezzi, errore {:.1} %", pezzi.len(), errore * 100.0);
		}
		eprintln!("picco memoria del processo {} MB", picco_memoria_mb());
	}

	// ----- un pezzo che il modello lascia (quasi) vuoto: la rete (RSNNC/reasonance, Qwen3 «pezzo vuoto», 09/12/2026) -----

	use crate::taglio::tests::{Fondo, segnale};
	use std::cell::RefCell;

	const R16: i32 = 16_000;

	/// 20 s di parlato (10 s, 1 s di pausa, 10 s): un pezzo vero ha sempre una pausa, ed è rispetto alla pausa che si conta il parlato.
	fn venti_secondi(rumore: Option<(Fondo, f32)>) -> Vec<f32> {
		segnale(&[(10.0, true), (1.0, false), (10.0, true)], R16, rumore)
	}

	#[test]
	fn un_pezzo_con_molto_parlato_e_quasi_nessun_testo_e_quasi_vuoto() {
		let parlato = venti_secondi(None);
		assert!(pezzo_quasi_vuoto(&parlato, R16, ""), "nessun testo");
		assert!(pezzo_quasi_vuoto(&parlato, R16, "提纲"), "due caratteri su 20 s: il caso vero");
		assert!(pezzo_quasi_vuoto(&parlato, R16, "。。。 …"), "la punteggiatura non è testo");
		assert!(pezzo_quasi_vuoto(&parlato, R16, &"a".repeat(15)), "sotto 1 carattere per secondo di parlato (20 s)");
		assert!(!pezzo_quasi_vuoto(&parlato, R16, &"a".repeat(25)), "da 1 carattere al secondo in su il pezzo c'è");
		assert!(!pezzo_quasi_vuoto(&parlato, R16, &"这".repeat(70)), "un pezzo di cinese vero: 70 caratteri");
	}

	#[test]
	fn un_pezzo_senza_parlato_o_con_poco_parlato_non_e_quasi_vuoto() {
		// 3 s di parlato non bastano (la soglia è 4 s); 2 s nemmeno
		for s in [segnale(&[(2.0, true), (8.0, false)], R16, None), segnale(&[(3.0, true), (8.0, false)], R16, None)] {
			assert!(!pezzo_quasi_vuoto(&s, R16, ""), "poco parlato: niente da ritrascrivere");
		}
		// solo rumore (una ventola, la strada, un soffio) e nessun testo: è giusto che sia vuoto
		for tipo in [Fondo::Bianco, Fondo::Ronzio, Fondo::Marrone] {
			let s = segnale(&[(20.0, false)], R16, Some((tipo, 0.1)));
			assert!(!pezzo_quasi_vuoto(&s, R16, ""), "{tipo:?}: solo rumore");
		}
		assert!(!pezzo_quasi_vuoto(&[], R16, ""));
	}

	#[test]
	fn il_parlato_nel_rumore_vale_come_il_parlato_pulito() {
		// un rumore che a volte copre mezzo parlato (il tono di prova non ha la dinamica del parlato vero: a 5 dB di rapporto ne resta
		// metà) lascia comunque molto più dei 4 s che servono
		for rumore in [(Fondo::Bianco, 0.05), (Fondo::Ronzio, 0.19), (Fondo::Marrone, 0.19)] {
			let s = venti_secondi(Some(rumore));
			assert!(pezzo_quasi_vuoto(&s, R16, "提纲"), "{rumore:?}");
			assert!(!pezzo_quasi_vuoto(&s, R16, &"这".repeat(60)), "{rumore:?}");
		}
	}

	/// Un decodificatore finto: registra quanti campioni gli arrivano a ogni chiamata e risponde con i testi dati, uno per chiamata.
	fn finto<'a>(
		chiamate: &'a RefCell<Vec<usize>>,
		risposte: &'a [Result<&'a str, &'a str>],
	) -> impl Fn(&[f32]) -> Result<String, String> + 'a {
		move |campioni| {
			let i = chiamate.borrow().len();
			chiamate.borrow_mut().push(campioni.len());
			risposte[i].map(str::to_string).map_err(str::to_string)
		}
	}

	#[test]
	fn un_pezzo_che_c_e_non_si_ritrascrive() {
		let s = venti_secondi(None);
		let chiamate = RefCell::new(Vec::new());
		let r = ritrascrivi_se_quasi_vuoto(&s, R16, &"这".repeat(60), finto(&chiamate, &[])).unwrap();
		assert_eq!(r, None);
		assert!(chiamate.borrow().is_empty(), "il modello non si chiama di nuovo");
	}

	#[test]
	fn un_pezzo_quasi_vuoto_si_ritrascrive_in_due_meta_che_coprono_tutto() {
		let s = segnale(&[(10.0, true), (1.0, false), (14.0, true)], R16, Some((Fondo::Ronzio, 0.1)));
		let chiamate = RefCell::new(Vec::new());
		let r = ritrascrivi_se_quasi_vuoto(&s, R16, "提纲", finto(&chiamate, &[Ok("这被称为化学物质的pH值。"), Ok("你可以用红甘蓝汁制作指示剂。")]))
			.unwrap();
		assert_eq!(r.as_deref(), Some("这被称为化学物质的pH值。你可以用红甘蓝汁制作指示剂。"), "cinese: niente spazio fra le metà");
		let c = chiamate.borrow();
		assert_eq!(c.len(), 2, "due metà, una volta sola");
		assert_eq!(c[0] + c[1], s.len(), "le metà coprono tutto il pezzo, senza buchi né sovrapposizioni");
		assert!(c[0] >= s.len() / 3 && c[1] >= s.len() / 3, "ogni metà dura almeno un terzo: {c:?}");
	}

	#[test]
	fn se_la_ritrascrizione_non_ha_piu_testo_si_tiene_il_primo_tentativo() {
		let s = venti_secondi(None);
		for (prima, seconda) in [("", ""), ("提", "纲"), ("提纲", "。。")] {
			let chiamate = RefCell::new(Vec::new());
			let r = ritrascrivi_se_quasi_vuoto(&s, R16, "提纲", finto(&chiamate, &[Ok(prima), Ok(seconda)])).unwrap();
			assert_eq!(r, None, "«{prima}» + «{seconda}» non ha più di «提纲»");
			assert_eq!(chiamate.borrow().len(), 2);
		}
	}

	#[test]
	fn l_errore_del_modello_durante_la_ritrascrizione_arriva_a_chi_ha_chiamato() {
		let s = venti_secondi(None);
		let chiamate = RefCell::new(Vec::new());
		let r = ritrascrivi_se_quasi_vuoto(&s, R16, "", finto(&chiamate, &[Ok("uno"), Err("il modello si è rotto")]));
		assert_eq!(r.unwrap_err(), "il modello si è rotto");
	}

	// ----- il testo dei pezzi (i tagli stanno in `taglio.rs`) -----

	#[test]
	fn i_testi_dei_pezzi_si_uniscono_con_uno_spazio_e_senza_dove_la_lingua_non_lo_scrive() {
		let t = |v: &[&str]| unisci_testi(&v.iter().map(|s| s.to_string()).collect::<Vec<_>>());
		assert_eq!(t(&["Il blog è uno strumento.", "Sotto il ponte."]), "Il blog è uno strumento. Sotto il ponte.");
		assert_eq!(t(&["  uno ", "", "due  ", "   ", "tre"]), "uno due tre", "i pezzi vuoti non contano");
		assert_eq!(t(&["今天天气很好。", "我们去公园。"]), "今天天气很好。我们去公园。", "cinese: niente spazio");
		assert_eq!(t(&["こんにちは。", "お元気ですか。"]), "こんにちは。お元気ですか。", "giapponese: niente spazio");
		assert_eq!(t(&["그는 말했다.", "그리고 갔다."]), "그는 말했다. 그리고 갔다.", "coreano: si scrivono gli spazi");
		assert_eq!(t(&["这是 recep", "tayyip 说的"]), "这是 recep tayyip 说的", "dentro il testo gli spazi restano");
		assert_eq!(t(&["说完了。", "OK done."]), "说完了。OK done.", "il cinese a un lato basta");
		assert_eq!(t(&[]), "");
	}
}
