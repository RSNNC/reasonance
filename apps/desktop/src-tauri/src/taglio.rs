//! Dove spezzare una dettatura lunga (RSNNC/reasonance#407; regola e misure in `docs/product/voice-spec.md` §3).
//!
//! La dettatura si trascrive a pezzi di al più 30 s (`stt::PEZZO_MAX_SECONDI`), e il taglio deve cadere in una pausa, non dentro una
//! parola. **La pausa è relativa a quella dettatura, non a un volume fisso**: con un rumore di fondo (una ventola, la strada, un
//! caffè) il silenzio non scende mai sotto una soglia stabilita in anticipo, ma resta il punto più quieto di quella registrazione. Per
//! questo si cerca il punto più quieto, e non il punto sotto una soglia:
//!
//! 1. si toglie dal segnale la parte sotto i 150 Hz (ronzii, vento, vibrazioni: portano energia ma non parlato e non cambiano fra una
//!    pausa e una parola) e si misura l'energia in dB a blocchi di 20 ms;
//! 2. negli ultimi 10 s del pezzo si cerca il **tratto di 250 ms il cui blocco più forte è il più debole**: è il livello più basso a
//!    cui in quella registrazione esiste un silenzio che vale (una chiusura di consonante dentro una parola è più corta);
//! 3. quel livello più 3 dB è la soglia di *quella* finestra, e il taglio cade a metà del tratto più lungo (a parità, l'ultimo) di
//!    blocchi che stanno sotto la soglia.
//!
//! Non c'è mai «nessun silenzio»: c'è sempre un punto più quieto degli altri, e un taglio lì è comunque meglio di uno a 30 s esatti.
//! Senza modelli né dipendenze nuove: sono qualche decina di righe di aritmetica sui campioni.
//!
//! Con la stessa energia e lo stesso silenzio il modulo dice anche quanto parlato c'è in un pezzo (`secondi_di_parlato`) e dove
//! dividerlo in due (`meta_alla_pausa`): li usa `stt` per ritrascrivere un pezzo che Qwen3-ASR lascia quasi vuoto (`voice-spec.md` §3).
//!
//! Prima (fino a #407) il silenzio era `rms ≤ 0.015` a blocchi di 50 ms (il VAD fisso di `mic.rs`): con un rumore sopra quella
//! soglia nessun blocco era silenzio e si tagliava a 30 s esatti, a metà di una parola.

use std::ops::Range;

/// Il punto di taglio si cerca negli ultimi secondi del pezzo: i pezzi vengono fra 20 e 30 s, mai minuscoli.
const RICERCA_SECONDI: usize = 10;
/// L'energia si misura a blocchi di 20 ms.
const BLOCCO_MS: usize = 20;
/// Un silenzio vale per tagliare se dura almeno 250 ms: una chiusura di consonante dentro una parola è più corta.
const SILENZIO_MIN_MS: usize = 250;
/// Quanto sopra il tratto più quieto un blocco conta ancora come pausa: il rumore di fondo non è mai perfettamente fermo.
const MARGINE_DB: f32 = 3.0;
/// Sotto questa frequenza non c'è parlato: si toglie (filtro di Butterworth del secondo ordine) prima di misurare l'energia.
pub(crate) const TAGLIA_SOTTO_HZ: f64 = 150.0;

/// Dove spezzare una dettatura lunga: pezzi di al più `max_secondi`, tagliati a metà della pausa più quieta degli ultimi 10 s del
/// pezzo (vedi la testata del modulo). Una dettatura che sta in un pezzo solo non si taglia. I pezzi coprono tutti i campioni, senza
/// buchi né sovrapposizioni.
pub fn pezzi_ai_silenzi(samples: &[f32], sample_rate: i32, max_secondi: usize) -> Vec<Range<usize>> {
	let rate = sample_rate.max(1) as usize;
	let max = rate * max_secondi.max(1);
	let n = samples.len();
	if n <= max {
		#[allow(clippy::single_range_in_vec_init)] // un solo pezzo: tutti i campioni
		return vec![0..n];
	}
	let blocco = (rate * BLOCCO_MS / 1000).max(1);
	let blocchi_minimi = (SILENZIO_MIN_MS / BLOCCO_MS).max(1);
	let energie = energie_db(samples, rate, blocco);
	let ricerca = (rate * RICERCA_SECONDI).min(max / 2);
	let mut pezzi = Vec::new();
	let mut inizio = 0;
	while n - inizio > max {
		let fine = inizio + max;
		// i blocchi interi fra `fine - ricerca` e `fine`
		let primo = (fine - ricerca).div_ceil(blocco);
		let ultimo = (fine / blocco).min(energie.len());
		let taglio = energie
			.get(primo..ultimo)
			.and_then(|finestra| pausa_piu_quieta(finestra, blocchi_minimi))
			.map_or(fine, |(da, durata)| (primo + da) * blocco + durata * blocco / 2);
		let taglio = taglio.clamp(inizio + 1, fine);
		pezzi.push(inizio..taglio);
		inizio = taglio;
	}
	pezzi.push(inizio..n);
	pezzi
}

/// Dove dividere in due un pezzo: a metà della pausa più quieta del suo terzo centrale (stessa regola del taglio, su una finestra più
/// piccola), così le due metà durano almeno un terzo del pezzo ciascuna. Senza una finestra che regga una pausa, esattamente a metà.
pub fn meta_alla_pausa(samples: &[f32], sample_rate: i32) -> usize {
	let rate = sample_rate.max(1) as usize;
	let n = samples.len();
	let blocco = (rate * BLOCCO_MS / 1000).max(1);
	let energie = energie_db(samples, rate, blocco);
	let (primo, ultimo) = ((n / 3).div_ceil(blocco), (n * 2 / 3 / blocco).min(energie.len()));
	energie
		.get(primo..ultimo)
		.and_then(|finestra| pausa_piu_quieta(finestra, (SILENZIO_MIN_MS / BLOCCO_MS).max(1)))
		.map_or(n / 2, |(da, durata)| (primo + da) * blocco + durata * blocco / 2)
		.clamp(1, n.saturating_sub(1).max(1))
}

/// Un blocco conta come parlato se sta più di tanto sopra il silenzio di quel pezzo (`livello_del_silenzio`).
const PARLATO_SOPRA_DB: f32 = 10.0;

/// Quanti secondi di parlato ha un pezzo: i blocchi da 20 ms (stesso filtro e stessa energia del taglio) che stanno più di
/// `PARLATO_SOPRA_DB` sopra il silenzio di *quel* pezzo, cioè il livello più basso a cui ha un silenzio che vale. Non dice che cosa si
/// dice, solo quanto si dice: serve a riconoscere un pezzo con molto parlato e quasi nessun testo (`stt::pezzo_quasi_vuoto`).
pub fn secondi_di_parlato(samples: &[f32], sample_rate: i32) -> f64 {
	secondi_sopra_il_silenzio(samples, sample_rate, PARLATO_SOPRA_DB)
}

pub(crate) fn secondi_sopra_il_silenzio(samples: &[f32], sample_rate: i32, margine_db: f32) -> f64 {
	let rate = sample_rate.max(1) as usize;
	let blocco = (rate * BLOCCO_MS / 1000).max(1);
	let energie = energie_db(samples, rate, blocco);
	let Some(silenzio) = livello_del_silenzio(&energie, (SILENZIO_MIN_MS / BLOCCO_MS).max(1)) else {
		return 0.0;
	};
	energie.iter().filter(|&&e| e > silenzio + margine_db).count() as f64 * blocco as f64 / rate as f64
}

/// Il livello più basso a cui in quelle energie esiste un silenzio che vale: il tratto di `minimi` blocchi il cui blocco più forte è il
/// più debole. `None` solo se le energie sono meno di un silenzio.
fn livello_del_silenzio(energie: &[f32], minimi: usize) -> Option<f32> {
	let livello = energie
		.windows(minimi)
		.map(|tratto| tratto.iter().copied().fold(f32::MIN, f32::max))
		.fold(f32::MAX, f32::min);
	(livello != f32::MAX).then_some(livello)
}

/// La pausa della finestra: (primo blocco, quanti blocchi). Il livello più basso a cui esiste un tratto di `minimi` blocchi tutti
/// sotto di lui (`livello_del_silenzio`), più `MARGINE_DB`; poi la corsa più lunga (a parità, l'ultima) di blocchi sotto quel livello.
/// `None` solo se la finestra è più corta di un silenzio.
fn pausa_piu_quieta(energie: &[f32], minimi: usize) -> Option<(usize, usize)> {
	let soglia = livello_del_silenzio(energie, minimi)? + MARGINE_DB;
	let (mut migliore, mut corsa_da, mut corsa): (Option<(usize, usize)>, usize, usize) = (None, 0, 0);
	for (i, &e) in energie.iter().chain(std::iter::once(&f32::MAX)).enumerate() {
		if e <= soglia {
			if corsa == 0 {
				corsa_da = i;
			}
			corsa += 1;
		} else {
			if corsa > 0 && migliore.is_none_or(|(_, durata)| corsa >= durata) {
				migliore = Some((corsa_da, corsa));
			}
			corsa = 0;
		}
	}
	migliore
}

/// L'energia in dB di ogni blocco di `blocco` campioni, dopo aver tolto da tutta la registrazione ciò che sta sotto `TAGLIA_SOTTO_HZ`.
/// Un blocco di silenzio digitale vale -100 dB. Un campione non finito (NaN, infinito) conta zero: non deve rovinare il filtro.
fn energie_db(samples: &[f32], rate: usize, blocco: usize) -> Vec<f32> {
	let mut filtro = AltoPassa::nuovo(rate as f64, TAGLIA_SOTTO_HZ);
	let mut energie = Vec::with_capacity(samples.len() / blocco);
	for pezzo in samples.chunks_exact(blocco) {
		let somma: f64 = pezzo
			.iter()
			.map(|&x| {
				let y = filtro.passa(if x.is_finite() { f64::from(x) } else { 0.0 });
				y * y
			})
			.sum();
		energie.push((10.0 * (somma / blocco as f64 + 1e-10).log10()) as f32);
	}
	energie
}

/// Filtro passa-alto di Butterworth del secondo ordine (biquad, forma trasposta), per qualunque frequenza di campionamento.
/// Lo usa anche il fine-parlato della modalità «Conversazione» (`fine_parlato.rs`): stessa misura dell'energia, stesso fondo.
pub(crate) struct AltoPassa {
	b: [f64; 3],
	a: [f64; 2],
	z: [f64; 2],
}

impl AltoPassa {
	pub(crate) fn nuovo(rate: f64, taglio: f64) -> Self {
		// con un microfono a bassissima frequenza il taglio non può stare oltre un ottavo del campionamento
		let w = 2.0 * std::f64::consts::PI * taglio.min(rate / 8.0) / rate;
		let (c, alfa) = (w.cos(), w.sin() / (2.0 * std::f64::consts::FRAC_1_SQRT_2));
		let a0 = 1.0 + alfa;
		AltoPassa {
			b: [(1.0 + c) / 2.0 / a0, -(1.0 + c) / a0, (1.0 + c) / 2.0 / a0],
			a: [-2.0 * c / a0, (1.0 - alfa) / a0],
			z: [0.0; 2],
		}
	}

	pub(crate) fn passa(&mut self, x: f64) -> f64 {
		let y = self.b[0] * x + self.z[0];
		self.z[0] = self.b[1] * x - self.a[0] * y + self.z[1];
		self.z[1] = self.b[2] * x - self.a[1] * y;
		y
	}
}

#[cfg(test)]
pub(crate) mod tests {
	use super::*;

	const R: i32 = 16_000;

	/// Un generatore pseudo-casuale fisso (xorshift): le prove col rumore sono le stesse a ogni giro.
	pub(crate) struct Caso(pub(crate) u64);
	impl Caso {
		/// Un numero fra -1 e 1.
		pub(crate) fn prossimo(&mut self) -> f32 {
			self.0 ^= self.0 << 13;
			self.0 ^= self.0 >> 7;
			self.0 ^= self.0 << 17;
			((self.0 >> 11) as f64 / (1u64 << 52) as f64 - 1.0) as f32
		}
	}

	/// Che rumore di fondo: bianco (un soffio), ronzio (una ventola: 50 Hz e le sue armoniche, più forti del parlato in basso) o
	/// marrone (la strada: il rumore di un passo a caso, tutto sui bassi).
	#[derive(Clone, Copy, Debug)]
	pub(crate) enum Fondo {
		Bianco,
		Ronzio,
		Marrone,
	}

	/// `n` campioni di rumore di fondo a `rms` di valore efficace (a quella frequenza di campionamento).
	pub(crate) fn fondo(tipo: Fondo, n: usize, rate: i32, rms: f32, seme: u64) -> Vec<f32> {
		let mut caso = Caso(seme);
		let grezzo: Vec<f32> = match tipo {
			Fondo::Bianco => (0..n).map(|_| caso.prossimo()).collect(),
			Fondo::Ronzio => (0..n)
				.map(|i| {
					let t = i as f32 / rate as f32;
					(2.0 * std::f32::consts::PI * 50.0 * t).sin()
						+ 0.7 * (2.0 * std::f32::consts::PI * 100.0 * t).sin()
						+ 0.5 * (2.0 * std::f32::consts::PI * 150.0 * t).sin()
						+ 0.05 * caso.prossimo()
				})
				.collect(),
			Fondo::Marrone => {
				let mut passo = 0.0f32;
				(0..n)
					.map(|_| {
						passo = (passo + 0.02 * caso.prossimo()).clamp(-1.0, 1.0) * 0.999;
						passo
					})
					.collect()
			}
		};
		let attuale = (grezzo.iter().map(|x| x * x).sum::<f32>() / n.max(1) as f32).sqrt().max(1e-9);
		grezzo.iter().map(|x| x * rms / attuale).collect()
	}

	/// Un parlato di prova: un tono di 760 Hz che si gonfia e si sgonfia quattro volte al secondo, come le sillabe (valore efficace
	/// ~0,33).
	pub(crate) fn parlato(secondi: f64, rate: i32, da: usize) -> Vec<f32> {
		(0..(secondi * f64::from(rate)) as usize)
			.map(|i| {
				let t = (da + i) as f32 / rate as f32;
				0.5 * (2.0 * std::f32::consts::PI * 760.0 * t).sin() * (0.65 + 0.35 * (2.0 * std::f32::consts::PI * 4.0 * t).sin())
			})
			.collect()
	}

	/// Un segnale di prova: `tratti` = (secondi, parlato?); il silenzio è digitale. Con `rumore` si somma un rumore di fondo a tutto.
	pub(crate) fn segnale(tratti: &[(f64, bool)], rate: i32, rumore: Option<(Fondo, f32)>) -> Vec<f32> {
		let mut v = Vec::new();
		for &(secondi, e_parlato) in tratti {
			if e_parlato {
				v.extend(parlato(secondi, rate, v.len()));
			} else {
				v.extend(std::iter::repeat_n(0.0, (secondi * f64::from(rate)) as usize));
			}
		}
		if let Some((tipo, rms)) = rumore {
			let rumore = fondo(tipo, v.len(), rate, rms, 0x9E37_79B9_7F4A_7C15);
			for (x, r) in v.iter_mut().zip(rumore) {
				*x += r;
			}
		}
		v
	}

	fn secondi(r: &Range<usize>) -> f64 {
		(r.end - r.start) as f64 / f64::from(R)
	}

	fn taglio_in_secondi(p: &Range<usize>, rate: i32) -> f64 {
		p.end as f64 / f64::from(rate)
	}

	fn controlla_che_coprono_tutto(pezzi: &[Range<usize>], n: usize, rate: i32) {
		assert_eq!(pezzi[0].start, 0);
		for coppia in pezzi.windows(2) {
			assert_eq!(coppia[0].end, coppia[1].start, "nessun buco né sovrapposizione: {pezzi:?}");
		}
		assert_eq!(pezzi.last().unwrap().end, n);
		for p in pezzi {
			assert!(!p.is_empty(), "pezzo vuoto: {pezzi:?}");
			assert!(p.end - p.start <= 30 * rate as usize, "pezzo più lungo di 30 s: {p:?}");
		}
	}

	// ----- la regola, senza rumore (i casi di prima, quando il silenzio era digitale) -----

	#[test]
	fn una_dettatura_che_sta_in_un_pezzo_non_si_taglia() {
		for durata in [0.0, 0.5, 12.0, 30.0] {
			let s = segnale(&[(durata, true)], R, None);
			assert_eq!(pezzi_ai_silenzi(&s, R, 30), vec![0..s.len()], "{durata} s");
		}
	}

	#[test]
	fn si_taglia_a_meta_del_silenzio_e_i_pezzi_coprono_tutto_senza_buchi() {
		// 25 s di parlato, 1 s di silenzio (a 25-26 s), 40 s di parlato: il primo taglio cade a 25,5 s
		let s = segnale(&[(25.0, true), (1.0, false), (40.0, true)], R, None);
		let pezzi = pezzi_ai_silenzi(&s, R, 30);
		assert_eq!(pezzi.len(), 3, "{pezzi:?}"); // 25,5 + un pezzo da 30 s o meno + il resto
		assert!((taglio_in_secondi(&pezzi[0], R) - 25.5).abs() < 0.06, "taglio a metà del silenzio: {:?}", pezzi[0]);
		controlla_che_coprono_tutto(&pezzi, s.len(), R);
	}

	#[test]
	fn un_silenzio_troppo_corto_non_vale_e_il_piu_lungo_vince() {
		// 200 ms di silenzio a 24 s (sotto i 250 ms: non basta per un tratto che valga) e 500 ms a 27 s: il taglio cade nel secondo
		let s = segnale(&[(24.0, true), (0.2, false), (2.8, true), (0.5, false), (40.0, true)], R, None);
		let primo = &pezzi_ai_silenzi(&s, R, 30)[0];
		assert!((taglio_in_secondi(primo, R) - 27.25).abs() < 0.06, "{primo:?}");
		// due silenzi che valgono: vince il più lungo, anche se viene prima
		let s = segnale(&[(21.0, true), (1.0, false), (4.0, true), (0.4, false), (40.0, true)], R, None);
		let primo = &pezzi_ai_silenzi(&s, R, 30)[0];
		assert!((taglio_in_secondi(primo, R) - 21.5).abs() < 0.06, "{primo:?}");
	}

	#[test]
	fn il_silenzio_si_cerca_solo_negli_ultimi_10_secondi_del_pezzo() {
		// un silenzio a 5 s non fa pezzi da 5 s: il pezzo viene fra 20 e 30 s
		let s = segnale(&[(5.0, true), (2.0, false), (60.0, true)], R, None);
		let primo = &pezzi_ai_silenzi(&s, R, 30)[0];
		assert!((20.0..=30.0).contains(&taglio_in_secondi(primo, R)), "{primo:?}");
	}

	#[test]
	fn senza_una_pausa_il_taglio_cade_comunque_negli_ultimi_10_secondi_e_i_pezzi_stanno_in_30() {
		let s = segnale(&[(100.0, true)], R, None);
		let pezzi = pezzi_ai_silenzi(&s, R, 30);
		controlla_che_coprono_tutto(&pezzi, s.len(), R);
		for p in &pezzi[..pezzi.len() - 1] {
			assert!((20.0..=30.0).contains(&secondi(p)), "i pezzi vengono fra 20 e 30 s: {p:?}");
		}
	}

	#[test]
	fn un_calo_di_volume_senza_pausa_attira_il_taglio() {
		// parlato continuo con 400 ms a un sesto del volume (a 26-26,4 s): è il punto più quieto, e il taglio cade lì
		let mut s = segnale(&[(70.0, true)], R, None);
		for x in &mut s[26 * 16_000..26 * 16_000 + 6_400] {
			*x /= 6.0;
		}
		let primo = &pezzi_ai_silenzi(&s, R, 30)[0];
		assert!((taglio_in_secondi(primo, R) - 26.2).abs() < 0.25, "{primo:?}");
	}

	// ----- il rumore di fondo: la ragione di questo modulo (#407) -----

	/// Il taglio di prima (`ab73572`), com'era: il silenzio è `rms ≤ 0,015` a blocchi di 50 ms (il VAD fisso di `mic.rs`), almeno 250 ms
	/// di fila, cercato negli ultimi 10 s, il più lungo (a parità l'ultimo) a metà; nessuno ⇒ taglio a `max_secondi` esatti. Sta qui solo
	/// come testimone: le prove del rumore qui sotto cadono su questo, non sul taglio di oggi.
	fn pezzi_a_soglia_fissa(samples: &[f32], rate: i32, max_secondi: usize) -> Vec<Range<usize>> {
		let (rate, max, n) = (rate.max(1) as usize, rate.max(1) as usize * max_secondi.max(1), samples.len());
		let blocco = (rate * 50 / 1000).max(1); // senza il minimo, a frequenze molto basse il passo sarebbe zero e il giro non finirebbe mai
		let ricerca = (rate * 10).min(max / 2);
		let rms = |b: &[f32]| (b.iter().map(|s| s * s).sum::<f32>() / b.len() as f32).sqrt();
		let (mut pezzi, mut inizio) = (Vec::new(), 0);
		while n - inizio > max {
			let fine = inizio + max;
			let mut migliore: Option<(usize, usize)> = None;
			let chiudi = |da_dove: usize, blocchi: usize, migliore: &mut Option<(usize, usize)>| {
				if blocchi >= 5 && migliore.is_none_or(|(_, durata)| blocchi >= durata) {
					*migliore = Some((da_dove, blocchi));
				}
			};
			let (mut corsa_da, mut corsa, mut pos) = (0, 0, fine - ricerca);
			while pos + blocco <= fine {
				if rms(&samples[pos..pos + blocco]) <= 0.015 {
					if corsa == 0 {
						corsa_da = pos;
					}
					corsa += 1;
				} else {
					chiudi(corsa_da, corsa, &mut migliore);
					corsa = 0;
				}
				pos += blocco;
			}
			chiudi(corsa_da, corsa, &mut migliore);
			let taglio = migliore.map_or(fine, |(da, blocchi)| da + blocchi * blocco / 2);
			pezzi.push(inizio..taglio);
			inizio = taglio;
		}
		pezzi.push(inizio..n);
		pezzi
	}

	#[test]
	fn il_taglio_di_prima_senza_rumore_trovava_la_pausa_e_con_il_rumore_tagliava_a_30_secondi_esatti() {
		let tratti = [(25.0, true), (1.0, false), (40.0, true)];
		let pulito = segnale(&tratti, R, None);
		assert!((taglio_in_secondi(&pezzi_a_soglia_fissa(&pulito, R, 30)[0], R) - 25.5).abs() < 0.06, "senza rumore la soglia fissa va bene");
		let rumoroso = segnale(&tratti, R, Some((Fondo::Bianco, 0.05)));
		assert_eq!(pezzi_a_soglia_fissa(&rumoroso, R, 30)[0], 0..30 * 16_000, "con il rumore sopra 0,015 non trova silenzio: 30 s esatti");
		// il taglio di oggi, sullo stesso audio, sta nella pausa (25-26 s)
		assert!((25.2..=25.8).contains(&taglio_in_secondi(&pezzi_ai_silenzi(&rumoroso, R, 30)[0], R)));
	}

	#[test]
	fn con_un_rumore_sopra_la_vecchia_soglia_fissa_il_taglio_trova_lo_stesso_la_pausa() {
		// Il parlato ha valore efficace ~0,33; il rumore 0,05: oltre il vecchio 0,015 di `mic::VAD_SPEECH_RMS`, per cui prima nessun
		// blocco era silenzio e si tagliava a 30 s esatti, a metà di una parola. 25 s di parlato, 1 s di sola pausa, 40 s di parlato.
		let s = segnale(&[(25.0, true), (1.0, false), (40.0, true)], R, Some((Fondo::Bianco, 0.05)));
		let pezzi = pezzi_ai_silenzi(&s, R, 30);
		let taglio = taglio_in_secondi(&pezzi[0], R);
		assert!((25.2..=25.8).contains(&taglio), "il taglio sta dentro la pausa, non a 30 s: {taglio}");
		controlla_che_coprono_tutto(&pezzi, s.len(), R);
	}

	#[test]
	fn con_5_decibel_di_rumore_di_ogni_tipo_il_taglio_cade_nella_pausa() {
		// 5 dB di rapporto segnale/rumore sul parlato (valore efficace ~0,33 → rumore a 0,19), tre rumori di fondo diversi
		for tipo in [Fondo::Bianco, Fondo::Ronzio, Fondo::Marrone] {
			let s = segnale(&[(24.0, true), (1.2, false), (45.0, true)], R, Some((tipo, 0.19)));
			let pezzi = pezzi_ai_silenzi(&s, R, 30);
			let taglio = taglio_in_secondi(&pezzi[0], R);
			assert!((24.2..=25.0).contains(&taglio), "{tipo:?}: il taglio sta dentro la pausa (24-25,2 s): {taglio}");
			controlla_che_coprono_tutto(&pezzi, s.len(), R);
		}
	}

	#[test]
	fn il_volume_non_conta_conta_solo_come_il_parlato_sta_sopra_il_rumore() {
		let base = segnale(&[(24.0, true), (1.0, false), (45.0, true)], R, Some((Fondo::Ronzio, 0.1)));
		let di_riferimento = pezzi_ai_silenzi(&base, R, 30);
		for guadagno in [0.02f32, 0.2, 2.0] {
			let s: Vec<f32> = base.iter().map(|x| x * guadagno).collect();
			assert_eq!(pezzi_ai_silenzi(&s, R, 30), di_riferimento, "guadagno {guadagno}");
		}
	}

	#[test]
	fn con_solo_rumore_i_pezzi_restano_validi() {
		for tipo in [Fondo::Bianco, Fondo::Ronzio, Fondo::Marrone] {
			let s = fondo(tipo, 100 * 16_000, R, 0.1, 7);
			let pezzi = pezzi_ai_silenzi(&s, R, 30);
			controlla_che_coprono_tutto(&pezzi, s.len(), R);
			assert!(pezzi.len() >= 4, "{tipo:?}: {pezzi:?}");
		}
	}

	#[test]
	fn i_pezzi_valgono_a_qualunque_frequenza_del_microfono() {
		for rate in [8_000, 16_000, 44_100, 48_000] {
			let s = segnale(&[(26.0, true), (0.7, false), (50.0, true)], rate, Some((Fondo::Ronzio, 0.12)));
			let pezzi = pezzi_ai_silenzi(&s, rate, 30);
			controlla_che_coprono_tutto(&pezzi, s.len(), rate);
			assert!((taglio_in_secondi(&pezzi[0], rate) - 26.35).abs() < 0.2, "{rate}: {:?}", pezzi[0]);
		}
	}

	#[test]
	fn i_campioni_non_finiti_non_rompono_il_taglio() {
		let mut s = segnale(&[(25.0, true), (1.0, false), (40.0, true)], R, Some((Fondo::Bianco, 0.05)));
		s[10_000] = f32::NAN;
		s[500_000] = f32::INFINITY;
		s[900_000] = f32::NEG_INFINITY;
		let pezzi = pezzi_ai_silenzi(&s, R, 30);
		controlla_che_coprono_tutto(&pezzi, s.len(), R);
		assert!((taglio_in_secondi(&pezzi[0], R) - 25.5).abs() < 0.3, "{:?}", pezzi[0]);
	}

	#[test]
	fn limiti_strani_non_mandano_in_panico() {
		let s = segnale(&[(5.0, true), (0.6, false), (5.0, true)], R, Some((Fondo::Bianco, 0.05)));
		for (rate, max) in [(0, 30), (1, 1), (R, 0), (R, 1), (R, 2), (R, 3)] {
			let pezzi = pezzi_ai_silenzi(&s, rate, max);
			assert_eq!(pezzi.last().unwrap().end, s.len(), "{rate} {max}");
			assert_eq!(pezzi[0].start, 0);
		}
		assert_eq!(pezzi_ai_silenzi(&[], R, 30), vec![0..0]);
	}
	// ----- quanto parlato c'è in un pezzo, e dove dividerlo in due (la rete per un pezzo che il modello lascia vuoto) -----

	#[test]
	fn i_secondi_di_parlato_sono_quelli_del_parlato_con_o_senza_rumore() {
		// 10 s di parlato, 2 s di pausa, 8 s di parlato: 18 s
		let tratti = [(10.0, true), (2.0, false), (8.0, true)];
		let pulito = segnale(&tratti, R, None);
		assert!((secondi_di_parlato(&pulito, R) - 18.0).abs() < 0.5, "{}", secondi_di_parlato(&pulito, R));
		for (tipo, rms) in [(Fondo::Bianco, 0.02), (Fondo::Ronzio, 0.05), (Fondo::Marrone, 0.05), (Fondo::Marrone, 0.19)] {
			let s = segnale(&tratti, R, Some((tipo, rms)));
			let p = secondi_di_parlato(&s, R);
			assert!((p - 18.0).abs() < 1.0, "{tipo:?} {rms}: {p}");
		}
	}

	#[test]
	fn con_poco_rapporto_segnale_rumore_il_parlato_si_conta_di_meno_mai_di_piu() {
		// il parlato di prova è un tono senza dinamica: con il rumore a 5 dB sotto non sta più 10 dB sopra il silenzio e non si conta;
		// il parlato vero ha picchi molto più alti della media e a 5 dB se ne conta ancora più della metà (voice-spec.md §3)
		let tratti = [(10.0, true), (2.0, false), (8.0, true)];
		for tipo in [Fondo::Bianco, Fondo::Ronzio, Fondo::Marrone] {
			let p = secondi_di_parlato(&segnale(&tratti, R, Some((tipo, 0.19))), R);
			assert!(p <= 18.5, "{tipo:?}: {p} s sono più del parlato che c'è");
		}
	}

	#[test]
	fn i_secondi_di_parlato_non_dipendono_dal_volume_ne_dalla_frequenza_del_microfono() {
		let tratti = [(10.0, true), (2.0, false), (8.0, true)];
		let base = segnale(&tratti, R, Some((Fondo::Ronzio, 0.1)));
		let di_riferimento = secondi_di_parlato(&base, R);
		for guadagno in [0.02f32, 0.2, 2.0] {
			let s: Vec<f32> = base.iter().map(|x| x * guadagno).collect();
			assert!((secondi_di_parlato(&s, R) - di_riferimento).abs() < 0.2, "guadagno {guadagno}");
		}
		for rate in [8_000, 44_100, 48_000] {
			let s = segnale(&tratti, rate, Some((Fondo::Ronzio, 0.1)));
			assert!((secondi_di_parlato(&s, rate) - di_riferimento).abs() < 1.0, "{rate}");
		}
	}

	#[test]
	fn senza_parlato_non_ci_sono_secondi_di_parlato() {
		assert_eq!(secondi_di_parlato(&[], R), 0.0);
		assert_eq!(secondi_di_parlato(&[0.1; 100], R), 0.0, "meno di un silenzio");
		assert_eq!(secondi_di_parlato(&vec![0.0; 20 * 16_000], R), 0.0, "silenzio digitale");
		for tipo in [Fondo::Bianco, Fondo::Ronzio, Fondo::Marrone] {
			let s = fondo(tipo, 20 * 16_000, R, 0.1, 7);
			assert!(secondi_di_parlato(&s, R) < 1.0, "{tipo:?}: solo rumore, {} s", secondi_di_parlato(&s, R));
		}
	}

	#[test]
	fn i_campioni_non_finiti_non_rompono_la_misura_del_parlato() {
		let s = segnale(&[(10.0, true), (1.0, false), (10.0, true)], R, Some((Fondo::Ronzio, 0.05)));
		let giusto = secondi_di_parlato(&s, R);
		assert!((giusto - 20.0).abs() < 1.0, "{giusto}");
		let mut guasto = s.clone();
		guasto[10_000] = f32::NAN;
		guasto[200_000] = f32::INFINITY;
		assert!((secondi_di_parlato(&guasto, R) - giusto).abs() < 0.2);
	}

	#[test]
	fn il_pezzo_si_divide_nella_pausa_del_terzo_centrale() {
		// 40 s: pausa di 1 s a 19,5-20,5 s (centrale: 13,3-26,7) e una più lunga a 5 s (fuori dal terzo centrale: non vale)
		let s = segnale(&[(5.0, true), (1.5, false), (13.0, true), (1.0, false), (19.5, true)], R, Some((Fondo::Bianco, 0.05)));
		let taglio = meta_alla_pausa(&s, R) as f64 / f64::from(R);
		assert!((19.5..=20.5).contains(&taglio), "taglio nella pausa a 19,5-20,5 s: {taglio}");
	}

	#[test]
	fn senza_pausa_la_divisione_cade_nel_terzo_centrale_e_le_meta_hanno_almeno_un_terzo() {
		let s = segnale(&[(24.0, true)], R, None);
		let taglio = meta_alla_pausa(&s, R);
		assert!((s.len() / 3..=s.len() * 2 / 3).contains(&taglio), "{taglio} su {}", s.len());
		// stessa cosa con un rumore forte
		let s = segnale(&[(24.0, true)], R, Some((Fondo::Ronzio, 0.19)));
		let taglio = meta_alla_pausa(&s, R);
		assert!((s.len() / 3..=s.len() * 2 / 3).contains(&taglio), "{taglio} su {}", s.len());
	}

	#[test]
	fn la_divisione_a_meta_regge_pezzi_strani() {
		for n in [0usize, 1, 2, 3, 10, 100, 16_000] {
			let s = vec![0.1f32; n];
			let t = meta_alla_pausa(&s, R);
			assert!(t >= 1 && t <= n.max(1), "{n}: {t}");
		}
		let mut s = segnale(&[(10.0, true), (1.0, false), (10.0, true)], R, None);
		s[80_000] = f32::NAN;
		let t = meta_alla_pausa(&s, R);
		assert!((10.0..=11.0).contains(&(t as f64 / 16_000.0)), "{t}");
		assert!(meta_alla_pausa(&s, 0) <= s.len());
	}
}
