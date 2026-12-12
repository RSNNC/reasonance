//! Le anteprime di PDF, Word, fogli di calcolo e CSV dentro Reasonance (#388, D13, D20): si guardano soltanto, per
//! lavorarci si apre il file con il programma del computer.
//!
//! **I file sono di chiunque.** Un PDF, un documento o un foglio può arrivare da una pagina web, da un'email, da un
//! collega: qui si legge soltanto, con dei limiti, e ciò che non entra nei limiti non si mostra (resta «Apri con il
//! programma del computer»). I limiti sono sul file (misura), sullo zip dei documenti e dei fogli (quante voci e quanto
//! pesa **davvero** una volta aperto: la misura dichiarata nello zip può mentire) e su ciò che si porta alla schermata
//! (pagine, righe, colonne, caratteri di una cella). Il lato Rust decide che cosa è un file dal nome e dai primi byte,
//! come `files.rs`: un programma rinominato `.pdf` non passa per un documento.
//!
//! - **PDF**: i byte, dopo il controllo del tipo e della misura; li disegna pdf.js nella schermata, su una tela.
//! - **CSV**: la tabella (separatore indovinato, testo UTF-8 / Windows-1252 / UTF-16), già a righe e colonne.
//! - Word e fogli: vedi più sotto.

use crate::parola;
use serde::Serialize;
use std::io::Read;
use std::path::PathBuf;

use crate::files::{natura, resolve_guarded, Natura};

const MIB: u64 = 1024 * 1024;

/// Un PDF più grande non si porta nella schermata.
pub const MAX_PDF_BYTE: u64 = 40 * MIB;
/// Un CSV più grande non si legge (si legge tutto per contare le righe: 32 MB si fanno in una frazione di secondo).
pub const MAX_CSV_BYTE: u64 = 32 * MIB;

/// Un documento Word più grande non si porta nella schermata.
pub const MAX_WORD_BYTE: u64 = 25 * MIB;

/// Un file zip (docx, xlsx, ods) si guarda prima di aprirlo: quante voci ha, e quanto pesa **davvero** una volta aperto (si
/// decomprime per contare: la misura scritta nello zip può mentire). Una zip bomb ha poche decine di kilobyte e miliardi di byte.
#[derive(Debug, Clone, Copy)]
pub struct LimitiZip {
	/// Quante voci al massimo (un docx ne ha poche decine, un foglio qualche centinaio).
	pub voci: usize,
	/// Quanto pesa al massimo, tutto insieme, aperto.
	pub totale: u64,
	/// Quanto pesa al massimo una parte di testo strutturato (`.xml`, `.rels`): è quella che chi legge trasforma in alberi.
	pub parte_xml: u64,
}
pub const LIMITI_WORD: LimitiZip = LimitiZip { voci: 2000, totale: 100 * MIB, parte_xml: 8 * MIB };

/// Un foglio più grande non si legge. Il suo zip ha il tetto del totale aperto e uno più largo per una parte XML (un foglio di
/// 60 MB di XML sono qualche milione di celle: si leggono in streaming, una riga alla volta, senza tenerle).
pub const MAX_FOGLIO_BYTE: u64 = 25 * MIB;
pub const LIMITI_FOGLIO: LimitiZip = LimitiZip { voci: 2000, totale: 150 * MIB, parte_xml: 100 * MIB };
/// Quante schede di un foglio si mostrano.
pub const MAX_SCHEDE: usize = 20;
/// Dalla colonna più a sinistra si tengono al massimo tante colonne assolute (poi si taglia a `MAX_COLONNE`): non si tiene
/// ciò che sta in colonne lontanissime.
const COLONNE_ASSOLUTE: u32 = 400;

/// Righe, colonne, caratteri di una cella e fogli che si portano alla schermata: il resto si dice («le prime 500 righe di…»).
pub const MAX_RIGHE: usize = 500;
pub const MAX_COLONNE: usize = 40;
pub const MAX_CELLA: usize = 400;

/// Una tabella (un foglio, o un CSV) come la schermata la disegna.
#[derive(Serialize, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Foglio {
	/// Il nome del foglio; vuoto per un CSV.
	pub nome: String,
	/// Le righe mostrate (al massimo [`MAX_RIGHE`]), ognuna con al massimo [`MAX_COLONNE`] celle.
	pub righe: Vec<Vec<String>>,
	/// Quante righe ha il file, anche oltre quelle mostrate.
	pub righe_totali: usize,
	/// Quante colonne ha, anche oltre quelle mostrate.
	pub colonne_totali: usize,
}

#[derive(Serialize, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Tabelle {
	pub fogli: Vec<Foglio>,
	/// Quanti fogli ha il file (può averne più di quelli mostrati).
	pub fogli_totali: usize,
	/// Celle con una formula e nessun risultato salvato: nel programma del computer si calcolano, qui restano vuote.
	pub formule_senza_risultato: usize,
}

fn mb(byte: u64) -> u64 {
	byte.div_ceil(MIB)
}

fn troppo_grande(byte: u64, massimo: u64) -> String {
	parola!("rust_anteprime_troppo_grande", mb = mb(byte), massimo = mb(massimo))
}

fn estensione(file: &std::path::Path) -> String {
	file.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

/// Il file da guardare: dentro la cartella, un file «altro» (non codice, non immagine, non un programma) di uno dei tipi
/// ammessi, non più grande del massimo. Ritorna i suoi byte (letti una volta sola: ciò che si controlla è ciò che si usa).
fn leggi(base: &str, rel: &str, ammessi: &[&str], massimo: u64) -> Result<(String, Vec<u8>), String> {
	let file: PathBuf = resolve_guarded(base, rel)?;
	let meta = std::fs::metadata(&file).map_err(|e| e.to_string())?;
	if meta.is_dir() {
		return Err(parola!("rust_anteprime_e_una_cartella"));
	}
	let ext = estensione(&file);
	if !ammessi.contains(&ext.as_str()) {
		return Err(parola!("rust_anteprime_tipo_senza_anteprima"));
	}
	match natura(&file) {
		Natura::Altro => {}
		Natura::Programma => return Err(parola!("rust_anteprime_e_un_programma")),
		_ => return Err(parola!("rust_anteprime_tipo_senza_anteprima")),
	}
	if meta.len() > massimo {
		return Err(troppo_grande(meta.len(), massimo));
	}
	// il file può crescere tra il controllo e la lettura: si legge al più `massimo + 1` byte
	let mut dati = Vec::with_capacity(meta.len() as usize);
	std::fs::File::open(&file)
		.map_err(|e| e.to_string())?
		.take(massimo + 1)
		.read_to_end(&mut dati)
		.map_err(|e| e.to_string())?;
	if dati.len() as u64 > massimo {
		return Err(troppo_grande(dati.len() as u64, massimo));
	}
	Ok((ext, dati))
}

// ---------- PDF ----------

/// Un PDF comincia con `%PDF-` (la specifica ammette qualche byte di sporco davanti, entro il primo kilobyte).
fn e_pdf(dati: &[u8]) -> bool {
	dati[..dati.len().min(1024)].windows(5).any(|w| w == b"%PDF-")
}

fn leggi_pdf(base: &str, rel: &str) -> Result<Vec<u8>, String> {
	let (_, dati) = leggi(base, rel, &["pdf"], MAX_PDF_BYTE)?;
	if !e_pdf(&dati) {
		return Err(parola!("rust_anteprime_non_sembra_pdf"));
	}
	Ok(dati)
}

/// I byte di un PDF del progetto, per pdf.js nella schermata.
#[tauri::command]
pub async fn anteprima_pdf(webview: tauri::Webview, base: String, rel: String) -> Result<tauri::ipc::Response, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let dati = tauri::async_runtime::spawn_blocking(move || leggi_pdf(&base, &rel))
		.await
		.map_err(|e| e.to_string())??;
	Ok(tauri::ipc::Response::new(dati))
}

// ---------- Zip: docx, xlsx, ods ----------

/// Guarda uno zip senza fidarsi di ciò che dichiara: conta le voci, rifiuta quelle cifrate, e decomprime ognuna in un pozzo
/// contando i byte **veri**, fermandosi appena si supera un limite (così una zip bomb non si apre mai davvero). Ritorna i
/// nomi delle voci.
pub fn controlla_zip(dati: &[u8], limiti: &LimitiZip) -> Result<Vec<String>, String> {
	let rovinato = || parola!("rust_anteprime_zip_rovinato");
	let mut zip = zip::ZipArchive::new(std::io::Cursor::new(dati)).map_err(|_| rovinato())?;
	if zip.len() > limiti.voci {
		return Err(parola!("rust_anteprime_troppe_parti", parti = zip.len(), massimo = limiti.voci));
	}
	let (mut totale, mut nomi) = (0u64, Vec::with_capacity(zip.len()));
	for i in 0..zip.len() {
		// la voce senza decomprimerla: nome, se è cifrata, misura dichiarata
		let (nome, cifrata, dichiarata) = {
			let v = zip.by_index_raw(i).map_err(|_| rovinato())?;
			(String::from_utf8_lossy(v.name_raw()).into_owned(), v.encrypted(), v.size())
		};
		if cifrata {
			return Err(parola!("rust_anteprime_con_password"));
		}
		let e_xml = nome.ends_with(".xml") || nome.ends_with(".rels");
		let tetto_voce = if e_xml { limiti.parte_xml } else { limiti.totale };
		if dichiarata > tetto_voce || totale + dichiarata > limiti.totale {
			return Err(troppo_grande_aperto(limiti));
		}
		// la misura vera: si decomprime in un pozzo, al più fino al tetto (più uno, per accorgersi che lo supera)
		let restano = (limiti.totale - totale).min(tetto_voce);
		let mut voce = zip.by_index(i).map_err(|_| rovinato())?;
		let letti = std::io::copy(&mut (&mut voce).take(restano + 1), &mut std::io::sink()).map_err(|_| rovinato())?;
		if letti > restano {
			return Err(troppo_grande_aperto(limiti));
		}
		totale += letti;
		nomi.push(nome);
	}
	Ok(nomi)
}

fn troppo_grande_aperto(limiti: &LimitiZip) -> String {
	parola!("rust_anteprime_troppo_grande_aperto", mb = mb(limiti.totale))
}

// ---------- Word ----------

/// Un docx: uno zip con `[Content_Types].xml` e `word/document.xml` (è la prova che è un documento Word e non un altro zip).
fn leggi_word(base: &str, rel: &str) -> Result<Vec<u8>, String> {
	let (_, dati) = leggi(base, rel, &["docx"], MAX_WORD_BYTE)?;
	if !dati.starts_with(b"PK\x03\x04") {
		// un documento protetto da una password è un altro tipo di file (OLE), non uno zip
		return Err(if dati.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
			parola!("rust_anteprime_word_password_o_vecchio")
		} else {
			parola!("rust_anteprime_word_rovinato")
		});
	}
	let nomi = controlla_zip(&dati, &LIMITI_WORD)?;
	let c = |n: &str| nomi.iter().any(|x| x == n);
	if !c("[Content_Types].xml") || !c("word/document.xml") {
		return Err(parola!("rust_anteprime_word_senza_testo"));
	}
	Ok(dati)
}

/// I byte di un documento Word del progetto, controllati, per docx-preview nella schermata.
#[tauri::command]
pub async fn anteprima_word(webview: tauri::Webview, base: String, rel: String) -> Result<tauri::ipc::Response, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let dati = tauri::async_runtime::spawn_blocking(move || leggi_word(&base, &rel))
		.await
		.map_err(|e| e.to_string())??;
	Ok(tauri::ipc::Response::new(dati))
}

// ---------- CSV ----------

/// Il testo di un CSV: UTF-8, o con il segno dell'ordine dei byte (UTF-8, UTF-16), o Windows-1252 (il «Salva come CSV» di
/// Excel in Italia). Un file con byte nulli che non è UTF-16 non è testo.
fn decodifica(dati: &[u8]) -> Result<String, String> {
	if let Some((cod, lung)) = encoding_rs::Encoding::for_bom(dati) {
		return Ok(cod.decode_without_bom_handling(&dati[lung..]).0.into_owned());
	}
	if dati.contains(&0) {
		return Err(parola!("rust_anteprime_non_e_testo"));
	}
	Ok(match std::str::from_utf8(dati) {
		Ok(s) => s.to_string(),
		Err(_) => encoding_rs::WINDOWS_1252.decode_without_bom_handling(dati).0.into_owned(),
	})
}

const SEPARATORI: [char; 4] = [',', ';', '\t', '|'];

/// Il separatore: quello che divide ogni riga delle prime venti nello stesso numero di pezzi (fuori dalle virgolette).
fn indovina_separatore(testo: &str) -> char {
	let mut conti: [Vec<usize>; 4] = Default::default();
	let (mut dentro, mut righe, mut corrente) = (false, 0usize, [0usize; 4]);
	'giro: for c in testo.chars() {
		match c {
			'"' => dentro = !dentro,
			'\n' | '\r' if !dentro => {
				if corrente.iter().any(|&n| n > 0) || righe > 0 {
					for (i, n) in corrente.iter().enumerate() {
						conti[i].push(*n);
					}
					righe += 1;
				}
				corrente = [0; 4];
				if righe >= 20 {
					break 'giro;
				}
			}
			c if !dentro => {
				if let Some(i) = SEPARATORI.iter().position(|&s| s == c) {
					corrente[i] += 1;
				}
			}
			_ => {}
		}
	}
	if righe == 0 {
		for (i, n) in corrente.iter().enumerate() {
			conti[i].push(*n);
		}
	}
	let mut migliore = (0usize, 0usize, ',');
	for (i, v) in conti.iter().enumerate() {
		let Some(&primo) = v.first() else { continue };
		if primo == 0 {
			continue;
		}
		let uguali = v.iter().filter(|&&n| n == primo).count();
		if (uguali, primo) > (migliore.0, migliore.1) {
			migliore = (uguali, primo, SEPARATORI[i]);
		}
	}
	migliore.2
}

/// Il CSV a righe e colonne (RFC 4180: virgolette doppie, virgolette raddoppiate, a capo dentro un campo). Legge tutto
/// per contare le righe, ma tiene solo ciò che si mostra.
pub fn leggi_csv(dati: &[u8]) -> Result<Tabelle, String> {
	let testo = decodifica(dati)?;
	let sep = indovina_separatore(&testo);
	let mut foglio = Foglio::default();
	let (mut riga, mut campo) = (Vec::<String>::new(), String::new());
	let (mut campo_lungo, mut dentro, mut campo_usato) = (0usize, false, false);
	let chiudi_campo = |riga: &mut Vec<String>, campo: &mut String, lungo: &mut usize| {
		if riga.len() < MAX_COLONNE {
			riga.push(std::mem::take(campo));
		} else {
			campo.clear();
		}
		*lungo = 0;
	};
	let registra = |mut riga: Vec<String>, campi: usize, foglio: &mut Foglio| {
		// una riga vuota (nessun carattere) non conta
		if campi == 1 && riga.first().is_some_and(|c| c.is_empty()) {
			return;
		}
		foglio.righe_totali += 1;
		foglio.colonne_totali = foglio.colonne_totali.max(campi);
		if foglio.righe.len() < MAX_RIGHE {
			riga.truncate(MAX_COLONNE);
			foglio.righe.push(riga);
		}
	};
	let mut campi = 0usize;
	let mut it = testo.chars().peekable();
	while let Some(c) = it.next() {
		if dentro {
			match c {
				'"' if it.peek() == Some(&'"') => {
					it.next();
					if campo_lungo < MAX_CELLA {
						campo.push('"');
						campo_lungo += 1;
					}
				}
				'"' => dentro = false,
				c => {
					if campo_lungo < MAX_CELLA {
						campo.push(c);
						campo_lungo += 1;
					}
				}
			}
			continue;
		}
		match c {
			'"' if campo.is_empty() && !campo_usato => {
				dentro = true;
				campo_usato = true;
			}
			c if c == sep => {
				chiudi_campo(&mut riga, &mut campo, &mut campo_lungo);
				campi += 1;
				campo_usato = false;
			}
			'\r' | '\n' => {
				if c == '\r' && it.peek() == Some(&'\n') {
					it.next();
				}
				chiudi_campo(&mut riga, &mut campo, &mut campo_lungo);
				campi += 1;
				registra(std::mem::take(&mut riga), campi, &mut foglio);
				campi = 0;
				campo_usato = false;
			}
			c => {
				campo_usato = true;
				if campo_lungo < MAX_CELLA {
					campo.push(c);
					campo_lungo += 1;
				}
			}
		}
	}
	if campi > 0 || !campo.is_empty() || campo_usato {
		chiudi_campo(&mut riga, &mut campo, &mut campo_lungo);
		campi += 1;
		registra(riga, campi, &mut foglio);
	}
	Ok(Tabelle { fogli: vec![foglio], fogli_totali: 1, formule_senza_risultato: 0 })
}


// ---------- Fogli: xlsx, xlsm, xlsb, xls, ods (calamine, i VALORI, mai le formule) ----------

use calamine::{Data, Reader};
use chrono::{Datelike, Timelike};

fn taglia_cella(mut s: String) -> String {
	if s.chars().count() > MAX_CELLA {
		s = s.chars().take(MAX_CELLA).collect();
	}
	s
}

/// Un valore come testo, senza il formato della cella (niente simbolo dell'euro, niente separatore di migliaia: il numero com'è
/// memorizzato). Le date e le ore sì: sono numeri che il foglio dice essere date, e si scrivono AAAA-MM-GG e HH:MM:SS.
fn testo_cella(d: &Data) -> String {
	let t = match d {
		Data::Empty => String::new(),
		Data::String(s) | Data::DateTimeIso(s) | Data::DurationIso(s) => s.clone(),
		Data::Int(i) => i.to_string(),
		Data::Float(f) => numero(*f),
		Data::Bool(b) => (if *b { "vero" } else { "falso" }).to_string(),
		Data::Error(e) => e.to_string(),
		Data::DateTime(dt) => {
			if dt.is_duration() {
				let secondi = (dt.as_f64() * 86_400.0).round() as i64;
				format!("{:02}:{:02}:{:02}", secondi / 3600, (secondi / 60) % 60, secondi % 60)
			} else if let Some(n) = dt.as_datetime() {
				let (h, m, s) = (n.hour(), n.minute(), n.second());
				if n.year() <= 1900 {
					format!("{h:02}:{m:02}:{s:02}")
				} else if h == 0 && m == 0 && s == 0 {
					format!("{:04}-{:02}-{:02}", n.year(), n.month(), n.day())
				} else {
					format!("{:04}-{:02}-{:02} {h:02}:{m:02}", n.year(), n.month(), n.day())
				}
			} else {
				numero(dt.as_f64())
			}
		}
	};
	taglia_cella(t)
}

/// Un numero senza la coda inutile: `720` e non `720.0`, e le cifre dei calcoli non si arrotondano a caso (12 significative).
fn numero(f: f64) -> String {
	if !f.is_finite() {
		return String::new();
	}
	if f.fract() == 0.0 && f.abs() < 1e15 {
		return format!("{}", f as i64);
	}
	let s = format!("{:.12}", f);
	let s = s.trim_end_matches('0').trim_end_matches('.');
	if s.is_empty() { "0".into() } else { s.to_string() }
}

/// Le righe di un foglio mentre arrivano (in ordine di riga), tenendone solo MAX_RIGHE e contando tutto.
#[derive(Default)]
struct Raccolta {
	/// Prima riga e ultima riga viste (assolute), e colonna minima e massima: contano anche oltre ciò che si tiene.
	riga0: Option<u32>,
	riga_n: u32,
	col_min: u32,
	col_max: u32,
	/// Le righe tenute: (riga assoluta, celle (colonna assoluta, testo)).
	righe: Vec<(u32, Vec<(u32, String)>)>,
	formule_senza_risultato: usize,
}

impl Raccolta {
	fn nuova() -> Self {
		Raccolta { col_min: u32::MAX, ..Default::default() }
	}
	fn aggiungi(&mut self, riga: u32, colonna: u32, valore: &Data, ha_formula: bool) {
		self.aggiungi_testo(riga, colonna, testo_cella(valore), ha_formula);
	}
	fn estendi_riga(&mut self, riga: u32) {
		self.riga_n = self.riga_n.max(riga);
	}
	fn estendi_colonna(&mut self, colonna: u32) {
		self.col_max = self.col_max.max(colonna);
	}
	fn aggiungi_testo(&mut self, riga: u32, colonna: u32, testo: String, ha_formula: bool) {
		if testo.is_empty() {
			if ha_formula {
				self.formule_senza_risultato += 1;
			}
			return;
		}
		self.riga0.get_or_insert(riga);
		self.riga_n = self.riga_n.max(riga);
		self.col_min = self.col_min.min(colonna);
		self.col_max = self.col_max.max(colonna);
		let ultima = self.righe.last().map(|r| r.0);
		if ultima != Some(riga) {
			// la prima riga tenuta è la prima con qualcosa dentro; poi si tengono quelle che stanno entro MAX_RIGHE righe dalla prima
			let r0 = self.riga0.unwrap_or(riga);
			if ((riga - r0) as usize) < MAX_RIGHE {
				self.righe.push((riga, Vec::new()));
			}
		}
		if let Some((r, celle)) = self.righe.last_mut()
			&& *r == riga
			&& colonna < COLONNE_ASSOLUTE + self.col_min.min(COLONNE_ASSOLUTE)
		{
			celle.push((colonna, testo));
		}
	}
	/// Le righe come le vuole la schermata: dalla colonna più a sinistra, con le righe vuote in mezzo.
	fn foglio(self, nome: String) -> Foglio {
		let Some(r0) = self.riga0 else { return Foglio { nome, ..Default::default() } };
		let c0 = if self.col_min == u32::MAX { 0 } else { self.col_min };
		let larghezza = (self.col_max.saturating_sub(c0) as usize + 1).min(MAX_COLONNE);
		let mut righe: Vec<Vec<String>> = Vec::new();
		for (riga, celle) in self.righe {
			let idx = (riga - r0) as usize;
			if idx >= MAX_RIGHE {
				break;
			}
			while righe.len() < idx {
				righe.push(vec![String::new(); larghezza]);
			}
			let mut r = vec![String::new(); larghezza];
			for (c, t) in celle {
				let i = (c - c0) as usize;
				if i < larghezza {
					r[i] = t;
				}
			}
			righe.push(r);
		}
		Foglio {
			nome,
			righe,
			righe_totali: (self.riga_n - r0) as usize + 1,
			colonne_totali: (self.col_max - c0) as usize + 1,
		}
	}
}

fn rovinato_foglio() -> String {
	parola!("rust_anteprime_foglio_rovinato")
}

fn schede_visibili<RS: std::io::Read + std::io::Seek>(lib: &impl Reader<RS>) -> Vec<String> {
	lib.sheets_metadata()
		.iter()
		.filter(|s| s.visible == calamine::SheetVisible::Visible && s.typ == calamine::SheetType::WorkSheet)
		.map(|s| s.name.clone())
		.collect()
}

type Cursore<'a> = std::io::Cursor<&'a [u8]>;

/// xlsx e xlsm: in streaming, una cella alla volta. Un foglio che dichiara una cella in `XFD1048576` non fa allocare 17 miliardi
/// di celle: si tengono solo le righe mostrate.
fn leggi_xlsx(dati: &[u8]) -> Result<Tabelle, String> {
	let mut lib: calamine::Xlsx<Cursore> =
		calamine::open_workbook_from_rs(std::io::Cursor::new(dati)).map_err(|_| rovinato_foglio())?;
	let nomi = schede_visibili(&lib);
	let (mut fogli, mut formule) = (Vec::new(), 0usize);
	for nome in nomi.iter().take(MAX_SCHEDE) {
		let mut r = Raccolta::nuova();
		{
			let mut celle = lib.worksheet_cells_reader(nome).map_err(|_| rovinato_foglio())?;
			while let Some(c) = celle.next_cell_with_formula().map_err(|_| rovinato_foglio())? {
				let valore = Data::from(c.value);
				r.aggiungi(c.pos.0, c.pos.1, &valore, c.formula.is_some());
			}
		}
		formule += r.formule_senza_risultato;
		fogli.push(r.foglio(nome.clone()));
	}
	Ok(Tabelle { fogli, fogli_totali: nomi.len(), formule_senza_risultato: formule })
}

/// xlsb: anche lui in streaming (le formule qui non si vedono).
fn leggi_xlsb(dati: &[u8]) -> Result<Tabelle, String> {
	let mut lib: calamine::Xlsb<Cursore> =
		calamine::open_workbook_from_rs(std::io::Cursor::new(dati)).map_err(|_| rovinato_foglio())?;
	let nomi = schede_visibili(&lib);
	let mut fogli = Vec::new();
	for nome in nomi.iter().take(MAX_SCHEDE) {
		let mut r = Raccolta::nuova();
		{
			let mut celle = lib.worksheet_cells_reader(nome).map_err(|_| rovinato_foglio())?;
			while let Some(c) = celle.next_cell().map_err(|_| rovinato_foglio())? {
				let (riga, col) = c.get_position();
				r.aggiungi(riga, col, &Data::from(c.get_value().clone()), false);
			}
		}
		fogli.push(r.foglio(nome.clone()));
	}
	Ok(Tabelle { fogli, fogli_totali: nomi.len(), formule_senza_risultato: 0 })
}

/// xls (il formato di Excel prima del 2007): calamine lo legge tutto, ma il formato ha al massimo 65.536 righe per 256
/// colonne (16,7 milioni di celle): è il tetto di ciò che può occupare, anche per un file cattivo. Le righe oltre quelle
/// mostrate non si copiano.
fn leggi_xls(dati: &[u8]) -> Result<Tabelle, String> {
	let mut lib: calamine::Xls<Cursore> =
		calamine::open_workbook_from_rs(std::io::Cursor::new(dati)).map_err(|_| rovinato_foglio())?;
	let nomi = schede_visibili(&lib);
	let (mut fogli, mut formule) = (Vec::new(), 0usize);
	for nome in nomi.iter().take(MAX_SCHEDE) {
		let range = lib.worksheet_range(nome).map_err(|_| rovinato_foglio())?;
		let formula = lib.worksheet_formula(nome).ok();
		let (r0, c0) = range.start().unwrap_or((0, 0));
		let mut r = Raccolta::nuova();
		for (i, riga) in range.rows().enumerate() {
			for (j, v) in riga.iter().enumerate() {
				let (ri, co) = (r0 + i as u32, c0 + j as u32);
				let ha_formula = formula.as_ref().and_then(|f| f.get_value((ri, co))).is_some_and(|t| !t.is_empty());
				r.aggiungi(ri, co, v, ha_formula);
			}
		}
		formule += r.formule_senza_risultato;
		fogli.push(r.foglio(nome.clone()));
	}
	Ok(Tabelle { fogli, fogli_totali: nomi.len(), formule_senza_risultato: formule })
}

// ---------- ods: a pezzi, con quick-xml (celle ripetute a miliardi contano e non si tengono) ----------

fn valore_ods(tipo: &str, attr: &std::collections::HashMap<String, String>, testo: &str) -> String {
	let a = |k: &str| attr.get(k).map(String::as_str).unwrap_or("");
	let t = match tipo {
		"float" | "percentage" | "currency" => a("office:value").parse::<f64>().map(numero).unwrap_or_else(|_| testo.to_string()),
		"boolean" => (if a("office:boolean-value") == "true" { "vero" } else { "falso" }).to_string(),
		"date" => {
			let d = a("office:date-value");
			match d.split_once('T') {
				Some((giorno, ora)) => {
					let ora = ora.split('.').next().unwrap_or(ora);
					let ora = ora.strip_suffix(":00").filter(|o| o.len() > 4).unwrap_or(ora);
					if ora == "00:00" || ora == "00:00:00" { giorno.to_string() } else { format!("{giorno} {ora}") }
				}
				None => d.to_string(),
			}
		}
		"time" => {
			// PT14H30M05S
			let v = a("office:time-value").trim_start_matches("PT");
			let (mut h, mut m, mut s, mut n) = (0u32, 0u32, 0u32, String::new());
			for c in v.chars() {
				match c {
					'H' => { h = n.parse().unwrap_or(0); n.clear(); }
					'M' => { m = n.parse().unwrap_or(0); n.clear(); }
					'S' => { s = n.split('.').next().unwrap_or("0").parse().unwrap_or(0); n.clear(); }
					c => n.push(c),
				}
			}
			format!("{h:02}:{m:02}:{s:02}")
		}
		_ => {
			let s = a("office:string-value");
			if s.is_empty() { testo.to_string() } else { s.to_string() }
		}
	};
	taglia_cella(t)
}

fn leggi_ods(dati: &[u8]) -> Result<Tabelle, String> {
	use quick_xml::events::Event;
	use std::collections::HashMap;
	let mut zip = zip::ZipArchive::new(std::io::Cursor::new(dati)).map_err(|_| rovinato_foglio())?;
	let voce = zip.by_name("content.xml").map_err(|_| rovinato_foglio())?;
	// la lettura si ferma al tetto anche se la voce mente sulla sua misura
	let flusso = std::io::BufReader::new(voce.take(LIMITI_FOGLIO.parte_xml + 1));
	let mut xml = quick_xml::Reader::from_reader(flusso);
	let mut buf = Vec::new();

	let (mut fogli, mut totali, mut formule) = (Vec::<Foglio>::new(), 0usize, 0usize);
	let (mut raccolta, mut nome_scheda): (Option<Raccolta>, String) = (None, String::new());
	let (mut profondita, mut riga, mut colonna) = (0usize, 0u64, 0u64);
	let (mut rep_riga, mut celle_riga): (u64, Vec<(u64, u64, String, bool)>) = (1, Vec::new());
	let mut cella: Option<(HashMap<String, String>, u64, String)> = None; // attributi, ripetizioni, testo
	let mut in_testo = false;
	let mut dati_letti = 0u64;

	let attributi = |e: &quick_xml::events::BytesStart| -> HashMap<String, String> {
		e.attributes()
			.flatten()
			.filter_map(|a| {
				let k = String::from_utf8_lossy(a.key.as_ref()).into_owned();
				let v = a.normalized_value(quick_xml::XmlVersion::Explicit1_0).ok()?.into_owned();
				Some((k, v))
			})
			.collect()
	};
	let ripetizioni = |a: &HashMap<String, String>, k: &str| a.get(k).and_then(|v| v.parse::<u64>().ok()).unwrap_or(1).max(1);

	loop {
		buf.clear();
		let ev = xml.read_event_into(&mut buf).map_err(|_| rovinato_foglio())?;
		dati_letti = xml.buffer_position().max(dati_letti);
		if dati_letti > LIMITI_FOGLIO.parte_xml {
			return Err(troppo_grande_aperto(&LIMITI_FOGLIO));
		}
		match ev {
			Event::Start(ref e) | Event::Empty(ref e) => {
				let vuoto = matches!(ev, Event::Empty(_));
				let nome = e.name();
				match nome.as_ref() {
					b"table:table" => {
						profondita += 1;
						if profondita == 1 {
							nome_scheda = attributi(e).get("table:name").cloned().unwrap_or_default();
							raccolta = Some(Raccolta::nuova());
							(riga, colonna) = (0, 0);
						}
						if vuoto { profondita -= 1; }
					}
					b"table:table-row" if profondita == 1 => {
						rep_riga = ripetizioni(&attributi(e), "table:number-rows-repeated");
						celle_riga.clear();
						colonna = 0;
						if vuoto { riga = riga.saturating_add(rep_riga); }
					}
					b"table:table-cell" | b"table:covered-table-cell" if profondita == 1 => {
						let a = attributi(e);
						let rip = ripetizioni(&a, "table:number-columns-repeated");
						if vuoto {
							// una cella senza contenuto: conta solo per lo spazio
							let tipo = a.get("office:value-type").cloned().unwrap_or_default();
							let ha_formula = a.contains_key("table:formula");
							let v = valore_ods(&tipo, &a, "");
							if !v.is_empty() || ha_formula { celle_riga.push((colonna, rip, v, ha_formula)); }
							colonna = colonna.saturating_add(rip);
						} else {
							cella = Some((a, rip, String::new()));
						}
					}
					b"text:p" if cella.is_some() => {
						in_testo = true;
						if let Some((_, _, t)) = cella.as_mut()
							&& !t.is_empty()
						{
							t.push('\n');
						}
					}
					b"text:s" if in_testo => {
						let n = ripetizioni(&attributi(e), "text:c").min(50) as usize;
						if let Some((_, _, t)) = cella.as_mut() { t.push_str(&" ".repeat(n)); }
					}
					_ => {}
				}
			}
			Event::Text(t) if in_testo => {
				if let Some((_, _, testo)) = cella.as_mut()
					&& testo.chars().count() < MAX_CELLA * 2
				{
					testo.push_str(&t.decode().map_err(|_| rovinato_foglio())?);
				}
			}
			// `&amp;`, `&lt;`, `&#233;`…: le entità arrivano come eventi a parte
			Event::GeneralRef(r) if in_testo => {
				if let Some((_, _, testo)) = cella.as_mut() {
					if let Ok(Some(c)) = r.resolve_char_ref() {
						testo.push(c);
					} else {
						match r.decode().as_deref() {
							Ok("amp") => testo.push('&'),
							Ok("lt") => testo.push('<'),
							Ok("gt") => testo.push('>'),
							Ok("quot") => testo.push('"'),
							Ok("apos") => testo.push('\''),
							_ => {}
						}
					}
				}
			}
			Event::End(e) => match e.name().as_ref() {
				b"text:p" => in_testo = false,
				b"table:table-cell" | b"table:covered-table-cell" if profondita == 1 => {
					if let Some((a, rip, testo)) = cella.take() {
						let tipo = a.get("office:value-type").cloned().unwrap_or_default();
						let ha_formula = a.contains_key("table:formula");
						let v = valore_ods(&tipo, &a, &testo);
						if !v.is_empty() || ha_formula { celle_riga.push((colonna, rip, v, ha_formula)); }
						colonna = colonna.saturating_add(rip);
					}
				}
				b"table:table-row" if profondita == 1 => {
					if let Some(r) = raccolta.as_mut()
						&& celle_riga.iter().any(|c| !c.2.is_empty() || c.3)
					{
						// una riga con qualcosa ripetuta N volte: se ne tengono al più MAX_RIGHE copie
						for k in 0..rep_riga.min(MAX_RIGHE as u64) {
							for (c, rip, v, f) in &celle_riga {
								for j in 0..(*rip).min(MAX_COLONNE as u64) {
									r.aggiungi_testo((riga + k) as u32, (c + j) as u32, v.clone(), *f);
								}
								r.estendi_colonna(c.saturating_add(*rip).saturating_sub(1).min(u32::MAX as u64) as u32);
							}
						}
						r.estendi_riga(riga.saturating_add(rep_riga).saturating_sub(1).min(u32::MAX as u64) as u32);
					}
					riga = riga.saturating_add(rep_riga);
				}
				b"table:table" => {
					if profondita == 1 {
						totali += 1;
						if let Some(r) = raccolta.take() {
							formule += r.formule_senza_risultato;
							if fogli.len() < MAX_SCHEDE { fogli.push(r.foglio(std::mem::take(&mut nome_scheda))); }
						}
					}
					profondita = profondita.saturating_sub(1);
				}
				_ => {}
			},
			Event::Eof => break,
			_ => {}
		}
	}
	if totali == 0 {
		return Err(parola!("rust_anteprime_foglio_senza_contenuto"));
	}
	Ok(Tabelle { fogli, fogli_totali: totali, formule_senza_risultato: formule })
}

fn leggi_foglio(base: &str, rel: &str) -> Result<Tabelle, String> {
	let (ext, dati) = leggi(base, rel, &["csv", "tsv", "xlsx", "xlsm", "xlsb", "xls", "ods"], MAX_FOGLIO_BYTE.max(MAX_CSV_BYTE))?;
	if ext == "csv" || ext == "tsv" {
		return if dati.len() as u64 > MAX_CSV_BYTE { Err(troppo_grande(dati.len() as u64, MAX_CSV_BYTE)) } else { leggi_csv(&dati) };
	}
	if dati.len() as u64 > MAX_FOGLIO_BYTE {
		return Err(troppo_grande(dati.len() as u64, MAX_FOGLIO_BYTE));
	}
	if dati.starts_with(b"PK\x03\x04") {
		let nomi = controlla_zip(&dati, &LIMITI_FOGLIO)?;
		let c = |n: &str| nomi.iter().any(|x| x == n);
		let giusto = match ext.as_str() {
			"xlsx" | "xlsm" => c("xl/workbook.xml"),
			"xlsb" => c("xl/workbook.bin"),
			"ods" => c("content.xml"),
			_ => false,
		};
		if !giusto {
			return Err(parola!("rust_anteprime_foglio_senza_contenuto"));
		}
	} else if dati.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
		// un xls vero, o un foglio cifrato con una password (anche un xlsx protetto è di questo tipo): calamine dice quale
		if ext != "xls" {
			return Err(parola!("rust_anteprime_con_password"));
		}
	} else {
		return Err(rovinato_foglio());
	}
	match ext.as_str() {
		"xlsx" | "xlsm" => leggi_xlsx(&dati),
		"xlsb" => leggi_xlsb(&dati),
		"ods" => leggi_ods(&dati),
		_ => leggi_xls(&dati),
	}
}

/// Un CSV (o un foglio) come tabella, per la schermata.
#[tauri::command]
pub async fn anteprima_foglio(webview: tauri::Webview, base: String, rel: String) -> Result<Tabelle, String> {
	crate::webview_guard::ensure_main(&webview)?;
	tauri::async_runtime::spawn_blocking(move || leggi_foglio(&base, &rel))
		.await
		.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
	use super::*;

	fn cartella() -> PathBuf {
		use std::sync::atomic::{AtomicU32, Ordering};
		static SEQ: AtomicU32 = AtomicU32::new(0);
		let dir = std::env::temp_dir().join(format!(
			"reasonance-anteprime-test-{}-{}",
			std::process::id(),
			SEQ.fetch_add(1, Ordering::Relaxed)
		));
		let _ = std::fs::remove_dir_all(&dir);
		std::fs::create_dir_all(&dir).unwrap();
		dir
	}
	fn scrivi(dir: &std::path::Path, nome: &str, byte: &[u8]) {
		std::fs::write(dir.join(nome), byte).unwrap();
	}
	fn base(dir: &std::path::Path) -> String {
		dir.to_string_lossy().into_owned()
	}
	fn grande(dir: &std::path::Path, nome: &str, intestazione: &[u8], misura: u64) {
		scrivi(dir, nome, intestazione);
		let f = std::fs::OpenOptions::new().write(true).open(dir.join(nome)).unwrap();
		f.set_len(misura).unwrap();
	}
	fn celle(t: &Tabelle) -> Vec<Vec<&str>> {
		t.fogli[0].righe.iter().map(|r| r.iter().map(String::as_str).collect()).collect()
	}

	// ---------- PDF ----------

	#[test]
	fn il_pdf_si_legge_se_lo_e() {
		let dir = cartella();
		scrivi(&dir, "ok.pdf", b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n");
		scrivi(&dir, "sporco.pdf", b"\xef\xbb\xbf  \n%PDF-1.4\n");
		scrivi(&dir, "finto.pdf", b"questo non e' un pdf");
		assert!(leggi_pdf(&base(&dir), "ok.pdf").unwrap().starts_with(b"%PDF-1.7"));
		assert!(leggi_pdf(&base(&dir), "sporco.pdf").is_ok(), "qualche byte davanti è ammesso");
		assert!(leggi_pdf(&base(&dir), "finto.pdf").unwrap_err().contains("non sembra un PDF"));
	}

	#[test]
	fn un_pdf_enorme_non_si_porta_alla_schermata() {
		let dir = cartella();
		grande(&dir, "enorme.pdf", b"%PDF-1.7\n", MAX_PDF_BYTE + 1);
		let e = leggi_pdf(&base(&dir), "enorme.pdf").unwrap_err();
		assert!(e.contains("troppo grande") && e.contains("40 MB"), "{e}");
		grande(&dir, "al-limite.pdf", b"%PDF-1.7\n", MAX_PDF_BYTE);
		assert_eq!(leggi_pdf(&base(&dir), "al-limite.pdf").unwrap().len() as u64, MAX_PDF_BYTE);
	}

	#[test]
	fn l_anteprima_non_apre_programmi_ne_altro_ne_fuori_dalla_cartella() {
		let dir = cartella();
		let mut elf = b"\x7fELF\x02\x01\x01".to_vec();
		elf.resize(64, 0);
		scrivi(&dir, "innocuo.pdf", &elf);
		scrivi(&dir, "nota.txt", b"%PDF-1.7 ma e' testo");
		scrivi(&dir, "dati.bin", b"%PDF-1.7");
		let b = base(&dir);
		assert!(leggi_pdf(&b, "innocuo.pdf").unwrap_err().contains("programma"), "un eseguibile rinominato .pdf resta un programma");
		assert!(leggi_pdf(&b, "nota.txt").is_err(), "il testo si legge nel Codice, non qui");
		assert!(leggi_pdf(&b, "dati.bin").is_err(), "l'estensione conta: solo i tipi che hanno l'anteprima");
		assert!(leggi_pdf(&b, "manca.pdf").is_err());
		assert!(leggi_pdf(&b, "../fuori.pdf").is_err());
		assert!(leggi_pdf(&b, "").unwrap_err().contains("cartella"), "una cartella non è un PDF");
		#[cfg(unix)]
		{
			let fuori = std::env::temp_dir().join(format!("reasonance-anteprime-fuori-{}.pdf", std::process::id()));
			std::fs::write(&fuori, b"%PDF-1.7 segreto").unwrap();
			let _ = std::fs::remove_file(dir.join("scorciatoia.pdf"));
			std::os::unix::fs::symlink(&fuori, dir.join("scorciatoia.pdf")).unwrap();
			assert!(leggi_pdf(&b, "scorciatoia.pdf").unwrap_err().contains("fuori dalla cartella"), "un collegamento che esce resta fuori");
		}
	}

	// ---------- CSV ----------

	#[test]
	fn il_csv_con_le_virgolette_e_gli_a_capo_dentro() {
		let t = leggi_csv(b"nome,nota\n\"Rossi, Mario\",\"dice \"\"ciao\"\"\nand\xc3\xa8 via\"\nBianchi,\n").unwrap();
		assert_eq!(
			celle(&t),
			vec![vec!["nome", "nota"], vec!["Rossi, Mario", "dice \"ciao\"\nandè via"], vec!["Bianchi", ""]]
		);
		assert_eq!((t.fogli[0].righe_totali, t.fogli[0].colonne_totali, t.fogli_totali), (3, 2, 1));
	}

	#[test]
	fn il_separatore_si_indovina() {
		let punto_e_virgola = leggi_csv(b"mese;casa;auto\ngennaio;720;251\nfebbraio;720;233\n").unwrap();
		assert_eq!(celle(&punto_e_virgola)[1], vec!["gennaio", "720", "251"]);
		let tab = leggi_csv(b"a\tb\tc\n1\t2\t3\n").unwrap();
		assert_eq!(celle(&tab)[0], vec!["a", "b", "c"]);
		let barra = leggi_csv(b"a|b\n1|2\n").unwrap();
		assert_eq!(celle(&barra)[1], vec!["1", "2"]);
		// le virgole nei decimali all'italiana non fanno cambiare separatore: conta quello che divide ogni riga uguale
		let it = leggi_csv(b"voce;importo\npane;1,50\nlatte;2,10\n").unwrap();
		assert_eq!(celle(&it)[1], vec!["pane", "1,50"]);
		// una colonna sola
		let una = leggi_csv(b"uno\ndue\n").unwrap();
		assert_eq!(celle(&una), vec![vec!["uno"], vec!["due"]]);
	}

	#[test]
	fn il_testo_non_utf8_si_legge_lo_stesso() {
		// Windows-1252: «è» è 0xE8
		let t = leggi_csv(b"citt\xe0;perch\xe9\nTorino;s\xec\n").unwrap();
		assert_eq!(celle(&t), vec![vec!["città", "perché"], vec!["Torino", "sì"]]);
		// UTF-8 con il segno davanti: il segno non finisce nella prima cella
		let bom = leggi_csv(b"\xef\xbb\xbfa,b\n1,2\n").unwrap();
		assert_eq!(celle(&bom)[0], vec!["a", "b"]);
		// UTF-16 con il segno (Excel «Testo Unicode»)
		let mut u16: Vec<u8> = vec![0xff, 0xfe];
		for c in "a\tb\n1\t2\n".encode_utf16() {
			u16.extend(c.to_le_bytes());
		}
		assert_eq!(celle(&leggi_csv(&u16).unwrap())[1], vec!["1", "2"]);
	}

	#[test]
	fn un_file_binario_non_e_un_csv() {
		assert!(leggi_csv(b"PK\x03\x04\x00\x00\x01").unwrap_err().contains("testo"));
	}

	#[test]
	fn righe_colonne_e_celle_oltre_i_limiti_si_tagliano_ma_si_contano() {
		let mut s = String::from("a");
		for i in 1..(MAX_COLONNE + 10) {
			s.push_str(&format!(",c{i}"));
		}
		s.push('\n');
		for r in 0..(MAX_RIGHE + 123) {
			s.push_str(&format!("{r},x\n"));
		}
		let t = leggi_csv(s.as_bytes()).unwrap();
		let f = &t.fogli[0];
		assert_eq!(f.righe.len(), MAX_RIGHE, "si mostrano al massimo {MAX_RIGHE} righe");
		assert_eq!(f.righe_totali, MAX_RIGHE + 124, "ma si contano tutte (intestazione compresa)");
		assert_eq!(f.righe[0].len(), MAX_COLONNE);
		assert_eq!(f.colonne_totali, MAX_COLONNE + 10);
		let lunga = format!("a,\"{}\"\n", "z".repeat(MAX_CELLA * 5));
		let t = leggi_csv(lunga.as_bytes()).unwrap();
		assert_eq!(t.fogli[0].righe[0][1].chars().count(), MAX_CELLA, "una cella lunghissima si taglia");
	}

	#[test]
	fn le_righe_vuote_non_contano_e_le_virgolette_mai_chiuse_non_bloccano() {
		let t = leggi_csv(b"a,b\n\n\n1,2\r\n\r\n").unwrap();
		assert_eq!((celle(&t), t.fogli[0].righe_totali), (vec![vec!["a", "b"], vec!["1", "2"]], 2));
		// virgolette aperte e mai chiuse: il resto del file è un campo solo, tagliato; niente giri infiniti
		let aperta = format!("a,b\n1,\"{}", "x\n".repeat(100_000));
		let t = leggi_csv(aperta.as_bytes()).unwrap();
		assert_eq!(t.fogli[0].righe_totali, 2);
		assert!(t.fogli[0].righe[1][1].chars().count() <= MAX_CELLA);
		// il file vuoto è una tabella vuota
		let vuoto = leggi_csv(b"").unwrap();
		assert_eq!((vuoto.fogli[0].righe_totali, vuoto.fogli[0].righe.len()), (0, 0));
	}

	#[test]
	fn il_csv_del_progetto_si_legge_dal_nome_e_ha_il_suo_limite() {
		let dir = cartella();
		scrivi(&dir, "spese.csv", b"mese;casa\ngennaio;720\n");
		scrivi(&dir, "spese.tsv", b"mese\tcasa\ngennaio\t720\n");
		let t = leggi_foglio(&base(&dir), "spese.csv").unwrap();
		assert_eq!(celle(&t)[1], vec!["gennaio", "720"]);
		assert_eq!(celle(&leggi_foglio(&base(&dir), "spese.tsv").unwrap())[1], vec!["gennaio", "720"]);
		grande(&dir, "enorme.csv", b"a,b\n", MAX_CSV_BYTE + 1);
		assert!(leggi_foglio(&base(&dir), "enorme.csv").unwrap_err().contains("troppo grande"));
		assert!(leggi_foglio(&base(&dir), "spese.pdf").is_err());
	}

	// ---------- Zip e Word ----------

	/// Uno zip vero con le voci date (compresse con deflate), per le prove.
	fn zip_di(voci: &[(&str, Vec<u8>)]) -> Vec<u8> {
		use std::io::Write;
		let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
		let opz = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
		for (nome, byte) in voci {
			w.start_file(*nome, opz).unwrap();
			w.write_all(byte).unwrap();
		}
		w.finish().unwrap().into_inner()
	}
	fn docx_minimo() -> Vec<u8> {
		zip_di(&[
			("[Content_Types].xml", b"<Types/>".to_vec()),
			("_rels/.rels", b"<Relationships/>".to_vec()),
			("word/document.xml", b"<w:document/>".to_vec()),
		])
	}
	const PICCOLI: LimitiZip = LimitiZip { voci: 50, totale: MIB, parte_xml: MIB / 2 };

	#[test]
	fn un_docx_si_legge_solo_se_e_un_docx() {
		let dir = cartella();
		scrivi(&dir, "ok.docx", &docx_minimo());
		scrivi(&dir, "senza-testo.docx", &zip_di(&[("[Content_Types].xml", b"<Types/>".to_vec()), ("altro.txt", b"x".to_vec())]));
		scrivi(&dir, "finto.docx", b"non e' uno zip");
		let mut ole = vec![0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
		ole.resize(600, 0);
		scrivi(&dir, "con-password.docx", &ole);
		let b = base(&dir);
		assert_eq!(leggi_word(&b, "ok.docx").unwrap(), docx_minimo());
		assert!(leggi_word(&b, "senza-testo.docx").unwrap_err().contains("non è un documento Word"));
		assert!(leggi_word(&b, "finto.docx").unwrap_err().contains("rovinato"));
		assert!(leggi_word(&b, "con-password.docx").unwrap_err().contains("password"));
		assert!(leggi_word(&b, "ok.pdf").is_err());
		assert!(leggi_word(&b, "../ok.docx").is_err());
		grande(&dir, "enorme.docx", b"PK\x03\x04", MAX_WORD_BYTE + 1);
		assert!(leggi_word(&b, "enorme.docx").unwrap_err().contains("troppo grande"));
	}

	#[test]
	fn una_zip_bomb_non_si_apre_mai() {
		// 5 MB di zeri in una voce: pochi kilobyte nello zip, oltre il limite aperti
		let bomba = zip_di(&[("word/document.xml", vec![0u8; 5 * MIB as usize])]);
		assert!(bomba.len() < 20_000, "lo zip è piccolo ({} byte): è la sua natura", bomba.len());
		assert!(controlla_zip(&bomba, &PICCOLI).unwrap_err().contains("troppo grande"));
		// non un'unica voce grossa: tante voci medie che insieme superano il totale
		let medie: Vec<(String, Vec<u8>)> = (0..8).map(|i| (format!("word/media/{i}.bin"), vec![0u8; 300 * 1024])).collect();
		let voci: Vec<(&str, Vec<u8>)> = medie.iter().map(|(n, b)| (n.as_str(), b.clone())).collect();
		let e = controlla_zip(&zip_di(&voci), &PICCOLI).unwrap_err();
		assert!(e.contains("troppo grande"), "{e}");
		// e una voce XML sopra il suo tetto, anche se il totale ci starebbe
		let xml = zip_di(&[("word/document.xml", vec![b'a'; (MIB / 2 + 10) as usize])]);
		assert!(controlla_zip(&xml, &PICCOLI).unwrap_err().contains("troppo grande"));
		let non_xml = zip_di(&[("word/media/a.bin", vec![b'a'; (MIB / 2 + 10) as usize])]);
		assert!(controlla_zip(&non_xml, &PICCOLI).is_ok(), "una voce non XML ha il tetto del totale");
	}

	#[test]
	fn la_misura_dichiarata_nello_zip_puo_mentire_e_non_inganna() {
		// stesso zip: nell'intestazione locale e nell'elenco finale la misura aperta è scritta 10 byte, ma dentro ce ne sono 5 MB
		let mut z = zip_di(&[("word/document.xml", vec![0u8; 5 * MIB as usize])]);
		let scrivi_misura = |z: &mut Vec<u8>, firma: &[u8], spostamento: usize| {
			let mut da = 0;
			while let Some(p) = z[da..].windows(4).position(|w| w == firma) {
				let i = da + p + spostamento;
				z[i..i + 4].copy_from_slice(&10u32.to_le_bytes());
				da += p + 4;
			}
		};
		scrivi_misura(&mut z, b"PK\x03\x04", 22);
		scrivi_misura(&mut z, b"PK\x01\x02", 24);
		// o la lettura si ferma (misura o somma di controllo che non tornano: «rovinato»), o conta i byte veri: mai Ok
		assert!(controlla_zip(&z, &PICCOLI).is_err(), "una misura dichiarata falsa non fa passare la bomba");
	}

	#[test]
	fn troppe_voci_e_voci_cifrate_e_file_che_non_sono_zip() {
		let molte: Vec<(String, Vec<u8>)> = (0..51).map(|i| (format!("w/{i}.txt"), vec![b'x'])).collect();
		let voci: Vec<(&str, Vec<u8>)> = molte.iter().map(|(n, b)| (n.as_str(), b.clone())).collect();
		assert!(controlla_zip(&zip_di(&voci), &PICCOLI).unwrap_err().contains("troppe parti"));
		assert!(controlla_zip(&zip_di(&voci[..50]), &PICCOLI).is_ok(), "al limite passa");
		// una voce cifrata: il bit 0 dei flag, nell'elenco finale
		let mut cifrato = zip_di(&[("word/document.xml", b"<w:document/>".to_vec())]);
		let p = cifrato.windows(4).position(|w| w == b"PK\x01\x02").unwrap();
		cifrato[p + 8] |= 1;
		assert!(controlla_zip(&cifrato, &PICCOLI).unwrap_err().contains("password"));
		for rovinato in [&b"non e' uno zip"[..], &b"PK\x03\x04 e poi niente"[..], &b""[..]] {
			assert!(controlla_zip(rovinato, &PICCOLI).unwrap_err().contains("rovinato"), "{rovinato:?}");
		}
		// uno zip troncato a metà
		let intero = docx_minimo();
		assert!(controlla_zip(&intero[..intero.len() / 2], &PICCOLI).is_err());
	}

	#[test]
	fn un_docx_bomba_vero_non_arriva_alla_schermata() {
		// il limite vero (100 MB aperti): 101 MB di zeri in una voce non XML, in un docx per il resto buono
		let bomba = zip_di(&[
			("[Content_Types].xml", b"<Types/>".to_vec()),
			("word/document.xml", b"<w:document/>".to_vec()),
			("word/media/enorme.bin", vec![0u8; 101 * MIB as usize]),
		]);
		assert!(bomba.len() < 200_000, "{} byte", bomba.len());
		let dir = cartella();
		scrivi(&dir, "bomba.docx", &bomba);
		let e = leggi_word(&base(&dir), "bomba.docx").unwrap_err();
		assert!(e.contains("troppo grande") && e.contains("100 MB"), "{e}");
	}

	// ---------- Fogli (xlsx, ods) ----------

	const NS_XLSX: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

	/// Una cella di testo in riga, senza tabella delle stringhe.
	fn c_testo(r: &str, t: &str) -> String {
		format!("<c r=\"{r}\" t=\"inlineStr\"><is><t>{t}</t></is></c>")
	}
	/// Uno xlsx vero: le schede date (nome, nascosta?, XML delle righe), con lo stile 1 = data (formato 14) e 2 = ora (formato 21).
	fn xlsx_di(schede: &[(&str, bool, String)]) -> Vec<u8> {
		let fogli: String = schede
			.iter()
			.enumerate()
			.map(|(i, (n, nascosta, _))| {
				format!("<sheet name=\"{n}\" sheetId=\"{}\" r:id=\"rId{}\"{}/>", i + 1, i + 1, if *nascosta { " state=\"hidden\"" } else { "" })
			})
			.collect();
		let rels: String = (0..schede.len())
			.map(|i| format!("<Relationship Id=\"rId{}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet{}.xml\"/>", i + 1, i + 1))
			.collect();
		let mut voci: Vec<(String, Vec<u8>)> = vec![
			("[Content_Types].xml".into(), b"<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"/>".to_vec()),
			("_rels/.rels".into(), b"<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>".to_vec()),
			("xl/workbook.xml".into(), format!("<workbook xmlns=\"{NS_XLSX}\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets>{fogli}</sheets></workbook>").into_bytes()),
			("xl/_rels/workbook.xml.rels".into(), format!("<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{rels}</Relationships>").into_bytes()),
			("xl/styles.xml".into(), format!("<styleSheet xmlns=\"{NS_XLSX}\"><cellXfs count=\"3\"><xf numFmtId=\"0\"/><xf numFmtId=\"14\" applyNumberFormat=\"1\"/><xf numFmtId=\"21\" applyNumberFormat=\"1\"/></cellXfs></styleSheet>").into_bytes()),
		];
		for (i, (_, _, righe)) in schede.iter().enumerate() {
			voci.push((format!("xl/worksheets/sheet{}.xml", i + 1), format!("<worksheet xmlns=\"{NS_XLSX}\"><sheetData>{righe}</sheetData></worksheet>").into_bytes()));
		}
		let v: Vec<(&str, Vec<u8>)> = voci.iter().map(|(n, b)| (n.as_str(), b.clone())).collect();
		zip_di(&v)
	}

	#[test]
	fn un_xlsx_vero_valori_date_formule_e_schede_nascoste() {
		let spese = format!(
			"<row r=\"1\">{}{}{}</row>\
			 <row r=\"2\">{}<c r=\"B2\"><v>720</v></c><c r=\"C2\"><v>402.5</v></c><c r=\"D2\" t=\"b\"><v>1</v></c><c r=\"E2\" s=\"1\"><v>46100</v></c><c r=\"F2\" s=\"2\"><v>0.75</v></c></row>\
			 <row r=\"3\">{}<c r=\"B3\"><f>B2+1</f><v>721</v></c><c r=\"C3\"><f>SUM(B2:B3)</f></c><c r=\"D3\" t=\"e\"><v>#DIV/0!</v></c></row>\
			 <row r=\"5\">{}</row>",
			c_testo("A1", "mese"), c_testo("B1", "casa"), c_testo("C1", "spesa"),
			c_testo("A2", "gennaio"), c_testo("A3", "febbraio"), c_testo("A5", "totale")
		);
		let z = xlsx_di(&[("Spese", false, spese), ("Segreta", true, "<row r=\"1\"><c r=\"A1\"><v>1</v></c></row>".into()), ("Vuota", false, String::new())]);
		let dir = cartella();
		scrivi(&dir, "spese.xlsx", &z);
		let t = leggi_foglio(&base(&dir), "spese.xlsx").unwrap();
		assert_eq!(t.fogli_totali, 2, "la scheda nascosta non si conta né si mostra");
		assert_eq!(t.fogli.iter().map(|f| f.nome.as_str()).collect::<Vec<_>>(), ["Spese", "Vuota"]);
		let f = &t.fogli[0];
		assert_eq!(f.righe[0], ["mese", "casa", "spesa", "", "", ""]);
		assert_eq!(f.righe[1][..4], ["gennaio", "720", "402.5", "vero"]);
		assert_eq!(f.righe[1][4], "2026-03-19", "46100 è una data (formato 14)");
		assert_eq!(f.righe[1][5], "18:00:00", "0,75 giorni con il formato ora");
		assert_eq!(f.righe[2][..3], ["febbraio", "721", ""], "la formula ha il suo risultato salvato; senza, la cella resta vuota");
		assert_eq!(f.righe[2][3], "#DIV/0!");
		assert_eq!(f.righe[3], ["", "", "", "", "", ""], "la riga vuota in mezzo c'è");
		assert_eq!(f.righe[4][0], "totale");
		assert_eq!((f.righe_totali, f.colonne_totali), (5, 6));
		assert_eq!(t.formule_senza_risultato, 1, "C3 ha una formula e nessun risultato");
		assert_eq!(t.fogli[1].righe.len(), 0, "una scheda vuota è vuota, senza rompere");
	}

	#[test]
	fn un_foglio_che_dichiara_una_cella_lontanissima_non_alloca_il_mondo() {
		// A1 e XFD1048576: l'intervallo usato è 16.384 × 1.048.576 celle (17 miliardi). In streaming se ne tiene una riga.
		let sparso = format!("<row r=\"1\">{}</row><row r=\"1048576\">{}</row>", c_testo("A1", "in alto"), c_testo("XFD1048576", "in fondo"));
		let dir = cartella();
		scrivi(&dir, "sparso.xlsx", &xlsx_di(&[("S", false, sparso)]));
		let t0 = std::time::Instant::now();
		let t = leggi_foglio(&base(&dir), "sparso.xlsx").unwrap();
		assert!(t0.elapsed().as_secs() < 5, "ci ha messo {:?}", t0.elapsed());
		let f = &t.fogli[0];
		assert_eq!((f.righe_totali, f.colonne_totali), (1_048_576, 16_384));
		assert_eq!(f.righe.len(), 1, "si tiene solo la riga mostrabile");
		assert_eq!(f.righe[0].len(), MAX_COLONNE);
		assert_eq!(f.righe[0][0], "in alto");
	}

	#[test]
	fn righe_e_colonne_oltre_i_limiti_si_tagliano_e_si_contano_anche_nei_fogli() {
		let mut righe = String::new();
		for r in 1..=(MAX_RIGHE + 77) {
			righe.push_str(&format!("<row r=\"{r}\">"));
			for c in 0..(MAX_COLONNE + 20) {
				let col = if c < 26 { ((b'A' + c as u8) as char).to_string() } else { format!("{}{}", (b'A' + (c / 26 - 1) as u8) as char, (b'A' + (c % 26) as u8) as char) };
				righe.push_str(&format!("<c r=\"{col}{r}\"><v>{}</v></c>", r * 1000 + c));
			}
			righe.push_str("</row>");
		}
		let dir = cartella();
		scrivi(&dir, "grande.xlsx", &xlsx_di(&[("G", false, righe)]));
		let t = leggi_foglio(&base(&dir), "grande.xlsx").unwrap();
		let f = &t.fogli[0];
		assert_eq!(f.righe.len(), MAX_RIGHE);
		assert_eq!(f.righe_totali, MAX_RIGHE + 77);
		assert_eq!(f.righe[0].len(), MAX_COLONNE);
		assert_eq!(f.colonne_totali, MAX_COLONNE + 20);
		assert_eq!(f.righe[499][0], "500000");
	}

	#[test]
	fn molte_schede_e_celle_lunghe() {
		let schede: Vec<(String, bool, String)> = (0..(MAX_SCHEDE + 5)).map(|i| (format!("S{i}"), false, c_testo("A1", "x").replace("<c ", "<row r=\"1\"><c ") + "</row>")).collect();
		let v: Vec<(&str, bool, String)> = schede.iter().map(|(n, h, x)| (n.as_str(), *h, x.clone())).collect();
		let dir = cartella();
		scrivi(&dir, "molte.xlsx", &xlsx_di(&v));
		let t = leggi_foglio(&base(&dir), "molte.xlsx").unwrap();
		assert_eq!((t.fogli.len(), t.fogli_totali), (MAX_SCHEDE, MAX_SCHEDE + 5));
		let lunga = format!("<row r=\"1\">{}</row>", c_testo("A1", &"z".repeat(MAX_CELLA * 4)));
		scrivi(&dir, "lunga.xlsx", &xlsx_di(&[("L", false, lunga)]));
		assert_eq!(leggi_foglio(&base(&dir), "lunga.xlsx").unwrap().fogli[0].righe[0][0].chars().count(), MAX_CELLA);
	}

	#[test]
	fn un_foglio_che_non_e_un_foglio_o_e_cattivo_si_rifiuta() {
		let dir = cartella();
		let b = base(&dir);
		scrivi(&dir, "docx-travestito.xlsx", &docx_minimo());
		scrivi(&dir, "finto.xlsx", b"non e' uno zip");
		let mut ole = vec![0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
		ole.resize(600, 0);
		scrivi(&dir, "cifrato.xlsx", &ole);
		scrivi(&dir, "rovinato.xls", &ole);
		scrivi(&dir, "bomba.xlsx", &zip_di(&[("xl/workbook.xml", vec![0u8; 101 * MIB as usize]), ("[Content_Types].xml", b"<Types/>".to_vec())]));
		assert!(leggi_foglio(&b, "docx-travestito.xlsx").unwrap_err().contains("non è un foglio"));
		assert!(leggi_foglio(&b, "finto.xlsx").unwrap_err().contains("rovinato"));
		assert!(leggi_foglio(&b, "cifrato.xlsx").unwrap_err().contains("password"));
		assert!(leggi_foglio(&b, "rovinato.xls").unwrap_err().contains("rovinato"));
		let e = leggi_foglio(&b, "bomba.xlsx").unwrap_err();
		assert!(e.contains("troppo grande"), "{e}");
		grande(&dir, "enorme.xlsx", b"PK\x03\x04", MAX_FOGLIO_BYTE + 1);
		assert!(leggi_foglio(&b, "enorme.xlsx").unwrap_err().contains("troppo grande"));
		assert!(leggi_foglio(&b, "manca.xlsx").is_err());
		assert!(leggi_foglio(&b, "../fuori.xlsx").is_err());
	}

	/// Un ods vero: uno zip con `content.xml` (e `mimetype`).
	fn ods_di(tabella: &str) -> Vec<u8> {
		zip_di(&[
			("mimetype", b"application/vnd.oasis.opendocument.spreadsheet".to_vec()),
			(
				"content.xml",
				format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?><office:document-content xmlns:office=\"urn:oasis:names:tc:opendocument:xmlns:office:1.0\" xmlns:table=\"urn:oasis:names:tc:opendocument:xmlns:table:1.0\" xmlns:text=\"urn:oasis:names:tc:opendocument:xmlns:text:1.0\" office:version=\"1.3\"><office:body><office:spreadsheet>{tabella}</office:spreadsheet></office:body></office:document-content>").into_bytes(),
			),
		])
	}

	#[test]
	fn un_ods_vero() {
		let t = "<table:table table:name=\"Mesi\">\
			<table:table-row><table:table-cell office:value-type=\"string\"><text:p>mese</text:p></table:table-cell><table:table-cell office:value-type=\"string\"><text:p>casa</text:p></table:table-cell></table:table-row>\
			<table:table-row><table:table-cell office:value-type=\"string\"><text:p>gennaio</text:p></table:table-cell><table:table-cell office:value-type=\"float\" office:value=\"720\"><text:p>720</text:p></table:table-cell></table:table-row>\
			<table:table-row><table:table-cell office:value-type=\"date\" office:date-value=\"2026-03-18\"><text:p>18/03/2026</text:p></table:table-cell><table:table-cell office:value-type=\"boolean\" office:boolean-value=\"true\"><text:p>VERO</text:p></table:table-cell></table:table-row>\
			</table:table>";
		let dir = cartella();
		scrivi(&dir, "mesi.ods", &ods_di(t));
		let r = leggi_foglio(&base(&dir), "mesi.ods").unwrap();
		assert_eq!(r.fogli[0].nome, "Mesi");
		assert_eq!(r.fogli[0].righe[0], ["mese", "casa"]);
		assert_eq!(r.fogli[0].righe[1], ["gennaio", "720"]);
		assert_eq!(r.fogli[0].righe[2], ["2026-03-18", "vero"]);
	}

	#[test]
	fn un_ods_con_entita_ripetizioni_vere_e_il_vuoto_in_fondo_di_libreoffice() {
		let t = "<table:table table:name=\"A &amp; B\">\
			<table:table-row><table:table-cell office:value-type=\"string\"><text:p>Rossi &amp; figli</text:p><text:p>seconda riga</text:p></table:table-cell>\
			<table:table-cell office:value-type=\"percentage\" office:value=\"0.25\"><text:p>25%</text:p></table:table-cell>\
			<table:table-cell office:value-type=\"currency\" office:value=\"12.5\" office:currency=\"EUR\"><text:p>12,50 €</text:p></table:table-cell>\
			<table:table-cell office:value-type=\"time\" office:time-value=\"PT14H30M05S\"><text:p>14:30:05</text:p></table:table-cell></table:table-row>\
			<table:table-row table:number-rows-repeated=\"3\"><table:table-cell table:number-columns-repeated=\"2\" office:value-type=\"string\"><text:p>ri</text:p></table:table-cell></table:table-row>\
			<table:table-row><table:table-cell office:value-type=\"float\" office:value=\"1\" table:formula=\"of:=1\"><text:p>1</text:p></table:table-cell><table:table-cell table:formula=\"of:=A5+1\"/></table:table-row>\
			<table:table-row table:number-rows-repeated=\"1048570\"><table:table-cell table:number-columns-repeated=\"1024\"/></table:table-row>\
			</table:table>";
		let dir = cartella();
		scrivi(&dir, "v.ods", &ods_di(t));
		let r = leggi_foglio(&base(&dir), "v.ods").unwrap();
		let f = &r.fogli[0];
		assert_eq!(f.nome, "A & B");
		assert_eq!(f.righe[0], ["Rossi & figli\nseconda riga", "0.25", "12.5", "14:30:05"]);
		assert_eq!(f.righe[1][..2], ["ri", "ri"], "una riga ripetuta tre volte, con una cella ripetuta due");
		assert_eq!(f.righe[3][..2], ["ri", "ri"]);
		assert_eq!(f.righe[4][0], "1");
		assert_eq!(f.righe_totali, 5, "il vuoto in fondo (un milione di righe di celle vuote) non conta");
		assert_eq!(r.formule_senza_risultato, 1, "la formula senza risultato salvato");
	}

	#[test]
	fn un_ods_che_ripete_celle_a_miliardi_non_si_mangia_la_memoria() {
		// «ripeti questa cella un miliardo di volte, su un miliardo di righe»: la bomba dei fogli aperti. Si contano, non si tengono.
		let t = "<table:table table:name=\"B\"><table:table-row table:number-rows-repeated=\"1000000000\"><table:table-cell table:number-columns-repeated=\"1000000000\" office:value-type=\"string\"><text:p>x</text:p></table:table-cell></table:table-row></table:table>";
		let dir = cartella();
		scrivi(&dir, "bomba.ods", &ods_di(t));
		let t0 = std::time::Instant::now();
		let r = leggi_foglio(&base(&dir), "bomba.ods").unwrap();
		assert!(t0.elapsed().as_secs() < 10, "ci ha messo {:?}", t0.elapsed());
		let f = &r.fogli[0];
		assert_eq!((f.righe_totali, f.colonne_totali), (1_000_000_000, 1_000_000_000));
		assert_eq!(f.righe.len(), MAX_RIGHE);
		assert!(f.righe.iter().all(|r| r.len() == MAX_COLONNE));
	}

	#[test]
	fn un_ods_senza_contenuto_o_rovinato() {
		let dir = cartella();
		scrivi(&dir, "senza.ods", &zip_di(&[("mimetype", b"x".to_vec()), ("altro.xml", b"<a/>".to_vec())]));
		scrivi(&dir, "vuoto.ods", &ods_di(""));
		scrivi(&dir, "storto.ods", &zip_di(&[("content.xml", b"<office:document-content><table:table table:name=\"x\"><table:table-row>".to_vec())]));
		assert!(leggi_foglio(&base(&dir), "senza.ods").unwrap_err().contains("non è un foglio"));
		assert!(leggi_foglio(&base(&dir), "vuoto.ods").unwrap_err().contains("non è un foglio"));
		// XML non chiuso: o si legge ciò che c'è, o si rifiuta: mai un blocco
		let _ = leggi_foglio(&base(&dir), "storto.ods");
	}

}
