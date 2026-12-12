//! **Notifiche del sistema (#355):** un turno finito, fermo per un errore o per il limite d'uso, detto da una notifica
//! del sistema operativo **solo se la finestra non è in primo piano**; un clic sulla notifica riporta la finestra
//! davanti, sulla chat giusta.
//!
//! Chi fa che cosa:
//! - **La schermata** compone le parole (il nome del lavoro, che cosa è successo: `src/lib/notifiche.ts`) e chiede la
//!   notifica con `notifica_sistema`. È l'unica porta: alla finestra non è concesso nessun permesso del plugin che
//!   mostra notifiche (`capabilities/default.json`), quindi un testo non passa mai di qui senza essere ripulito e senza
//!   il limite di frequenza.
//! - **Questo modulo** decide, in Rust, se la notifica serve (la finestra è in primo piano? ne sono già partite troppe?),
//!   ripulisce i testi, la mostra con `tauri-plugin-notification` e, al clic, porta la finestra davanti e dice alla
//!   schermata quale chat aprire (`notifica-apri`).
//! - **Il primo piano** si chiede alla finestra (`is_focused`), non alla pagina: `document.hasFocus()` e
//!   `visibilitychange` di WebKitGTK sono poco affidabili su Wayland.
//!
//! Che cosa il sistema può rifiutare, e non possiamo cambiarlo:
//! - **Wayland (GNOME)**: portare una finestra davanti senza un «activation token» può essere negato dal gestore delle
//!   finestre, che allora mostra «Reasonance è pronta» invece di portarla avanti. La chat giusta si apre lo stesso.
//! - **Windows**: il clic arriva solo mentre la notifica è sullo schermo, non dopo che è passata al Centro notifiche; e
//!   fuori da un'app installata (in sviluppo) la notifica porta il nome di PowerShell.
//! - **Non disturbare**: lo rispetta il sistema, perché la notifica è normale (mai «critica») e non porta suono.

use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

/// L'evento che la finestra principale riceve quando si clicca una notifica: porta l'id della chat da aprire.
pub const EVENTO_APRI: &str = "notifica-apri";
/// La chiave, nei dati della notifica, che ricorda a quale chat appartiene.
const CHIAVE_CHAT: &str = "chat";
/// L'etichetta della finestra principale (`capabilities/default.json`, `webview_guard.rs`).
const FINESTRA: &str = "main";

/// Quanto può essere lungo ciò che si scrive in una notifica: i sistemi tagliano da soli, ma a modo loro.
const MAX_TITOLO: usize = 80;
const MAX_TESTO: usize = 160;
/// Gli id delle chat sono UUID o `chat-<numeri>`: niente altro passa come «chat da aprire».
const MAX_ID_CHAT: usize = 100;

/// Il limite di frequenza: per chat (un turno può dire due cose di fila, un errore e la fine) e in tutto.
const STESSA_CHAT: Duration = Duration::from_secs(8);
const FINESTRA_DEL_CONTO: Duration = Duration::from_secs(60);
const MAX_NELLA_FINESTRA: usize = 5;

/// Ciò che la schermata chiede.
#[derive(Deserialize, Debug, Clone)]
pub struct Richiesta {
	pub titolo: String,
	pub testo: String,
	/// L'id della chat a cui riporta il clic.
	pub chat: String,
}

/// Che cosa è successo alla richiesta. La schermata lo ignora; le prove no.
#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Esito {
	/// La notifica è partita.
	Mostrata,
	/// La finestra è in primo piano: la persona sta guardando, non serve.
	InPrimoPiano,
	/// Troppe notifiche in poco tempo (o la stessa chat appena avvisata).
	TroppoPresto,
	/// Niente da dire dopo la ripulita, o una chat che non è un id.
	Vuota,
}

/// Il conto delle notifiche partite, per il limite di frequenza.
#[derive(Default)]
pub struct Limite {
	partite: VecDeque<(Instant, String)>,
}

impl Limite {
	/// `true` se questa notifica può partire adesso; in quel caso la mette in conto.
	pub fn concedi(&mut self, chat: &str, adesso: Instant) -> bool {
		while let Some((quando, _)) = self.partite.front() {
			if adesso.saturating_duration_since(*quando) > FINESTRA_DEL_CONTO {
				self.partite.pop_front();
			} else {
				break;
			}
		}
		let stessa_chat = self
			.partite
			.iter()
			.any(|(quando, c)| c == chat && adesso.saturating_duration_since(*quando) < STESSA_CHAT);
		if stessa_chat || self.partite.len() >= MAX_NELLA_FINESTRA {
			return false;
		}
		self.partite.push_back((adesso, chat.to_string()));
		true
	}
}

#[derive(Default)]
pub struct NotificheState {
	limite: Mutex<Limite>,
}

/// Il testo di una notifica ripulito: una riga sola, senza caratteri di controllo né di direzione del testo (che
/// invertirebbero ciò che si legge), senza `<` e `>` (alcuni sistemi leggono nel corpo un po' di HTML: un titolo di chat
/// scritto dalla persona, o incollato da un'altra parte, non deve diventare un grassetto o un collegamento), tagliato con
/// «…» se è troppo lungo. Vuoto se non resta niente da leggere.
pub fn pulisci(grezzo: &str, massimo: usize) -> String {
	let mut fuori = String::with_capacity(grezzo.len().min(massimo * 4));
	let mut spazio_in_attesa = false;
	for c in grezzo.chars() {
		let da_spazio = c.is_whitespace() || c.is_control();
		if da_spazio {
			spazio_in_attesa = !fuori.is_empty();
			continue;
		}
		if is_di_formato(c) || c == '<' || c == '>' {
			continue;
		}
		if spazio_in_attesa {
			fuori.push(' ');
			spazio_in_attesa = false;
		}
		fuori.push(c);
	}
	if fuori.chars().count() <= massimo {
		return fuori;
	}
	let mut tagliato: String = fuori.chars().take(massimo.saturating_sub(1)).collect();
	while tagliato.ends_with(' ') {
		tagliato.pop();
	}
	tagliato.push('…');
	tagliato
}

/// I caratteri «invisibili» di formato: spazi di larghezza zero, segni di direzione, selettori di variante del testo.
fn is_di_formato(c: char) -> bool {
	matches!(c,
		'\u{00AD}' | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2064}'
		| '\u{2066}'..='\u{206F}' | '\u{FEFF}' | '\u{FFF9}'..='\u{FFFB}'
	)
}

/// Un id di chat che si può rimandare alla schermata.
pub fn id_chat_valido(id: &str) -> bool {
	!id.is_empty()
		&& id.len() <= MAX_ID_CHAT
		&& id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// La decisione, senza finestra e senza sistema: la prova la guarda da sola. `Ok` = la notifica da mostrare
/// (titolo, testo, chat), `Err` = perché no. Una notifica negata perché la finestra è davanti non entra nel conto del
/// limite (non è partita).
pub fn decidi(
	in_primo_piano: bool,
	richiesta: &Richiesta,
	limite: &mut Limite,
	adesso: Instant,
) -> Result<(String, String, String), Esito> {
	let titolo = pulisci(&richiesta.titolo, MAX_TITOLO);
	let testo = pulisci(&richiesta.testo, MAX_TESTO);
	if titolo.is_empty() || !id_chat_valido(&richiesta.chat) {
		return Err(Esito::Vuota);
	}
	if in_primo_piano {
		return Err(Esito::InPrimoPiano);
	}
	if !limite.concedi(&richiesta.chat, adesso) {
		return Err(Esito::TroppoPresto);
	}
	Ok((titolo, testo, richiesta.chat.clone()))
}

/// La finestra principale è in primo piano? Se il sistema non sa dirlo, no: meglio una notifica in più che un lavoro lungo
/// finito senza che nessuno lo sappia (è il problema della #355).
fn finestra_in_primo_piano(app: &AppHandle) -> bool {
	app.get_webview_window(FINESTRA).and_then(|w| w.is_focused().ok()).unwrap_or(false)
}

/// Mostra la notifica del sistema per un turno finito, fermo o al limite, se la finestra non è in primo piano.
#[tauri::command]
pub fn notifica_sistema(
	webview: tauri::Webview,
	app: AppHandle,
	stato: tauri::State<'_, NotificheState>,
	richiesta: Richiesta,
) -> Result<Esito, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let (titolo, testo, chat) = {
		let mut limite = stato.limite.lock().unwrap_or_else(|e| e.into_inner());
		match decidi(finestra_in_primo_piano(&app), &richiesta, &mut limite, Instant::now()) {
			Ok(x) => x,
			Err(esito) => return Ok(esito),
		}
	};
	let mut notifica = app.notification().builder().title(titolo).extra(CHIAVE_CHAT, chat);
	if !testo.is_empty() {
		notifica = notifica.body(testo);
	}
	notifica.show().map_err(|e| e.to_string())?;
	Ok(Esito::Mostrata)
}

/// Porta la finestra principale davanti: se era ridotta a icona o nascosta la riapre, poi chiede il fuoco. Su Wayland
/// l'ultimo passo può essere negato dal sistema (vedi sopra); gli altri due no.
pub(crate) fn porta_davanti(app: &AppHandle) {
	if let Some(finestra) = app.get_webview_window(FINESTRA) {
		let _ = finestra.unminimize();
		let _ = finestra.show();
		let _ = finestra.set_focus();
	}
}

/// Il clic sulla notifica: finestra davanti e, se la notifica era di una chat, la schermata la apre. Da chiamare una volta,
/// all'avvio, prima che parta la prima notifica (il plugin racconta i clic solo di quelle venute dopo).
pub fn ascolta_i_clic(app: &AppHandle) {
	let app = app.clone();
	let registrato = app.clone().notification().on_action(move |azione| {
		// «tap» = il clic sulla notifica; i pulsanti non ne abbiamo
		if azione.action_id() != "tap" {
			return;
		}
		porta_davanti(&app);
		let chat = azione
			.notification()
			.and_then(|n| n.extra().get(CHIAVE_CHAT))
			.and_then(|v| v.as_str())
			.filter(|id| id_chat_valido(id));
		if let Some(chat) = chat {
			let _ = app.emit_to(FINESTRA, EVENTO_APRI, chat);
		}
	});
	if let Err(e) = registrato {
		eprintln!("[notifiche] il clic sulle notifiche non si ascolta: {e}");
	}
}

/// La finestra è tornata in primo piano: le notifiche ancora esposte non servono più (il lavoro è sotto gli occhi).
/// Solo su Linux il sistema permette di toglierle; altrove questo non fa niente.
pub fn finestra_tornata_in_primo_piano(app: &AppHandle) {
	let _ = app.notification().remove_all_active();
}

#[cfg(test)]
mod tests {
	use super::*;

	fn richiesta(titolo: &str, testo: &str, chat: &str) -> Richiesta {
		Richiesta { titolo: titolo.into(), testo: testo.into(), chat: chat.into() }
	}

	#[test]
	fn il_testo_e_una_riga_sola_senza_segni_di_controllo() {
		assert_eq!(pulisci("  Claude\n ha\tfinito \r\n", 80), "Claude ha finito");
		// un carattere di controllo separa le parole, non le incolla
		assert_eq!(pulisci("a\u{0}b\u{7}c", 80), "a b c");
	}

	#[test]
	fn i_segni_di_direzione_e_gli_spazi_invisibili_si_tolgono() {
		// RLO inverte ciò che segue: «finito» si leggerebbe «otinif»
		assert_eq!(pulisci("Claude \u{202E}otinif\u{202C} \u{200B}ok\u{FEFF}", 80), "Claude otinif ok");
	}

	#[test]
	fn niente_html_nel_corpo() {
		let p = pulisci("Sito <b>pronto</b> <a href=\"https://x.example\">clicca</a>", 80);
		assert!(!p.contains('<') && !p.contains('>'), "{p}");
		assert_eq!(p, "Sito bpronto/b a href=\"https://x.example\"clicca/a");
	}

	#[test]
	fn il_testo_lungo_si_taglia_con_i_puntini_senza_spezzare_le_lettere() {
		let lungo = "è".repeat(200);
		let p = pulisci(&lungo, 10);
		assert_eq!(p.chars().count(), 10);
		assert!(p.ends_with('…'));
		assert_eq!(pulisci("corto", 10), "corto");
		// niente spazio prima dei puntini
		assert_eq!(pulisci("ciao mondo grande", 11), "ciao mondo…");
	}

	#[test]
	fn dopo_la_pulizia_puo_non_restare_niente() {
		assert_eq!(pulisci(" \n\t\u{200B}<>", 80), "");
	}

	#[test]
	fn solo_gli_id_di_chat_veri_passano() {
		assert!(id_chat_valido("0b9f5e2c-1a4d-4c7e-8d3a-5f6b7c8d9e0f"));
		assert!(id_chat_valido("chat-1234-5678"));
		assert!(!id_chat_valido(""));
		assert!(!id_chat_valido("../../etc/passwd"));
		assert!(!id_chat_valido("a b"));
		assert!(!id_chat_valido(&"a".repeat(MAX_ID_CHAT + 1)));
	}

	#[test]
	fn con_la_finestra_davanti_non_parte_niente_e_non_entra_nel_conto() {
		let mut l = Limite::default();
		let t0 = Instant::now();
		let r = richiesta("Claude ha finito in Pagina", "", "c1");
		assert_eq!(decidi(true, &r, &mut l, t0), Err(Esito::InPrimoPiano));
		// la stessa chat un attimo dopo, con la finestra dietro: parte (la prima non è mai partita)
		assert!(decidi(false, &r, &mut l, t0 + Duration::from_secs(1)).is_ok());
	}

	#[test]
	fn senza_titolo_o_con_una_chat_falsa_non_parte() {
		let mut l = Limite::default();
		let t0 = Instant::now();
		assert_eq!(decidi(false, &richiesta("<>", "x", "c1"), &mut l, t0), Err(Esito::Vuota));
		assert_eq!(decidi(false, &richiesta("ok", "x", "../c"), &mut l, t0), Err(Esito::Vuota));
	}

	#[test]
	fn la_stessa_chat_non_si_avvisa_due_volte_di_fila() {
		let mut l = Limite::default();
		let t0 = Instant::now();
		assert!(l.concedi("c1", t0));
		assert!(!l.concedi("c1", t0 + Duration::from_secs(3)));
		// un'altra chat sì
		assert!(l.concedi("c2", t0 + Duration::from_secs(3)));
		// passato il tempo, la prima di nuovo
		assert!(l.concedi("c1", t0 + STESSA_CHAT + Duration::from_secs(1)));
	}

	#[test]
	fn non_piu_di_cinque_notifiche_al_minuto() {
		let mut l = Limite::default();
		let t0 = Instant::now();
		for i in 0..MAX_NELLA_FINESTRA {
			assert!(l.concedi(&format!("c{i}"), t0 + Duration::from_secs(i as u64)), "la {i}");
		}
		assert!(!l.concedi("nuova", t0 + Duration::from_secs(10)));
		// scaduto il minuto della prima, c'è di nuovo posto
		assert!(l.concedi("nuova", t0 + FINESTRA_DEL_CONTO + Duration::from_secs(1)));
	}

	#[test]
	fn il_limite_dice_troppo_presto_e_la_notifica_non_parte() {
		let mut l = Limite::default();
		let t0 = Instant::now();
		let r = richiesta("Claude ha finito in Pagina", "In 12 secondi", "c1");
		let (titolo, testo, chat) = decidi(false, &r, &mut l, t0).expect("la prima parte");
		assert_eq!((titolo.as_str(), testo.as_str(), chat.as_str()), ("Claude ha finito in Pagina", "In 12 secondi", "c1"));
		assert_eq!(decidi(false, &r, &mut l, t0 + Duration::from_secs(2)), Err(Esito::TroppoPresto));
	}
}
