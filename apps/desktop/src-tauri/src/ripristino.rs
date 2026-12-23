//! #353 — «Torna a prima di questa risposta»: il punto di ripristino dei file del progetto, prima di ogni turno.
//!
//! Un archivio di Reasonance, fuori dal progetto (`<dati dell'app>/ripristino/<progetto>/`), indirizzato per contenuto
//! come restic: ogni versione di un file si salva UNA volta (`oggetti/<sha256>`), e un punto è l'elenco dei file della
//! cartella con la loro impronta (`punti/<id>.json`). Niente git: chi non programma spesso non ce l'ha, e la `.git` della
//! persona non si tocca mai (Aider fa commit nella sua storia; il `/undo` di Codex le ha rovinato i file preparati per il
//! commit, openai/codex#8214).
//!
//! Le regole (disegno approvato il 06/11/2026, issue #353):
//! - si prende TUTTA la cartella, anche i file che git ignora ma la persona ha (`.env`: la lezione di Clario), non solo
//!   ciò che toccano gli strumenti dell'AI (il limite di `/rewind` di Claude Code): vale per tutte e sei le AI, e prende
//!   anche ciò che cambia un comando nel terminale;
//! - restano fuori la `.git` (di ogni cartella), le cartelle che si rigenerano, riconosciute dal file accanto
//!   (`node_modules`, `target` vicino a `Cargo.toml`, …), le cartelle di Reasonance e i file sopra i 50 MB (`LIMITI`);
//! - tornare indietro non lascia mai il progetto a metà: si prepara tutto in una cartella di appoggio, poi si scambia; se
//!   un passo non riesce si rimette com'era, e se l'app si chiude a metà il diario (`in-corso.json`) lo rimette alla
//!   prossima operazione;
//! - non si cancella né si sovrascrive mai ciò che il punto di annullamento non saprebbe riportare (un file troppo grande
//!   per l'archivio): resta dov'è, e lo si dice.

use crate::parola;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

/// I limiti di una fotografia.
#[derive(Clone, Copy, Debug)]
struct Limiti {
	/// Un file più grande non entra nell'archivio: si sa che c'era (grandezza e data), non com'era.
	grandezza_file: u64,
	/// Oltre, la cartella non ha il punto (la casa intera scelta come progetto, per esempio), e lo si dice.
	file: usize,
	/// Quanto si può copiare di nuovo nell'archivio in una volta sola, prima di dire che la cartella è troppo grande.
	nuovi_byte: u64,
}

const LIMITI: Limiti = Limiti { grandezza_file: 50 * 1024 * 1024, file: 100_000, nuovi_byte: 2 * 1024 * 1024 * 1024 };
/// I punti che si tengono per progetto; si pota a gruppi di `POTA_OGNI`, così la pulizia degli oggetti non gira a ogni
/// turno.
const PUNTI_TENUTI: usize = 100;
const POTA_OGNI: usize = 10;
/// Un file cambiato entro questo tempo dal punto è «incerto»: la data da sola non dice se è cambiato dopo nello stesso
/// istante (il «racy git»), e la volta dopo si rilegge.
const INCERTO_NS: i64 = 2_000_000_000;
/// Il nome dei file e delle cartelle di appoggio di Reasonance dentro il progetto: la fotografia li salta.
const APPOGGIO: &str = ".rsn-ripristino";
/// I file di progetto che dicono «qui `dist`, `build`, `out` si rigenerano».
const SEGNI_DI_PROGETTO: &[&str] = &[
	"package.json",
	"Cargo.toml",
	"pyproject.toml",
	"setup.py",
	"build.gradle",
	"build.gradle.kts",
	"CMakeLists.txt",
	"go.mod",
	"pom.xml",
];

/// I formati in cui si salva la figurina di un punto (la foto della pagina, ridotta dal frontend), con il loro tipo.
const FORMATI_FIGURINA: [&str; 3] = ["webp", "png", "jpg"];
const MIME_FIGURINA: [&str; 3] = ["image/webp", "image/png", "image/jpeg"];
/// Il nome della foto che non appartiene ancora a nessun punto: la pagina com'è adesso (#387).
const ADESSO: &str = "adesso";
/// Una figurina è piccola (una foto ridotta): oltre questo non è una figurina.
const FIGURINA_MAX: usize = 2 * 1024 * 1024;

/// Una cosa alla volta, per tutti i progetti: fotografie e ripristini non si incrociano.
static GUARDIA: Mutex<()> = Mutex::new(());
static PROSSIMO: AtomicU32 = AtomicU32::new(0);

// ── i dati ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/// Un file in un punto. I nomi brevi tengono piccoli i punti dei progetti con molti file.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
struct Voce {
	/// L'impronta SHA-256 del contenuto; per un collegamento, dove punta; vuota per un file troppo grande.
	h: String,
	/// La grandezza in byte.
	n: u64,
	/// L'ultima modifica, in ns dal 1970.
	t: i64,
	/// I permessi Unix (0 altrove).
	#[serde(default)]
	m: u32,
	/// È un collegamento simbolico.
	#[serde(default, skip_serializing_if = "std::ops::Not::not")]
	l: bool,
}

impl Voce {
	/// Lo stesso contenuto, lo stesso tipo, gli stessi permessi.
	fn uguale(&self, altra: &Voce) -> bool {
		self.h == altra.h && self.l == altra.l && self.m & 0o7777 == altra.m & 0o7777
	}
}

/// Com'era la cartella in un momento.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
struct Punto {
	v: u32,
	id: String,
	/// Quando, in ns dal 1970.
	creato: i64,
	file: BTreeMap<String, Voce>,
	cartelle: BTreeSet<String>,
	/// Troppo grandi per l'archivio: si sa che c'erano, non com'erano.
	grandi: BTreeMap<String, Voce>,
	/// Lasciate fuori: la `.git`, le cartelle che si rigenerano, quelle di Reasonance, quelle che non si leggono.
	escluse: BTreeSet<String>,
}

impl Punto {
	/// La voce di un file, se la sua data dice qualcosa (non è cambiato nell'istante del punto).
	fn fidata(&self, rel: &str) -> Option<&Voce> {
		self.file.get(rel).filter(|v| !v.l && v.t.saturating_add(INCERTO_NS) < self.creato)
	}
}

/// Che cosa cambia tornando a un punto, dal punto di vista di adesso.
#[derive(Serialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Piano {
	/// Cambiati dopo il punto: tornano com'erano.
	pub tornano: Vec<String>,
	/// Cancellati dopo il punto: si rimettono.
	pub rimessi: Vec<String>,
	/// Nati dopo il punto: si tolgono.
	pub tolti: Vec<String>,
	/// Non tornano, e restano come sono adesso: troppo grandi per l'archivio, allora o adesso.
	pub non_tornano: Vec<String>,
}

impl Piano {
	fn vuoto(&self) -> bool {
		self.tornano.is_empty() && self.rimessi.is_empty() && self.tolti.is_empty()
	}
}

/// La fotografia prima di un turno.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Foto {
	/// Il punto; `None` se non c'è.
	pub punto: Option<String>,
	/// Perché non c'è, a parole.
	pub perche: Option<String>,
}

/// Il ripristino fatto.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Ripristinato {
	/// Il punto di com'era subito prima: tornarci annulla il ripristino.
	pub annulla: String,
	pub piano: Piano,
}

#[derive(Debug)]
enum Errore {
	Io(io::Error),
	/// La cartella è troppo grande per il punto: la frase per la persona.
	TroppoGrande(String),
}

impl From<io::Error> for Errore {
	fn from(e: io::Error) -> Self {
		Errore::Io(e)
	}
}

// ── l'archivio di un progetto ──────────────────────────────────────────────────────────────────────────────────────────

struct Archivio {
	dir: PathBuf,
}

impl Archivio {
	/// L'archivio della cartella, dentro `radice`; la chiave è l'impronta del percorso intero.
	fn di(radice: &Path, cartella: &Path) -> io::Result<Self> {
		let chiave = hex(&Sha256::digest(cartella.to_string_lossy().as_bytes()))[..16].to_string();
		let dir = radice.join(chiave);
		fs::create_dir_all(dir.join("punti"))?;
		fs::create_dir_all(dir.join("oggetti"))?;
		// per chi guarda a mano: di quale cartella è
		let _ = fs::write(dir.join("cartella.txt"), cartella.to_string_lossy().as_bytes());
		Ok(Archivio { dir })
	}

	fn oggetto(&self, h: &str) -> PathBuf {
		self.dir.join("oggetti").join(&h[..2]).join(&h[2..])
	}

	fn diario(&self) -> PathBuf {
		self.dir.join("in-corso.json")
	}

	/// I punti, dal più vecchio.
	fn punti(&self) -> io::Result<Vec<String>> {
		let mut ids: Vec<String> = fs::read_dir(self.dir.join("punti"))?
			.filter_map(|e| e.ok()?.file_name().into_string().ok())
			.filter_map(|n| n.strip_suffix(".json").map(str::to_string))
			.filter(|id| id_valido(id))
			.collect();
		ids.sort();
		Ok(ids)
	}

	fn leggi(&self, id: &str) -> io::Result<Punto> {
		if !id_valido(id) {
			return Err(io::Error::new(io::ErrorKind::InvalidInput, "punto sconosciuto"));
		}
		let testo = fs::read(self.dir.join("punti").join(format!("{id}.json")))?;
		serde_json::from_slice(&testo).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
	}

	fn scrivi(&self, p: &Punto) -> io::Result<()> {
		scrivi_intero(&self.dir.join("punti").join(format!("{}.json", p.id)), &serde_json::to_vec(p)?)
	}

	fn ultimo(&self) -> Option<Punto> {
		let ids = self.punti().ok()?;
		ids.iter().rev().find_map(|id| self.leggi(id).ok())
	}

	/// Tiene gli ultimi `PUNTI_TENUTI` punti e toglie gli oggetti che nessun punto usa più.
	fn pota(&self) -> io::Result<()> {
		let ids = self.punti()?;
		if ids.len() < PUNTI_TENUTI + POTA_OGNI {
			return Ok(());
		}
		for id in &ids[..ids.len() - PUNTI_TENUTI] {
			fs::remove_file(self.dir.join("punti").join(format!("{id}.json")))?;
			// la figurina di un punto vive quanto il punto (#387)
			self.togli_figurine(id);
		}
		let mut usati = BTreeSet::new();
		for id in &ids[ids.len() - PUNTI_TENUTI..] {
			// un punto che non si legge non deve far perdere gli oggetti degli altri: allora non si pulisce niente
			let p = self.leggi(id)?;
			usati.extend(p.file.into_values().filter(|v| !v.l).map(|v| v.h));
		}
		for gruppo in fs::read_dir(self.dir.join("oggetti"))? {
			let gruppo = gruppo?;
			let prefisso = gruppo.file_name().to_string_lossy().into_owned();
			if !gruppo.file_type()?.is_dir() {
				continue;
			}
			for o in fs::read_dir(gruppo.path())? {
				let o = o?;
				let h = format!("{prefisso}{}", o.file_name().to_string_lossy());
				if !usati.contains(&h) {
					let _ = fs::remove_file(o.path());
				}
			}
		}
		Ok(())
	}
}

impl Archivio {
	fn cartella_figurine(&self) -> PathBuf {
		self.dir.join("figurine")
	}

	/// Le figurine di un punto, qualunque sia il formato in cui sono state salvate.
	fn togli_figurine(&self, id: &str) {
		for e in FORMATI_FIGURINA {
			let _ = fs::remove_file(self.cartella_figurine().join(format!("{id}.{e}")));
		}
	}

	/// La figurina di un punto (o di `adesso`), se c'è: il formato e i byte.
	fn figurina(&self, id: &str) -> Option<(&'static str, Vec<u8>)> {
		for (e, mime) in FORMATI_FIGURINA.iter().zip(MIME_FIGURINA) {
			if let Ok(b) = fs::read(self.cartella_figurine().join(format!("{id}.{e}"))) {
				return Some((mime, b));
			}
		}
		None
	}

	/// La foto della pagina com'è adesso diventa la figurina del punto appena preso: il punto è «prima del prossimo
	/// turno», e la pagina com'era a fine dell'ultimo è proprio quella. Vale solo una foto più recente del punto di
	/// prima (`dopo_ns`): se l'ultima foto non è riuscita, resta quella del turno prima, e non è la pagina di adesso.
	/// Il punto allora resta senza figurina: mai la foto di un'altra volta.
	fn assegna_adesso(&self, id: &str, dopo_ns: i64) {
		let Some((mime, byte)) = self.figurina(ADESSO) else { return };
		let Some(estensione) = estensione_figurina(mime) else { return };
		let fresca = FORMATI_FIGURINA
			.iter()
			.filter_map(|e| fs::metadata(self.cartella_figurine().join(format!("{ADESSO}.{e}"))).ok())
			.any(|md| data_ns(&md) > dopo_ns);
		if !fresca {
			return;
		}
		self.togli_figurine(id);
		let _ = scrivi_intero(&self.cartella_figurine().join(format!("{id}.{estensione}")), &byte);
	}
}

fn id_valido(id: &str) -> bool {
	!id.is_empty() && id.len() < 40 && id.bytes().all(|b| b.is_ascii_digit() || b == b'-')
}

fn nuovo_id() -> String {
	let ms = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
	format!("{ms:013}-{:03}", PROSSIMO.fetch_add(1, Ordering::Relaxed) % 1000)
}

fn adesso_ns() -> i64 {
	SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos() as i64).unwrap_or(0)
}

/// 100000 → «100.000».
fn migliaia(n: usize) -> String {
	let cifre = n.to_string();
	let mut fuori = String::new();
	for (i, c) in cifre.chars().enumerate() {
		if i > 0 && (cifre.len() - i) % 3 == 0 {
			fuori.push_str(&parola!("rust_ripristino_separatore_migliaia"));
		}
		fuori.push(c);
	}
	fuori
}

fn hex(byte: &[u8]) -> String {
	byte.iter().map(|b| format!("{b:02x}")).collect()
}

/// Scrive un file tutto o niente: prima accanto, poi al suo posto.
fn scrivi_intero(dove: &Path, contenuto: &[u8]) -> io::Result<()> {
	let tmp = dove.with_extension(format!("tmp-{}", std::process::id()));
	{
		let mut f = fs::File::create(&tmp)?;
		f.write_all(contenuto)?;
		f.sync_all()?;
	}
	fs::rename(&tmp, dove)
}

fn data_ns(md: &fs::Metadata) -> i64 {
	md.modified()
		.ok()
		.and_then(|t| t.duration_since(UNIX_EPOCH).ok())
		.map(|d| d.as_nanos() as i64)
		.unwrap_or(0)
}

#[cfg(unix)]
fn modo(md: &fs::Metadata) -> u32 {
	use std::os::unix::fs::PermissionsExt;
	md.permissions().mode()
}
#[cfg(not(unix))]
fn modo(_md: &fs::Metadata) -> u32 {
	0
}

/// Un percorso relativo che resta dentro la cartella: solo nomi, niente `..`, niente radici (un punto manomesso non
/// scrive fuori dal progetto).
fn dentro(cartella: &Path, rel: &str) -> io::Result<PathBuf> {
	let p = Path::new(rel);
	if rel.is_empty() || !p.components().all(|c| matches!(c, Component::Normal(_))) {
		return Err(io::Error::new(io::ErrorKind::InvalidData, format!("percorso non valido: {rel}")));
	}
	Ok(cartella.join(p))
}

/// `rel` sta in una delle cartelle lasciate fuori.
fn fuori(rel: &str, escluse: &BTreeSet<String>) -> bool {
	escluse.iter().any(|e| rel == e || (rel.starts_with(e.as_str()) && rel.as_bytes().get(e.len()) == Some(&b'/')))
}

// ── la fotografia ──────────────────────────────────────────────────────────────────────────────────────────────────────

/// Una cartella che si rigenera, riconosciuta dal suo nome e dal file accanto: `dist` è dei programmi solo vicino a un
/// `package.json`; altrove può essere della persona.
fn si_rigenera(genitore: &Path, nome: &str, percorso: &Path) -> bool {
	let accanto = |f: &str| genitore.join(f).exists();
	match nome {
		"node_modules" | "__pycache__" | ".pytest_cache" | ".mypy_cache" | ".ruff_cache" | ".tox" | ".nox" | ".next"
		| ".nuxt" | ".svelte-kit" | ".turbo" | ".parcel-cache" | ".gradle" | ".dart_tool" | ".angular" | ".expo" => true,
		".venv" | "venv" | "env" => percorso.join("pyvenv.cfg").exists(),
		"target" => accanto("Cargo.toml") || accanto("pom.xml"),
		"dist" | "build" | "out" | ".output" | "coverage" => SEGNI_DI_PROGETTO.iter().any(|f| accanto(f)),
		"vendor" => accanto("composer.json"),
		"Pods" => accanto("Podfile"),
		_ => false,
	}
}

struct Scansione<'a> {
	limiti: Limiti,
	prima: Option<&'a Punto>,
	/// Dove salvare i contenuti nuovi; `None` per guardare soltanto (l'anteprima di un ripristino).
	salva: Option<&'a Archivio>,
	/// Le cartelle di Reasonance dentro il progetto, che vanno e vengono da sole.
	nostre: Vec<PathBuf>,
	punto: Punto,
	contati: usize,
	nuovi_byte: u64,
}

/// Fotografa la cartella. Con `prima`, i file con la stessa data e grandezza non si rileggono.
fn scansiona(cartella: &Path, prima: Option<&Punto>, salva: Option<&Archivio>, limiti: Limiti) -> Result<Punto, Errore> {
	let mut s = Scansione {
		limiti,
		prima,
		salva,
		nostre: vec![
			cartella.join(crate::media::CARTELLA_ALLEGATI),
			crate::istruzioni::cartella_plugin(cartella),
			// il file della chat (#345): è di Reasonance, non del progetto, e un ritorno non lo riporta com'era
			cartella.join(crate::chat_file::RADICE),
		],
		punto: Punto { v: 1, id: nuovo_id(), creato: adesso_ns(), ..Default::default() },
		contati: 0,
		nuovi_byte: 0,
	};
	let mut pila = vec![(cartella.to_path_buf(), String::new())];
	while let Some((dir, rel)) = pila.pop() {
		let voci = match fs::read_dir(&dir) {
			Ok(v) => v,
			// una cartella che non si legge resta fuori, e il ripristino non la tocca
			Err(e) if !rel.is_empty() && e.kind() == io::ErrorKind::PermissionDenied => {
				s.punto.escluse.insert(rel);
				continue;
			}
			Err(e) => return Err(e.into()),
		};
		for voce in voci {
			let voce = voce?;
			// un nome che non è testo non si saprebbe rimettere: resta fuori da tutto, e il ripristino non lo tocca
			let Ok(nome) = voce.file_name().into_string() else { continue };
			if nome.contains(APPOGGIO) {
				continue;
			}
			let rel_v = if rel.is_empty() { nome.clone() } else { format!("{rel}/{nome}") };
			let percorso = voce.path();
			let tipo = voce.file_type()?;
			if nome == ".git" || s.nostre.contains(&percorso) {
				s.punto.escluse.insert(rel_v);
			} else if tipo.is_dir() {
				if si_rigenera(&dir, &nome, &percorso) {
					s.punto.escluse.insert(rel_v);
				} else {
					s.punto.cartelle.insert(rel_v.clone());
					pila.push((percorso, rel_v));
				}
			} else if tipo.is_symlink() {
				let md = fs::symlink_metadata(&percorso)?;
				let dove = fs::read_link(&percorso)?.to_string_lossy().into_owned();
				s.punto.file.insert(rel_v, Voce { h: dove, n: 0, t: data_ns(&md), m: 0, l: true });
			} else if tipo.is_file() {
				s.file(&percorso, rel_v)?;
			}
			// prese, code e dispositivi: non sono file della persona
		}
	}
	Ok(s.punto)
}

impl Scansione<'_> {
	fn file(&mut self, percorso: &Path, rel: String) -> Result<(), Errore> {
		self.contati += 1;
		if self.contati > self.limiti.file {
			return Err(Errore::TroppoGrande(parola!("rust_ripristino_troppi_file", n = migliaia(self.limiti.file))));
		}
		let md = fs::metadata(percorso)?;
		let mut voce = Voce { h: String::new(), n: md.len(), t: data_ns(&md), m: modo(&md), l: false };
		if voce.n > self.limiti.grandezza_file {
			self.punto.grandi.insert(rel, voce);
			return Ok(());
		}
		if let Some(v) = self.prima.and_then(|p| p.fidata(&rel))
			&& v.n == voce.n
			&& v.t == voce.t
			&& v.m == voce.m
		{
			voce.h = v.h.clone();
		} else {
			let (h, nuovo) = impronta(percorso, self.salva)?;
			voce.h = h;
			if nuovo {
				self.nuovi_byte += voce.n;
				if self.nuovi_byte > self.limiti.nuovi_byte {
					return Err(Errore::TroppoGrande(parola!(
						"rust_ripristino_troppi_mb",
						mb = migliaia((self.limiti.nuovi_byte / 1_000_000) as usize)
					)));
				}
			}
		}
		self.punto.file.insert(rel, voce);
		Ok(())
	}
}

/// L'impronta del file e, con un archivio, il suo contenuto messo da parte (una lettura sola). `true` se l'archivio non
/// l'aveva.
fn impronta(percorso: &Path, salva: Option<&Archivio>) -> io::Result<(String, bool)> {
	let mut f = fs::File::open(percorso)?;
	let mut hasher = Sha256::new();
	let mut copia = match salva {
		Some(a) => {
			let tmp = a.dir.join("oggetti").join(format!("tmp-{}-{}", std::process::id(), PROSSIMO.fetch_add(1, Ordering::Relaxed)));
			Some((fs::File::create(&tmp)?, tmp))
		}
		None => None,
	};
	let mut buf = vec![0u8; 64 * 1024];
	let esito = (|| -> io::Result<()> {
		loop {
			let n = f.read(&mut buf)?;
			if n == 0 {
				return Ok(());
			}
			hasher.update(&buf[..n]);
			if let Some((c, _)) = copia.as_mut() {
				c.write_all(&buf[..n])?;
			}
		}
	})();
	let h = hex(&hasher.finalize());
	let Some((c, tmp)) = copia else {
		return esito.map(|_| (h, false));
	};
	drop(c);
	if let Err(e) = esito {
		let _ = fs::remove_file(&tmp);
		return Err(e);
	}
	let a = salva.expect("c'è la copia, quindi c'è l'archivio");
	let dove = a.oggetto(&h);
	if dove.exists() {
		let _ = fs::remove_file(&tmp);
		return Ok((h, false));
	}
	fs::create_dir_all(dove.parent().expect("oggetti/xx"))?;
	fs::rename(&tmp, &dove)?;
	Ok((h, true))
}

// ── il confronto ───────────────────────────────────────────────────────────────────────────────────────────────────────

/// Che cosa cambia tornando da `ora` a `meta`. Mai sovrascrivere o togliere ciò che `ora` non ha nell'archivio.
fn piano(meta: &Punto, ora: &Punto) -> Piano {
	let mut p = Piano::default();
	for (rel, v) in &meta.file {
		if fuori(rel, &ora.escluse) {
			continue;
		}
		match ora.file.get(rel) {
			Some(w) if v.uguale(w) => {}
			Some(_) => p.tornano.push(rel.clone()),
			// adesso è troppo grande per l'archivio: sovrascriverlo vorrebbe dire perderlo
			None if ora.grandi.contains_key(rel) => p.non_tornano.push(rel.clone()),
			None => p.rimessi.push(rel.clone()),
		}
	}
	for rel in ora.file.keys() {
		if meta.file.contains_key(rel) || fuori(rel, &meta.escluse) {
			continue;
		}
		if meta.grandi.contains_key(rel) {
			// allora era troppo grande: com'era non si sa
			p.non_tornano.push(rel.clone());
		} else {
			p.tolti.push(rel.clone());
		}
	}
	for (rel, w) in &ora.grandi {
		if meta.file.contains_key(rel) || fuori(rel, &meta.escluse) {
			continue;
		}
		match meta.grandi.get(rel) {
			Some(v) if v.n == w.n && v.t == w.t => {}
			// cambiato, o nato dopo, e troppo grande per l'annullamento: resta
			_ => p.non_tornano.push(rel.clone()),
		}
	}
	for rel in meta.grandi.keys() {
		if !ora.file.contains_key(rel) && !ora.grandi.contains_key(rel) && !fuori(rel, &ora.escluse) {
			p.non_tornano.push(rel.clone());
		}
	}
	p.non_tornano.sort();
	p.non_tornano.dedup();
	p
}

// ── il ripristino ──────────────────────────────────────────────────────────────────────────────────────────────────────

/// Il diario di un ripristino: tutto ciò che serve a rimettere com'era, anche dopo una chiusura a metà.
#[derive(Serialize, Deserialize, Debug, Default)]
struct Diario {
	cartella: PathBuf,
	appoggio: PathBuf,
	/// `prepara`: nel progetto non è cambiato niente; `scambia`: lo scambio è cominciato.
	fase: String,
	/// File spostati nell'appoggio: (dove era, dove sta adesso).
	spostati: Vec<(PathBuf, PathBuf)>,
	/// File messi al loro posto dall'appoggio, che prima non c'erano: (dove, da dove).
	nuovi: Vec<(PathBuf, PathBuf)>,
	/// Cartelle create, e cartelle tolte perché vuote.
	create: Vec<PathBuf>,
	tolte: Vec<PathBuf>,
}

/// Rimette com'era ciò che un ripristino interrotto ha lasciato a metà. Si può ripetere: ogni passo guarda prima com'è.
fn rimetti(d: &Diario) {
	if d.fase == "scambia" {
		// ciò che prima non c'era se ne va (se è arrivato al suo posto: l'appoggio non lo ha più)
		for (dove, da) in d.nuovi.iter().rev() {
			if !da.exists() && fs::symlink_metadata(dove).is_ok() {
				let _ = fs::remove_file(dove);
			}
		}
		for c in d.create.iter().rev() {
			let _ = fs::remove_dir(c);
		}
		for c in &d.tolte {
			let _ = fs::create_dir_all(c);
		}
		// ciò che è stato spostato torna al suo posto, sopra a quello che c'è
		for (era, sta) in d.spostati.iter().rev() {
			if fs::symlink_metadata(sta).is_ok() {
				if let Some(su) = era.parent() {
					let _ = fs::create_dir_all(su);
				}
				let _ = fs::rename(sta, era);
			}
		}
	}
	let _ = fs::remove_dir_all(&d.appoggio);
}

/// Se un ripristino si era fermato a metà (l'app chiusa nel mezzo), lo rimette com'era.
fn rimetti_se_serve(a: &Archivio) {
	let Ok(testo) = fs::read(a.diario()) else { return };
	if let Ok(d) = serde_json::from_slice::<Diario>(&testo) {
		rimetti(&d);
	}
	let _ = fs::remove_file(a.diario());
}

fn salva_diario(a: &Archivio, d: &Diario) -> io::Result<()> {
	scrivi_intero(&a.diario(), &serde_json::to_vec(d)?)
}

/// Mette il contenuto di una voce in `dove` (un file nuovo nell'appoggio), con i suoi permessi.
fn prepara(a: &Archivio, v: &Voce, dove: &Path) -> io::Result<()> {
	if v.l {
		#[cfg(unix)]
		return std::os::unix::fs::symlink(&v.h, dove);
		#[cfg(windows)]
		return std::os::windows::fs::symlink_file(&v.h, dove);
	}
	fs::copy(a.oggetto(&v.h), dove)?;
	#[cfg(unix)]
	{
		use std::os::unix::fs::PermissionsExt;
		fs::set_permissions(dove, fs::Permissions::from_mode(v.m & 0o7777))?;
	}
	Ok(())
}

fn profondita(p: &str) -> usize {
	p.matches('/').count()
}

/// Porta la cartella da `ora` (appena fotografata, con i contenuti nell'archivio) a `meta`. Tutto o niente.
fn applica(a: &Archivio, cartella: &Path, meta: &Punto, ora: &Punto, pn: &Piano) -> Result<(), String> {
	let appoggio = cartella.join(format!("{APPOGGIO}-{}", nuovo_id()));
	let mut d = Diario { cartella: cartella.to_path_buf(), appoggio: appoggio.clone(), fase: "prepara".into(), ..Default::default() };
	let esito = (|| -> Result<(), (String, io::Error)> {
		fn io_di(rel: &str) -> impl FnOnce(io::Error) -> (String, io::Error) + '_ {
			move |e| (rel.to_string(), e)
		}
		salva_diario(a, &d).map_err(io_di(""))?;
		fs::create_dir(&appoggio).map_err(io_di(""))?;
		// 1. si prepara tutto, senza toccare il progetto
		let mut da_mettere: Vec<(PathBuf, PathBuf, bool)> = Vec::new();
		for (i, rel) in pn.tornano.iter().chain(&pn.rimessi).enumerate() {
			let nuovo = appoggio.join(format!("nuovo-{i}"));
			prepara(a, &meta.file[rel], &nuovo).map_err(io_di(rel))?;
			da_mettere.push((dentro(cartella, rel).map_err(io_di(rel))?, nuovo, i >= pn.tornano.len()));
		}
		// 2. lo scambio: da qui in poi il diario sa rimettere tutto
		d.fase = "scambia".into();
		let mut prossimo = 0usize;
		let mut sposta = |d: &mut Diario, rel: &str| -> Result<(), (String, io::Error)> {
			let era = dentro(cartella, rel).map_err(io_di(rel))?;
			let sta = appoggio.join(format!("vecchio-{prossimo}"));
			prossimo += 1;
			d.spostati.push((era.clone(), sta.clone()));
			salva_diario(a, d).map_err(io_di(rel))?;
			fs::rename(&era, &sta).map_err(io_di(rel))
		};
		for rel in pn.tolti.iter().chain(&pn.tornano) {
			sposta(&mut d, rel)?;
		}
		// le cartelle nate dopo il punto, rimaste vuote, se ne vanno (le più profonde prima); una che ha ancora qualcosa
		// (un file troppo grande, una cartella lasciata fuori) resta
		let mut via: Vec<&String> = ora.cartelle.iter().filter(|c| !meta.cartelle.contains(*c) && !fuori(c, &meta.escluse)).collect();
		via.sort_by_key(|c| std::cmp::Reverse(profondita(c)));
		for rel in via {
			let c = dentro(cartella, rel).map_err(io_di(rel))?;
			if fs::remove_dir(&c).is_ok() {
				d.tolte.push(c);
			}
		}
		let mut servono: Vec<&String> = meta.cartelle.iter().filter(|c| !ora.cartelle.contains(*c) && !fuori(c, &ora.escluse)).collect();
		servono.sort_by_key(|c| profondita(c));
		for rel in servono {
			let c = dentro(cartella, rel).map_err(io_di(rel))?;
			if !c.is_dir() {
				d.create.push(c.clone());
				salva_diario(a, &d).map_err(io_di(rel))?;
				fs::create_dir(&c).map_err(io_di(rel))?;
			}
		}
		for (dove, da, nuovo) in da_mettere {
			if nuovo {
				d.nuovi.push((dove.clone(), da.clone()));
				salva_diario(a, &d).map_err(|e| (String::new(), e))?;
			}
			let rel = dove.strip_prefix(cartella).map(|r| r.to_string_lossy().into_owned()).unwrap_or_default();
			fs::rename(&da, &dove).map_err(|e| (rel, e))?;
		}
		Ok(())
	})();
	match esito {
		Ok(()) => {
			// fatto: l'appoggio (con i file vecchi, già nell'archivio del punto di annullamento) se ne va
			let _ = fs::remove_dir_all(&appoggio);
			let _ = fs::remove_file(a.diario());
			Ok(())
		}
		Err((rel, e)) => {
			rimetti(&d);
			let _ = fs::remove_file(a.diario());
			let permesso = e.kind() == io::ErrorKind::PermissionDenied;
			Err(match (rel.is_empty(), permesso) {
				(true, true) => parola!("rust_ripristino_rimettere_permesso"),
				(false, true) => parola!("rust_ripristino_rimettere_permesso_file", rel = rel),
				(true, false) => parola!("rust_ripristino_rimettere_errore", e = e),
				(false, false) => parola!("rust_ripristino_rimettere_errore_file", rel = rel, e = e),
			})
		}
	}
}

// ── le operazioni ──────────────────────────────────────────────────────────────────────────────────────────────────────

fn cartella_vera(cartella: &str) -> Result<PathBuf, String> {
	let c = dunce::canonicalize(cartella)
		.map_err(|e| parola!("rust_ripristino_cartella_non_si_apre", cartella = cartella, e = e))?;
	if !c.is_dir() {
		return Err(parola!("rust_ripristino_non_e_cartella", cartella = cartella));
	}
	Ok(c)
}

fn messaggio(e: Errore) -> String {
	match e {
		Errore::Io(e) => parola!("rust_ripristino_non_fotografo", e = e),
		Errore::TroppoGrande(perche) => perche,
	}
}

/// Il punto prima di un turno.
fn fotografa(radice: &Path, cartella: &str, limiti: Limiti) -> Result<Foto, String> {
	let _g = GUARDIA.lock().unwrap_or_else(|e| e.into_inner());
	let c = cartella_vera(cartella)?;
	let a = Archivio::di(radice, &c).map_err(|e| e.to_string())?;
	rimetti_se_serve(&a);
	let prima = a.ultimo();
	match scansiona(&c, prima.as_ref(), Some(&a), limiti) {
		Ok(p) => {
			a.scrivi(&p).map_err(|e| e.to_string())?;
			a.assegna_adesso(&p.id, prima.as_ref().map_or(i64::MIN, |x| x.creato));
			if let Err(e) = a.pota() {
				eprintln!("[ripristino] la pulizia dei punti vecchi non è riuscita: {e}");
			}
			Ok(Foto { punto: Some(p.id), perche: None })
		}
		Err(Errore::TroppoGrande(perche)) => Ok(Foto { punto: None, perche: Some(perche) }),
		Err(e) => Err(messaggio(e)),
	}
}

/// Che cosa cambierebbe tornando al punto (e quindi, a fine turno, che cosa ha cambiato la risposta).
/// Il punto non c'è più (si tengono gli ultimi `PUNTI_TENUTI`): lo si dice, invece di un pulsante che non fa niente (#381).
fn non_ce_piu() -> String {
	parola!("rust_ripristino_non_ce_piu", punti = PUNTI_TENUTI)
}

fn anteprima(radice: &Path, cartella: &str, punto: &str, limiti: Limiti) -> Result<Piano, String> {
	let _g = GUARDIA.lock().unwrap_or_else(|e| e.into_inner());
	let c = cartella_vera(cartella)?;
	let a = Archivio::di(radice, &c).map_err(|e| e.to_string())?;
	rimetti_se_serve(&a);
	let meta = a.leggi(punto).map_err(|_| non_ce_piu())?;
	let prima = a.ultimo();
	let ora = scansiona(&c, prima.as_ref().or(Some(&meta)), None, limiti).map_err(messaggio)?;
	Ok(piano(&meta, &ora))
}

/// Torna al punto. Prima fotografa com'è adesso: quel punto annulla il ripristino.
fn ripristina(radice: &Path, cartella: &str, punto: &str, limiti: Limiti) -> Result<Ripristinato, String> {
	let _g = GUARDIA.lock().unwrap_or_else(|e| e.into_inner());
	let c = cartella_vera(cartella)?;
	let a = Archivio::di(radice, &c).map_err(|e| e.to_string())?;
	rimetti_se_serve(&a);
	let meta = a.leggi(punto).map_err(|_| non_ce_piu())?;
	let prima = a.ultimo();
	let ora = scansiona(&c, prima.as_ref(), Some(&a), limiti).map_err(|e| match e {
		Errore::TroppoGrande(perche) => parola!("rust_ripristino_non_posso_tornare", perche = perche),
		e => messaggio(e),
	})?;
	a.scrivi(&ora).map_err(|e| e.to_string())?;
	let pn = piano(&meta, &ora);
	if !pn.vuoto() {
		applica(&a, &c, &meta, &ora, &pn)?;
	}
	Ok(Ripristinato { annulla: ora.id, piano: pn })
}

// ── guardare com'era (#387) ────────────────────────────────────────────────────────────────────────────────────────────

/// Un file com'era in un punto, per l'albero e per scegliere la figurina.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileDelPunto {
	pub percorso: String,
	pub byte: u64,
	/// L'ultima modifica di allora, in ms dal 1970 (0 se non nota).
	pub modificato: i64,
	/// Si sa com'era. `false`: era troppo grande per l'archivio (oltre i 50 MB) o è un collegamento: «non so com'era».
	pub si_legge: bool,
}

/// Com'era la cartella in un punto.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AlberoDelPunto {
	/// Quando è stato preso il punto, in ms dal 1970.
	pub creato: i64,
	pub file: Vec<FileDelPunto>,
	/// Le cartelle di allora (anche vuote).
	pub cartelle: Vec<String>,
}

/// Il punto, per leggerlo soltanto: l'archivio non si crea e non si scrive.
fn punto_per_leggere(radice: &Path, cartella: &str, punto: &str) -> Result<(Archivio, Punto), String> {
	let c = cartella_vera(cartella)?;
	let a = Archivio::di(radice, &c).map_err(|e| e.to_string())?;
	let p = a.leggi(punto).map_err(|_| non_ce_piu())?;
	Ok((a, p))
}

/// Un'impronta di quelle che scrive `impronta()`: 64 cifre esadecimali. Un punto manomesso non porta fuori dall'archivio.
fn impronta_valida(h: &str) -> bool {
	h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit())
}

fn albero_del_punto(radice: &Path, cartella: &str, punto: &str) -> Result<AlberoDelPunto, String> {
	let _g = GUARDIA.lock().unwrap_or_else(|e| e.into_inner());
	let (_, p) = punto_per_leggere(radice, cartella, punto)?;
	let ms = |ns: i64| ns / 1_000_000;
	let mut file: Vec<FileDelPunto> = p
		.file
		.iter()
		.map(|(percorso, v)| FileDelPunto {
			percorso: percorso.clone(),
			byte: v.n,
			modificato: ms(v.t),
			si_legge: !v.l && impronta_valida(&v.h),
		})
		.chain(p.grandi.iter().map(|(percorso, v)| FileDelPunto {
			percorso: percorso.clone(),
			byte: v.n,
			modificato: ms(v.t),
			si_legge: false,
		}))
		.collect();
	file.sort_by(|a, b| a.percorso.cmp(&b.percorso));
	Ok(AlberoDelPunto { creato: ms(p.creato), file, cartelle: p.cartelle.iter().cloned().collect() })
}

/// Il contenuto di un file com'era in un punto. Confinato come `files.rs`: solo percorsi relativi fatti di nomi, e solo
/// quelli che il punto elenca; il contenuto viene dall'archivio, mai dalla cartella della persona.
fn leggi_dal_punto(radice: &Path, cartella: &str, punto: &str, percorso: &str) -> Result<Vec<u8>, String> {
	let _g = GUARDIA.lock().unwrap_or_else(|e| e.into_inner());
	let (a, p) = punto_per_leggere(radice, cartella, punto)?;
	dentro(Path::new("/"), percorso).map_err(|_| parola!("rust_ripristino_percorso_fuori", percorso = percorso))?;
	if p.grandi.contains_key(percorso) {
		return Err(parola!("rust_ripristino_file_grande_allora"));
	}
	let Some(v) = p.file.get(percorso) else {
		return Err(parola!("rust_ripristino_file_non_c_era"));
	};
	if v.l || !impronta_valida(&v.h) {
		return Err(parola!("rust_ripristino_era_collegamento"));
	}
	if v.n > LIMITI.grandezza_file {
		return Err(parola!("rust_ripristino_file_grande_allora"));
	}
	let byte = fs::read(a.oggetto(&v.h)).map_err(|_| parola!("rust_ripristino_punto_senza_file"))?;
	if byte.len() as u64 != v.n {
		return Err(parola!("rust_ripristino_punto_senza_file_intero"));
	}
	Ok(byte)
}

/// Dove stanno, nell'archivio, i file di un punto: percorso nel sito → file con il contenuto. Per servire com'era la
/// pagina (`preview_serve_punto`). Solo i file che si leggono.
pub fn file_del_punto(radice: &Path, cartella: &str, punto: &str) -> Result<BTreeMap<String, PathBuf>, String> {
	let _g = GUARDIA.lock().unwrap_or_else(|e| e.into_inner());
	let (a, p) = punto_per_leggere(radice, cartella, punto)?;
	Ok(p.file
		.into_iter()
		.filter(|(_, v)| !v.l && impronta_valida(&v.h) && v.n <= LIMITI.grandezza_file)
		.map(|(percorso, v)| (percorso, a.oggetto(&v.h)))
		.collect())
}

/// Il formato di un'immagine dai suoi primi byte (non da ciò che dice il frontend): `(tipo, estensione)`.
fn tipo_figurina(b: &[u8]) -> Option<&'static str> {
	if b.starts_with(&[0x89, b'P', b'N', b'G']) {
		Some("image/png")
	} else if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
		Some("image/jpeg")
	} else if b.len() > 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP" {
		Some("image/webp")
	} else {
		None
	}
}

fn estensione_figurina(mime: &str) -> Option<&'static str> {
	MIME_FIGURINA.iter().position(|m| *m == mime).map(|i| FORMATI_FIGURINA[i])
}

/// Salva la foto della pagina com'è adesso (a fine turno); `None` = la foto di prima non vale più (non si è potuta
/// rifare): si toglie, così il prossimo punto non prende quella sbagliata.
fn salva_foto_adesso(radice: &Path, cartella: &str, immagine: Option<Vec<u8>>) -> Result<(), String> {
	let _g = GUARDIA.lock().unwrap_or_else(|e| e.into_inner());
	let c = cartella_vera(cartella)?;
	let a = Archivio::di(radice, &c).map_err(|e| e.to_string())?;
	a.togli_figurine(ADESSO);
	let Some(byte) = immagine else { return Ok(()) };
	if byte.len() > FIGURINA_MAX {
		return Err(parola!("rust_ripristino_figurina_grande"));
	}
	let estensione = tipo_figurina(&byte)
		.and_then(estensione_figurina)
		.ok_or_else(|| parola!("rust_ripristino_figurina_non_valida"))?;
	fs::create_dir_all(a.cartella_figurine()).map_err(|e| e.to_string())?;
	scrivi_intero(&a.cartella_figurine().join(format!("{ADESSO}.{estensione}")), &byte).map_err(|e| e.to_string())
}

/// La figurina di un punto (o `adesso`) come indirizzo `data:`, se c'è.
fn figurina_del_punto(radice: &Path, cartella: &str, punto: &str) -> Result<Option<String>, String> {
	use base64::Engine;
	if punto != ADESSO && !id_valido(punto) {
		return Err(non_ce_piu());
	}
	let _g = GUARDIA.lock().unwrap_or_else(|e| e.into_inner());
	let c = cartella_vera(cartella)?;
	let a = Archivio::di(radice, &c).map_err(|e| e.to_string())?;
	Ok(a.figurina(punto).map(|(mime, byte)| format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(byte))))
}

// ── comandi Tauri ──────────────────────────────────────────────────────────────────────────────────────────────────────

/// La radice degli archivi: `<app_data_dir>/ripristino`.
fn radice(app: &tauri::AppHandle) -> Result<PathBuf, String> {
	use tauri::Manager;
	Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("ripristino"))
}

async fn su_disco<T: Send + 'static>(lavoro: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
	tauri::async_runtime::spawn_blocking(lavoro).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ripristino_fotografa(webview: tauri::Webview, app: tauri::AppHandle, cartella: String) -> Result<Foto, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let r = radice(&app)?;
	su_disco(move || fotografa(&r, &cartella, LIMITI)).await
}

#[tauri::command]
pub async fn ripristino_anteprima(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	cartella: String,
	punto: String,
) -> Result<Piano, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let r = radice(&app)?;
	su_disco(move || anteprima(&r, &cartella, &punto, LIMITI)).await
}

#[tauri::command]
pub async fn ripristino_applica(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	cartella: String,
	punto: String,
) -> Result<Ripristinato, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let r = radice(&app)?;
	su_disco(move || ripristina(&r, &cartella, &punto, LIMITI)).await
}

/// Com'erano i file in un punto: l'elenco, per l'albero e per scegliere la figurina (#387).
#[tauri::command]
pub async fn ripristino_albero(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	cartella: String,
	punto: String,
) -> Result<AlberoDelPunto, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let r = radice(&app)?;
	su_disco(move || albero_del_punto(&r, &cartella, &punto)).await
}

/// Com'era un file in un punto: i byte (testo o immagine), dall'archivio (#387).
#[tauri::command]
pub async fn ripristino_leggi(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	cartella: String,
	punto: String,
	percorso: String,
) -> Result<tauri::ipc::Response, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let r = radice(&app)?;
	su_disco(move || leggi_dal_punto(&r, &cartella, &punto, &percorso)).await.map(tauri::ipc::Response::new)
}

/// La foto della pagina com'è adesso (a fine turno), ridotta dal frontend; senza immagine, toglie la foto di prima.
/// Diventa la figurina del punto del turno dopo (#387).
#[tauri::command]
pub async fn ripristino_foto_adesso(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	cartella: String,
	immagine: Option<String>,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	let r = radice(&app)?;
	let byte = match immagine {
		Some(foto) => Some(byte_della_foto(&foto)?),
		None => None,
	};
	su_disco(move || salva_foto_adesso(&r, &cartella, byte)).await
}

/// I byte della foto che manda la pagina: il base64 nudo, o l'indirizzo `data:…;base64,…` che fa la tela (`riduciLaFoto`). Dalla
/// 2.1.0 la pagina mandava l'indirizzo e qui si leggeva solo il base64 nudo: la foto di adesso non si salvava mai (#433).
fn byte_della_foto(foto: &str) -> Result<Vec<u8>, String> {
	use base64::Engine;
	let t = foto.trim();
	let b64 = match t.strip_prefix("data:") {
		Some(resto) => resto.split_once(";base64,").map(|(_, b)| b).ok_or("the photo is not base64")?,
		None => t,
	};
	base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| e.to_string())
}

/// La figurina di un punto (`adesso` = la foto di fine turno), come indirizzo `data:`, o `None` (#387).
#[tauri::command]
pub async fn ripristino_figurina(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	cartella: String,
	punto: String,
) -> Result<Option<String>, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let r = radice(&app)?;
	su_disco(move || figurina_del_punto(&r, &cartella, &punto)).await
}

/// La radice degli archivi, per chi serve un punto (`local_server`).
pub(crate) fn radice_archivi(app: &tauri::AppHandle) -> Result<PathBuf, String> {
	radice(app)
}

#[cfg(test)]
mod tests {
	#[test]
	fn la_foto_si_legge_nuda_e_come_indirizzo_data() {
		// la tela della pagina dà «data:image/jpeg;base64,…» (#433): prima era rifiutata, e la foto di adesso non si salvava mai
		assert_eq!(super::byte_della_foto("aGVsbG8=").unwrap(), b"hello");
		assert_eq!(super::byte_della_foto("data:image/jpeg;base64,aGVsbG8=").unwrap(), b"hello");
		assert_eq!(super::byte_della_foto(" data:image/png;base64,aGVsbG8=\n").unwrap(), b"hello");
		assert!(super::byte_della_foto("data:image/svg+xml,<svg/>").is_err());
		assert!(super::byte_della_foto("non base64 !").is_err());
	}

	use super::*;
	use std::sync::atomic::AtomicUsize;

	static N: AtomicUsize = AtomicUsize::new(0);

	/// Una cartella di progetto e una radice d'archivio, nuove per ogni prova.
	fn prova(nome: &str) -> (PathBuf, PathBuf) {
		let base = std::env::temp_dir().join(format!(
			"reasonance-ripristino-{nome}-{}-{}",
			std::process::id(),
			N.fetch_add(1, Ordering::Relaxed)
		));
		let _ = fs::remove_dir_all(&base);
		fs::create_dir_all(base.join("progetto")).unwrap();
		fs::create_dir_all(base.join("archivio")).unwrap();
		(dunce::canonicalize(base.join("progetto")).unwrap(), base.join("archivio"))
	}

	fn scrivi(c: &Path, rel: &str, testo: &str) {
		let p = c.join(rel);
		fs::create_dir_all(p.parent().unwrap()).unwrap();
		fs::write(p, testo).unwrap();
	}

	fn leggi(c: &Path, rel: &str) -> Option<String> {
		fs::read_to_string(c.join(rel)).ok()
	}

	fn foto(r: &Path, c: &Path) -> String {
		fotografa(r, c.to_str().unwrap(), LIMITI).unwrap().punto.expect("il punto")
	}

	fn torna(r: &Path, c: &Path, punto: &str) -> Ripristinato {
		ripristina(r, c.to_str().unwrap(), punto, LIMITI).unwrap()
	}

	fn appoggi(c: &Path) -> Vec<String> {
		fs::read_dir(c)
			.unwrap()
			.filter_map(|e| e.ok()?.file_name().into_string().ok())
			.filter(|n| n.contains(APPOGGIO))
			.collect()
	}

	/// La storia di sempre: l'AI cambia un file, ne crea uno, ne cancella uno; si torna indietro e poi si annulla.
	#[test]
	fn torna_indietro_e_annulla() {
		let (c, r) = prova("base");
		scrivi(&c, "index.html", "<h1>Bici</h1>");
		scrivi(&c, "css/stile.css", "body{}");
		scrivi(&c, "note.md", "da tenere");
		let punto = foto(&r, &c);

		// il turno dell'AI
		scrivi(&c, "index.html", "<h1>Rotto</h1>");
		scrivi(&c, "js/nuovo.js", "x()");
		fs::remove_file(c.join("note.md")).unwrap();

		let pn = anteprima(&r, c.to_str().unwrap(), &punto, LIMITI).unwrap();
		assert_eq!(pn.tornano, vec!["index.html"]);
		assert_eq!(pn.rimessi, vec!["note.md"]);
		assert_eq!(pn.tolti, vec!["js/nuovo.js"]);
		assert!(pn.non_tornano.is_empty());

		let fatto = torna(&r, &c, &punto);
		assert_eq!(fatto.piano, pn);
		assert_eq!(leggi(&c, "index.html").as_deref(), Some("<h1>Bici</h1>"));
		assert_eq!(leggi(&c, "note.md").as_deref(), Some("da tenere"));
		assert_eq!(leggi(&c, "css/stile.css").as_deref(), Some("body{}"));
		assert!(!c.join("js").exists(), "la cartella nata col file nuovo se ne va con lui");
		assert!(appoggi(&c).is_empty(), "nessuna cartella di appoggio resta nel progetto");

		// «Annulla»: tutto come dopo il turno
		torna(&r, &c, &fatto.annulla);
		assert_eq!(leggi(&c, "index.html").as_deref(), Some("<h1>Rotto</h1>"));
		assert_eq!(leggi(&c, "js/nuovo.js").as_deref(), Some("x()"));
		assert!(!c.join("note.md").exists());
	}

	/// La `.git` della persona non si tocca: né la fotografia né il ripristino. Anche quella di un progetto dentro il
	/// progetto, i cui file però si prendono.
	#[test]
	fn la_git_non_si_tocca() {
		let (c, r) = prova("git");
		scrivi(&c, ".git/HEAD", "ref: refs/heads/main");
		scrivi(&c, "app.py", "print(1)");
		scrivi(&c, "lib/.git/HEAD", "ref: refs/heads/dentro");
		scrivi(&c, "lib/x.py", "uno");
		let punto = foto(&r, &c);

		scrivi(&c, ".git/HEAD", "ref: refs/heads/altro");
		scrivi(&c, ".git/index", "preparato per il commit");
		scrivi(&c, "lib/.git/HEAD", "ref: refs/heads/cambiato");
		scrivi(&c, "app.py", "print(2)");
		scrivi(&c, "lib/x.py", "due");

		let fatto = torna(&r, &c, &punto);
		assert_eq!(fatto.piano.tornano, vec!["app.py", "lib/x.py"]);
		assert_eq!(leggi(&c, "app.py").as_deref(), Some("print(1)"));
		assert_eq!(leggi(&c, "lib/x.py").as_deref(), Some("uno"));
		assert_eq!(leggi(&c, ".git/HEAD").as_deref(), Some("ref: refs/heads/altro"));
		assert_eq!(leggi(&c, ".git/index").as_deref(), Some("preparato per il commit"));
		assert_eq!(leggi(&c, "lib/.git/HEAD").as_deref(), Some("ref: refs/heads/cambiato"));
	}

	/// I file che git ignora ma la persona ha (`.env`) si prendono; le cartelle che si rigenerano no, e restano come
	/// sono. `dist` senza un file di progetto accanto è della persona.
	#[test]
	fn ignorati_presi_rigenerabili_lasciati() {
		let (c, r) = prova("esclusi");
		scrivi(&c, ".gitignore", ".env\nnode_modules\ndist\n");
		scrivi(&c, ".env", "CHIAVE=vera");
		scrivi(&c, "package.json", "{}");
		scrivi(&c, "node_modules/a/index.js", "1");
		scrivi(&c, "dist/app.js", "costruito");
		scrivi(&c, "foto/dist/scelte.txt", "della persona");
		let punto = foto(&r, &c);

		scrivi(&c, ".env", "CHIAVE=cancellata");
		scrivi(&c, "node_modules/b/index.js", "2");
		scrivi(&c, "dist/app.js", "ricostruito");
		scrivi(&c, "foto/dist/scelte.txt", "cambiato dall'AI");

		let fatto = torna(&r, &c, &punto);
		assert_eq!(fatto.piano.tornano, vec![".env", "foto/dist/scelte.txt"]);
		assert!(fatto.piano.tolti.is_empty(), "niente si toglie dalle cartelle lasciate fuori: {:?}", fatto.piano.tolti);
		assert_eq!(leggi(&c, ".env").as_deref(), Some("CHIAVE=vera"));
		assert_eq!(leggi(&c, "foto/dist/scelte.txt").as_deref(), Some("della persona"));
		assert_eq!(leggi(&c, "node_modules/b/index.js").as_deref(), Some("2"));
		assert_eq!(leggi(&c, "dist/app.js").as_deref(), Some("ricostruito"));
	}

	/// Un file troppo grande per l'archivio non si sovrascrive e non si toglie: l'annullamento non saprebbe riportarlo.
	#[test]
	fn i_file_troppo_grandi_restano() {
		let (c, r) = prova("grandi");
		let piccoli = Limiti { grandezza_file: 10, ..LIMITI };
		scrivi(&c, "video.mp4", "0123456789abcdef");
		scrivi(&c, "testo.txt", "corto");
		let punto = fotografa(&r, c.to_str().unwrap(), piccoli).unwrap().punto.unwrap();

		scrivi(&c, "video.mp4", "0123456789abcdefg-cambiato");
		scrivi(&c, "nuovo.mov", "0123456789abcdef-nuovo");
		// e uno piccolo allora, grande adesso
		scrivi(&c, "testo.txt", "lunghissimo adesso");

		let fatto = ripristina(&r, c.to_str().unwrap(), &punto, piccoli).unwrap();
		assert_eq!(fatto.piano.non_tornano, vec!["nuovo.mov", "testo.txt", "video.mp4"]);
		assert!(fatto.piano.tolti.is_empty() && fatto.piano.tornano.is_empty());
		assert_eq!(leggi(&c, "video.mp4").as_deref(), Some("0123456789abcdefg-cambiato"));
		assert_eq!(leggi(&c, "nuovo.mov").as_deref(), Some("0123456789abcdef-nuovo"));
		assert_eq!(leggi(&c, "testo.txt").as_deref(), Some("lunghissimo adesso"));
	}

	/// Una cartella troppo grande non ha il punto, e lo si dice con le parole.
	#[test]
	fn cartella_troppo_grande() {
		let (c, r) = prova("troppi");
		for i in 0..5 {
			// contenuti diversi: due file uguali nell'archivio sono un oggetto solo
			scrivi(&c, &format!("f{i}.txt"), &format!("file {i}"));
		}
		let f = fotografa(&r, c.to_str().unwrap(), Limiti { file: 4, ..LIMITI }).unwrap();
		assert!(f.punto.is_none());
		assert_eq!(f.perche.as_deref(), Some("la cartella ha più di 4 file"));
		assert_eq!(migliaia(100_000), "100.000");
		let f = fotografa(&r, c.to_str().unwrap(), Limiti { nuovi_byte: 2, ..LIMITI }).unwrap();
		assert!(f.perche.unwrap().starts_with("ci sono più di"));
	}

	/// Se un file non si può rimettere, niente resta a metà: anche quelli già rimessi tornano come prima del
	/// ripristino, e la cartella di appoggio se ne va.
	#[cfg(unix)]
	#[test]
	fn mai_a_meta() {
		use std::os::unix::fs::PermissionsExt;
		let (c, r) = prova("meta");
		scrivi(&c, "a.txt", "a prima");
		scrivi(&c, "sub/b.txt", "b prima");
		let punto = foto(&r, &c);
		scrivi(&c, "a.txt", "a dopo");
		scrivi(&c, "sub/b.txt", "b dopo");
		// `sub` non si può più cambiare: b.txt non si sposta (come un file aperto da un altro programma su Windows)
		fs::set_permissions(c.join("sub"), fs::Permissions::from_mode(0o555)).unwrap();
		let errore = ripristina(&r, c.to_str().unwrap(), &punto, LIMITI);
		fs::set_permissions(c.join("sub"), fs::Permissions::from_mode(0o755)).unwrap();
		let errore = errore.unwrap_err();
		assert!(errore.contains("sub/b.txt") && errore.contains("I file sono rimasti com'erano"), "{errore}");
		// la riga della conversazione dice «Non sono tornato indietro: » davanti al motivo: il motivo comincia in minuscolo
		assert!(errore.chars().next().is_some_and(char::is_lowercase), "{errore}");
		assert_eq!(leggi(&c, "a.txt").as_deref(), Some("a dopo"), "a.txt era già stato spostato: è tornato");
		assert_eq!(leggi(&c, "sub/b.txt").as_deref(), Some("b dopo"));
		assert!(appoggi(&c).is_empty());
	}

	/// L'app si chiude a metà di un ripristino: alla prossima operazione tutto torna com'era prima che cominciasse.
	#[test]
	fn interrotto_a_meta_si_rimette() {
		let (c, r) = prova("chiusa");
		scrivi(&c, "a.txt", "di adesso");
		scrivi(&c, "b.txt", "di adesso");
		let a = Archivio::di(&r, &c).unwrap();
		// com'era rimasto: a.txt spostato nell'appoggio, al suo posto quello del punto; b.txt nuovo già messo
		let appoggio = c.join(format!("{APPOGGIO}-1"));
		fs::create_dir(&appoggio).unwrap();
		fs::rename(c.join("a.txt"), appoggio.join("vecchio-0")).unwrap();
		scrivi(&c, "a.txt", "del punto");
		scrivi(&c, "nuovo.txt", "del punto");
		let d = Diario {
			cartella: c.clone(),
			appoggio: appoggio.clone(),
			fase: "scambia".into(),
			spostati: vec![(c.join("a.txt"), appoggio.join("vecchio-0"))],
			nuovi: vec![(c.join("nuovo.txt"), appoggio.join("nuovo-1"))],
			..Default::default()
		};
		salva_diario(&a, &d).unwrap();

		foto(&r, &c);
		assert_eq!(leggi(&c, "a.txt").as_deref(), Some("di adesso"));
		assert_eq!(leggi(&c, "b.txt").as_deref(), Some("di adesso"));
		assert!(!c.join("nuovo.txt").exists());
		assert!(!appoggio.exists());
		assert!(!a.diario().exists());
	}

	/// I permessi e i collegamenti tornano com'erano.
	#[cfg(unix)]
	#[test]
	fn permessi_e_collegamenti() {
		use std::os::unix::fs::{PermissionsExt, symlink};
		let (c, r) = prova("permessi");
		scrivi(&c, "avvia.sh", "#!/bin/sh\necho ciao");
		fs::set_permissions(c.join("avvia.sh"), fs::Permissions::from_mode(0o755)).unwrap();
		scrivi(&c, "vero.txt", "vero");
		scrivi(&c, "altro.txt", "altro");
		symlink("vero.txt", c.join("scorciatoia")).unwrap();
		let punto = foto(&r, &c);

		fs::set_permissions(c.join("avvia.sh"), fs::Permissions::from_mode(0o644)).unwrap();
		fs::remove_file(c.join("scorciatoia")).unwrap();
		symlink("altro.txt", c.join("scorciatoia")).unwrap();

		let fatto = torna(&r, &c, &punto);
		assert_eq!(fatto.piano.tornano, vec!["avvia.sh", "scorciatoia"]);
		assert_eq!(fs::metadata(c.join("avvia.sh")).unwrap().permissions().mode() & 0o777, 0o755);
		assert_eq!(fs::read_link(c.join("scorciatoia")).unwrap(), Path::new("vero.txt"));
	}

	/// Un file diventato cartella, una cartella diventata file, una cartella vuota cancellata: tutto torna.
	#[test]
	fn file_e_cartelle_che_si_scambiano() {
		let (c, r) = prova("scambi");
		scrivi(&c, "a", "ero un file");
		scrivi(&c, "b/dentro.txt", "ero in una cartella");
		fs::create_dir(c.join("vuota")).unwrap();
		let punto = foto(&r, &c);

		fs::remove_file(c.join("a")).unwrap();
		scrivi(&c, "a/x.txt", "ora sono una cartella");
		fs::remove_dir_all(c.join("b")).unwrap();
		scrivi(&c, "b", "ora sono un file");
		fs::remove_dir(c.join("vuota")).unwrap();

		torna(&r, &c, &punto);
		assert_eq!(leggi(&c, "a").as_deref(), Some("ero un file"));
		assert_eq!(leggi(&c, "b/dentro.txt").as_deref(), Some("ero in una cartella"));
		assert!(c.join("vuota").is_dir());
	}

	/// Un punto manomesso non scrive fuori dal progetto.
	#[test]
	fn niente_fuori_dal_progetto() {
		let c = Path::new("/progetto");
		assert!(dentro(c, "../fuori.txt").is_err());
		assert!(dentro(c, "/etc/passwd").is_err());
		assert!(dentro(c, "a/../../b").is_err());
		assert!(dentro(c, "").is_err());
		assert_eq!(dentro(c, "a/b.txt").unwrap(), c.join("a/b.txt"));
		assert!(!id_valido("../../punti/x") && !id_valido("") && id_valido("1730000000000-001"));
	}

	/// Un file cambiato nello stesso istante del punto si rilegge la volta dopo; uno più vecchio no.
	#[test]
	fn la_data_vale_solo_se_non_e_incerta() {
		let mut p = Punto { creato: 10 * INCERTO_NS, ..Default::default() };
		let voce = |t| Voce { h: "h".into(), n: 1, t, m: 0, l: false };
		p.file.insert("vecchio".into(), voce(5 * INCERTO_NS));
		p.file.insert("incerto".into(), voce(10 * INCERTO_NS - 1));
		assert!(p.fidata("vecchio").is_some());
		assert!(p.fidata("incerto").is_none());
	}

	/// Le cartelle di Reasonance dentro il progetto (gli allegati, la cartella-plugin di Antigravity, il file della chat) non contano.
	#[test]
	fn le_cartelle_di_reasonance_non_contano() {
		let (c, r) = prova("nostre");
		scrivi(&c, "a.txt", "a");
		let punto = foto(&r, &c);
		scrivi(&c, &format!("{}/img-0.png", crate::media::CARTELLA_ALLEGATI), "png");
		scrivi(&c, ".agents/plugins/reasonance/plugin.json", "{}");
		// il file della chat (#345): scritto a ogni cambio d'AI, non è un file cambiato del progetto
		scrivi(&c, ".reasonance/chat/pagina-ab12cd34.md", "# Pagina");
		let pn = anteprima(&r, c.to_str().unwrap(), &punto, LIMITI).unwrap();
		assert!(pn.vuoto(), "{pn:?}");
	}

	/// Si tengono gli ultimi 100 punti, e gli oggetti che nessuno usa più se ne vanno.
	#[test]
	fn i_punti_vecchi_si_potano() {
		let (c, r) = prova("pota");
		scrivi(&c, "a.txt", "versione vecchia, sparirà");
		let primo = foto(&r, &c);
		let a = Archivio::di(&r, &c).unwrap();
		let vecchio = a.leggi(&primo).unwrap().file["a.txt"].h.clone();
		// con il primo fanno PUNTI_TENUTI + POTA_OGNI: l'ultimo fa scattare la potatura
		for i in 0..(PUNTI_TENUTI + POTA_OGNI - 1) {
			scrivi(&c, "a.txt", &format!("versione {i}"));
			foto(&r, &c);
		}
		let ids = a.punti().unwrap();
		assert_eq!(ids.len(), PUNTI_TENUTI);
		assert!(!ids.contains(&primo));
		assert!(!a.oggetto(&vecchio).exists(), "l'oggetto che nessuno usa più se n'è andato");
		let ultimo = a.leggi(ids.last().unwrap()).unwrap();
		assert!(a.oggetto(&ultimo.file["a.txt"].h).exists());
		// il punto potato lo si dice in parole, sia chiedendo che cosa cambia sia tornandoci (#381)
		let detto = "Questo punto di ripristino non c'è più: Reasonance tiene gli ultimi 100 punti di questa cartella.";
		assert_eq!(anteprima(&r, c.to_str().unwrap(), &primo, LIMITI).unwrap_err(), detto);
		assert_eq!(ripristina(&r, c.to_str().unwrap(), &primo, LIMITI).err().unwrap(), detto);
	}

	// ── #387 «Guarda com'era» ──

	/// L'elenco di un punto dice com'era la cartella, non com'è adesso; ciò che era troppo grande «non si sa com'era».
	#[test]
	fn l_albero_del_punto_dice_com_era_la_cartella() {
		let (c, r) = prova("albero");
		scrivi(&c, "index.html", "<h1>Bici</h1>");
		scrivi(&c, "css/stile.css", "body{}");
		fs::create_dir_all(c.join("vuota")).unwrap();
		scrivi(&c, "foto/grande.bin", "x");
		let punto = foto(&r, &c);
		// dopo: un file cambia, uno nasce, uno sparisce
		scrivi(&c, "index.html", "<h1>Rotto</h1>");
		scrivi(&c, "nuovo.js", "x()");
		fs::remove_file(c.join("css/stile.css")).unwrap();

		let a = albero_del_punto(&r, c.to_str().unwrap(), &punto).unwrap();
		let nomi: Vec<_> = a.file.iter().map(|f| f.percorso.as_str()).collect();
		assert_eq!(nomi, vec!["css/stile.css", "foto/grande.bin", "index.html"]);
		assert!(a.file.iter().all(|f| f.si_legge));
		assert_eq!(a.file[2].byte, "<h1>Bici</h1>".len() as u64);
		assert!(a.cartelle.contains(&"vuota".to_string()) && a.cartelle.contains(&"css".to_string()));
		assert!(a.creato > 1_700_000_000_000, "ms dal 1970: {}", a.creato);

		// un file sopra il limite: si sa che c'era (grandezza e data), non com'era
		let piccolo = Limiti { grandezza_file: 4, ..LIMITI };
		let con_grande = fotografa(&r, c.to_str().unwrap(), piccolo).unwrap().punto.unwrap();
		let a = albero_del_punto(&r, c.to_str().unwrap(), &con_grande).unwrap();
		let grande = a.file.iter().find(|f| f.percorso == "index.html").unwrap();
		assert!(!grande.si_legge);
		assert!(a.file.iter().find(|f| f.percorso == "nuovo.js").unwrap().si_legge);
		let e = leggi_dal_punto(&r, c.to_str().unwrap(), &con_grande, "index.html").unwrap_err();
		assert!(e.contains("troppo grande") && e.contains("non so com'era"), "{e}");
	}

	#[test]
	fn si_legge_il_file_di_allora_e_non_quello_di_adesso() {
		let (c, r) = prova("leggi");
		scrivi(&c, "index.html", "<h1>Bici</h1>");
		let punto = foto(&r, &c);
		scrivi(&c, "index.html", "<h1>Rotto</h1>");
		scrivi(&c, "nuovo.js", "x()");
		let dir = c.to_str().unwrap();
		assert_eq!(leggi_dal_punto(&r, dir, &punto, "index.html").unwrap(), b"<h1>Bici</h1>");
		// un file nato dopo il punto allora non c'era
		assert_eq!(leggi_dal_punto(&r, dir, &punto, "nuovo.js").unwrap_err(), "Allora questo file non c'era ancora.");
		// il punto che non c'è
		let e = leggi_dal_punto(&r, dir, "0000000000000-999", "index.html").unwrap_err();
		assert!(e.contains("non c'è più"), "{e}");
	}

	/// Confinato come `files.rs`: né `..`, né percorsi assoluti, né il nome di un oggetto dell'archivio.
	#[test]
	fn si_legge_solo_cio_che_il_punto_elenca() {
		let (c, r) = prova("confine");
		scrivi(&c, "a.txt", "dentro");
		let punto = foto(&r, &c);
		let dir = c.to_str().unwrap();
		let h = Archivio::di(&r, &c).unwrap().leggi(&punto).unwrap().file["a.txt"].h.clone();
		for strada in ["../a.txt", "/etc/passwd", "a/../../a.txt", "", "./a.txt", &format!("oggetti/{}/{}", &h[..2], &h[2..])] {
			assert!(leggi_dal_punto(&r, dir, &punto, strada).is_err(), "{strada:?} non doveva leggersi");
		}
		// un punto manomesso, con un'impronta che porta fuori dall'archivio, non si segue
		let a = Archivio::di(&r, &c).unwrap();
		let mut p = a.leggi(&punto).unwrap();
		p.file.get_mut("a.txt").unwrap().h = "../../../../etc/passwd".into();
		a.scrivi(&p).unwrap();
		assert!(leggi_dal_punto(&r, dir, &punto, "a.txt").is_err());
		assert!(!albero_del_punto(&r, dir, &punto).unwrap().file[0].si_legge);
		assert!(file_del_punto(&r, dir, &punto).unwrap().is_empty());
	}

	#[test]
	fn i_file_del_punto_per_servire_com_era_la_pagina() {
		let (c, r) = prova("servi");
		scrivi(&c, "index.html", "<h1>Bici</h1>");
		scrivi(&c, "css/stile.css", "body{}");
		let punto = foto(&r, &c);
		scrivi(&c, "index.html", "<h1>Rotto</h1>");
		let mappa = file_del_punto(&r, c.to_str().unwrap(), &punto).unwrap();
		assert_eq!(mappa.keys().cloned().collect::<Vec<_>>(), vec!["css/stile.css", "index.html"]);
		assert_eq!(fs::read_to_string(&mappa["index.html"]).unwrap(), "<h1>Bici</h1>");
		assert!(mappa["index.html"].starts_with(&r), "i file vengono dall'archivio, non dalla cartella della persona");
	}

	const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0];

	/// La foto di fine turno diventa la figurina del punto del turno dopo, e vive quanto lui.
	#[test]
	fn la_foto_di_fine_turno_diventa_la_figurina_del_punto_dopo() {
		let (c, r) = prova("figurina");
		let dir = c.to_str().unwrap();
		scrivi(&c, "index.html", "uno");
		let primo = foto(&r, &c);
		assert_eq!(figurina_del_punto(&r, dir, &primo).unwrap(), None, "nessuna foto: nessuna figurina");
		// il tempo dei file è a scatti di qualche millisecondo: la foto di fine turno viene dopo il punto, come nella vita vera
		std::thread::sleep(std::time::Duration::from_millis(30));
		salva_foto_adesso(&r, dir, Some(PNG.to_vec())).unwrap();
		let adesso = figurina_del_punto(&r, dir, "adesso").unwrap().unwrap();
		assert!(adesso.starts_with("data:image/png;base64,"), "{adesso}");
		// il turno dopo: il punto prende la foto
		scrivi(&c, "index.html", "due");
		let secondo = foto(&r, &c);
		assert_eq!(figurina_del_punto(&r, dir, &secondo).unwrap(), Some(adesso.clone()));
		assert_eq!(figurina_del_punto(&r, dir, &primo).unwrap(), None);
		// il turno dopo, la foto non si è potuta rifare: quella di prima è più vecchia del punto che c'è già, non vale, e il
		// punto dopo resta senza figurina (mai la pagina di un'altra volta)
		scrivi(&c, "index.html", "tre");
		let terzo = foto(&r, &c);
		assert_eq!(figurina_del_punto(&r, dir, &terzo).unwrap(), None);
		assert!(figurina_del_punto(&r, dir, &secondo).unwrap().is_some(), "le altre restano");
		// e se la foto di adesso non vale più (un ritorno), si toglie
		salva_foto_adesso(&r, dir, None).unwrap();
		assert_eq!(figurina_del_punto(&r, dir, "adesso").unwrap(), None);
	}

	#[test]
	fn la_figurina_deve_essere_un_immagine_piccola() {
		let (c, r) = prova("figurina-regole");
		let dir = c.to_str().unwrap();
		assert!(salva_foto_adesso(&r, dir, Some(b"<script>alert(1)</script>".to_vec())).is_err());
		assert!(salva_foto_adesso(&r, dir, Some([PNG, &vec![0u8; FIGURINA_MAX]].concat())).is_err());
		assert_eq!(figurina_del_punto(&r, dir, "adesso").unwrap(), None, "una figurina rifiutata non lascia niente");
		assert!(figurina_del_punto(&r, dir, "../punti/x").is_err(), "il nome non esce dalla cartella delle figurine");
	}

	#[test]
	fn le_figurine_si_potano_coi_punti() {
		let (c, r) = prova("figurine-pota");
		let dir = c.to_str().unwrap();
		scrivi(&c, "a.txt", "uno");
		salva_foto_adesso(&r, dir, Some(PNG.to_vec())).unwrap();
		let primo = foto(&r, &c); // nessun punto prima: la foto vale
		assert!(figurina_del_punto(&r, dir, &primo).unwrap().is_some());
		for i in 0..(PUNTI_TENUTI + POTA_OGNI - 1) {
			scrivi(&c, "a.txt", &format!("v{i}"));
			foto(&r, &c);
		}
		let a = Archivio::di(&r, &c).unwrap();
		assert!(!a.punti().unwrap().contains(&primo));
		assert!(a.figurina(&primo).is_none(), "la figurina del punto potato se n'è andata con lui");
	}
}

/// La misura su una cartella vera (a richiesta): `REASONANCE_MISURA_DIR=<cartella> cargo test --release --lib
/// ripristino::misura -- --ignored --nocapture`.
#[cfg(test)]
mod misura {
	use super::*;

	#[test]
	#[ignore]
	fn misura() {
		let Some(c) = std::env::var_os("REASONANCE_MISURA_DIR") else { return };
		let r = std::env::temp_dir().join(format!("reasonance-misura-{}", std::process::id()));
		let _ = fs::remove_dir_all(&r);
		let c = c.to_string_lossy().into_owned();
		for giro in ["primo (tutto)", "secondo (niente di cambiato)", "terzo"] {
			let t = std::time::Instant::now();
			let f = fotografa(&r, &c, LIMITI).unwrap();
			println!("{giro}: {:?} in {:?}", f.perche, t.elapsed());
		}
		let a = Archivio::di(&r, &dunce::canonicalize(&c).unwrap()).unwrap();
		let p = a.ultimo().unwrap();
		let t = std::time::Instant::now();
		let pn = anteprima(&r, &c, &p.id, LIMITI).unwrap();
		println!("anteprima: {} cambiati in {:?}", pn.tornano.len() + pn.tolti.len() + pn.rimessi.len(), t.elapsed());
		println!(
			"{} file, {} cartelle, {} grandi, escluse: {:?}",
			p.file.len(),
			p.cartelle.len(),
			p.grandi.len(),
			p.escluse.iter().take(12).collect::<Vec<_>>()
		);
		let pesa = std::process::Command::new("du").args(["-sh", r.to_str().unwrap()]).output().unwrap();
		println!("archivio: {}", String::from_utf8_lossy(&pesa.stdout));
		let pesa = std::process::Command::new("du").args(["-sh", &format!("{r}/*/punti", r = r.display())]).output();
		let _ = pesa;
		let _ = fs::remove_dir_all(&r);
	}
}
