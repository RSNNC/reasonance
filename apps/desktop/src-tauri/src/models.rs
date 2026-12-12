//! Gestore modelli locali (voce #5). Primo mattone della **dettatura** (Fetta 1), riusato dalla
//! **lettura neurale Kokoro** (Fetta 2): un solo posto che RILEVA le capacità della macchina
//! (mini-test STATICO, CPU-only) e RACCOMANDA quale tier di modello usare, così REASONANCE
//! propone la scelta giusta invece di far scaricare alla cieca (vedi `docs/product/voice-spec.md` §5).
//! Il download vero + verifica checksum arriva nell'incremento successivo.

use crate::parola;
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// Tier di modello, in ordine di peso.
#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Tier {
	/// Voce di sistema (TTS) / nessun modello pesante: sempre disponibile, zero download.
	System,
	/// Il pacchetto voce locale (dettatura Parakeet o Qwen3 + Supertonic): il default quando la macchina regge.
	Base,
}

/// Capacità della macchina — mini-test STATICO (niente probing GPU: fragile, bassa priorità).
#[derive(Serialize, Clone, Copy, Debug)]
pub struct SystemCapability {
	pub cores: usize,
	pub ram_gb: f64,
	/// SIMD utile ai modelli ONNX su CPU: AVX2 (x86_64) o NEON (aarch64).
	pub simd: bool,
}

impl SystemCapability {
	pub fn detect() -> Self {
		Self {
			cores: std::thread::available_parallelism()
				.map(|n| n.get())
				.unwrap_or(1),
			ram_gb: detect_ram_gb(),
			simd: detect_simd(),
		}
	}

	/// Tier consigliato per il modello di dettatura `model_id`: serve una CPU con SIMD, ≥4 core effettivi
	/// e la RAM che il modello chiede (`ram_minima_gb`, misurata: `voice-spec.md` §3 e §5). Sotto la soglia
	/// si resta su `System` (voce di sistema), evitando un download che girerebbe male.
	pub fn recommended_for(&self, model_id: &str) -> Tier {
		if self.simd && self.cores >= 4 && self.ram_gb >= ram_minima_gb(model_id) {
			Tier::Base
		} else {
			Tier::System
		}
	}
}

/// RAM totale (GiB) sotto cui il modello di dettatura non regge: Parakeet e i Whisper hanno un picco di ~1,5-2 GB
/// (misure dell'08/12/2026), Qwen3-ASR molto di più (`QWEN3_RAM_MINIMA_GB`).
pub fn ram_minima_gb(model_id: &str) -> f64 {
	if model_id == QWEN3_ID {
		QWEN3_RAM_MINIMA_GB
	} else {
		2.0
	}
}

fn detect_simd() -> bool {
	#[cfg(target_arch = "x86_64")]
	{
		return std::is_x86_feature_detected!("avx2");
	}
	#[cfg(target_arch = "aarch64")]
	{
		return std::arch::is_aarch64_feature_detected!("neon");
	}
	#[allow(unreachable_code)]
	false
}

/// Digest in esadecimale minuscolo (sha2 0.11: l'output è un `hybrid_array::Array`, che non
/// implementa più `LowerHex` → `format!("{:x}")` non compila).
fn esadecimale(byte: &[u8]) -> String {
	use std::fmt::Write;
	byte.iter().fold(String::with_capacity(byte.len() * 2), |mut s, b| {
		let _ = write!(s, "{b:02x}");
		s
	})
}

fn detect_ram_gb() -> f64 {
	use sysinfo::System;
	// sysinfo 0.40: `System::new()` è fallibile. Senza la misura si dichiara 0 GiB, cioè «non
	// sappiamo»: il tier consigliato ricade sul più prudente invece di andare in panic.
	let Ok(mut sys) = System::new() else {
		return 0.0;
	};
	sys.refresh_memory();
	sys.total_memory() as f64 / 1_073_741_824.0 // byte → GiB
}

/// Rapporto per la UI: capacità della macchina + tier base consigliato («la tua macchina regge
/// il modello locale» / «meglio la voce di sistema»).
#[derive(Serialize)]
pub struct CapabilityReport {
	pub cores: usize,
	pub ram_gb: f64,
	pub simd: bool,
	pub recommended_base: Tier,
}

/// Comando: mini-test hardware → capacità + raccomandazione. Guardia webview come gli altri.
/// `language` è la lingua dell'app: la raccomandazione vale per il modello di dettatura di quella lingua
/// (Qwen3 chiede più RAM di Parakeet); senza lingua, per il modello delle lingue europee.
#[tauri::command]
pub fn voice_system_capability(
	webview: tauri::Webview,
	language: Option<String>,
) -> Result<CapabilityReport, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let cap = SystemCapability::detect();
	let modello = crate::stt::model_for_language(&language.unwrap_or_default());
	Ok(CapabilityReport {
		cores: cap.cores,
		ram_gb: cap.ram_gb,
		simd: cap.simd,
		recommended_base: cap.recommended_for(modello),
	})
}

// ===== Manifest + download dei modelli locali (voice-spec.md §4) =====
//
// Il manifest contiene SOLO metadati (nome file, URL alla FONTE ORIGINALE, sha256, peso):
// mai i pesi — l'utente scarica dalla fonte originale sulla sua macchina (regola di licenza
// della spec). Versioni CURATE: si aggiorna il pin qui (poi: manifest remoto), non "l'ultima".

/// Un file di un modello: URL alla fonte originale + sha256 pinnato + peso atteso.
#[derive(Debug)]
pub struct ModelFile {
	pub name: &'static str,
	pub url: &'static str,
	pub sha256: &'static str,
	pub size: u64,
}

/// Un archivio-modello (.tar.bz2): alcuni modelli sono una CARTELLA (Kokoro: onnx + voci +
/// espeak-ng-data + dizionari), non file piatti. Si scarica, si verifica, si estrae.
#[derive(Debug)]
pub struct ModelArchive {
	pub url: &'static str,
	pub sha256: &'static str,
	pub size: u64,
	/// Percorso-sentinella DENTRO la cartella del modello che prova l'estrazione completa.
	pub sentinel: &'static str,
	/// Gli altri file dell'archivio senza i quali il modello non parte (percorsi dentro la cartella del modello, come la
	/// sentinella): un'estrazione interrotta a metà non deve passare per «installato».
	pub others: &'static [&'static str],
}

/// Un modello scaricabile (file piatti e/o un archivio, in una cartella dedicata).
#[derive(Debug)]
pub struct ModelSpec {
	pub id: &'static str,
	pub label: &'static str,
	pub files: &'static [ModelFile],
	pub archive: Option<ModelArchive>,
}

impl ModelSpec {
	pub fn total_size(&self) -> u64 {
		self.files.iter().map(|f| f.size).sum::<u64>()
			+ self.archive.as_ref().map(|a| a.size).unwrap_or(0)
	}
}

/// Gli id dei modelli di dettatura. Il modello lo sceglie la lingua (`stt::model_for_language`, la stessa funzione in
/// `dictation.ts`): Parakeet per le 25 lingue europee, Qwen3-ASR per tutte le altre. I due Whisper sono i modelli di prima.
pub const PARAKEET_ID: &str = "parakeet-tdt-v3-int8";
pub const QWEN3_ID: &str = "qwen3-asr-0.6b-int8";
pub const WHISPER_TINY_ID: &str = "whisper-tiny-int8";
pub const WHISPER_SMALL_ID: &str = "whisper-small-int8";
/// La voce di lettura, che resta com'è.
pub const SUPERTONIC_ID: &str = "supertonic-3-int8";

/// RAM totale (GiB) che Qwen3-ASR chiede per girare. Misurato il 08/12/2026 (dettatura a pezzi da 30 s al più, limiti 1024/600:
/// `stt.rs`, `voice-spec.md` §3): il picco del processo va da 1,8 GB per una frase a 2,4-2,9 GB per una dettatura da 40 a 130 s
/// (un pezzo da 30 s costa ~700 MB più di una frase, e il picco non cresce più con la durata: prima dei pezzi, con 3072 posizioni,
/// 124 s chiedevano 6,7 GB). 2,9 GB più ~1 GB per l'app e il sistema fanno 4 GB. Parakeet e i Whisper stanno sotto i 1,5 GB: 2 GB.
pub const QWEN3_RAM_MINIMA_GB: f64 = 4.0;

/// Modelli che l'app OFFRE da scaricare (sherpa-onnx, int8, archivi `.tar.bz2` delle release ufficiali di k2-fsa):
/// - **Parakeet TDT 0.6B v3** (NVIDIA, CC-BY-4.0) per le 25 lingue europee: in italiano sbaglia 3,7 parole su 100 ed è
///   6 volte più veloce di Whisper small;
/// - **Qwen3-ASR 0.6B** (Apache-2.0) per tutte le altre lingue (cinese, giapponese, coreano, vietnamita, arabo, hindi,
///   turco…) e per le lingue che nessuno dei due ha;
/// - **Supertonic-3** (OpenRAIL-M), la voce di lettura.
///
/// Misure e scelta: `docs/product/voice-spec.md` §3. Kokoro v1.0 resta la riserva nota della lettura.
pub const MODELS: &[ModelSpec] = &[
	ModelSpec {
		id: PARAKEET_ID,
		label: "Dettatura (Parakeet, lingue europee)",
		files: &[],
		archive: Some(ModelArchive {
			url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2",
			sha256: "1495e91b59d7fc53ddca91f3431758ec99f8fa253fdb0e1e851be0f72b14b0f9",
			size: 487_211_443,
			sentinel: "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/encoder.int8.onnx",
			others: &[
				"sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/decoder.int8.onnx",
				"sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/joiner.int8.onnx",
				"sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/tokens.txt",
			],
		}),
	},
	ModelSpec {
		id: QWEN3_ID,
		label: "Dettatura (Qwen3-ASR, le altre lingue)",
		files: &[],
		archive: Some(ModelArchive {
			url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25.tar.bz2",
			sha256: "393f8a14e2f5fb96746aaab342997a40641001fbd5bf9592a080a8329178ee96",
			size: 878_702_423,
			sentinel: "sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/encoder.int8.onnx",
			others: &[
				"sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/conv_frontend.onnx",
				"sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/decoder.int8.onnx",
				"sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/tokenizer/vocab.json",
				"sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/tokenizer/merges.txt",
				"sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/tokenizer/tokenizer_config.json",
			],
		}),
	},
	ModelSpec {
		// Supertonic-3 (test d'ascolto EQUO 2026-07-06, verdetto utente: «vince — pesa meno,
		// qualità comparabile»; 31 lingue incl. it via extra["lang"], 44.1 kHz, 2-3× più
		// veloce di Kokoro su CPU). Licenza pesi: OpenRAIL-M (uso commerciale permesso con
		// restrizioni d'uso RAIL) — scaricati DALL'UTENTE dalla fonte originale, come da
		// regola di licenza della spec. Kokoro v1.0 resta la riserva nota.
		id: SUPERTONIC_ID,
		label: "Voce di lettura naturale (Supertonic)",
		files: &[],
		archive: Some(ModelArchive {
			url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2",
			sha256: "82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427",
			size: 128_774_318,
			sentinel: "sherpa-onnx-supertonic-3-tts-int8-2026-05-11/tts.json",
			others: &[],
		}),
	},
];

/// I Whisper di prima (formato sherpa-onnx, conversioni ufficiali di k2-fsa su Hugging Face, int8): **non si offrono più
/// da scaricare** (Parakeet è insieme più preciso e più veloce). Restano conosciuti perché chi li ha già installati non
/// resti senza dettatura (`stt::pick_model`: se il modello della lingua non c'è ma un Whisper sì, si usa quello) e perché
/// «Elimina» li tolga.
pub const LEGACY_MODELS: &[ModelSpec] = &[
	ModelSpec {
		id: WHISPER_TINY_ID,
		label: "Dettatura veloce (Whisper tiny)",
		files: &[
			ModelFile {
				name: "tiny-encoder.int8.onnx",
				url: "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-tiny/resolve/main/tiny-encoder.int8.onnx",
				sha256: "d24fb083ae3b1041fc24e97971d60e280c9342201fbb67b0ab428a8b4a51a434",
				size: 12_937_772,
			},
			ModelFile {
				name: "tiny-decoder.int8.onnx",
				url: "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-tiny/resolve/main/tiny-decoder.int8.onnx",
				sha256: "d2fece8dd42771f1df975c6c0445770d0c292bf7547c2cae04a6c0cc57540925",
				size: 89_855_401,
			},
			ModelFile {
				name: "tiny-tokens.txt",
				url: "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-tiny/resolve/main/tiny-tokens.txt",
				sha256: "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126",
				size: 816_730,
			},
		],
		archive: None,
	},
	ModelSpec {
		id: WHISPER_SMALL_ID,
		label: "Dettatura accurata (Whisper small)",
		files: &[
			ModelFile {
				name: "small-encoder.int8.onnx",
				url: "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-small/resolve/main/small-encoder.int8.onnx",
				sha256: "4cbe7b22fa9026b843b60a68640c747de05bafb1a11b57edc0e66c232d9f33a9",
				size: 112_442_483,
			},
			ModelFile {
				name: "small-decoder.int8.onnx",
				url: "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-small/resolve/main/small-decoder.int8.onnx",
				sha256: "acad50b5c782696e91b55914cc5ab4f756f1532f76e22aa6fc615f39fb69a8ee",
				size: 262_226_114,
			},
			ModelFile {
				name: "small-tokens.txt",
				url: "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-small/resolve/main/small-tokens.txt",
				sha256: "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126",
				size: 816_730,
			},
		],
		archive: None,
	},
];

/// Un modello conosciuto, anche uno dei Whisper di prima: serve a usarlo e a eliminarlo.
pub fn model_spec(id: &str) -> Option<&'static ModelSpec> {
	MODELS.iter().chain(LEGACY_MODELS).find(|m| m.id == id)
}

/// Un modello che l'app offre da scaricare (non i Whisper di prima).
pub fn offered_model_spec(id: &str) -> Option<&'static ModelSpec> {
	MODELS.iter().find(|m| m.id == id)
}

/// Cartella dei modelli sotto la data-dir dell'app: `<base>/models/<model-id>/`.
pub fn model_dir(base: &Path, id: &str) -> PathBuf {
	base.join("models").join(id)
}

/// La cartella dove stanno i file di un modello: per un archivio è la cartella che l'archivio contiene (la parte della
/// sentinella prima dell'ultimo `/`), per i file piatti è la cartella del modello.
pub fn model_root(base: &Path, spec: &ModelSpec) -> PathBuf {
	let dir = model_dir(base, spec.id);
	match spec
		.archive
		.as_ref()
		.and_then(|a| Path::new(a.sentinel).parent())
		.filter(|p| !p.as_os_str().is_empty())
	{
		Some(sotto) => dir.join(sotto),
		None => dir,
	}
}

/// Un modello è installato se OGNI file esiste col peso atteso e, se c'è un archivio, la
/// sentinella dell'estrazione esiste. (L'integrità sha256 è garantita al download: file e
/// archivio vengono promossi SOLO dopo la verifica — niente ri-hash di centinaia di MB qui.)
pub fn model_installed(base: &Path, spec: &ModelSpec) -> bool {
	let dir = model_dir(base, spec.id);
	let files_ok = spec.files.iter().all(|f| {
		std::fs::metadata(dir.join(f.name))
			.map(|m| m.len() == f.size)
			.unwrap_or(false)
	});
	let archive_ok = spec
		.archive
		.as_ref()
		.map(|a| dir.join(a.sentinel).exists() && a.others.iter().all(|f| dir.join(f).exists()))
		.unwrap_or(true);
	files_ok && archive_ok
}

/// sha256 esadecimale di un file (streaming, non carica tutto in RAM). Nel download l'hash è
/// calcolato in-linea sul flusso; questo helper serve ai test e agli aggiornamenti futuri del
/// manifest (calcolare il pin di una versione nuova).
#[cfg_attr(not(test), allow(dead_code))]
pub fn sha256_file(path: &Path) -> Result<String, String> {
	use sha2::{Digest, Sha256};
	use std::io::Read;
	let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
	let mut hasher = Sha256::new();
	let mut buf = [0u8; 65536];
	loop {
		let n = file.read(&mut buf).map_err(|e| e.to_string())?;
		if n == 0 {
			break;
		}
		hasher.update(&buf[..n]);
	}
	Ok(esadecimale(&hasher.finalize()))
}

/// Il motivo con cui finisce uno scaricamento fermato dalla persona (#389): l'interfaccia lo riconosce da questa parola e
/// non lo racconta come un errore.
pub const SCARICO_ANNULLATO: &str = "annullato";

/// Il segnale «fermati» di uno scaricamento (#389). Si clona: chi scarica lo ascolta, chi annulla lo manda. Vale anche
/// mentre dal server non arriva niente (una connessione lenta o caduta): `attendi` si risolve appena lo si manda.
#[derive(Clone, Default)]
pub struct Annulla {
	fermo: Arc<AtomicBool>,
	avviso: Arc<tokio::sync::Notify>,
}

impl Annulla {
	pub fn ferma(&self) {
		self.fermo.store(true, Ordering::SeqCst);
		self.avviso.notify_waiters();
	}
	pub fn fermato(&self) -> bool {
		self.fermo.load(Ordering::SeqCst)
	}
	/// Si risolve quando viene fermato (subito, se lo è già).
	pub async fn attendi(&self) {
		let n = self.avviso.notified();
		tokio::pin!(n);
		n.as_mut().enable(); // prima di guardare il segnale: se arriva nel mezzo, non si perde
		if self.fermato() {
			return;
		}
		n.await;
	}
}

/// Gli scaricamenti in corso, per modello (#389): chi parte si registra, chi annulla li ferma tutti.
#[derive(Default)]
pub struct ScaricoVoce(Mutex<HashMap<String, Annulla>>);

impl ScaricoVoce {
	/// Registra un nuovo scaricamento. Lo stesso modello due volte insieme no: scriverebbero sullo stesso file a metà.
	pub fn inizia(&self, id: &str) -> Result<Annulla, String> {
		let mut m = self.0.lock().map_err(|_| "stato dello scaricamento corrotto")?;
		if m.contains_key(id) {
			return Err(parola!("rust_models_scaricamento_in_corso"));
		}
		let a = Annulla::default();
		m.insert(id.to_string(), a.clone());
		Ok(a)
	}
	/// Lo scaricamento è finito (bene, male o fermato): non è più in corso.
	pub fn finito(&self, id: &str) {
		if let Ok(mut m) = self.0.lock() {
			m.remove(id);
		}
	}
	/// Ferma gli scaricamenti in corso. `false` = non ce n'era nessuno.
	pub fn annulla(&self) -> bool {
		let Ok(m) = self.0.lock() else { return false };
		for a in m.values() {
			a.ferma();
		}
		!m.is_empty()
	}
}

/// Il flusso di un file nel suo `.part`: l'hash in streaming, il peso, e il segnale di annullamento ascoltato anche mentre
/// non arriva niente. Fermato, toglie il file a metà e dice «annullato».
async fn flusso_nel_part(
	url: &str,
	part: &Path,
	annulla: &Annulla,
	mut chunk_arrivato: impl FnMut(u64),
) -> Result<(u64, String), String> {
	use futures_util::StreamExt;
	use sha2::{Digest, Sha256};
	use std::io::Write;

	let fermato = || -> Result<(u64, String), String> {
		let _ = std::fs::remove_file(part);
		Err(SCARICO_ANNULLATO.to_string())
	};
	if annulla.fermato() {
		return fermato();
	}
	let resp = tokio::select! {
		biased;
		_ = annulla.attendi() => return fermato(),
		r = reqwest::get(url) => r.map_err(|e| parola!("rust_models_download_fallito", e = e))?,
	};
	if !resp.status().is_success() {
		return Err(parola!("rust_models_download_fallito_stato", stato = resp.status()));
	}
	let mut out = std::fs::File::create(part).map_err(|e| e.to_string())?;
	let mut hasher = Sha256::new();
	let mut written: u64 = 0;
	let mut stream = resp.bytes_stream();
	loop {
		let chunk = tokio::select! {
			biased;
			_ = annulla.attendi() => {
				drop(out);
				return fermato();
			}
			c = stream.next() => c,
		};
		let Some(chunk) = chunk else { break };
		let chunk = chunk.map_err(|e| parola!("rust_models_download_interrotto", e = e))?;
		hasher.update(&chunk);
		out.write_all(&chunk).map_err(|e| e.to_string())?;
		written += chunk.len() as u64;
		chunk_arrivato(written);
	}
	drop(out);
	Ok((written, esadecimale(&hasher.finalize())))
}

/// Scarica i file di un modello dalla FONTE ORIGINALE nella sua cartella, con verifica
/// sha256: ogni file viene scritto come `.part` (hash calcolato in streaming) e rinominato
/// al nome finale SOLO se hash e peso combaciano. File già presenti col peso giusto = saltati
/// (ripresa). `progress(ricevuti, totale)` viene chiamato man mano.
///
/// Senza la possibilità di fermarlo: lo usano solo le prove con la rete (`stt.rs`, `tts.rs`); nell'app c'è `scarica_modello`.
#[cfg(test)]
pub async fn download_model(
	base: &Path,
	spec: &ModelSpec,
	progress: impl FnMut(u64, u64),
) -> Result<(), String> {
	scarica_modello(base, spec, progress, &Annulla::default()).await
}

/// Come sopra, e la persona può fermarlo (#389): con `annulla.ferma()` lo scaricamento si interrompe subito,
/// anche se dal server non arriva niente, il file a metà si toglie e l'esito è `Err("annullato")`. I file già scaricati
/// e verificati restano (sono la ripresa, come dopo una connessione caduta).
pub async fn scarica_modello(
	base: &Path,
	spec: &ModelSpec,
	mut progress: impl FnMut(u64, u64),
	annulla: &Annulla,
) -> Result<(), String> {
	let dir = model_dir(base, spec.id);
	std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
	let total = spec.total_size();
	let mut received: u64 = 0;

	for f in spec.files {
		let dest = dir.join(f.name);
		if std::fs::metadata(&dest).map(|m| m.len() == f.size).unwrap_or(false) {
			received += f.size;
			progress(received, total);
			continue; // già scaricato e verificato (rinominato solo dopo la verifica)
		}
		if annulla.fermato() {
			return Err(SCARICO_ANNULLATO.to_string());
		}
		let part = dir.join(format!("{}.part", f.name));
		let (written, hash) = flusso_nel_part(f.url, &part, annulla, |w| progress(received + w, total))
			.await
			.map_err(|e| if e == SCARICO_ANNULLATO { e } else { format!("{e}: {}", f.name) })?;
		if written != f.size || hash != f.sha256 {
			let _ = std::fs::remove_file(&part);
			return Err(parola!(
				"rust_models_integrita_file",
				nome = f.name,
				scritto = written,
				atteso = f.size,
				impronta = &hash[..16]
			));
		}
		std::fs::rename(&part, &dest).map_err(|e| e.to_string())?;
		received += f.size;
	}

	// Archivio (.tar.bz2): scarica+verifica come sopra, poi estrae nella cartella del modello.
	// La sentinella prova l'estrazione completa; l'archivio si cancella a fine estrazione.
	if let Some(a) = &spec.archive {
		if dir.join(a.sentinel).exists() {
			progress(total, total);
			return Ok(());
		}
		if annulla.fermato() {
			return Err(SCARICO_ANNULLATO.to_string());
		}
		let part = dir.join("model-archive.tar.bz2.part");
		let (written, hash) = flusso_nel_part(a.url, &part, annulla, |w| progress(received + w, total))
			.await
			.map_err(|e| if e == SCARICO_ANNULLATO { e } else { format!("{e}: archivio") })?;
		if written != a.size || hash != a.sha256 {
			let _ = std::fs::remove_file(&part);
			return Err(parola!(
				"rust_models_integrita_archivio",
				scritto = written,
				atteso = a.size,
				impronta = &hash[..16]
			));
		}
		// Ultima occasione per fermarsi: l'estrazione, una volta partita, finisce (qualche secondo).
		if annulla.fermato() {
			let _ = std::fs::remove_file(&part);
			return Err(SCARICO_ANNULLATO.to_string());
		}
		// Estrazione (CPU-bound, ~secondi): fuori dal runtime async. `unpack` del crate tar
		// scarta i percorsi che scappano dalla destinazione (niente traversal).
		let dir2 = dir.clone();
		let part2 = part.clone();
		tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
			let file = std::fs::File::open(&part2).map_err(|e| e.to_string())?;
			let tar = bzip2::read::BzDecoder::new(file);
			let mut archive = tar::Archive::new(tar);
			archive.unpack(&dir2).map_err(|e| format!("estrazione fallita: {e}"))
		})
		.await
		.map_err(|e| e.to_string())??;
		let _ = std::fs::remove_file(&part);
		if !dir.join(a.sentinel).exists() {
			return Err("estrazione incompleta (sentinella mancante)".into());
		}
	}
	Ok(())
}

/// Voce del manifest per la UI: metadati + stato di installazione.
#[derive(Serialize)]
pub struct ModelInfo {
	pub id: &'static str,
	pub label: &'static str,
	pub size: u64,
	pub installed: bool,
}

fn app_models_base(app: &tauri::AppHandle) -> Result<PathBuf, String> {
	use tauri::Manager;
	app.path().app_data_dir().map_err(|e| e.to_string())
}

/// Modelli di versioni passate da rimuovere (cache riscaricabile, niente dati utente): il
/// kokoro v1_1 aveva la voce sbagliata (base v1.1-zh, senza italiano) → sostituito dal v1_0.
const OBSOLETE_MODELS: &[&str] = &["kokoro-multi-v1_1-int8", "kokoro-multi-v1_0-int8"];

fn prune_obsolete(base: &Path) {
	for id in OBSOLETE_MODELS {
		let dir = model_dir(base, id);
		if dir.exists() {
			let _ = std::fs::remove_dir_all(&dir);
		}
	}
}

/// L'elenco dei modelli conosciuti con lo stato di installazione: quelli che l'app offre, poi i Whisper di prima (la
/// pagina li usa per il ripiego e per «Elimina», non li offre).
pub fn elenco_modelli(base: &Path) -> Vec<ModelInfo> {
	MODELS
		.iter()
		.chain(LEGACY_MODELS)
		.map(|m| ModelInfo {
			id: m.id,
			label: m.label,
			size: m.total_size(),
			installed: model_installed(base, m),
		})
		.collect()
}

/// Comando: elenco modelli conosciuti + stato di installazione (e potatura degli obsoleti).
#[tauri::command]
pub fn voice_model_list(
	webview: tauri::Webview,
	app: tauri::AppHandle,
) -> Result<Vec<ModelInfo>, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let base = app_models_base(&app)?;
	prune_obsolete(&base);
	Ok(elenco_modelli(&base))
}

/// Progresso del download per la UI (via Channel, come gli eventi dell'agente).
#[derive(Serialize, Clone)]
pub struct DownloadProgress {
	pub received: u64,
	pub total: u64,
}

/// Comando: scarica un modello (fonte originale + verifica sha256), progresso sul canale. Si può fermare con
/// `voice_model_download_cancel` (#389): l'esito è allora `Err("annullato")` e il file a metà è tolto.
#[tauri::command]
pub async fn voice_model_download(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	scarichi: tauri::State<'_, ScaricoVoce>,
	id: String,
	on_progress: tauri::ipc::Channel<DownloadProgress>,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	// i Whisper di prima non si offrono più: da scaricare c'è solo ciò che il catalogo offre
	let spec = offered_model_spec(&id).ok_or_else(|| format!("modello non offerto: {id}"))?;
	let base = app_models_base(&app)?;
	let annulla = scarichi.inizia(&id)?;
	let esito = scarica_modello(
		&base,
		spec,
		|received, total| {
			let _ = on_progress.send(DownloadProgress { received, total });
		},
		&annulla,
	)
	.await;
	scarichi.finito(&id);
	if esito.is_ok() {
		dopo_lo_scaricamento(&base, spec);
	}
	esito
}

/// Scaricato e verificato un modello (`scarica_modello` è tornato bene), si fa ordine: un modello di DETTATURA nuovo (Parakeet o
/// Qwen3-ASR) è installato per intero, e i Whisper di prima non servono più (restavano come ripiego finché il modello nuovo non
/// c'era): si tolgono da soli, così non restano 360-460 MB inutili. Gli altri modelli (la voce di lettura) non toccano niente.
/// Ritorna gli id tolti. Un Whisper che non si riesce a togliere non è un errore dello scaricamento, già riuscito: resta, e il
/// prossimo scaricamento ci riprova.
pub fn dopo_lo_scaricamento(base: &Path, spec: &ModelSpec) -> Vec<&'static str> {
	let e_dettatura_nuova = MODELS.iter().any(|m| m.id == spec.id) && crate::stt::motore_di(spec.id).is_some();
	if !e_dettatura_nuova {
		return Vec::new();
	}
	let mut tolti = Vec::new();
	for vecchio in LEGACY_MODELS {
		let dir = model_dir(base, vecchio.id);
		if dir.exists() && std::fs::remove_dir_all(&dir).is_ok() {
			tolti.push(vecchio.id);
		}
	}
	tolti
}

/// Comando: ferma lo scaricamento del pacchetto voce in corso (#389). `true` = c'era uno scaricamento e si ferma;
/// `false` = non ce n'era nessuno. Chi scaricava riceve `Err("annullato")`.
#[tauri::command]
pub fn voice_model_download_cancel(
	webview: tauri::Webview,
	scarichi: tauri::State<'_, ScaricoVoce>,
) -> Result<bool, String> {
	crate::webview_guard::ensure_main(&webview)?;
	Ok(scarichi.annulla())
}

/// Elimina i file di un modello conosciuto, anche uno dei Whisper di prima (recupero spazio; eliminazione COMPLETA,
/// cartella inclusa).
pub fn elimina_modello(base: &Path, id: &str) -> Result<(), String> {
	let spec = model_spec(id).ok_or_else(|| format!("modello sconosciuto: {id}"))?;
	let dir = model_dir(base, spec.id);
	if dir.exists() {
		std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
	}
	Ok(())
}

/// Comando: elimina i file di un modello (recupero spazio; eliminazione COMPLETA, cartella inclusa).
#[tauri::command]
pub fn voice_model_delete(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	id: String,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	elimina_modello(&app_models_base(&app)?, &id)
}

#[cfg(test)]
mod tests {
	use super::*;

	/// Il formato dell'hash È il contratto con gli sha256 pinnati nel manifest: se cambiasse anche
	/// solo di maiuscole, OGNI download di modello verrebbe rifiutato. Vettore FIPS 180-2 («abc»).
	#[test]
	fn esadecimale_di_sha256_combacia_col_vettore_noto() {
		use sha2::{Digest, Sha256};
		let mut h = Sha256::new();
		h.update(b"abc");
		assert_eq!(
			esadecimale(&h.finalize()),
			"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
		);
	}

	fn cap(cores: usize, ram_gb: f64, simd: bool) -> SystemCapability {
		SystemCapability {
			cores,
			ram_gb,
			simd,
		}
	}

	#[test]
	fn macchina_capace_raccomanda_base() {
		assert_eq!(cap(8, 16.0, true).recommended_for(PARAKEET_ID), Tier::Base);
		assert_eq!(cap(4, 2.0, true).recommended_for(PARAKEET_ID), Tier::Base); // esattamente alla soglia
	}

	#[test]
	fn macchina_debole_resta_su_system() {
		assert_eq!(cap(2, 8.0, true).recommended_for(PARAKEET_ID), Tier::System); // pochi core
		assert_eq!(cap(8, 1.0, true).recommended_for(PARAKEET_ID), Tier::System); // poca RAM
		assert_eq!(cap(8, 16.0, false).recommended_for(PARAKEET_ID), Tier::System); // niente SIMD
	}

	#[test]
	fn qwen3_chiede_piu_memoria_di_parakeet() {
		// 3 GB: Parakeet regge (soglia di sempre), Qwen3 no (picco misurato fino a ~2,9 GB più ~1 GB per l'app: voice-spec.md §3)
		let c = cap(8, 3.0, true);
		assert_eq!(c.recommended_for(PARAKEET_ID), Tier::Base);
		assert_eq!(c.recommended_for(WHISPER_SMALL_ID), Tier::Base);
		assert_eq!(c.recommended_for(QWEN3_ID), Tier::System);
		assert_eq!(cap(8, QWEN3_RAM_MINIMA_GB, true).recommended_for(QWEN3_ID), Tier::Base);
		assert_eq!(cap(2, 16.0, true).recommended_for(QWEN3_ID), Tier::System, "pochi core");
	}

	#[test]
	fn detect_non_panica_e_valori_sensati() {
		let c = SystemCapability::detect();
		assert!(c.cores >= 1);
		assert!(c.ram_gb > 0.0, "la RAM totale deve essere > 0");
	}

	#[test]
	fn manifest_sano_fonte_originale_e_checksum() {
		// Regola di licenza (voice-spec.md §4): download SOLO da una fonte originale, https.
		let fonte_originale = |url: &str| {
			url.starts_with("https://huggingface.co/")
				|| url.starts_with("https://github.com/k2-fsa/sherpa-onnx/releases/")
		};
		let sha_ok = |s: &str| s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit());
		assert!(!MODELS.is_empty());
		for m in MODELS.iter().chain(LEGACY_MODELS) {
			assert!(
				!m.files.is_empty() || m.archive.is_some(),
				"{}: né file né archivio",
				m.id
			);
			assert!(m.total_size() > 0);
			for f in m.files {
				assert!(fonte_originale(f.url), "{}: fonte non originale: {}", m.id, f.url);
				assert!(sha_ok(f.sha256), "{}: sha256 non valido", f.name);
				assert!(f.size > 0);
			}
			if let Some(a) = &m.archive {
				assert!(fonte_originale(a.url), "{}: fonte non originale: {}", m.id, a.url);
				assert!(sha_ok(a.sha256), "{}: sha256 archivio non valido", m.id);
				assert!(a.size > 0);
				assert!(!a.sentinel.is_empty() && !a.sentinel.contains(".."));
				// gli altri file dell'estrazione stanno nella stessa cartella della sentinella
				let cartella = Path::new(a.sentinel).parent().unwrap();
				for f in a.others {
					assert!(!f.contains(".."), "{}: {f}", m.id);
					assert!(Path::new(f).starts_with(cartella), "{}: {f} fuori da {cartella:?}", m.id);
				}
			}
		}
	}

	// ----- #389: annullare lo scaricamento -----
	//
	// Un server finto sul computer: manda una parte del file e poi si ferma, come una connessione lenta o caduta. Annullare
	// deve fermare lo scaricamento subito (anche mentre non arriva niente), togliere il file a metà e dire «annullato».

	use std::sync::atomic::{AtomicU32, AtomicU64};
	use std::time::{Duration, Instant};
	use tokio::io::{AsyncReadExt, AsyncWriteExt};

	/// Un server HTTP che promette `promesso` byte, ne manda `mandati` e poi tace per `pausa`.
	async fn server_che_si_ferma(promesso: usize, mandati: usize, pausa: Duration) -> String {
		let ascolto = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
		let porta = ascolto.local_addr().unwrap().port();
		tokio::spawn(async move {
			while let Ok((mut s, _)) = ascolto.accept().await {
				tokio::spawn(async move {
					let mut richiesta = [0u8; 2048];
					let _ = s.read(&mut richiesta).await;
					let testa = format!("HTTP/1.1 200 OK\r\nContent-Length: {promesso}\r\nConnection: close\r\n\r\n");
					let _ = s.write_all(testa.as_bytes()).await;
					let _ = s.write_all(&vec![b'x'; mandati]).await;
					let _ = s.flush().await;
					tokio::time::sleep(pausa).await;
				});
			}
		});
		format!("http://127.0.0.1:{porta}/modello.bin")
	}

	fn cartella_di_prova(nome: &str) -> PathBuf {
		static N: AtomicU32 = AtomicU32::new(0);
		let d = std::env::temp_dir().join(format!(
			"reasonance-models-{nome}-{}-{}",
			std::process::id(),
			N.fetch_add(1, Ordering::Relaxed)
		));
		let _ = std::fs::remove_dir_all(&d);
		std::fs::create_dir_all(&d).unwrap();
		d
	}

	/// Un modello di un file solo, sul server finto (il manifest vero ha solo indirizzi fissi: qui si fa uno a misura).
	fn modello_finto(url: String, size: u64) -> &'static ModelSpec {
		let url: &'static str = Box::leak(url.into_boxed_str());
		let file: &'static [ModelFile] = Box::leak(Box::new([ModelFile {
			name: "modello.bin",
			url,
			sha256: "0000000000000000000000000000000000000000000000000000000000000000",
			size,
		}]));
		Box::leak(Box::new(ModelSpec { id: "modello-di-prova", label: "Prova", files: file, archive: None }))
	}

	#[tokio::test(flavor = "multi_thread")]
	async fn annullare_ferma_lo_scaricamento_a_meta_e_toglie_il_file_parziale() {
		let url = server_che_si_ferma(1_000_000, 100_000, Duration::from_secs(60)).await;
		let spec = modello_finto(url, 1_000_000);
		let base = cartella_di_prova("annulla");
		let annulla = Annulla::default();
		let ricevuti = Arc::new(AtomicU64::new(0));
		let (r2, a2, b2) = (ricevuti.clone(), annulla.clone(), base.clone());
		let lavoro = tokio::spawn(async move {
			scarica_modello(&b2, spec, move |r, _| r2.store(r, Ordering::Relaxed), &a2).await
		});
		// aspetta che sia arrivata una parte: il file a metà c'è
		let fine = Instant::now() + Duration::from_secs(10);
		while ricevuti.load(Ordering::Relaxed) < 100_000 {
			assert!(Instant::now() < fine, "il server finto non ha mandato niente");
			tokio::time::sleep(Duration::from_millis(10)).await;
		}
		let dir = model_dir(&base, spec.id);
		assert!(dir.join("modello.bin.part").exists(), "il file a metà c'è mentre scarica");
		// annulla: il server tace da un pezzo (non arriva niente), ma lo scaricamento si ferma lo stesso e in fretta
		let t0 = Instant::now();
		annulla.ferma();
		let esito = tokio::time::timeout(Duration::from_secs(5), lavoro)
			.await
			.expect("annullato entro 5 secondi, senza aspettare il server")
			.unwrap();
		assert_eq!(esito, Err(SCARICO_ANNULLATO.to_string()));
		assert!(t0.elapsed() < Duration::from_secs(2), "si ferma subito: {:?}", t0.elapsed());
		assert!(!dir.join("modello.bin.part").exists(), "il file a metà è tolto");
		assert!(!dir.join("modello.bin").exists(), "nessun file finto-finito");
		assert!(!model_installed(&base, spec));
		let _ = std::fs::remove_dir_all(&base);
	}

	#[tokio::test(flavor = "multi_thread")]
	async fn annullato_prima_di_partire_non_scarica_niente() {
		// niente server: se provasse a collegarsi, fallirebbe con un altro messaggio
		let spec = modello_finto("http://127.0.0.1:9/mai.bin".into(), 10);
		let base = cartella_di_prova("prima");
		let annulla = Annulla::default();
		annulla.ferma();
		let esito = scarica_modello(&base, spec, |_, _| {}, &annulla).await;
		assert_eq!(esito, Err(SCARICO_ANNULLATO.to_string()));
		assert!(!model_dir(&base, spec.id).join("modello.bin.part").exists());
		let _ = std::fs::remove_dir_all(&base);
	}

	#[tokio::test(flavor = "multi_thread")]
	async fn dopo_un_annullamento_si_puo_riscaricare_da_capo() {
		// il primo scaricamento è annullato; il secondo (un'altra `Annulla`, come fa il comando) arriva in fondo con la
		// somma di controllo giusta
		use sha2::{Digest, Sha256};
		let dati = vec![b'x'; 50_000]; // lo stesso byte che manda il server finto
		let mut h = Sha256::new();
		h.update(&dati);
		let sha: &'static str = Box::leak(esadecimale(&h.finalize()).into_boxed_str());
		let url = server_che_si_ferma(dati.len(), dati.len(), Duration::from_millis(50)).await;
		let url: &'static str = Box::leak(url.into_boxed_str());
		let file: &'static [ModelFile] =
			Box::leak(Box::new([ModelFile { name: "modello.bin", url, sha256: sha, size: dati.len() as u64 }]));
		let spec: &'static ModelSpec =
			Box::leak(Box::new(ModelSpec { id: "modello-di-prova", label: "Prova", files: file, archive: None }));
		let base = cartella_di_prova("riparte");
		let prima = Annulla::default();
		prima.ferma();
		assert_eq!(
			scarica_modello(&base, spec, |_, _| {}, &prima).await,
			Err(SCARICO_ANNULLATO.to_string())
		);
		scarica_modello(&base, spec, |_, _| {}, &Annulla::default()).await.expect("scarica da capo");
		assert!(model_installed(&base, spec));
		let _ = std::fs::remove_dir_all(&base);
	}

	#[test]
	fn lo_stato_dello_scaricamento_ferma_quello_in_corso_e_dice_se_non_ce_n_e() {
		let stato = ScaricoVoce::default();
		assert!(!stato.annulla(), "niente in corso: niente da annullare");
		let a = stato.inizia("whisper-small-int8").expect("parte");
		assert!(stato.inizia("whisper-small-int8").is_err(), "lo stesso modello non due volte insieme");
		assert!(!a.fermato());
		assert!(stato.annulla(), "c'era uno scaricamento: è fermato");
		assert!(a.fermato());
		stato.finito("whisper-small-int8");
		assert!(!stato.annulla(), "finito: non c'è più niente da annullare");
		assert!(stato.inizia("whisper-small-int8").is_ok(), "dopo averlo finito si può ripartire");
	}

	#[test]
	fn modello_non_installato_su_cartella_vuota_e_sha256_corretto() {
		let dir = std::env::temp_dir().join(format!("reasonance-models-test-{}", std::process::id()));
		let _ = std::fs::remove_dir_all(&dir);
		std::fs::create_dir_all(&dir).unwrap();
		// Cartella vuota → nessun modello risulta installato.
		assert!(!model_installed(&dir, &MODELS[0]));
		// sha256_file su contenuto noto (vettore di test NIST: sha256("abc")).
		let p = dir.join("abc.txt");
		std::fs::write(&p, "abc").unwrap();
		assert_eq!(
			sha256_file(&p).unwrap(),
			"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
		);
		let _ = std::fs::remove_dir_all(&dir);
	}

	// ----- 08/12/2026: Parakeet e Qwen3-ASR al posto dei due Whisper (RSNNC/reasonance#352) -----

	/// Installa «per finta» un modello (i file al peso giusto, sparsi; per un archivio la sentinella e gli altri file).
	fn installa_finto(base: &Path, spec: &ModelSpec) {
		let dir = model_dir(base, spec.id);
		std::fs::create_dir_all(&dir).unwrap();
		for f in spec.files {
			std::fs::File::create(dir.join(f.name)).unwrap().set_len(f.size).unwrap();
		}
		if let Some(a) = &spec.archive {
			for f in std::iter::once(&a.sentinel).chain(a.others) {
				let p = dir.join(f);
				std::fs::create_dir_all(p.parent().unwrap()).unwrap();
				std::fs::write(p, b"finto").unwrap();
			}
		}
	}

	#[test]
	fn il_catalogo_offre_parakeet_qwen3_e_supertonic_e_nessun_whisper() {
		let ids: Vec<&str> = MODELS.iter().map(|m| m.id).collect();
		assert_eq!(ids, [PARAKEET_ID, QWEN3_ID, SUPERTONIC_ID]);
		for w in [WHISPER_TINY_ID, WHISPER_SMALL_ID] {
			assert!(offered_model_spec(w).is_none(), "{w} non si offre più da scaricare");
			assert!(model_spec(w).is_some(), "{w} resta conosciuto: si usa come ripiego e si elimina");
		}
		let legacy: Vec<&str> = LEGACY_MODELS.iter().map(|m| m.id).collect();
		assert_eq!(legacy, [WHISPER_TINY_ID, WHISPER_SMALL_ID]);
		assert!(MODELS.iter().all(|m| !m.id.starts_with("whisper")));
		// nessun id due volte, nel catalogo e fra catalogo e modelli di prima
		let mut tutti: Vec<&str> = MODELS.iter().chain(LEGACY_MODELS).map(|m| m.id).collect();
		tutti.sort_unstable();
		tutti.dedup();
		assert_eq!(tutti.len(), MODELS.len() + LEGACY_MODELS.len());
	}

	#[test]
	fn parakeet_e_qwen3_sono_quelli_decisi_con_taglia_e_impronta() {
		let p = model_spec(PARAKEET_ID).unwrap().archive.as_ref().unwrap();
		assert_eq!(
			p.url,
			"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2"
		);
		assert_eq!(p.size, 487_211_443);
		assert_eq!(p.sha256, "1495e91b59d7fc53ddca91f3431758ec99f8fa253fdb0e1e851be0f72b14b0f9");
		let tutti: Vec<&str> = std::iter::once(p.sentinel).chain(p.others.iter().copied()).collect();
		for f in ["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"] {
			assert!(
				tutti.contains(&format!("sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/{f}").as_str()),
				"Parakeet: manca {f}"
			);
		}
		let q = model_spec(QWEN3_ID).unwrap().archive.as_ref().unwrap();
		assert_eq!(
			q.url,
			"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25.tar.bz2"
		);
		assert_eq!(q.size, 878_702_423);
		assert_eq!(q.sha256, "393f8a14e2f5fb96746aaab342997a40641001fbd5bf9592a080a8329178ee96");
		let tutti: Vec<&str> = std::iter::once(q.sentinel).chain(q.others.iter().copied()).collect();
		for f in [
			"conv_frontend.onnx",
			"encoder.int8.onnx",
			"decoder.int8.onnx",
			"tokenizer/vocab.json",
			"tokenizer/merges.txt",
			"tokenizer/tokenizer_config.json",
		] {
			assert!(
				tutti.contains(&format!("sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/{f}").as_str()),
				"Qwen3: manca {f}"
			);
		}
	}

	#[test]
	fn un_archivio_estratto_a_meta_non_passa_per_installato() {
		let base = cartella_di_prova("meta");
		for id in [PARAKEET_ID, QWEN3_ID] {
			let spec = model_spec(id).unwrap();
			assert!(!model_installed(&base, spec), "{id}: cartella vuota");
			let a = spec.archive.as_ref().unwrap();
			// solo la sentinella (estrazione interrotta): non basta
			let dir = model_dir(&base, id);
			std::fs::create_dir_all(dir.join(a.sentinel).parent().unwrap()).unwrap();
			std::fs::write(dir.join(a.sentinel), b"x").unwrap();
			assert!(!model_installed(&base, spec), "{id}: solo la sentinella");
			installa_finto(&base, spec);
			assert!(model_installed(&base, spec), "{id}: estratto per intero");
			// e se ne manca uno qualunque degli altri, di nuovo no
			for f in a.others {
				let p = dir.join(f);
				let tenuto = std::fs::read(&p).unwrap();
				std::fs::remove_file(&p).unwrap();
				assert!(!model_installed(&base, spec), "{id}: senza {f}");
				std::fs::write(&p, tenuto).unwrap();
			}
			assert!(model_installed(&base, spec));
		}
		let _ = std::fs::remove_dir_all(&base);
	}

	#[test]
	fn la_cartella_dei_file_di_un_modello_e_quella_dell_archivio() {
		let base = Path::new("/dati");
		assert_eq!(
			model_root(base, model_spec(PARAKEET_ID).unwrap()),
			base.join("models/parakeet-tdt-v3-int8/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8")
		);
		assert_eq!(
			model_root(base, model_spec(QWEN3_ID).unwrap()),
			base.join("models/qwen3-asr-0.6b-int8/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25")
		);
		// i file piatti dei Whisper stanno nella cartella del modello
		assert_eq!(model_root(base, model_spec(WHISPER_SMALL_ID).unwrap()), base.join("models/whisper-small-int8"));
	}

	#[test]
	fn l_elenco_dice_cosa_c_e_anche_dei_whisper_di_prima_che_non_si_offrono() {
		let base = cartella_di_prova("elenco");
		let stato = |base: &Path| -> Vec<(&'static str, bool)> {
			elenco_modelli(base).into_iter().map(|m| (m.id, m.installed)).collect()
		};
		assert_eq!(
			stato(&base),
			[
				(PARAKEET_ID, false),
				(QWEN3_ID, false),
				(SUPERTONIC_ID, false),
				(WHISPER_TINY_ID, false),
				(WHISPER_SMALL_ID, false)
			]
		);
		// chi ha già installato un Whisper lo ritrova nell'elenco, installato
		installa_finto(&base, model_spec(WHISPER_SMALL_ID).unwrap());
		installa_finto(&base, model_spec(PARAKEET_ID).unwrap());
		assert_eq!(
			stato(&base),
			[
				(PARAKEET_ID, true),
				(QWEN3_ID, false),
				(SUPERTONIC_ID, false),
				(WHISPER_TINY_ID, false),
				(WHISPER_SMALL_ID, true)
			]
		);
		let _ = std::fs::remove_dir_all(&base);
	}

	#[test]
	fn elimina_toglie_anche_i_whisper_di_prima_e_dice_se_il_modello_non_c_e() {
		let base = cartella_di_prova("elimina");
		for id in [WHISPER_TINY_ID, WHISPER_SMALL_ID, PARAKEET_ID, QWEN3_ID] {
			installa_finto(&base, model_spec(id).unwrap());
			assert!(model_installed(&base, model_spec(id).unwrap()));
			elimina_modello(&base, id).unwrap();
			assert!(!model_dir(&base, id).exists(), "{id}: cartella tolta");
			assert!(!model_installed(&base, model_spec(id).unwrap()));
			elimina_modello(&base, id).expect("eliminare ciò che non c'è non è un errore");
		}
		assert!(elimina_modello(&base, "non-esiste").unwrap_err().contains("sconosciuto"));
		let _ = std::fs::remove_dir_all(&base);
	}

	/// Un server HTTP che manda `corpo` per intero a ogni richiesta (un archivio vero, a differenza di `server_che_si_ferma`).
	async fn server_con_i_byte(corpo: Vec<u8>) -> String {
		let ascolto = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
		let porta = ascolto.local_addr().unwrap().port();
		tokio::spawn(async move {
			while let Ok((mut s, _)) = ascolto.accept().await {
				let corpo = corpo.clone();
				tokio::spawn(async move {
					let mut richiesta = [0u8; 2048];
					let _ = s.read(&mut richiesta).await;
					let testa = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", corpo.len());
					let _ = s.write_all(testa.as_bytes()).await;
					let _ = s.write_all(&corpo).await;
					let _ = s.flush().await;
				});
			}
		});
		format!("http://127.0.0.1:{porta}/archivio.tar.bz2")
	}

	/// Un `.tar.bz2` come quelli di sherpa-onnx: una cartella sola con dentro i file del modello e una sottocartella.
	fn archivio_di_prova(file: &[(&str, &[u8])]) -> Vec<u8> {
		let mut tar = tar::Builder::new(bzip2::write::BzEncoder::new(Vec::new(), bzip2::Compression::fast()));
		for (nome, dati) in file {
			let mut testa = tar::Header::new_gnu();
			testa.set_size(dati.len() as u64);
			testa.set_mode(0o644);
			testa.set_cksum();
			tar.append_data(&mut testa, nome, *dati).unwrap();
		}
		tar.into_inner().unwrap().finish().unwrap()
	}

	#[tokio::test(flavor = "multi_thread")]
	async fn un_archivio_si_scarica_si_estrae_e_il_modello_risulta_installato() {
		// la stessa forma di Parakeet e Qwen3: una cartella nell'archivio, i file dentro, una sottocartella
		let file: [(&str, &[u8]); 3] = [
			("cartella-del-modello/encoder.int8.onnx", b"pesi dell'encoder"),
			("cartella-del-modello/tokens.txt", b"a\nb\n"),
			("cartella-del-modello/tokenizer/vocab.json", b"{}"),
		];
		let bytes = archivio_di_prova(&file);
		let sha: &'static str = {
			use sha2::{Digest, Sha256};
			let mut h = Sha256::new();
			h.update(&bytes);
			Box::leak(esadecimale(&h.finalize()).into_boxed_str())
		};
		let url: &'static str = Box::leak(server_con_i_byte(bytes.clone()).await.into_boxed_str());
		let archivio = |sha256: &'static str| ModelArchive {
			url,
			sha256,
			size: bytes.len() as u64,
			sentinel: "cartella-del-modello/encoder.int8.onnx",
			others: &["cartella-del-modello/tokens.txt", "cartella-del-modello/tokenizer/vocab.json"],
		};
		let spec: &'static ModelSpec = Box::leak(Box::new(ModelSpec {
			id: "archivio-di-prova",
			label: "Prova",
			files: &[],
			archive: Some(archivio(sha)),
		}));
		let base = cartella_di_prova("archivio");
		assert!(!model_installed(&base, spec));
		scarica_modello(&base, spec, |_, _| {}, &Annulla::default()).await.expect("scarica ed estrae");
		assert!(model_installed(&base, spec), "sentinella e altri file ci sono");
		let radice = model_root(&base, spec);
		assert_eq!(std::fs::read(radice.join("encoder.int8.onnx")).unwrap(), b"pesi dell'encoder");
		assert_eq!(std::fs::read(radice.join("tokenizer/vocab.json")).unwrap(), b"{}");
		assert!(!model_dir(&base, spec.id).join("model-archive.tar.bz2.part").exists(), "l'archivio si cancella a fine estrazione");
		// già installato: non si scarica di nuovo
		scarica_modello(&base, spec, |_, _| {}, &Annulla::default()).await.expect("già installato");

		// un archivio che non ha l'impronta attesa si rifiuta e non lascia niente di installato
		let cattivo: &'static ModelSpec = Box::leak(Box::new(ModelSpec {
			id: "archivio-cattivo",
			label: "Prova",
			files: &[],
			archive: Some(archivio("0000000000000000000000000000000000000000000000000000000000000000")),
		}));
		let esito = scarica_modello(&base, cattivo, |_, _| {}, &Annulla::default()).await;
		assert!(esito.unwrap_err().contains("integrità"), "l'impronta sbagliata si dice");
		assert!(!model_installed(&base, cattivo));
		assert!(!model_dir(&base, cattivo.id).join("model-archive.tar.bz2.part").exists());
		let _ = std::fs::remove_dir_all(&base);
	}

	// ----- 08/12/2026: scaricato il modello della lingua, i Whisper di prima si tolgono da soli -----

	#[test]
	fn scaricato_un_modello_di_dettatura_nuovo_i_whisper_di_prima_si_tolgono_da_soli() {
		for nuovo in [PARAKEET_ID, QWEN3_ID] {
			let base = cartella_di_prova("prune");
			for vecchio in [WHISPER_TINY_ID, WHISPER_SMALL_ID] {
				installa_finto(&base, model_spec(vecchio).unwrap());
			}
			installa_finto(&base, model_spec(nuovo).unwrap());
			installa_finto(&base, model_spec(SUPERTONIC_ID).unwrap());
			let tolti = dopo_lo_scaricamento(&base, model_spec(nuovo).unwrap());
			assert_eq!(tolti, [WHISPER_TINY_ID, WHISPER_SMALL_ID], "{nuovo}");
			for vecchio in [WHISPER_TINY_ID, WHISPER_SMALL_ID] {
				assert!(!model_dir(&base, vecchio).exists(), "{nuovo}: {vecchio} tolto");
			}
			// il modello nuovo e la voce di lettura non si toccano
			assert!(model_installed(&base, model_spec(nuovo).unwrap()));
			assert!(model_installed(&base, model_spec(SUPERTONIC_ID).unwrap()));
			// la seconda volta non c'è più niente da togliere
			assert!(dopo_lo_scaricamento(&base, model_spec(nuovo).unwrap()).is_empty());
			let _ = std::fs::remove_dir_all(&base);
		}
	}

	#[test]
	fn la_voce_di_lettura_e_i_whisper_stessi_non_tolgono_niente() {
		let base = cartella_di_prova("prune-no");
		installa_finto(&base, model_spec(WHISPER_SMALL_ID).unwrap());
		assert!(dopo_lo_scaricamento(&base, model_spec(SUPERTONIC_ID).unwrap()).is_empty(), "scaricata la voce");
		assert!(dopo_lo_scaricamento(&base, model_spec(WHISPER_SMALL_ID).unwrap()).is_empty(), "un Whisper non toglie se stesso");
		assert!(model_installed(&base, model_spec(WHISPER_SMALL_ID).unwrap()), "il Whisper c'è ancora, ripiego della dettatura");
		let _ = std::fs::remove_dir_all(&base);
	}

	#[tokio::test(flavor = "multi_thread")]
	async fn dopo_uno_scaricamento_vero_di_un_modello_di_dettatura_i_whisper_non_ci_sono_piu() {
		// lo scaricamento dal server finto di un archivio con le stesse parti di Parakeet, poi quello che fa il comando
		const NOMI: [&str; 4] = [
			"sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/encoder.int8.onnx",
			"sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/decoder.int8.onnx",
			"sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/joiner.int8.onnx",
			"sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/tokens.txt",
		];
		let nomi = NOMI;
		let file: Vec<(&str, &[u8])> = nomi.iter().map(|n| (*n, b"finto" as &[u8])).collect();
		let bytes = archivio_di_prova(&file);
		let sha: &'static str = {
			use sha2::{Digest, Sha256};
			let mut h = Sha256::new();
			h.update(&bytes);
			Box::leak(esadecimale(&h.finalize()).into_boxed_str())
		};
		let url: &'static str = Box::leak(server_con_i_byte(bytes.clone()).await.into_boxed_str());
		let spec: &'static ModelSpec = Box::leak(Box::new(ModelSpec {
			id: PARAKEET_ID,
			label: "Prova",
			files: &[],
			archive: Some(ModelArchive {
				url,
				sha256: sha,
				size: bytes.len() as u64,
				sentinel: nomi[0],
				others: &[NOMI[1], NOMI[2], NOMI[3]],
			}),
		}));
		let base = cartella_di_prova("prune-vero");
		installa_finto(&base, model_spec(WHISPER_SMALL_ID).unwrap());
		assert!(model_installed(&base, model_spec(WHISPER_SMALL_ID).unwrap()));
		scarica_modello(&base, spec, |_, _| {}, &Annulla::default()).await.expect("scarica ed estrae");
		assert!(model_installed(&base, spec));
		// scaricato e verificato: i Whisper si tolgono
		assert_eq!(dopo_lo_scaricamento(&base, spec), [WHISPER_SMALL_ID]);
		assert!(!model_dir(&base, WHISPER_SMALL_ID).exists());
		// uno scaricamento che non riesce non tocca i Whisper: il comando chiama `dopo_lo_scaricamento` solo se è riuscito
		installa_finto(&base, model_spec(WHISPER_SMALL_ID).unwrap());
		let cattivo: &'static ModelSpec = Box::leak(Box::new(ModelSpec {
			id: QWEN3_ID,
			label: "Prova",
			files: &[],
			archive: Some(ModelArchive {
				url,
				sha256: "0000000000000000000000000000000000000000000000000000000000000000",
				size: bytes.len() as u64,
				sentinel: nomi[0],
				others: &[],
			}),
		}));
		assert!(scarica_modello(&base, cattivo, |_, _| {}, &Annulla::default()).await.is_err());
		assert!(model_installed(&base, model_spec(WHISPER_SMALL_ID).unwrap()), "il Whisper resta se lo scaricamento fallisce");
		let _ = std::fs::remove_dir_all(&base);
	}
}
