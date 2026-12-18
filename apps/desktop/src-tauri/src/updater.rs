//! Updater leggero per il binario "snello". L'updater integrato di Tauri copre l'AppImage, non
//! il binario nudo: qui controlliamo un `latest.json` pubblico su reasonance-build, VERIFICHIAMO
//! la firma minisign del nuovo binario, sostituiamo l'eseguibile in esecuzione e riavviamo.
//! Design: firma obbligatoria sempre. Dal 30/10/2026 l'aggiornamento è AUTOMATICO (richiesta
//! dell'utente: «le build si scarichino automaticamente da github e l'applicativo si aggiorni ad
//! ogni nuova release»): la UI controlla all'avvio e a intervalli, scarica e sostituisce da sola, e
//! il nuovo binario parte al prossimo avvio o con «Riavvia adesso» (`riavvia_app`). Nessun
//! riavvio forzato: nel processo in corso ci sono le CLI e le chat dell'utente.

use crate::parola;
use std::io::{Read, Write};
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// Chiave pubblica minisign (raw, 2ª riga del .pub). Verifica l'autenticità degli aggiornamenti.
const PUBKEY: &str = "RWS9iMBoiokCIqsqxtOjgFNoDPq9LcaYmffZXBf53ov72i7izw1r1GnC";

/// Manifest pubblico Linux: `latest.json` (formato piatto, RETROCOMPATIBILE con le v0.0.x già
/// installate). L'updater integrato di Windows/macOS usa un manifest SEPARATO `latest-tauri.json`
/// (formato con `platforms`), per non collidere.
const MANIFEST_URL: &str =
	"https://github.com/RSNNC/reasonance-build/releases/latest/download/latest.json";

#[derive(Deserialize)]
struct Manifest {
	/// Versione dell'ultima release (semver).
	version: String,
	#[serde(default)]
	notes: String,
	/// URL del NUOVO binario (non il tarball: qui sostituiamo l'eseguibile).
	url: String,
	/// Firma minisign del binario (contenuto del file `.minisig`).
	signature: String,
}

/// Su Windows/macOS l'aggiornamento passa dall'updater INTEGRATO di Tauri (bundle NSIS/dmg); su
/// Linux dal nostro updater custom (binario nudo). La UI chiede QUI quale usare — fonte affidabile,
/// a differenza dello user-agent del webview (falsificabile/override nei test).
#[tauri::command]
pub fn updater_uses_tauri() -> bool {
	cfg!(any(target_os = "windows", target_os = "macos"))
}

/// Il binario l'ha installato il GESTORE DEI PACCHETTI (es. `reasonance-bin` da AUR, in `/usr/bin`):
/// lì gli aggiornamenti li porta lui, e noi non possiamo né dobbiamo sostituire un file del sistema
/// (sarebbe un errore di permessi a ogni controllo, e pacman non saprebbe più cosa ha installato).
#[tauri::command]
pub fn updater_gestito_dal_sistema() -> bool {
	gestito_dal_sistema(std::env::current_exe().ok().as_deref())
}

fn gestito_dal_sistema(exe: Option<&std::path::Path>) -> bool {
	#[cfg(target_os = "linux")]
	{
		let Some(exe) = exe else { return false };
		// Esplicito anche se da utente normale lì non si scrive: vale anche se l'app gira da root.
		if exe.starts_with("/usr/") || exe.starts_with("/opt/") {
			return true;
		}
		// Fuori da lì: se nella sua cartella non possiamo scrivere, non possiamo sostituirlo.
		exe.parent().is_some_and(|d| !scrivibile(d))
	}
	#[cfg(not(target_os = "linux"))]
	{
		let _ = exe;
		false
	}
}

#[cfg(target_os = "linux")]
fn scrivibile(cartella: &std::path::Path) -> bool {
	use std::os::unix::ffi::OsStrExt;
	let Ok(c) = std::ffi::CString::new(cartella.as_os_str().as_bytes()) else { return false };
	// SAFETY: access(2) legge solo la stringa terminata da zero che le passiamo.
	unsafe { libc::access(c.as_ptr(), libc::W_OK) == 0 }
}

/// Info restituita alla UI quando c'è un aggiornamento.
#[derive(Serialize, Clone)]
pub struct UpdateInfo {
	pub version: String,
	pub current: String,
	pub notes: String,
}

/// Agente HTTP con un tetto di tempo per l'INTERA richiesta (ureq 3: `timeout_global`).
fn agente(tetto: Duration) -> ureq::Agent {
	ureq::Agent::config_builder()
		.timeout_global(Some(tetto))
		.build()
		.into()
}

/// Dove si legge il manifest. Solo in una build di sviluppo `REASONANCE_AGGIORNAMENTI_MANIFEST` lo cambia: un indirizzo, o il
/// percorso di un file. Le prove dell'app vera gli danno un manifest finto con la versione di adesso: altrimenti, appena esce
/// una versione più nuova del binario in prova, l'app sotto prova la scarica, si sostituisce con lei e le prove dopo
/// girano sulla versione pubblicata (18/12/2026, giornata tipo dopo la 2.2.2). Nella versione pubblicata non conta.
fn manifest_scelto() -> Option<String> {
	if !cfg!(debug_assertions) {
		return None;
	}
	std::env::var("REASONANCE_AGGIORNAMENTI_MANIFEST").ok().filter(|v| !v.trim().is_empty())
}

fn fetch_manifest() -> Result<Manifest, String> {
	manifest_da(manifest_scelto())
}

fn manifest_da(scelto: Option<String>) -> Result<Manifest, String> {
	if let Some(altro) = scelto {
		if !altro.starts_with("http://") && !altro.starts_with("https://") {
			let testo =
				std::fs::read_to_string(&altro).map_err(|e| parola!("rust_updater_manifest", e = e))?;
			return serde_json::from_str(&testo).map_err(|e| parola!("rust_updater_manifest", e = e));
		}
		return agente(Duration::from_secs(15))
			.get(&altro)
			.call()
			.map_err(|e| parola!("rust_updater_rete", e = e))?
			.body_mut()
			.read_json::<Manifest>()
			.map_err(|e| parola!("rust_updater_manifest", e = e));
	}
	agente(Duration::from_secs(15))
		.get(MANIFEST_URL)
		.call()
		.map_err(|e| parola!("rust_updater_rete", e = e))?
		.body_mut()
		.read_json::<Manifest>()
		.map_err(|e| parola!("rust_updater_manifest", e = e))
}

fn is_newer(remote: &str, current: &str) -> bool {
	match (
		semver::Version::parse(remote.trim_start_matches('v')),
		semver::Version::parse(current),
	) {
		(Ok(r), Ok(c)) => r > c,
		_ => false,
	}
}

/// Controlla se esiste una versione più recente. `None` = già aggiornati.
#[tauri::command]
pub async fn check_update() -> Result<Option<UpdateInfo>, String> {
	let current = env!("CARGO_PKG_VERSION").to_string();
	let m = tauri::async_runtime::spawn_blocking(fetch_manifest)
		.await
		.map_err(|e| e.to_string())??;
	Ok(is_newer(&m.version, &current).then_some(UpdateInfo {
		version: m.version,
		current,
		notes: m.notes,
	}))
}

/// Scarica il nuovo binario, VERIFICA la firma minisign e sostituisce l'eseguibile. NON riavvia:
/// il processo in corso continua col vecchio (su Linux il file aperto resta valido finché il
/// processo vive: la sostituzione cambia il nome, non l'inode in uso). Restituisce la versione
/// installata, che parte al prossimo avvio.
#[tauri::command]
pub async fn apply_update(webview: tauri::Webview) -> Result<String, String> {
	crate::webview_guard::ensure_main(&webview)?;
	tauri::async_runtime::spawn_blocking(download_verify_replace)
		.await
		.map_err(|e| e.to_string())?
}

/// «Riavvia adesso»: riparte col binario appena installato. Lo chiede SOLO l'utente. Prima chiude
/// le CLI con i loro alberi (il riavvio non lascia orfani; le bozze le ha già salvate la UI).
#[tauri::command]
pub fn riavvia_app(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	agenti: tauri::State<'_, crate::agent::AgentState>,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	agenti.abbatti_tutte();
	app.restart()
}

/// Chiude TUTTE le CLI coi loro alberi, aspettando che sia fatto. La UI lo chiama un attimo prima
/// di `install()` del plugin: su Windows l'installatore chiude l'app con `std::process::exit(0)`
/// (tauri-plugin-updater 2.14), che salta il `kill_on_drop` di tokio, e il suo `on_before_exit`
/// pulisce solo le risorse di Tauri, non lo stato dell'app. Senza, le CLI resterebbero orfane.
#[tauri::command]
pub fn chiudi_tutte_le_cli(
	webview: tauri::Webview,
	agenti: tauri::State<'_, crate::agent::AgentState>,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	agenti.abbatti_tutte();
	Ok(())
}

fn download_verify_replace() -> Result<String, String> {
	// una build di sviluppo non si sostituisce mai con una versione pubblicata (è il binario che si sta provando)
	if cfg!(debug_assertions) {
		return Err(parola!("rust_updater_build_di_sviluppo"));
	}
	let m = fetch_manifest()?;

	// 1) download del nuovo binario
	// `as_reader()`, non `read_to_vec()`: quest'ultimo in ureq 3 si ferma a 10 MB, e il binario
	// ne pesa ~40.
	let mut bytes = Vec::new();
	agente(Duration::from_secs(180))
		.get(&m.url)
		.call()
		.map_err(|e| format!("download: {e}"))?
		.body_mut()
		.as_reader()
		.read_to_end(&mut bytes)
		.map_err(|e| format!("download (lettura): {e}"))?;

	// 2) verifica firma minisign — se fallisce, si RIFIUTA l'aggiornamento (mai eseguire ignoto).
	let pk = minisign_verify::PublicKey::from_base64(PUBKEY).map_err(|e| format!("pubkey: {e}"))?;
	let sig =
		minisign_verify::Signature::decode(&m.signature).map_err(|e| parola!("rust_updater_firma", e = e))?;
	pk.verify(&bytes, &sig, false)
		.map_err(|_| parola!("rust_updater_firma_non_verificata"))?;

	// 3) scrive il nuovo binario in un temp eseguibile, poi sostituisce l'eseguibile corrente.
	let tmp = std::env::temp_dir().join(format!("reasonance-update-{}", std::process::id()));
	{
		let mut f = std::fs::File::create(&tmp).map_err(|e| format!("temp: {e}"))?;
		f.write_all(&bytes).map_err(|e| format!("temp write: {e}"))?;
	}
	#[cfg(unix)]
	{
		use std::os::unix::fs::PermissionsExt;
		std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755))
			.map_err(|e| format!("chmod: {e}"))?;
	}
	self_replace::self_replace(&tmp).map_err(|e| parola!("rust_updater_sostituzione", e = e))?;
	let _ = std::fs::remove_file(&tmp);
	Ok(m.version)
}

#[cfg(test)]
mod tests {
	use super::*;

	// Vettore firmato con la STESSA chiave privata di rilascio (tauri signer → algoritmo minisign
	// "ED" prehashed, identico alle release reali). Il gate di firma è la sola cosa che impedisce di
	// eseguire un binario ostile: se questi test cadono, NON si rilascia.

	#[test]
	fn il_manifest_scelto_si_legge_anche_da_un_file() {
		let cartella = std::env::temp_dir().join(format!("reasonance-manifest-{}", std::process::id()));
		std::fs::create_dir_all(&cartella).unwrap();
		let f = cartella.join("latest.json");
		std::fs::write(&f, r#"{"version":"0.0.0","notes":"","url":"http://127.0.0.1:9/","signature":""}"#).unwrap();
		let m = manifest_da(Some(f.to_string_lossy().into_owned())).unwrap();
		assert_eq!(m.version, "0.0.0");
		assert!(!is_newer(&m.version, env!("CARGO_PKG_VERSION")), "il manifest delle prove non propone mai un aggiornamento");
		assert!(manifest_da(Some(cartella.join("non-c-e.json").to_string_lossy().into_owned())).is_err());
		let _ = std::fs::remove_dir_all(&cartella);
	}

	#[test]
	fn una_build_di_sviluppo_non_si_sostituisce_mai() {
		// `cargo test` compila con debug_assertions: come il binario delle prove dell'app vera
		assert!(cfg!(debug_assertions));
		let e = download_verify_replace().unwrap_err();
		assert_eq!(e, parola!("rust_updater_build_di_sviluppo"));
	}
	const TEST_MSG: &[u8] = b"reasonance-updater-test-vector-v1";
	const TEST_SIG: &str = "untrusted comment: signature from tauri secret key\nRUS9iMBoiokCIqFGH35yBPhA+DQE+X27GTBOVm4amyCzHLBdbXIbZAQ6xdYiShwYSpkYSABgzEAg7GOsL268YO8rk4Vp7urxgQI=\ntrusted comment: timestamp:1797094994\tfile:tv.bin\nBkJ3il7AGFVO75DzXXZng5G3D6q96a2klAFeFL2nPIXKtv0Fi1jOLRWRZRRYBmMorkwQ2CCNUC3ijBjcw8MCBg==\n";

	fn pk() -> minisign_verify::PublicKey {
		minisign_verify::PublicKey::from_base64(PUBKEY).expect("pubkey bakata valida")
	}

	#[test]
	fn firma_valida_accettata() {
		let sig = minisign_verify::Signature::decode(TEST_SIG).expect("firma decodificabile");
		assert!(
			pk().verify(TEST_MSG, &sig, false).is_ok(),
			"la firma valida sul contenuto esatto deve passare"
		);
	}

	#[test]
	fn contenuto_alterato_rifiutato() {
		let sig = minisign_verify::Signature::decode(TEST_SIG).expect("firma decodificabile");
		let mut tampered = TEST_MSG.to_vec();
		tampered[0] ^= 0x01; // un solo bit diverso → firma non più valida
		assert!(
			pk().verify(&tampered, &sig, false).is_err(),
			"un binario alterato deve essere RIFIUTATO"
		);
	}

	#[cfg(target_os = "linux")]
	#[test]
	fn installato_dal_sistema_niente_aggiornamento_proprio() {
		use std::os::unix::fs::PermissionsExt;
		use std::path::Path;
		// Dal gestore dei pacchetti (AUR) → gestito dal sistema.
		assert!(gestito_dal_sistema(Some(Path::new("/usr/bin/reasonance"))));
		assert!(gestito_dal_sistema(Some(Path::new("/opt/reasonance/reasonance"))));
		// Installato da install.sh in una cartella dell'utente → l'aggiornamento è nostro.
		let casa = std::env::temp_dir().join(format!("reasonance-gestito-{}", std::process::id()));
		std::fs::create_dir_all(&casa).unwrap();
		assert!(!gestito_dal_sistema(Some(&casa.join("reasonance"))));
		// Una cartella in cui non possiamo scrivere → non possiamo sostituirlo (salvo da root).
		let chiusa = casa.join("chiusa");
		std::fs::create_dir(&chiusa).unwrap();
		std::fs::set_permissions(&chiusa, std::fs::Permissions::from_mode(0o555)).unwrap();
		let da_root = unsafe { libc::geteuid() } == 0;
		assert_eq!(gestito_dal_sistema(Some(&chiusa.join("reasonance"))), !da_root);
		std::fs::set_permissions(&chiusa, std::fs::Permissions::from_mode(0o755)).unwrap();
		let _ = std::fs::remove_dir_all(&casa);
		assert!(!gestito_dal_sistema(None));
	}

	#[test]
	fn semver_gate() {
		assert!(is_newer("0.0.1", "0.0.0"));
		assert!(is_newer("v0.0.1", "0.0.0"), "la 'v' iniziale va tollerata");
		assert!(!is_newer("0.0.0", "0.0.0"), "stessa versione = nessun update");
		assert!(!is_newer("0.0.0", "0.0.1"), "più vecchia = nessun update");
		assert!(!is_newer("spazzatura", "0.0.0"), "manifest illeggibile = nessun update");
	}
}
