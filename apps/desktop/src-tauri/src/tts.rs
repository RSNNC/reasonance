//! Lettura ad alta voce (TTS) — voce #5.
//!
//! Due motori, una sola coppia di comandi (`tts_speak`/`tts_stop`):
//! - **Kokoro (neurale, Fetta 2)**: se il modello è installato (gestore modelli), la voce
//!   scelta dall'utente al test d'ascolto. Gira in un THREAD DEDICATO che possiede
//!   `OfflineTts` (caricamento pigro, ~1-2s la prima volta) e l'uscita audio rodio
//!   (`OutputStream` non è `Send`); i comandi arrivano via canale.
//! - **Voce di sistema (Fetta 0)**: fallback zero-download via crate `tts`
//!   (speech-dispatcher / AVSpeech / WinRT) quando il modello non c'è o il neurale fallisce.

use crate::parola;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::Mutex;
use tts::Tts;

enum NeuralCmd {
	Speak {
		text: String,
		lang: String,
		dir: PathBuf,
		reply: mpsc::Sender<Result<(), String>>,
	},
	Stop,
}

pub struct TtsState {
	system: Mutex<Option<Tts>>,
	neural: Mutex<Option<mpsc::Sender<NeuralCmd>>>,
}

impl Default for TtsState {
	fn default() -> Self {
		Self {
			system: Mutex::new(None),
			neural: Mutex::new(None),
		}
	}
}

/// Crea il motore Supertonic-3 dalla cartella del modello (estratta dall'archivio del
/// manifest). La LINGUA non sta nella config: si passa a ogni sintesi via `extra["lang"]`
/// (lezione del collaudo: il default del motore è "en" — senza flag leggeva l'italiano in
/// modalità inglese, esattamente ciò che l'orecchio dell'utente aveva colto).
fn create_supertonic(model_dir: &Path) -> Result<sherpa_onnx::OfflineTts, String> {
	use sherpa_onnx::{
		OfflineTts, OfflineTtsConfig, OfflineTtsModelConfig, OfflineTtsSupertonicModelConfig,
	};
	// La cartella estratta si SCOPRE (niente nome-versione hardcoded).
	let root = std::fs::read_dir(model_dir)
		.map_err(|e| e.to_string())?
		.flatten()
		.map(|e| e.path())
		.find(|p| p.join("tts.json").exists())
		.ok_or_else(|| parola!("rust_tts_cartella_non_trovata"))?;
	let p = |name: &str| -> Option<String> { Some(root.join(name).to_string_lossy().into_owned()) };
	let config = OfflineTtsConfig {
		model: OfflineTtsModelConfig {
			supertonic: OfflineTtsSupertonicModelConfig {
				duration_predictor: p("duration_predictor.int8.onnx"),
				text_encoder: p("text_encoder.int8.onnx"),
				tts_json: p("tts.json"),
				unicode_indexer: p("unicode_indexer.bin"),
				vector_estimator: p("vector_estimator.int8.onnx"),
				vocoder: p("vocoder.int8.onnx"),
				voice_style: p("voice.bin"),
			},
			num_threads: (std::thread::available_parallelism()
				.map(|n| n.get())
				.unwrap_or(2)
				.min(4)) as i32,
			..Default::default()
		},
		..Default::default()
	};
	OfflineTts::create(&config).ok_or_else(|| parola!("rust_tts_modello_non_caricabile"))
}

/// Spezza il testo in frasi per la sintesi INCREMENTALE: la lettura parte dopo la prima
/// frase invece che a sintesi completa (RTF ~1: una risposta lunga richiederebbe minuti).
fn split_sentences(text: &str) -> Vec<String> {
	let mut out = Vec::new();
	let mut cur = String::new();
	for ch in text.chars() {
		cur.push(ch);
		if matches!(ch, '.' | '!' | '?' | '\n' | ':' | ';') && cur.trim().len() > 2 {
			out.push(std::mem::take(&mut cur));
		}
	}
	if !cur.trim().is_empty() {
		out.push(cur);
	}
	out
}

/// Il thread della voce neurale: possiede motore e uscita audio, serve i comandi dal canale.
/// La sintesi è FRASE-PER-FRASE: ogni frase viene accodata all'uscita appena pronta (la
/// riproduzione parte subito) e tra una frase e l'altra si controlla il canale — uno Stop o
/// una lettura nuova interrompono quella in corso senza aspettare la fine.
fn neural_thread(rx: mpsc::Receiver<NeuralCmd>) {
	use sherpa_onnx::GenerationConfig;
	let mut engine: Option<sherpa_onnx::OfflineTts> = None;
	// rodio 0.23: l'uscita è un `MixerDeviceSink` (prima: OutputStream + handle) e ciò che suona è un
	// `Player` collegato al suo mixer (prima: Sink).
	let mut output: Option<rodio::MixerDeviceSink> = None;
	let mut sink: Option<rodio::Player> = None;
	let mut pending: Option<NeuralCmd> = None;
	loop {
		let cmd = match pending.take() {
			Some(c) => c,
			None => match rx.recv() {
				Ok(c) => c,
				Err(_) => break, // app in chiusura
			},
		};
		match cmd {
			NeuralCmd::Stop => {
				if let Some(s) = &sink {
					s.stop();
				}
			}
			NeuralCmd::Speak {
				text,
				lang,
				dir,
				reply,
			} => {
				// Prepara motore e uscita; l'esito (Ok = riproduzione avviata) parte dopo
				// la PRIMA frase sintetizzata, non a fine testo.
				let prepared = (|| -> Result<(), String> {
					if engine.is_none() {
						engine = Some(create_supertonic(&dir)?);
					}
					if output.is_none() {
						if crate::audio::predefinito_nel_nulla(crate::audio::Verso::Uscita) {
							return Err(parola!("rust_audio_uscita_nel_nulla"));
						}
						output = Some(
							rodio::DeviceSinkBuilder::open_default_sink()
								.map_err(|e| parola!("rust_tts_uscita_audio", e = e))?,
						);
					}
					Ok(())
				})();
				if let Err(e) = prepared {
					let _ = reply.send(Err(e));
					continue;
				}
				let tts = engine.as_ref().expect("appena creato");
				let uscita = output.as_ref().expect("appena creato");
				if let Some(s) = &sink {
					s.stop(); // una lettura nuova interrompe la precedente
				}
				let s = rodio::Player::connect_new(uscita.mixer());
				let mut extra = std::collections::HashMap::new();
				extra.insert(
					"lang".to_string(),
					serde_json::Value::String(lang.clone()),
				);
				// 10 passi di denoising (default 5): «obiettivamente meglio» all'ascolto utente,
				// costo CPU irrisorio (RTF resta ampiamente sotto 1). FP32 testato: nessuna
				// differenza percepita → si resta su int8.
				extra.insert(
					"num_steps".to_string(),
					serde_json::Value::Number(10.into()),
				);
				let gen_cfg = GenerationConfig {
					sid: 0,
					speed: 1.0,
					extra: Some(extra),
					..Default::default()
				};
				let mut reply = Some(reply);
				'sentences: for sentence in split_sentences(&text) {
					match tts.generate_with_config(&sentence, &gen_cfg, None::<fn(&[f32], f32) -> bool>)
					{
						Some(audio) if !audio.samples().is_empty() => {
							// rodio 0.23 vuole canali e frequenza NON nulli (NonZero): una frequenza
							// zero è un modello rotto, e la frase si salta invece di andare in panic.
							let Some(frequenza) = std::num::NonZeroU32::new(audio.sample_rate() as u32)
							else {
								continue;
							};
							s.append(rodio::buffer::SamplesBuffer::new(
								std::num::NonZeroU16::MIN,
								frequenza,
								audio.samples().to_vec(),
							));
							// Prima frase in riproduzione → il chiamante è servito.
							if let Some(r) = reply.take() {
								let _ = r.send(Ok(()));
							}
						}
						_ => {} // frase non sintetizzabile (es. solo simboli): salta
					}
					// Comando in coda (Stop o lettura nuova)? Interrompi QUESTA lettura.
					if let Ok(next) = rx.try_recv() {
						s.stop();
						pending = Some(next);
						break 'sentences;
					}
				}
				if let Some(r) = reply.take() {
					let _ = r.send(Err(parola!("rust_tts_nessuna_frase")));
				}
				sink = Some(s);
			}
		}
	}
}

/// Inoltra la lettura al thread neurale SE il modello Kokoro è installato.
/// Ritorna `Ok(None)` se il modello non c'è (si passa al fallback), `Ok(Some(rx))` con il
/// canale su cui arriverà l'esito della sintesi.
fn try_send_neural(
	state: &TtsState,
	app: &tauri::AppHandle,
	text: &str,
	lang: &str,
) -> Result<Option<mpsc::Receiver<Result<(), String>>>, String> {
	use tauri::Manager;
	let spec = crate::models::model_spec("supertonic-3-int8").expect("voce nel manifest");
	let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
	if !crate::models::model_installed(&base, spec) {
		return Ok(None);
	}
	let dir = crate::models::model_dir(&base, spec.id);
	let mut guard = state.neural.lock().map_err(|_| "stato voce occupato".to_string())?;
	if guard.is_none() {
		let (tx, rx) = mpsc::channel();
		std::thread::spawn(move || neural_thread(rx));
		*guard = Some(tx);
	}
	let tx = guard.as_ref().expect("appena creato").clone();
	drop(guard);
	let (reply_tx, reply_rx) = mpsc::channel();
	tx.send(NeuralCmd::Speak {
		text: text.to_string(),
		lang: lang.to_string(),
		dir,
		reply: reply_tx,
	})
	.map_err(|_| "thread voce non attivo".to_string())?;
	Ok(Some(reply_rx))
}

/// Esegue `f` sull'istanza della voce di SISTEMA, creandola alla prima chiamata.
/// La voce viene allineata alla LINGUA dell'app (collaudo utente: il default di espeak era
/// la voce inglese che maciullava l'italiano — «sembrava cinese»): tra le voci di sistema
/// si sceglie la prima che parla `lang`. Resta robotica (espeak è sintesi a formanti anni
/// '90 — per questo esiste il pacchetto Kokoro), ma almeno nella lingua giusta.
fn with_system<R>(
	state: &TtsState,
	lang: &str,
	f: impl FnOnce(&mut Tts) -> Result<R, String>,
) -> Result<R, String> {
	let mut guard = state.system.lock().map_err(|_| "stato TTS occupato".to_string())?;
	if guard.is_none() {
		let mut tts = Tts::default().map_err(|e| parola!("rust_tts_sistema_non_disponibile", e = e))?;
		if let Ok(voices) = tts.voices()
			&& let Some(v) = voices
				.iter()
				.find(|v| v.language().primary_language() == lang)
		{
			let _ = tts.set_voice(v);
		}
		*guard = Some(tts);
	}
	f(guard.as_mut().expect("appena inizializzato"))
}

/// Legge `text` ad alta voce: Kokoro se installato (la voce scelta), altrimenti voce di
/// sistema. Interrompe una lettura in corso. Testo vuoto = no-op. CPU-bound → spawn_blocking.
///
/// RITORNA QUALE MOTORE HA PARLATO (lezione del collaudo utente: il fallback MUTO è il
/// peggior bug — l'utente sentiva espeak credendo fosse Kokoro): `"neural"`, oppure
/// `"system:<motivo>"` quando è scattata la voce di sistema. Con `strict=true` il fallback
/// è DISATTIVATO e l'errore della voce naturale torna com'è (per il tasto «Prova la voce»).
#[tauri::command]
pub async fn tts_speak(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	state: tauri::State<'_, TtsState>,
	text: String,
	lang: Option<String>,
	strict: Option<bool>,
) -> Result<String, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let text = text.trim().to_string();
	if text.is_empty() {
		return Ok("neural".into());
	}
	let lang = lang.unwrap_or_else(|| "it".to_string());
	let strict = strict.unwrap_or(false);
	// Voce neurale se installata: solo il Receiver dell'esito va nello spawn_blocking (è Send);
	// se la sintesi neurale fallisce si scivola sul fallback di sistema, sul thread del comando.
	let neural_err: String = match try_send_neural(&state, &app, &text, &lang)? {
		Some(rx) => {
			let outcome = tauri::async_runtime::spawn_blocking(move || rx.recv())
				.await
				.map_err(|e| e.to_string())?;
			match outcome {
				Ok(Ok(())) => return Ok("neural".into()),
				Ok(Err(e)) => e,
				Err(_) => parola!("rust_tts_thread_non_risponde"),
			}
		}
		None => parola!("rust_tts_modello_non_installato"),
	};
	if strict {
		return Err(neural_err);
	}
	with_system(&state, &lang, |tts| {
		tts.speak(text, true)
			.map(|_| ())
			.map_err(|e| parola!("rust_tts_lettura_fallita", e = e))
	})?;
	Ok(format!("system:{neural_err}"))
}

/// Ferma la lettura in corso (neurale e/o di sistema).
#[tauri::command]
pub fn tts_stop(webview: tauri::Webview, state: tauri::State<'_, TtsState>) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	if let Ok(guard) = state.neural.lock()
		&& let Some(tx) = guard.as_ref()
	{
		let _ = tx.send(NeuralCmd::Stop);
	}
	// La voce di sistema si ferma solo se era stata inizializzata (niente init al solo stop).
	let mut guard = state.system.lock().map_err(|_| "stato TTS occupato".to_string())?;
	if let Some(tts) = guard.as_mut() {
		let _ = tts.stop();
	}
	Ok(())
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn split_sentences_spezza_su_punteggiatura_e_tiene_la_coda() {
		let s = split_sentences("Ciao! Ho fatto. Vuoi altro?\nUltima riga senza punto");
		assert_eq!(s.len(), 4);
		assert!(s[0].contains("Ciao"));
		assert!(s[3].contains("Ultima riga"));
		// Testo senza punteggiatura = una sola frase (nessuna perdita).
		assert_eq!(split_sentences("tutto insieme").len(), 1);
		// Solo spazi = niente frasi.
		assert!(split_sentences("   ").is_empty());
	}

	/// COLLAUDO DAL VIVO (env-gated): il ROUND-TRIP voce→testo. Supertonic-3 sintetizza una
	/// frase italiana (extra["lang"]="it") → Parakeet la ritrascrive → se le parole
	/// tornano, l'intera catena (archivio estratto, config, lingua) è giusta.
	///   REASONANCE_TEST_KOKORO=1  (nome storico della variabile, vale per la voce neurale)
	///   REASONANCE_TEST_STT_DIR=/cache/dir   (base modelli; voce + Parakeet scaricati se mancano)
	#[tokio::test(flavor = "multi_thread")]
	async fn collaudo_dal_vivo_voce_round_trip() {
		if std::env::var("REASONANCE_TEST_KOKORO").is_err() {
			eprintln!("collaudo voce saltato (REASONANCE_TEST_KOKORO non impostata)");
			return;
		}
		let base = std::env::var("REASONANCE_TEST_STT_DIR")
			.map(PathBuf::from)
			.unwrap_or_else(|_| std::env::temp_dir().join("reasonance-stt-cache"));

		let vspec = crate::models::model_spec("supertonic-3-int8").unwrap();
		crate::models::download_model(&base, vspec, |_, _| {})
			.await
			.expect("download/estrazione voce");
		assert!(crate::models::model_installed(&base, vspec), "sentinella presente");

		let vdir = crate::models::model_dir(&base, vspec.id);
		let tts = create_supertonic(&vdir).expect("motore supertonic");
		let frase = "Ciao! Sono la voce di Reasonance e leggo le risposte ad alta voce.";
		let mut extra = std::collections::HashMap::new();
		extra.insert("lang".to_string(), serde_json::Value::String("it".to_string()));
		let audio = tts
			.generate_with_config(
				frase,
				&sherpa_onnx::GenerationConfig {
					sid: 0,
					speed: 1.0,
					extra: Some(extra),
					..Default::default()
				},
				None::<fn(&[f32], f32) -> bool>,
			)
			.expect("sintesi");
		assert!(audio.samples().len() > 8000, "audio non vuoto");
		let peak = audio.samples().iter().fold(0f32, |m, s| m.max(s.abs()));
		assert!(peak > 0.05, "audio non silenzioso (peak {peak})");
		let wav = std::env::temp_dir().join("reasonance-voce-collaudo.wav");
		assert!(audio.save(&wav.to_string_lossy()), "wav salvato");
		eprintln!(
			"WAV: {} ({} campioni @ {} Hz)",
			wav.display(),
			audio.samples().len(),
			audio.sample_rate()
		);

		// Round-trip: Parakeet (il modello della dettatura in italiano) ritrascrive la frase sintetizzata.
		let wspec = crate::models::model_spec(crate::stt::model_for_language("it")).unwrap();
		crate::models::download_model(&base, wspec, |_, _| {})
			.await
			.expect("download del modello di dettatura");
		let text = crate::stt::transcribe_wav(wspec, &crate::models::model_root(&base, wspec), &wav, "it")
			.expect("trascrizione");
		eprintln!("RITRASCRITTO: {text}");
		let t = text.to_lowercase();
		// NB: la sintesi Supertonic è NON-deterministica (denoising) e il riconoscitore può storpiare
		// parole diverse a ogni run → si ancora su «alta voce», stabile nelle prove.
		assert!(
			t.contains("voce") && t.contains("alta"),
			"round-trip: parole chiave attese nella ritrascrizione: {text}"
		);
	}
}
