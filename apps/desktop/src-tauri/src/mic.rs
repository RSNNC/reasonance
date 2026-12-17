//! Cattura microfono per la dettatura (voce #5, Fetta 1).
//!
//! cpal (ALSA/PipeWire su Linux, CoreAudio su macOS, WASAPI su Windows). Lo stream cpal NON è
//! `Send` → vive in un thread dedicato che si ferma su un flag atomico; i campioni (mono f32)
//! si accumulano in un buffer condiviso. Niente file su disco: dal microfono alla trascrizione
//! tutto in memoria (privacy: l'audio non tocca mai il disco).

use crate::fine_parlato::FineParlato;
use crate::parola;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// Una registrazione in corso: buffer condiviso + flag di stop + thread proprietario dello stream.
pub struct Recording {
	samples: Arc<Mutex<Vec<f32>>>,
	sample_rate: u32,
	stop: Arc<AtomicBool>,
	thread: std::thread::JoinHandle<()>,
}

#[derive(Default)]
pub struct MicState(Mutex<Option<Recording>>);

/// Guardia RAM: una dettatura non è un podcast — oltre il cap si smette di accumulare
/// (il parlato già catturato resta valido).
const MAX_SECONDS: usize = 120;
/// Sotto questa durata la registrazione è quasi certamente un click accidentale.
const MIN_SECONDS: f32 = 0.4;

/// Apre il microfono di default e avvia la cattura in un thread dedicato. Errori PARLANTI
/// (nessun microfono / formato non gestito) tornano subito al chiamante via canale.
/// Con `vad` (modalità «Conversazione»): quando `FineParlato` (`fine_parlato.rs`) dice che il parlato è finito, cioè 1,8 s di silenzio
/// DOPO aver sentito parlare, dove silenzio è il fondo di quella registrazione e non un volume fisso (#407), emette UNA volta l'evento
/// `dictation-silence`: il frontend chiude il turno e invia. La cattura NON si ferma da sola (la ferma il flusso di stop).
fn spawn_capture(vad: Option<tauri::AppHandle>) -> Result<Recording, String> {
	use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

	let (ready_tx, ready_rx) = std::sync::mpsc::channel::<Result<u32, String>>();
	let samples: Arc<Mutex<Vec<f32>>> = Arc::default();
	let stop = Arc::new(AtomicBool::new(false));
	let buf = samples.clone();
	let stop_flag = stop.clone();

	let thread = std::thread::spawn(move || {
		let host = cpal::default_host();
		let device = host.default_input_device();
		let nel_nulla = crate::audio::predefinito_nel_nulla(crate::audio::Verso::Ingresso);
		// quale strada ha preso la dettatura (#427): nel registro dell'app, per capire perché un microfono non arriva
		eprintln!(
			"microfono: host {:?}, dispositivo {:?}, nel nulla: {nel_nulla}",
			host.id(),
			device.as_ref().and_then(|d| d.description().ok()).map(|d| d.to_string())
		);
		let Some(device) = device else {
			let _ = ready_tx.send(Err(parola!("rust_mic_nessun_microfono")));
			return;
		};
		if nel_nulla {
			let _ = ready_tx.send(Err(parola!("rust_audio_ingresso_nel_nulla")));
			return;
		}
		let config = match device.default_input_config() {
			Ok(c) => c,
			Err(e) => {
				let _ = ready_tx.send(Err(parola!("rust_mic_non_leggibile", e = e)));
				return;
			}
		};
		let sample_rate = config.sample_rate();
		let channels = config.channels().max(1) as usize;
		let max_len = sample_rate as usize * MAX_SECONDS;
		let err_fn = |e| eprintln!("errore stream microfono: {e}");

		// Downmix a mono (media dei canali); i16 → f32 normalizzato.
		let stream = match config.sample_format() {
			cpal::SampleFormat::F32 => {
				let buf = buf.clone();
				device.build_input_stream(
					config.into(),
					move |data: &[f32], _| {
						let mut b = buf.lock().expect("buffer microfono");
						if b.len() >= max_len {
							return;
						}
						for frame in data.chunks(channels) {
							b.push(frame.iter().sum::<f32>() / channels as f32);
						}
					},
					err_fn,
					None,
				)
			}
			cpal::SampleFormat::I16 => {
				let buf = buf.clone();
				device.build_input_stream(
					config.into(),
					move |data: &[i16], _| {
						let mut b = buf.lock().expect("buffer microfono");
						if b.len() >= max_len {
							return;
						}
						for frame in data.chunks(channels) {
							let sum: f32 = frame.iter().map(|&s| s as f32 / 32768.0).sum();
							b.push(sum / channels as f32);
						}
					},
					err_fn,
					None,
				)
			}
			other => {
				let _ = ready_tx.send(Err(parola!("rust_mic_formato", formato = format!("{other:?}"))));
				return;
			}
		};
		let stream = match stream {
			Ok(s) => s,
			Err(e) => {
				let _ = ready_tx.send(Err(parola!("rust_mic_apertura_fallita", e = e)));
				return;
			}
		};
		if let Err(e) = stream.play() {
			let _ = ready_tx.send(Err(parola!("rust_mic_avvio_fallito", e = e)));
			return;
		}
		let _ = ready_tx.send(Ok(sample_rate));
		// Poll del buffer ogni 50 ms; con VAD attivo i campioni NUOVI vanno al fine-parlato, che emette UNA volta l'evento.
		let mut fine_parlato = vad.as_ref().map(|_| FineParlato::new(sample_rate));
		let mut last_len = 0usize;
		while !stop_flag.load(Ordering::Relaxed) {
			std::thread::sleep(std::time::Duration::from_millis(50));
			if let (Some(app), Some(fine_parlato)) = (&vad, fine_parlato.as_mut()) {
				let nuovi: Vec<f32> = {
					let b = buf.lock().expect("buffer microfono");
					let da = last_len.min(b.len());
					last_len = b.len();
					b[da..].to_vec()
				};
				if fine_parlato.avanza(&nuovi) {
					use tauri::Emitter;
					let _ = app.emit("dictation-silence", ());
				}
			}
		}
		drop(stream); // chiude il device
	});

	match ready_rx.recv() {
		Ok(Ok(sample_rate)) => Ok(Recording {
			samples,
			sample_rate,
			stop,
			thread,
		}),
		Ok(Err(e)) => {
			let _ = thread.join();
			Err(e)
		}
		Err(_) => Err(parola!("rust_mic_thread_non_risponde")),
	}
}

/// Ferma una registrazione e ne restituisce i campioni (mono) + sample rate.
fn finish(rec: Recording) -> (Vec<f32>, u32) {
	rec.stop.store(true, Ordering::Relaxed);
	let _ = rec.thread.join();
	let samples = std::mem::take(&mut *rec.samples.lock().expect("buffer microfono"));
	(samples, rec.sample_rate)
}

/// Comando: avvia la dettatura (apre il microfono). Con `vad=true` (modalità «Conversazione»)
/// il fine-parlato sul silenzio emette l'evento `dictation-silence`. Errore parlante se manca
/// il microfono o se una dettatura è già in corso.
#[tauri::command]
pub fn voice_dictation_start(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	state: tauri::State<'_, MicState>,
	vad: Option<bool>,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	let mut guard = state.0.lock().map_err(|_| "stato microfono occupato".to_string())?;
	if guard.is_some() {
		return Err(parola!("rust_mic_gia_in_corso"));
	}
	*guard = Some(spawn_capture(vad.unwrap_or(false).then_some(app))?);
	Ok(())
}

/// Comando: ferma la dettatura e trascrive. Il modello lo dice la pagina (`model_id`, già scelto in base alla lingua
/// dell'app fra quelli installati); se non lo dice, lo sceglie la lingua (`stt::pick_model`). Il motore dipende dal
/// modello (Parakeet, Qwen3-ASR o, per chi li ha ancora, Whisper). CPU-bound → `spawn_blocking`.
/// `language` vuota = auto-rilevamento (conta solo per Whisper).
#[tauri::command]
pub async fn voice_dictation_stop(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	state: tauri::State<'_, MicState>,
	model_id: Option<String>,
	language: Option<String>,
) -> Result<String, String> {
	use tauri::Manager;
	crate::webview_guard::ensure_main(&webview)?;
	let rec = state
		.0
		.lock()
		.map_err(|_| "stato microfono occupato".to_string())?
		.take()
		.ok_or_else(|| parola!("rust_mic_nessuna_dettatura"))?;

	let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
	let lang = language.unwrap_or_default();
	let spec = match crate::stt::resolve_dictation_model(&base, model_id.as_deref(), &lang) {
		Ok(spec) => spec,
		Err(e) => {
			// Ferma comunque il microfono prima di fallire (niente cattura orfana).
			let _ = finish(rec);
			return Err(e);
		}
	};
	let root = crate::models::model_root(&base, spec);

	tauri::async_runtime::spawn_blocking(move || {
		let (samples, sample_rate) = finish(rec);
		if (samples.len() as f32) < MIN_SECONDS * sample_rate as f32 {
			return Err(parola!("rust_mic_troppo_breve"));
		}
		crate::stt::transcribe_samples(spec, &root, &samples, sample_rate as i32, &lang)
	})
	.await
	.map_err(|e| e.to_string())?
}

/// Comando: annulla la dettatura in corso (ferma il microfono, scarta l'audio).
#[tauri::command]
pub fn voice_dictation_cancel(
	webview: tauri::Webview,
	state: tauri::State<'_, MicState>,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	if let Some(rec) = state
		.0
		.lock()
		.map_err(|_| "stato microfono occupato".to_string())?
		.take()
	{
		let _ = finish(rec);
	}
	Ok(())
}
