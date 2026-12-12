//! Il fine-parlato della modalità «Conversazione» (`voice-spec.md` §6, RSNNC/reasonance#407): quando la persona ha finito, il turno si
//! chiude da solo e parte. Come il taglio della dettatura lunga (`taglio.rs`), **il silenzio è relativo al fondo di quella registrazione,
//! non a un volume fisso**. Prima era `rms ≤ 0,015` per 1,8 s: con un rumore di fondo sopra la soglia (una ventola, la strada) il turno
//! non si chiudeva mai, e con la voce bassa (sotto 0,015) il parlato debole contava come silenzio e il turno si chiudeva a metà frase,
//! oppure non si apriva nemmeno.
//!
//! Si guardano blocchi di 50 ms, dopo aver tolto ciò che sta sotto i 150 Hz (stesso filtro e stessa energia in dB di `taglio.rs`).
//! - **Il fondo** è il livello più basso degli ultimi 10 s, su un'energia lisciata su 150 ms (il minimo di una registrazione è il suo
//!   rumore, non una parola): si aggiorna da solo, in discesa subito e in salita dopo al più 10 s (una ventola che parte).
//! - **Parlato** è un blocco che sta più di 7 dB sopra il fondo. Il turno «ha sentito parlare» solo con una prova: in 1,5 s almeno 10 blocchi
//!   di parlato e uno più di 18 dB sopra il fondo (un click, la tosse, un tasto o una macchina che cambia regime non sono parlato).
//! - **Fine** è il blocco che chiude 1,8 s di fila sotto quel livello, dopo aver sentito parlare. Un suono sopra quel livello per 150 ms di
//!   fila (tre blocchi lisciati: anche un colpo secco) fa ricominciare l'attesa da capo: è la voce che riprende, o qualcosa che le somiglia.
//! - **La via di scampo** (RSNNC/reasonance, `voce/brusio`): con un rumore fatto di altre voci (un bar, una riunione) il fondo, che è il minimo, sta
//!   molto sotto il livello a cui il brusio ondeggia, e l'attesa di 1,8 s si azzera di continuo anche se la persona ha finito. Chi parla vicino al
//!   microfono resta però più forte del brusio: il livello della sua voce è il 90° percentile delle energie degli ultimi 10 s (mai più di 6 dB sopra il livello
//!   a cui il turno si è aperto: un colpo forte a metà turno non lo alza), e se per 4 s di fila
//!   (con la stessa tolleranza di 150 ms) l'energia sta più di 8 dB sotto quel livello, il turno si chiude comunque. È la seconda strada: la prima,
//!   1,8 s, non cambia, e dove chiude lei la via di scampo non c'entra (pulito e rumori senza voci: stessi numeri di prima).
//!
//! Senza modelli né dipendenze: aritmetica sui campioni. Chi lo chiama (`mic.rs`) gli passa i campioni nuovi com'è, a pezzi qualunque.

use crate::taglio::{AltoPassa, TAGLIA_SOTTO_HZ};
use std::collections::VecDeque;

/// Quanto dura un blocco: 50 ms (il passo con cui `mic.rs` guarda i campioni nuovi).
const BLOCCO_MS: usize = 50;

/// I numeri della regola. Sono costanti nell'app (`Default`); il banco di prova delle misure li varia (#407).
#[derive(Clone, Copy, Debug)]
pub(crate) struct Parametri {
	/// Quanto sopra il fondo un blocco conta come parlato.
	pub margine_db: f32,
	/// Quanti blocchi (50 ms) guarda la stima del fondo: 200 = 10 s.
	pub finestra_blocchi: usize,
	/// Su quanti blocchi si lisciano le energie prima di cercarne il minimo: 3 = 150 ms.
	pub liscia_blocchi: usize,
	/// Quanti blocchi di parlato di fila servono per dire «ho sentito parlare».
	pub parlato_min_blocchi: usize,
	/// Quanti blocchi quieti di fila chiudono il turno: 36 = 1,8 s.
	pub silenzio_blocchi: usize,
	/// Quanti blocchi non quieti di fila azzerano l'attesa: 1 = ogni blocco, 3 = 150 ms.
	pub azzera_dopo_blocchi: usize,
	/// Il fondo è questo percentile delle energie lisciate della finestra: 0 = il minimo, 0,2 = il quinto più basso.
	pub percentile_fondo: f32,
	/// Il blocco si giudica sull'energia lisciata (come il fondo) e non su quella grezza.
	pub giudica_liscia: bool,
	/// «Ho sentito parlare» vuole almeno `prova_min_blocchi` blocchi di parlato in `prova_finestra_blocchi` (un click, un colpo di tosse, una
	/// macchina che cambia regime non sono parlato)…
	pub prova_finestra_blocchi: usize,
	pub prova_min_blocchi: usize,
	/// …e fra quei blocchi almeno uno più di `prova_picco_db` sopra il fondo (0 = non si chiede).
	pub prova_picco_db: f32,
	/// La via di scampo: se per `scampo_blocchi` blocchi (80 = 4 s) l'energia lisciata sta più di `scampo_db` sotto il livello di chi parla, il turno si
	/// chiude anche se l'attesa di 1,8 s non ha mai potuto compiersi. 0 = spenta (com'era prima del 09/12/2026, per i confronti).
	pub scampo_db: f32,
	pub scampo_blocchi: usize,
	/// Il livello di chi parla è questo percentile delle energie lisciate della finestra del fondo (0,9 = il 90°)…
	pub scampo_percentile: f32,
	/// …ma non sta più di `scampo_tetto_db` sopra il livello a cui il turno si è aperto (il blocco più forte dell'energia lisciata nella prova del parlato): un colpo
	/// o una musica forte, a metà turno, non alzano il riferimento fino a far passare la voce per silenzio.
	pub scampo_tetto_db: f32,
}

impl Default for Parametri {
	fn default() -> Self {
		Parametri {
			margine_db: 7.0,
			finestra_blocchi: 200,
			liscia_blocchi: 3,
			parlato_min_blocchi: 2,
			silenzio_blocchi: 36,
			azzera_dopo_blocchi: 3,
			percentile_fondo: 0.0,
			giudica_liscia: true,
			prova_finestra_blocchi: 30,
			prova_min_blocchi: 10,
			prova_picco_db: 18.0,
			scampo_db: 8.0,
			scampo_blocchi: 80,
			scampo_percentile: 0.9,
			scampo_tetto_db: 6.0,
		}
	}
}

/// Il fine-parlato di una registrazione: si dà da mangiare con i campioni nuovi (mono, f32), e dice (una volta sola) quando il turno è finito.
pub(crate) struct FineParlato {
	p: Parametri,
	blocco: usize,
	filtro: AltoPassa,
	somma: f64,
	conta: usize,
	/// le ultime energie grezze, per lisciare
	recenti: VecDeque<f32>,
	/// le ultime energie lisciate: il minimo è il fondo
	lisce: VecDeque<f32>,
	parlato_di_fila: usize,
	/// gli ultimi blocchi: quanto stavano sopra il fondo (dB), se erano parlato o no
	prova: VecDeque<Option<f32>>,
	ha_sentito: bool,
	quieti: usize,
	non_quieti_di_fila: usize,
	/// la via di scampo: blocchi sotto il livello di chi parla (meno `scampo_db`) e blocchi sopra di fila
	scampo_quieti: usize,
	scampo_alti_di_fila: usize,
	/// il livello (dB) a cui il turno si è aperto
	apertura: f32,
	chiuso: bool,
}

impl FineParlato {
	pub(crate) fn new(sample_rate: u32) -> Self {
		Self::con_parametri(sample_rate, Parametri::default())
	}

	pub(crate) fn con_parametri(sample_rate: u32, p: Parametri) -> Self {
		let rate = sample_rate.max(1) as usize;
		FineParlato {
			p,
			blocco: (rate * BLOCCO_MS / 1000).max(1),
			filtro: AltoPassa::nuovo(rate as f64, TAGLIA_SOTTO_HZ),
			somma: 0.0,
			conta: 0,
			recenti: VecDeque::new(),
			lisce: VecDeque::new(),
			parlato_di_fila: 0,
			prova: VecDeque::new(),
			ha_sentito: false,
			quieti: 0,
			non_quieti_di_fila: 0,
			scampo_quieti: 0,
			scampo_alti_di_fila: 0,
			apertura: f32::MAX,
			chiuso: false,
		}
	}

	/// I campioni nuovi. `true` UNA volta sola: il blocco che chiude il turno (dopo, sempre `false`).
	pub(crate) fn avanza(&mut self, campioni: &[f32]) -> bool {
		let mut chiude = false;
		for &x in campioni {
			let y = self.filtro.passa(if x.is_finite() { f64::from(x) } else { 0.0 });
			self.somma += y * y;
			self.conta += 1;
			if self.conta == self.blocco {
				let energia = (10.0 * (self.somma / self.blocco as f64 + 1e-10).log10()) as f32;
				self.somma = 0.0;
				self.conta = 0;
				chiude |= self.blocco_pronto(energia);
			}
		}
		chiude
	}

	/// Il fondo di adesso, in dB: il percentile scelto delle energie lisciate della finestra (di serie il minimo).
	fn fondo(&self) -> f32 {
		if self.p.percentile_fondo <= 0.0 {
			return self.lisce.iter().copied().fold(f32::MAX, f32::min);
		}
		let mut v: Vec<f32> = self.lisce.iter().copied().collect();
		v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
		v[(((v.len() - 1) as f32) * self.p.percentile_fondo.min(1.0)).round() as usize]
	}

	fn blocco_pronto(&mut self, energia: f32) -> bool {
		self.recenti.push_back(energia);
		if self.recenti.len() > self.p.liscia_blocchi.max(1) {
			self.recenti.pop_front();
		}
		self.lisce.push_back(self.recenti.iter().sum::<f32>() / self.recenti.len() as f32);
		if self.lisce.len() > self.p.finestra_blocchi.max(1) {
			self.lisce.pop_front();
		}
		if self.chiuso {
			return false;
		}
		let chiude = self.attesa(energia);
		// la via di scampo gira sempre, anche quando l'attesa ha appena avuto un blocco sopra il fondo: è lì che serve
		let scampo = self.scampo();
		if chiude || scampo {
			self.chiuso = true;
		}
		chiude || scampo
	}

	/// La via di scampo: il livello di chi parla (percentile delle energie lisciate della finestra); `true` quando `scampo_blocchi` blocchi di fila
	/// (tolti i rialzi più brevi di `azzera_dopo_blocchi`) stanno più di `scampo_db` sotto. Solo dopo aver sentito parlare.
	fn scampo(&mut self) -> bool {
		if self.p.scampo_db <= 0.0 || !self.ha_sentito {
			return false;
		}
		let mut v: Vec<f32> = self.lisce.iter().copied().collect();
		v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
		let livello = v[(((v.len() - 1) as f32) * self.p.scampo_percentile.clamp(0.0, 1.0)).round() as usize];
		let livello = if self.p.scampo_tetto_db > 0.0 { livello.min(self.apertura + self.p.scampo_tetto_db) } else { livello };
		let energia = *self.lisce.back().unwrap_or(&livello);
		if energia > livello - self.p.scampo_db {
			self.scampo_alti_di_fila += 1;
			if self.scampo_alti_di_fila >= self.p.azzera_dopo_blocchi.max(1) {
				self.scampo_quieti = 0;
			}
			return false;
		}
		self.scampo_alti_di_fila = 0;
		self.scampo_quieti += 1;
		self.scampo_quieti >= self.p.scampo_blocchi.max(1)
	}

	/// L'attesa di 1,8 s sotto il fondo (la regola di prima): `true` quando il turno si chiude per lei.
	fn attesa(&mut self, energia: f32) -> bool {
		let fondo = self.fondo();
		let energia = if self.p.giudica_liscia { *self.lisce.back().unwrap_or(&energia) } else { energia };
		let sopra = energia - fondo;
		self.prova.push_back((sopra > self.p.margine_db).then_some(sopra));
		if self.prova.len() > self.p.prova_finestra_blocchi.max(1) {
			self.prova.pop_front();
		}
		if sopra > self.p.margine_db {
			self.parlato_di_fila += 1;
			self.non_quieti_di_fila += 1;
			if !self.ha_sentito && self.parlato_di_fila >= self.p.parlato_min_blocchi {
				let (conta, picco) = self.prova.iter().flatten().fold((0usize, f32::MIN), |(c, m), &x| (c + 1, m.max(x)));
				if conta >= self.p.prova_min_blocchi && picco >= self.p.prova_picco_db {
					self.ha_sentito = true;
					// il livello della voce che apre il turno: il blocco più forte della prova del parlato
					self.apertura = self.lisce.iter().rev().take(self.p.prova_finestra_blocchi.max(1)).copied().fold(f32::MIN, f32::max);
				}
			}
			if self.non_quieti_di_fila >= self.p.azzera_dopo_blocchi.max(1) {
				self.quieti = 0;
			}
			return false;
		}
		self.parlato_di_fila = 0;
		self.non_quieti_di_fila = 0;
		if !self.ha_sentito {
			return false;
		}
		self.quieti += 1;
		self.quieti >= self.p.silenzio_blocchi
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::taglio::tests::{Caso, Fondo, fondo, parlato};

	/// Il rumore proprio di una stanza e di un microfono (bianco, RMS 0,0005): nessun silenzio vero è mai digitale.
	const STANZA: f32 = 0.0005;

	/// Un turno: `attesa` s di solo fondo, i `tratti` (secondi, parlato?), `coda` s di solo fondo. Il parlato ha valore efficace ~0,33 (picchi
	/// di 50 ms molto più forti del fondo); il fondo è la stanza più, se c'è, un rumore (tipo, valore efficace) su tutto. Torna l'audio e il
	/// campione dove il parlato finisce.
	fn turno(rate: u32, attesa: f64, tratti: &[(f64, bool)], coda: f64, rumore: Option<(Fondo, f32)>) -> (Vec<f32>, usize) {
		let r = rate as i32;
		let mut v = vec![0.0f32; (attesa * f64::from(rate)) as usize];
		let mut fine = v.len();
		for &(s, e_parlato) in tratti {
			if e_parlato {
				v.extend(parlato(s, r, v.len()));
				fine = v.len();
			} else {
				v.extend(std::iter::repeat_n(0.0, (s * f64::from(rate)) as usize));
			}
		}
		v.extend(std::iter::repeat_n(0.0, (coda * f64::from(rate)) as usize));
		let stanza = fondo(Fondo::Bianco, v.len(), r, STANZA, 11);
		let fuori = rumore.map(|(tipo, rms)| fondo(tipo, v.len(), r, rms, 0x9E37_79B9_7F4A_7C15));
		for (i, x) in v.iter_mut().enumerate() {
			*x += stanza[i] + fuori.as_ref().map_or(0.0, |f| f[i]);
		}
		(v, fine)
	}

	/// Il campione dove il turno si chiude (la fine del blocco che lo chiude), dando da mangiare un campione per volta; None se non si chiude.
	fn chiude(audio: &[f32], rate: u32) -> Option<usize> {
		let mut f = FineParlato::new(rate);
		(0..audio.len()).find(|&i| f.avanza(&audio[i..=i])).map(|i| i + 1)
	}

	/// Secondi fra la fine del parlato e la chiusura.
	fn ritardo(audio: &[f32], fine: usize, rate: u32) -> Option<f64> {
		chiude(audio, rate).map(|c| (c as f64 - fine as f64) / f64::from(rate))
	}

	const R: u32 = 16_000;

	#[test]
	fn il_turno_si_chiude_dopo_un_secondo_e_otto_di_silenzio() {
		let (a, fine) = turno(R, 1.0, &[(3.0, true)], 6.0, None);
		let r = ritardo(&a, fine, R).expect("si chiude");
		assert!((1.8..=2.2).contains(&r), "1,8 s di silenzio più la coda del parlato: {r}");
	}

	#[test]
	fn una_pausa_di_un_secondo_e_mezzo_dentro_il_parlato_non_chiude() {
		let (a, fine) = turno(R, 1.0, &[(2.0, true), (1.5, false), (2.0, true)], 6.0, None);
		let c = chiude(&a, R).expect("si chiude");
		assert!(c > fine, "chiuso a metà del turno: {c} < {fine}");
		assert!((1.8..=2.2).contains(&((c - fine) as f64 / f64::from(R))));
	}

	#[test]
	fn una_pausa_piu_lunga_di_un_secondo_e_otto_chiude() {
		let (a, _) = turno(R, 1.0, &[(2.0, true), (2.4, false), (2.0, true)], 6.0, None);
		let c = chiude(&a, R).expect("si chiude");
		assert!(c < (1.0 + 2.0 + 2.4) as usize * R as usize, "chiude dentro la pausa lunga: {c}");
	}

	#[test]
	fn con_un_rumore_sopra_la_vecchia_soglia_fissa_il_turno_si_chiude_lo_stesso() {
		// Fondo a 0,03 di valore efficace: il doppio del vecchio 0,015, per cui prima ogni blocco era «parlato» e il turno non si chiudeva mai.
		let (a, fine) = turno(R, 1.0, &[(3.0, true)], 6.0, Some((Fondo::Bianco, 0.03)));
		let r = ritardo(&a, fine, R).expect("si chiude");
		assert!((1.8..=2.3).contains(&r), "{r}");
	}

	#[test]
	fn con_ogni_tipo_di_rumore_il_turno_si_chiude_e_mai_a_meta() {
		for tipo in [Fondo::Bianco, Fondo::Ronzio, Fondo::Marrone] {
			let (a, fine) = turno(R, 1.0, &[(2.0, true), (1.0, false), (2.0, true)], 6.0, Some((tipo, 0.03)));
			let c = chiude(&a, R).unwrap_or_else(|| panic!("{tipo:?}: non si chiude"));
			let r = (c as f64 - fine as f64) / f64::from(R);
			assert!((1.8..=2.4).contains(&r), "{tipo:?}: {r}");
		}
	}

	/// Il fine-parlato di prima (`mic.rs` fino al 08/12/2026), com'era: RMS di ogni blocco di 50 ms; sopra 0,015 è parlato; dopo aver sentito parlare,
	/// 1,8 s di fila sotto chiudono. Sta qui solo come testimone: le prove qui sotto cadono su questo, non sul fine-parlato di oggi.
	fn chiude_a_soglia_fissa(audio: &[f32]) -> Option<usize> {
		let (mut ha_sentito, mut silenzio) = (false, 0);
		for (i, b) in audio.chunks(800).enumerate() {
			if (b.iter().map(|x| x * x).sum::<f32>() / b.len() as f32).sqrt() > 0.015 {
				ha_sentito = true;
				silenzio = 0;
			} else if ha_sentito {
				silenzio += 50;
				if silenzio >= 1800 {
					return Some((i + 1) * 800);
				}
			}
		}
		None
	}

	#[test]
	fn il_fine_parlato_di_prima_non_si_chiudeva_col_rumore_e_si_chiudeva_a_meta_con_la_voce_bassa() {
		// col rumore a 0,03 (sopra 0,015) ogni blocco era «parlato»: non si chiudeva mai; adesso sì
		let (a, fine) = turno(R, 1.0, &[(3.0, true)], 6.0, Some((Fondo::Bianco, 0.03)));
		assert_eq!(chiude_a_soglia_fissa(&a), None);
		assert!(chiude(&a, R).is_some_and(|c| c > fine));
		// due secondi di voce bassa (un trentesimo) in mezzo a due di voce normale: sotto 0,015 era «silenzio», e il turno si chiudeva a metà
		let (mut a, fine) = turno(R, 1.0, &[(2.0, true), (2.0, true), (2.0, true)], 6.0, None);
		let stanza = fondo(Fondo::Bianco, a.len(), R as i32, STANZA, 11);
		for i in 3 * R as usize..5 * R as usize {
			a[i] = (a[i] - stanza[i]) / 30.0 + stanza[i];
		}
		let prima = chiude_a_soglia_fissa(&a).expect("si chiudeva");
		assert!(prima < fine, "il vecchio chiude dentro la voce bassa: {prima} < {fine}");
		let adesso = chiude(&a, R).expect("si chiude");
		assert!(adesso > fine && (adesso - fine) as f64 / f64::from(R) < 2.3, "il nuovo aspetta la fine vera: {adesso} dopo {fine}");
	}

	#[test]
	fn il_volume_non_conta_conta_solo_come_il_parlato_sta_sopra_il_fondo() {
		let (base, _) = turno(R, 1.0, &[(2.0, true), (1.0, false), (2.0, true)], 6.0, Some((Fondo::Ronzio, 0.03)));
		let di_riferimento = chiude(&base, R).expect("si chiude");
		for guadagno in [0.02f32, 0.2, 2.0] {
			let s: Vec<f32> = base.iter().map(|x| x * guadagno).collect();
			assert_eq!(chiude(&s, R), Some(di_riferimento), "guadagno {guadagno}");
		}
	}

	#[test]
	fn la_voce_bassa_non_chiude_a_meta_frase_e_il_turno_si_chiude() {
		// Parlato a un trentesimo (RMS ~0,011, sotto il vecchio 0,015, che lo contava per silenzio e non l'avrebbe sentito).
		let (mut a, fine) = turno(R, 1.0, &[(2.0, true), (1.0, false), (2.0, true)], 6.0, None);
		let stanza = fondo(Fondo::Bianco, a.len(), R as i32, STANZA, 11);
		for (x, s) in a.iter_mut().zip(&stanza) {
			*x = (*x - s) / 30.0 + s;
		}
		let r = ritardo(&a, fine, R).expect("si chiude");
		assert!((1.8..=2.3).contains(&r), "{r}");
	}

	#[test]
	fn con_solo_rumore_il_turno_non_comincia_e_non_si_chiude() {
		for tipo in [Fondo::Bianco, Fondo::Ronzio, Fondo::Marrone] {
			let (a, _) = turno(R, 40.0, &[], 0.0, Some((tipo, 0.03)));
			assert_eq!(chiude(&a, R), None, "{tipo:?}");
		}
	}

	#[test]
	fn dei_colpi_nel_silenzio_non_aprono_il_turno() {
		// un click ogni secondo e mezzo (100 ms, molto più forte del fondo) in 30 s di stanza: non è parlato
		let (mut a, _) = turno(R, 30.0, &[], 0.0, None);
		let mut caso = Caso(5);
		for secondo in (2..29).step_by(1) {
			if secondo % 3 == 0 {
				continue;
			}
			for x in &mut a[secondo * R as usize..secondo * R as usize + 1600] {
				*x += 0.2 * caso.prossimo();
			}
		}
		assert_eq!(chiude(&a, R), None);
	}

	#[test]
	fn un_colpo_debole_nel_silenzio_non_sposta_la_chiusura() {
		let (mut a, fine) = turno(R, 1.0, &[(3.0, true)], 6.0, None);
		let (r0, mut caso) = (ritardo(&a, fine, R).expect("si chiude"), Caso(9));
		for x in &mut a[fine + R as usize..fine + R as usize + 800] {
			*x += 0.004 * caso.prossimo(); // 50 ms, una ventina di dB sopra la stanza: non arriva ai 7 dB dopo la lisciatura
		}
		assert_eq!(ritardo(&a, fine, R), Some(r0));
	}

	#[test]
	fn un_suono_forte_dopo_il_parlato_fa_ricominciare_l_attesa() {
		let (mut a, fine) = turno(R, 1.0, &[(3.0, true)], 8.0, None);
		let mut caso = Caso(9);
		for x in &mut a[fine + R as usize..fine + R as usize + 1600] {
			*x += 0.3 * caso.prossimo(); // 100 ms di rumore forte a un secondo dalla fine: la persona non ha finito, o qualcosa le somiglia
		}
		let r = ritardo(&a, fine, R).expect("si chiude");
		assert!((2.8..=3.4).contains(&r), "1 s + 0,1 s + 1,8 s: {r}");
	}

	#[test]
	fn il_fondo_segue_un_rumore_che_cambia() {
		// il rumore (da 0,005 a 0,02 di valore efficace: 12 dB) sale a 2 s e il parlato comincia a 16 s, dopo i 10 s con cui il fondo si aggiorna in salita
		let mut a = vec![0.0f32; 16 * R as usize];
		let (dopo, _) = turno(R, 0.0, &[(3.0, true)], 6.0, None);
		a.extend(dopo);
		let fine = a.len() - 6 * R as usize;
		let stanza = fondo(Fondo::Bianco, a.len(), R as i32, STANZA, 3);
		let basso = fondo(Fondo::Bianco, a.len(), R as i32, 0.005, 4);
		for (i, x) in a.iter_mut().enumerate() {
			let rumore = if i < 2 * R as usize { basso[i] } else { basso[i] * 4.0 };
			*x += stanza[i] + rumore;
		}
		let r = ritardo(&a, fine, R).expect("si chiude");
		assert!((1.8..=2.5).contains(&r), "{r}");
	}

	#[test]
	fn i_pezzi_di_campioni_possono_essere_di_qualunque_misura() {
		let (a, fine) = turno(R, 1.0, &[(2.0, true), (1.0, false), (2.0, true)], 6.0, Some((Fondo::Bianco, 0.03)));
		let esatto = chiude(&a, R).expect("si chiude");
		for misura in [7usize, 480, 800, 1000, 4410, 100_000] {
			let mut f = FineParlato::new(R);
			let mut chiusure = Vec::new();
			let mut dato = 0;
			for pezzo in a.chunks(misura) {
				if f.avanza(pezzo) {
					chiusure.push((dato, dato + pezzo.len()));
				}
				dato += pezzo.len();
			}
			assert_eq!(chiusure.len(), 1, "misura {misura}: una volta sola");
			let (da, fino) = chiusure[0];
			assert!(da < esatto && esatto <= fino, "misura {misura}: il pezzo [{da}, {fino}) contiene la chiusura {esatto}");
			assert!(esatto > fine);
		}
	}

	#[test]
	fn a_qualunque_frequenza_del_microfono_il_turno_si_chiude_alla_stessa_ora() {
		for rate in [8_000, 16_000, 44_100, 48_000] {
			let (a, fine) = turno(rate, 1.0, &[(2.0, true), (1.0, false), (2.0, true)], 6.0, Some((Fondo::Ronzio, 0.03)));
			let r = ritardo(&a, fine, rate).unwrap_or_else(|| panic!("{rate}: non si chiude"));
			assert!((1.8..=2.4).contains(&r), "{rate}: {r}");
		}
	}

	// ----- il brusio: altre voci attorno (RSNNC/reasonance, voce/brusio) -----

	/// Un brusio di voci: rumore bianco il cui volume cambia ogni 200 ms, a caso fra -12 e 0 dB rispetto a `rms`. Il fondo (il minimo) sta in
	/// fondo a quella scala e il rumore ci ondeggia sopra per più di 7 dB: l'attesa di 1,8 s si azzera di continuo.
	fn brusio(n: usize, rate: u32, rms: f32, seme: u64) -> Vec<f32> {
		let mut v = fondo(Fondo::Bianco, n, rate as i32, rms, seme);
		let mut caso = Caso(seme ^ 0xABCD_EF01);
		let passo = (rate as usize / 5).max(1);
		let mut g = 1.0f32;
		for (i, x) in v.iter_mut().enumerate() {
			if i % passo == 0 {
				g = 10f32.powf(-12.0 * (caso.prossimo() * 0.5 + 0.5) / 20.0);
			}
			*x *= g;
		}
		v
	}

	/// Un turno dentro il brusio: come `turno`, con `brusio` (valore efficace `rms`) al posto del rumore di fondo di un tipo solo.
	fn turno_nel_brusio(rate: u32, tratti: &[(f64, bool)], coda: f64, rms: f32) -> (Vec<f32>, usize) {
		let (mut a, fine) = turno(rate, 1.0, tratti, coda, None);
		let b = brusio(a.len(), rate, rms, 0x1234_5678);
		for (x, y) in a.iter_mut().zip(b) {
			*x += y;
		}
		(a, fine)
	}

	fn senza_via_di_scampo() -> Parametri {
		Parametri { scampo_db: 0.0, ..Parametri::default() }
	}

	fn chiude_con(audio: &[f32], rate: u32, p: Parametri) -> Option<usize> {
		let mut f = FineParlato::con_parametri(rate, p);
		(0..audio.len()).find(|&i| f.avanza(&audio[i..=i])).map(|i| i + 1)
	}

	#[test]
	fn nel_brusio_di_altre_voci_senza_la_via_di_scampo_il_turno_non_si_chiudeva_e_con_lei_si_chiude() {
		// il parlato di chi detta (valore efficace ~0,33) sta molto sopra il brusio (0,03): è chi parla vicino al microfono
		let (a, fine) = turno_nel_brusio(R, &[(2.0, true), (1.0, false), (2.0, true)], 12.0, 0.03);
		assert_eq!(chiude_con(&a, R, senza_via_di_scampo()), None, "il testimone: con l'attesa sola il brusio la azzera di continuo");
		let c = chiude(&a, R).expect("con la via di scampo si chiude");
		let r = (c as f64 - fine as f64) / f64::from(R);
		assert!((3.9..=5.0).contains(&r), "4 s sotto il livello di chi parla, più la coda del parlato: {r}");
	}

	#[test]
	fn nel_brusio_la_via_di_scampo_non_chiude_a_meta_e_vale_a_qualunque_misura_di_pezzo() {
		let (a, fine) = turno_nel_brusio(R, &[(2.0, true), (1.2, false), (2.0, true), (1.2, false), (2.0, true)], 12.0, 0.03);
		let esatto = chiude(&a, R).expect("si chiude");
		assert!(esatto > fine, "chiuso a metà del turno: {esatto} < {fine}");
		for misura in [7usize, 800, 1000, 4410, 100_000] {
			let mut f = FineParlato::new(R);
			let (mut chiusure, mut dato) = (Vec::new(), 0);
			for pezzo in a.chunks(misura) {
				if f.avanza(pezzo) {
					chiusure.push((dato, dato + pezzo.len()));
				}
				dato += pezzo.len();
			}
			assert_eq!(chiusure.len(), 1, "misura {misura}: una volta sola");
			assert!(chiusure[0].0 < esatto && esatto <= chiusure[0].1, "misura {misura}: {chiusure:?} contro {esatto}");
		}
	}

	#[test]
	fn la_via_di_scampo_non_cambia_nulla_dove_l_attesa_chiude() {
		// pulito, i tre rumori di fondo, la voce bassa, a 8 e 16 kHz: la chiusura è la stessa al campione con la via di scampo e senza
		for rate in [8_000u32, R] {
			for rumore in [None, Some((Fondo::Bianco, 0.03)), Some((Fondo::Ronzio, 0.03)), Some((Fondo::Marrone, 0.03))] {
				let (a, _) = turno(rate, 1.0, &[(2.0, true), (1.0, false), (2.0, true)], 6.0, rumore);
				assert_eq!(chiude_con(&a, rate, Parametri::default()), chiude_con(&a, rate, senza_via_di_scampo()), "{rate} {rumore:?}");
			}
		}
		let (mut a, _) = turno(R, 1.0, &[(2.0, true), (1.0, false), (2.0, true)], 6.0, None);
		let stanza = fondo(Fondo::Bianco, a.len(), R as i32, STANZA, 11);
		for (x, s) in a.iter_mut().zip(&stanza) {
			*x = (*x - s) / 30.0 + s;
		}
		assert_eq!(chiude_con(&a, R, Parametri::default()), chiude_con(&a, R, senza_via_di_scampo()));
	}

	#[test]
	fn un_passaggio_piano_di_tre_secondi_dentro_il_turno_non_lo_chiude() {
		// due secondi di voce normale, tre a un sesto (-16 dB: sotto il livello di chi parla di più di 8 dB, ma sopra il fondo), due di voce normale
		let (mut a, fine) = turno(R, 1.0, &[(2.0, true), (3.0, true), (2.0, true)], 8.0, None);
		let stanza = fondo(Fondo::Bianco, a.len(), R as i32, STANZA, 11);
		for i in 3 * R as usize..6 * R as usize {
			a[i] = (a[i] - stanza[i]) / 6.0 + stanza[i];
		}
		let c = chiude(&a, R).expect("si chiude");
		assert!(c > fine, "chiuso dentro il passaggio piano: {c} < {fine}");
	}

	#[test]
	fn un_passaggio_piano_di_cinque_secondi_e_il_limite_della_via_di_scampo() {
		// Il limite, scritto: 5 s di voce sotto di più di 8 dB al livello della voce normale, senza una sillaba più forte che azzeri i 4 s, chiudono il turno
		// a metà. L'attesa di prima (1,8 s sotto il fondo) non lo faceva: il passaggio sta molto sopra il fondo. Succede solo in questo caso, e dopo 4 s.
		let (mut a, fine) = turno(R, 1.0, &[(2.0, true), (5.0, true), (2.0, true)], 8.0, None);
		let stanza = fondo(Fondo::Bianco, a.len(), R as i32, STANZA, 11);
		for i in 3 * R as usize..8 * R as usize {
			a[i] = (a[i] - stanza[i]) / 6.0 + stanza[i];
		}
		assert!(chiude_con(&a, R, senza_via_di_scampo()).is_some_and(|c| c > fine), "l'attesa di prima chiudeva alla fine vera");
		assert!(chiude(&a, R).is_some_and(|c| c < fine), "la via di scampo chiude dentro il passaggio piano");
	}

	#[test]
	fn un_colpo_forte_a_meta_turno_non_fa_passare_la_voce_per_silenzio() {
		// 3 s di voce, 1,5 s di un rumore molto più forte (un colpo, una musica), poi 7 s di voce di fila: la voce sta 19 dB sotto il rumore, ma è sempre la
		// stessa voce che ha aperto il turno. Senza il tetto sul livello di riferimento (il livello a cui il turno si è aperto più 6 dB) la via di scampo
		// vedrebbe 4 s di «silenzio» sotto il rumore e chiuderebbe a metà; con il tetto la voce che continua resta voce.
		let (mut a, fine) = turno(R, 1.0, &[(3.0, true), (1.5, false), (7.0, true)], 8.0, None);
		let colpo = fondo(Fondo::Bianco, 24_000, R as i32, 3.0, 5);
		for (x, c) in a[4 * R as usize..4 * R as usize + 24_000].iter_mut().zip(&colpo) {
			*x += c;
		}
		let senza_tetto = Parametri { scampo_tetto_db: 0.0, ..Parametri::default() };
		let secondo = R as usize;
		assert!(chiude_con(&a, R, senza_tetto).is_some_and(|c| c + 2 * secondo < fine), "il testimone: senza il tetto chiude almeno due secondi dentro la voce che continua");
		// una voce a volume perfettamente fermo (il tono di prova) sta sulla soglia: nel peggiore dei casi chiude a un quarto di secondo dalla fine
		assert!(chiude(&a, R).is_some_and(|c| c + secondo / 2 > fine), "con il tetto aspetta (quasi) la fine vera");
	}

	#[test]
	fn con_solo_il_brusio_il_turno_non_comincia() {
		let a = brusio(40 * R as usize, R, 0.03, 77);
		assert_eq!(chiude(&a, R), None);
	}

	#[test]
	fn dopo_la_chiusura_non_dice_piu_niente_e_i_campioni_strani_non_rompono() {
		let (mut a, _) = turno(R, 1.0, &[(2.0, true)], 8.0, None);
		a[3_000] = f32::NAN;
		a[40_000] = f32::INFINITY;
		let mut f = FineParlato::new(R);
		let chiusure = a.chunks(333).filter(|p| f.avanza(p)).count();
		assert_eq!(chiusure, 1);
		assert!(!f.avanza(&a[..16_000]));
		// frequenze e finestre strane non mandano in panico
		for rate in [0u32, 1, 3, 20] {
			let mut f = FineParlato::new(rate);
			f.avanza(&a[..5_000]);
		}
	}
}
