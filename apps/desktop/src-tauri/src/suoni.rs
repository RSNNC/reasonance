//! **Suoni di stato su Linux: che cosa manca quando la webview rifiuta l'audio.**
//!
//! Su Linux la webview (WebKitGTK) suona attraverso GStreamer, con la catena
//! `webkitwebaudiosrc → audioconvert → audioresample → autoaudiosink`. Se uno di quei pezzi non è
//! installato, `AudioContext.resume()` fallisce con «InvalidStateError: Failed to start the audio
//! device»: una frase che fa pensare all'audio del sistema, e invece manca un pacchetto. Su Arch ed
//! EndeavourOS `autoaudiosink` sta in `gst-plugins-good`, che per `webkit2gtk-4.1` è solo una
//! dipendenza facoltativa: il 31/10/2026 un utente si è trovato proprio lì (riprodotto sull'app vera
//! nascondendo quei plugin). Qui si guarda quale pezzo manca e con quale comando lo si installa sulla
//! distribuzione in uso, così l'app lo può dire con parole sue.

use serde::Serialize;
use std::path::{Path, PathBuf};

/// I pezzi della catena audio di WebKitGTK, con il modulo di GStreamer che li porta.
const PEZZI: [(&str, Modulo); 3] = [
	("libgstautodetect.so", Modulo::Good),
	("libgstaudioconvert.so", Modulo::Base),
	("libgstaudioresample.so", Modulo::Base),
];

#[derive(Clone, Copy, PartialEq, Debug)]
enum Modulo {
	Base,
	Good,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Famiglia {
	Arch,
	Debian,
	Fedora,
	Suse,
}

/// Che cosa manca per suonare, e come si installa.
#[derive(Serialize, Debug, PartialEq)]
pub struct AudioMancante {
	/// I pacchetti da installare, coi nomi della distribuzione (o quelli di GStreamer se non la
	/// riconosciamo).
	pub pacchetti: Vec<String>,
	/// Il comando che li installa, se riconosciamo la distribuzione.
	pub comando: Option<String>,
}

/// `None` = non manca niente che sappiamo vedere (la causa è un'altra), oppure non siamo su Linux,
/// oppure non troviamo le cartelle dei plugin (una distribuzione che li tiene altrove): in questi
/// casi l'app mostra l'errore com'è, senza inventare una causa.
#[tauri::command]
pub fn suoni_cosa_manca(webview: tauri::Webview) -> Result<Option<AudioMancante>, String> {
	crate::webview_guard::ensure_main(&webview)?;
	if !cfg!(target_os = "linux") {
		return Ok(None);
	}
	let os_release = std::fs::read_to_string("/etc/os-release")
		.or_else(|_| std::fs::read_to_string("/usr/lib/os-release"))
		.unwrap_or_default();
	Ok(cosa_manca(&os_release, &cartelle_dei_plugin(|k| std::env::var_os(k))))
}

fn cosa_manca(os_release: &str, cartelle: &[PathBuf]) -> Option<AudioMancante> {
	if !cartelle.iter().any(|c| c.is_dir()) {
		return None;
	}
	let mut moduli: Vec<Modulo> = Vec::new();
	for (file, modulo) in PEZZI {
		if !cartelle.iter().any(|c| c.join(file).is_file()) && !moduli.contains(&modulo) {
			moduli.push(modulo);
		}
	}
	if moduli.is_empty() {
		return None;
	}
	let famiglia = famiglia(os_release);
	let pacchetti = moduli.iter().map(|m| pacchetto(*m, famiglia).to_string()).collect::<Vec<_>>();
	let comando = famiglia.map(|f| {
		let installa = match f {
			Famiglia::Arch => "sudo pacman -S --needed",
			Famiglia::Debian => "sudo apt install",
			Famiglia::Fedora => "sudo dnf install",
			Famiglia::Suse => "sudo zypper install",
		};
		format!("{installa} {}", pacchetti.join(" "))
	});
	Some(AudioMancante { pacchetti, comando })
}

/// Dove GStreamer cerca i plugin, con le sue stesse regole: `GST_PLUGIN_SYSTEM_PATH_1_0` (o, senza,
/// `GST_PLUGIN_SYSTEM_PATH`) SOSTITUISCE le cartelle di sistema; `GST_PLUGIN_PATH_1_0` (o
/// `GST_PLUGIN_PATH`) se ne aggiunge davanti. Le cartelle di sistema sono quelle delle distribuzioni
/// diffuse: la libreria le ha scritte dentro, e da fuori non si leggono.
fn cartelle_dei_plugin(env: impl Fn(&str) -> Option<std::ffi::OsString>) -> Vec<PathBuf> {
	let prima = |a: &str, b: &str| env(a).or_else(|| env(b));
	let mut cartelle: Vec<PathBuf> = prima("GST_PLUGIN_PATH_1_0", "GST_PLUGIN_PATH")
		.map(|v| std::env::split_paths(&v).collect())
		.unwrap_or_default();
	match prima("GST_PLUGIN_SYSTEM_PATH_1_0", "GST_PLUGIN_SYSTEM_PATH") {
		Some(v) => cartelle.extend(std::env::split_paths(&v)),
		None => {
			if let Some(casa) = env("HOME") {
				cartelle.push(Path::new(&casa).join(".local/share/gstreamer-1.0/plugins"));
			}
			cartelle.extend(
				[
					"/usr/lib/gstreamer-1.0",
					"/usr/lib64/gstreamer-1.0",
					"/usr/lib/x86_64-linux-gnu/gstreamer-1.0",
					"/usr/lib/aarch64-linux-gnu/gstreamer-1.0",
					"/usr/local/lib/gstreamer-1.0",
				]
				.map(PathBuf::from),
			);
		}
	}
	cartelle.retain(|c| !c.as_os_str().is_empty());
	cartelle
}

/// La famiglia della distribuzione da `/etc/os-release`: prima `ID`, poi `ID_LIKE` nell'ordine in
/// cui li scrive (EndeavourOS è `ID=endeavouros`, `ID_LIKE=arch`; Mint `ID_LIKE="ubuntu debian"`).
fn famiglia(os_release: &str) -> Option<Famiglia> {
	let valore = |chiave: &str| {
		os_release.lines().find_map(|r| {
			let (k, v) = r.trim().split_once('=')?;
			(k == chiave).then(|| v.trim().trim_matches(|c| c == '"' || c == '\'').to_lowercase())
		})
	};
	let mut nomi = valore("ID").into_iter().collect::<Vec<_>>();
	if let Some(simili) = valore("ID_LIKE") {
		nomi.extend(simili.split_whitespace().map(str::to_string));
	}
	nomi.iter().find_map(|n| match n.as_str() {
		"arch" => Some(Famiglia::Arch),
		"debian" | "ubuntu" => Some(Famiglia::Debian),
		"fedora" | "rhel" | "centos" => Some(Famiglia::Fedora),
		n if n == "suse" || n.starts_with("opensuse") => Some(Famiglia::Suse),
		_ => None,
	})
}

fn pacchetto(modulo: Modulo, famiglia: Option<Famiglia>) -> &'static str {
	match (modulo, famiglia) {
		(Modulo::Good, Some(Famiglia::Arch) | None) => "gst-plugins-good",
		(Modulo::Good, Some(Famiglia::Debian)) => "gstreamer1.0-plugins-good",
		(Modulo::Good, Some(Famiglia::Fedora)) => "gstreamer1-plugins-good",
		(Modulo::Good, Some(Famiglia::Suse)) => "gstreamer-plugins-good",
		// Su Arch audioconvert e audioresample stanno nelle librerie, non in `gst-plugins-base`.
		(Modulo::Base, Some(Famiglia::Arch)) => "gst-plugins-base-libs",
		(Modulo::Base, None) => "gst-plugins-base",
		(Modulo::Base, Some(Famiglia::Debian)) => "gstreamer1.0-plugins-base",
		(Modulo::Base, Some(Famiglia::Fedora)) => "gstreamer1-plugins-base",
		(Modulo::Base, Some(Famiglia::Suse)) => "gstreamer-plugins-base",
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	const ENDEAVOUR: &str = "NAME=\"EndeavourOS\"\nID=\"endeavouros\"\nID_LIKE=\"arch\"\n";
	const UBUNTU: &str = "NAME=\"Ubuntu\"\nID=ubuntu\nID_LIKE=debian\n";

	/// Una cartella di plugin finta, con dentro i file che si chiedono.
	fn cartella(nome: &str, file: &[&str]) -> PathBuf {
		let c = std::env::temp_dir().join(format!("reasonance-suoni-{nome}-{}", std::process::id()));
		let _ = std::fs::remove_dir_all(&c);
		std::fs::create_dir_all(&c).unwrap();
		for f in file {
			std::fs::write(c.join(f), b"").unwrap();
		}
		c
	}

	const TUTTI: [&str; 3] = ["libgstautodetect.so", "libgstaudioconvert.so", "libgstaudioresample.so"];

	#[test]
	fn endeavouros_senza_good_dice_il_pacchetto_e_il_comando_di_pacman() {
		let c = cartella("eos", &["libgstaudioconvert.so", "libgstaudioresample.so"]);
		assert_eq!(
			cosa_manca(ENDEAVOUR, &[c]),
			Some(AudioMancante {
				pacchetti: vec!["gst-plugins-good".into()],
				comando: Some("sudo pacman -S --needed gst-plugins-good".into()),
			})
		);
	}

	#[test]
	fn con_tutti_i_pezzi_non_inventa_una_causa() {
		let c = cartella("tutti", &TUTTI);
		assert_eq!(cosa_manca(ENDEAVOUR, &[c]), None);
	}

	#[test]
	fn i_pezzi_possono_stare_in_cartelle_diverse() {
		let a = cartella("a", &["libgstautodetect.so"]);
		let b = cartella("b", &["libgstaudioconvert.so", "libgstaudioresample.so"]);
		assert_eq!(cosa_manca(UBUNTU, &[a, b]), None);
	}

	#[test]
	fn senza_cartelle_dei_plugin_non_sa_dire_e_tace() {
		let assente = std::env::temp_dir().join("reasonance-suoni-non-esiste");
		assert_eq!(cosa_manca(ENDEAVOUR, &[assente]), None);
	}

	#[test]
	fn i_nomi_cambiano_con_la_distribuzione() {
		let vuota = cartella("vuota", &[]);
		let caso = |os: &str| cosa_manca(os, std::slice::from_ref(&vuota)).unwrap();
		assert_eq!(
			caso(UBUNTU).comando.as_deref(),
			Some("sudo apt install gstreamer1.0-plugins-good gstreamer1.0-plugins-base")
		);
		assert_eq!(
			caso("ID=linuxmint\nID_LIKE=\"ubuntu debian\"").pacchetti[0],
			"gstreamer1.0-plugins-good"
		);
		assert_eq!(
			caso("ID=fedora\n").comando.as_deref(),
			Some("sudo dnf install gstreamer1-plugins-good gstreamer1-plugins-base")
		);
		assert_eq!(
			caso("ID=\"opensuse-tumbleweed\"\nID_LIKE=\"opensuse suse\"").pacchetti[0],
			"gstreamer-plugins-good"
		);
		assert_eq!(caso("ID=manjaro\nID_LIKE=arch").pacchetti[1], "gst-plugins-base-libs");
		// Una distribuzione che non conosciamo: i nomi di GStreamer, e nessun comando inventato.
		let ignota = caso("ID=nixos\n");
		assert_eq!(ignota.pacchetti, vec!["gst-plugins-good", "gst-plugins-base"]);
		assert_eq!(ignota.comando, None);
	}

	#[test]
	fn le_variabili_di_gstreamer_valgono_come_per_gstreamer() {
		let env = |vars: &'static [(&'static str, &'static str)]| {
			move |k: &str| vars.iter().find(|(n, _)| *n == k).map(|(_, v)| (*v).into())
		};
		// La cartella di sistema data da fuori SOSTITUISCE quelle note (così si riproduce il guaio).
		assert_eq!(
			cartelle_dei_plugin(env(&[("GST_PLUGIN_SYSTEM_PATH_1_0", "/x"), ("HOME", "/h")])),
			vec![PathBuf::from("/x")]
		);
		// La _1_0 vince su quella senza versione; GST_PLUGIN_PATH si aggiunge davanti.
		assert_eq!(
			cartelle_dei_plugin(env(&[
				("GST_PLUGIN_SYSTEM_PATH", "/vecchia"),
				("GST_PLUGIN_SYSTEM_PATH_1_0", "/s1:/s2"),
				("GST_PLUGIN_PATH", "/p"),
			])),
			vec![PathBuf::from("/p"), PathBuf::from("/s1"), PathBuf::from("/s2")]
		);
		// Senza variabili: la cartella dell'utente e quelle delle distribuzioni.
		let note = cartelle_dei_plugin(env(&[("HOME", "/h")]));
		assert_eq!(note[0], PathBuf::from("/h/.local/share/gstreamer-1.0/plugins"));
		assert!(note.contains(&PathBuf::from("/usr/lib/gstreamer-1.0")));
		assert!(note.contains(&PathBuf::from("/usr/lib/x86_64-linux-gnu/gstreamer-1.0")));
	}
}
