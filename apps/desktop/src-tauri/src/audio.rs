//! L'audio della voce su Linux (#427, 17/12/2026): il cookie di Pulse, e un'uscita o un ingresso che vanno nel nulla.
//!
//! **Il cookie.** L'host Pulse di cpal (crate `pulseaudio`, scritto in Rust) nella stretta di mano manda il cookie che trova
//! (`$PULSE_COOKIE`, `~/.config/pulse/cookie`, `~/.pulse-cookie`) e, se non ce n'è nessuno, un cookie vuoto: il server (anche quello di
//! PipeWire) lo rifiuta («AUTH … Argomento non valido», visto nel registro del server privato) e cpal ripiega su ALSA, che in vibedrive
//! va nel nulla. libpulse, al suo posto, se ne crea uno a caso; facciamo lo stesso, in un file nostro, con `PULSE_COOKIE`.
//!
//! **Il nulla.**
//!
//! Dove ALSA non ha il ponte verso il server audio del computer (il contenitore di vibedrive: `pipewire libpulse alsa-utils`, niente
//! `pipewire-alsa`, niente `/dev/snd`) il suo dispositivo «default» è il PCM `null`: si apre senza errore, suona e ascolta il silenzio.
//! La lettura ad alta voce «riusciva» e la persona non sentiva niente; la dettatura avrebbe ascoltato zeri. Con l'host Pulse di cpal
//! (Cargo.toml) l'app ci passa davanti quando un server Pulse c'è; quando non c'è e resta ALSA su `null`, l'app lo dice invece di tacere.
//! Il tipo del PCM lo dice ALSA stessa (`snd_pcm_dump`, che per il PCM null comincia con «Null PCM»), non il nome: `default` può
//! essere `null` sotto un altro nome.

/// Se nessun cookie di Pulse si trova, ne scrive uno a caso (256 byte, come libpulse, 0600) nella cartella dei socket della persona,
/// o in quella temporanea, e lo indica con `PULSE_COOKIE`. Va chiamata all'inizio di `run()`, quando il processo ha un thread solo.
#[cfg(target_os = "linux")]
pub fn prepara_il_cookie_di_pulse() {
	if std::env::var_os("PULSE_COOKIE").is_some() || cookie_della_casa().is_some() {
		return;
	}
	let cartella = std::env::var_os("XDG_RUNTIME_DIR")
		.map(std::path::PathBuf::from)
		.filter(|d| d.is_dir())
		.unwrap_or_else(std::env::temp_dir);
	let file = cartella.join(format!("reasonance-pulse-cookie-{}", std::process::id()));
	if scrivi_un_cookie(&file).is_ok() {
		// SAFETY: chiamata all'inizio di `run()`, prima che Tauri, GTK e tokio creino thread (come `__NV_DISABLE_EXPLICIT_SYNC`).
		unsafe { std::env::set_var("PULSE_COOKIE", &file) };
	}
}

#[cfg(not(target_os = "linux"))]
pub fn prepara_il_cookie_di_pulse() {}

/// Il cookie che libpulse lascia nella casa, dove il crate `pulseaudio` lo cerca.
#[cfg(target_os = "linux")]
fn cookie_della_casa() -> Option<std::path::PathBuf> {
	let casa = std::path::PathBuf::from(std::env::var_os("HOME")?);
	[casa.join(".config/pulse/cookie"), casa.join(".pulse-cookie")]
		.into_iter()
		.find(|p| p.exists())
}

/// 256 byte a caso (`/dev/urandom`), solo per chi lo scrive.
#[cfg(target_os = "linux")]
fn scrivi_un_cookie(file: &std::path::Path) -> std::io::Result<()> {
	use std::io::{Read, Write};
	use std::os::unix::fs::OpenOptionsExt;
	let mut cookie = [0u8; 256];
	std::fs::File::open("/dev/urandom")?.read_exact(&mut cookie)?;
	let mut f = std::fs::OpenOptions::new()
		.write(true)
		.create(true)
		.truncate(true)
		.mode(0o600)
		.open(file)?;
	f.write_all(&cookie)
}

/// Da dove passa l'audio: verso le casse (lettura) o dal microfono (dettatura).
#[derive(Clone, Copy, Debug)]
pub enum Verso {
	Uscita,
	Ingresso,
}

/// `true` se l'host che cpal sceglie è ALSA e il suo dispositivo predefinito, per quel verso, è il PCM `null`. Ogni dubbio (ALSA non
/// si apre, il dispositivo è occupato) dice `false`: lì l'errore vero lo dà cpal, con le sue parole.
#[cfg(target_os = "linux")]
pub fn predefinito_nel_nulla(verso: Verso) -> bool {
	if cpal::default_host().id() != cpal::HostId::Alsa {
		return false;
	}
	pcm_nel_nulla("default", verso)
}

#[cfg(not(target_os = "linux"))]
pub fn predefinito_nel_nulla(_verso: Verso) -> bool {
	false
}

/// `true` se il PCM `nome` di ALSA è di tipo null.
#[cfg(target_os = "linux")]
fn pcm_nel_nulla(nome: &str, verso: Verso) -> bool {
	let direzione = match verso {
		Verso::Uscita => alsa::Direction::Playback,
		Verso::Ingresso => alsa::Direction::Capture,
	};
	let Ok(pcm) = alsa::PCM::new(nome, direzione, true) else {
		return false;
	};
	let Ok(mut uscita) = alsa::Output::buffer_open() else {
		return false;
	};
	if pcm.dump(&mut uscita).is_err() {
		return false;
	}
	descrive_un_pcm_null(&uscita.to_string())
}

/// La descrizione di `snd_pcm_dump` è quella del PCM null (`pcm_null.c`: «Null PCM»).
fn descrive_un_pcm_null(descrizione: &str) -> bool {
	descrizione.trim_start().starts_with("Null PCM")
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn riconosce_la_descrizione_del_pcm_null_e_non_le_altre() {
		assert!(descrive_un_pcm_null("Null PCM\nIts setup is:\n"));
		assert!(!descrive_un_pcm_null("PipeWire PCM\n"));
		assert!(!descrive_un_pcm_null("Hardware PCM card 0 'HDA Intel PCH' device 0 subdevice 0\n"));
		assert!(!descrive_un_pcm_null(""));
	}

	#[cfg(target_os = "linux")]
	#[test]
	fn il_pcm_null_di_alsa_e_riconosciuto_nei_due_versi() {
		// In un processo figlio con una configurazione di ALSA sua, che dice `pcm.null`: non si dipende da quella di chi prova (il
		// collaudo senza schermo ne dà una che dice solo `default`, e lì `null` non c'era). L'ambiente si cambia solo nel figlio.
		if std::env::var_os("REASONANCE_PROVA_FIGLIO_PCM_NULL").is_some() {
			assert!(pcm_nel_nulla("null", Verso::Uscita), "uscita");
			assert!(pcm_nel_nulla("null", Verso::Ingresso), "ingresso");
			return;
		}
		let d = std::env::temp_dir().join(format!("reasonance-prova-pcm-null-{}", std::process::id()));
		std::fs::create_dir_all(&d).unwrap();
		let conf = d.join("alsa.conf");
		std::fs::write(&conf, "pcm.null { type null }\n").unwrap();
		let esito = std::process::Command::new(std::env::current_exe().unwrap())
			.args(["--exact", "audio::tests::il_pcm_null_di_alsa_e_riconosciuto_nei_due_versi", "--nocapture"])
			.env("REASONANCE_PROVA_FIGLIO_PCM_NULL", "1")
			.env("ALSA_CONFIG_PATH", &conf)
			.output()
			.unwrap();
		let _ = std::fs::remove_dir_all(&d);
		assert!(
			esito.status.success(),
			"{}{}",
			String::from_utf8_lossy(&esito.stdout),
			String::from_utf8_lossy(&esito.stderr)
		);
	}

	#[cfg(target_os = "linux")]
	#[test]
	fn il_cookie_scritto_e_lungo_256_byte_e_solo_di_chi_lo_scrive() {
		use std::os::unix::fs::PermissionsExt;
		let f = std::env::temp_dir().join(format!("reasonance-prova-cookie-{}", std::process::id()));
		scrivi_un_cookie(&f).unwrap();
		assert_eq!(std::fs::read(&f).unwrap().len(), 256);
		assert_eq!(std::fs::metadata(&f).unwrap().permissions().mode() & 0o777, 0o600);
		let _ = std::fs::remove_file(&f);
	}

	/// Il controllo vero, con la scelta dell'host di cpal, in un processo figlio con l'ambiente di vibedrive senza Pulse: ALSA su
	/// «null» (una configurazione che dice solo quello) e nessun server Pulse. L'ambiente si cambia solo nel figlio (edition 2024).
	#[cfg(target_os = "linux")]
	#[test]
	fn con_alsa_su_null_e_senza_pulse_la_voce_lo_sa() {
		if std::env::var_os("REASONANCE_PROVA_FIGLIO_NULLA").is_some() {
			assert!(predefinito_nel_nulla(Verso::Uscita), "uscita");
			assert!(predefinito_nel_nulla(Verso::Ingresso), "ingresso");
			return;
		}
		let d = std::env::temp_dir().join(format!("reasonance-prova-nulla-{}", std::process::id()));
		std::fs::create_dir_all(&d).unwrap();
		let conf = d.join("alsa.conf");
		std::fs::write(&conf, "pcm.!default { type null }\nctl.!default { type null }\n").unwrap();
		let esito = std::process::Command::new(std::env::current_exe().unwrap())
			.args(["--exact", "audio::tests::con_alsa_su_null_e_senza_pulse_la_voce_lo_sa", "--nocapture"])
			.env("REASONANCE_PROVA_FIGLIO_NULLA", "1")
			.env("ALSA_CONFIG_PATH", &conf)
			.env("XDG_RUNTIME_DIR", &d)
			.env("PULSE_SERVER", format!("unix:{}/nessun-pulse", d.display()))
			.env_remove("PULSE_RUNTIME_PATH")
			.output()
			.unwrap();
		let _ = std::fs::remove_dir_all(&d);
		assert!(
			esito.status.success(),
			"{}{}",
			String::from_utf8_lossy(&esito.stdout),
			String::from_utf8_lossy(&esito.stderr)
		);
	}

	#[cfg(target_os = "linux")]
	#[test]
	fn un_pcm_che_non_esiste_non_e_il_nulla() {
		assert!(!pcm_nel_nulla("nessun_dispositivo_reasonance", Verso::Uscita));
	}
}
