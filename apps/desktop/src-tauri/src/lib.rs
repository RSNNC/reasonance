mod agent;
mod agent_tools;
mod anteprime;
mod api_transport;
mod archivio;
mod audio;
mod chat_file;
mod crash;
mod claude;
mod claude_coda;
mod codex_app_server;
mod da_fuori;
mod dev_server;
/// Diagnosi RAM (#235): strumenti di misura. FUORI dal binario di produzione — si compila solo
/// con `--features diagnostica` (lo usa `dist/reasonance-diag`, non l'app che si installa).
#[cfg(feature = "diagnostica")]
mod diagnostica;
mod files;
mod fine_parlato;
mod graphics;
mod local_server;
mod login;
mod istruzioni;
mod limiti_codex;
mod mcp_inject;
mod chiavi;
mod mcp_server;
mod media;
mod mic;
mod models;
mod notifiche;
mod parole;
mod pilot_bridge;
mod pilot_vision;
mod preview;
mod finestre_nuove;
mod processi;
mod coautore;
mod profili;
mod recipe;
mod registro;
mod ripristino;
mod project;
mod stt;
mod suoni;
mod taglio;
mod tts;
mod updater;
mod versione;
mod verso_i_modelli;
mod webview_guard;

/// Le app lanciate dal menu grafico NON ereditano il PATH della shell di login → `claude`
/// (spesso in ~/.npm-global/bin, nvm, pnpm…) non viene trovato e sembra "non installato".
/// Recuperiamo il PATH da una shell di login+interattiva e aggiungiamo le posizioni comuni.
#[cfg(unix)]
fn ensure_cli_path() {
	let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".to_string());
	// Unix-only, quindi qui `processi` non cambia nulla: ci si passa lo stesso, perché «tutti gli
	// spawn nascono da un posto solo» vale solo se non ha eccezioni (vedi il test d'architettura).
	if let Ok(out) = crate::processi::comando_std(&shell)
		.args(["-lic", "printf '%s' \"$PATH\""])
		.output()
	{
		let p = String::from_utf8_lossy(&out.stdout);
		let p = p.trim();
		if p.contains('/') {
			// SAFETY: siamo all'inizio di `run()`, prima che Tauri, GTK e tokio creino thread: il processo
			// ne ha uno solo, quindi nessuno legge l'ambiente mentre lo cambiamo (edition 2024).
			unsafe { std::env::set_var("PATH", p) };
		}
	}
	if let Ok(home) = std::env::var("HOME") {
		let current = std::env::var("PATH").unwrap_or_default();
		let mut parts: Vec<String> =
			current.split(':').filter(|s| !s.is_empty()).map(String::from).collect();
		for extra in [
			format!("{home}/.npm-global/bin"),
			format!("{home}/.local/bin"),
			format!("{home}/.bun/bin"),
			format!("{home}/.deno/bin"),
			"/usr/local/bin".to_string(),
			"/opt/homebrew/bin".to_string(),
		] {
			if std::path::Path::new(&extra).is_dir() && !parts.iter().any(|p| p == &extra) {
				parts.push(extra);
			}
		}
		// SAFETY: siamo all'inizio di `run()`, prima che Tauri, GTK e tokio creino thread: il processo
		// ne ha uno solo, quindi nessuno legge l'ambiente mentre lo cambiamo (edition 2024).
		unsafe { std::env::set_var("PATH", parts.join(":")) };
	}
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
	// Su Wayland+NVIDIA la via consigliata (e senza costo di performance) è togliere l'explicit sync.
	#[cfg(target_os = "linux")]
	if std::path::Path::new("/sys/module/nvidia").exists()
		&& std::env::var_os("__NV_DISABLE_EXPLICIT_SYNC").is_none()
	{
		// SAFETY: siamo all'inizio di `run()`, prima che Tauri, GTK e tokio creino thread: il processo
		// ne ha uno solo, quindi nessuno legge l'ambiente mentre lo cambiamo (edition 2024).
		unsafe { std::env::set_var("__NV_DISABLE_EXPLICIT_SYNC", "1") };
	}

	// La voce su Linux: senza un cookie di Pulse l'host Pulse di cpal non si collega e ripiega su ALSA (#427, `audio.rs`).
	audio::prepara_il_cookie_di_pulse();

	// Grafica della webview: la rete di sicurezza NVIDIA (finestra bianca) e la scelta dell'utente
	// sull'accelerazione sono DUE cose diverse, con DUE variabili diverse — e stanno tutte in
	// `graphics.rs`, che è l'unico posto dove questa faccenda si decide. Va fatto QUI, prima che
	// WebKit nasca: quando il frontend sarà vivo per dirci cosa preferisce l'utente, sarà già tardi
	// (ed è per questo che cambiare l'interruttore richiede un riavvio).
	graphics::apply_startup_preference();

	// Titlebar: è CUSTOM (decorations:false in tauri.conf + barra disegnata nel webview), coerente
	// su tutti gli OS. Il vecchio `GTK_CSD=0` è stato rimosso: era X11-only, inefficace su Wayland
	// (tao non negozia la SSD di KWin — tao#1122), e la barra ora la disegniamo noi.

	// App lanciata dal menu → PATH minimale: recupera il PATH della shell così `claude` è trovato.
	#[cfg(unix)]
	ensure_cli_path();

	// `mut` usato solo quando i plugin win/mac vengono aggiunti (cfg sotto); su Linux resta invariato.
	#[allow(unused_mut)]
	let mut builder = tauri::Builder::default()
		// #404: l'istanza unica va registrata PER PRIMA (guida del plugin). Una seconda `reasonance <cartella>` non apre
		// un'altra finestra: passa i suoi argomenti a questa ed esce.
		.plugin(tauri_plugin_single_instance::init(|app, argomenti, cartella| {
			da_fuori::seconda_chiamata(app, argomenti, cartella);
		}))
		.plugin(tauri_plugin_opener::init())
		.plugin(tauri_plugin_http::init())
		.plugin(tauri_plugin_dialog::init())
		// #58: fallback per l'incolla-immagine (su Linux/WebKitGTK <2.52 il DOM paste torna
		// vuoto). Il gating a Linux vive nel frontend; qui il plugin è cross-platform.
		.plugin(tauri_plugin_clipboard_manager::init())
		// Notifiche del sistema (#355): il plugin le mostra, `notifiche.rs` decide quando e dove portano il clic.
		.plugin(tauri_plugin_notification::init());

	// Auto-update INTEGRATO di Tauri su Windows/macOS (bundle NSIS/dmg: no self-replace). Su Linux
	// resta il nostro updater custom (updater.rs, binario nudo). Stessa chiave minisign.
	#[cfg(any(target_os = "windows", target_os = "macos"))]
	{
		builder = builder
			.plugin(tauri_plugin_updater::Builder::new().build())
			.plugin(tauri_plugin_process::init());
	}

	builder
		// #235: la diagnosi della RAM. NON è nel binario che si installa — vive solo dietro la feature
		// `diagnostica`, che compila `dist/reasonance-diag`. In produzione questi due hook sono vuoti.
		.setup(|app| {
			// La finestra principale nasce qui e non da `tauri.conf.json` (`create: false`), perché le serve il gancio delle finestre
			// nuove (#429): «Apri il collegamento in una nuova finestra» e `window.open` non cadono più in silenzio.
			let conf = app
				.config()
				.app
				.windows
				.iter()
				.find(|w| w.label == "main")
				.cloned()
				.ok_or("manca la finestra principale in tauri.conf.json")?;
			let handle = app.handle().clone();
			tauri::WebviewWindowBuilder::from_config(app.handle(), &conf)?
				.on_new_window(move |url, _| finestre_nuove::chiesta(&handle, url))
				.build()?;
			// I crash (#414): da qui un panico lascia `ultimo-crash.json` prima di chiudere l'app (il registro e
			// «Segnala» alla riapertura). Il prima possibile, ma dopo l'istanza unica: una seconda chiamata esce prima.
			if let Some(cartella) = crash::cartella(app.handle()) {
				crash::installa(cartella);
			}
			// Il ponte dei browser tool (#249) emette l'evento verso l'iframe da questo handle.
			pilot_bridge::init(app.handle().clone());
			// Le chiavi che l'AI chiede (#398) arrivano all'interfaccia da questo handle.
			chiavi::init(app.handle().clone());
			// Il clic su una notifica del sistema (#355): va ascoltato prima che parta la prima.
			notifiche::ascolta_i_clic(app.handle());
			// Server MCP di loopback che porta gli stessi tool alle CLI (#249 fetta 3a). Best-effort:
			// se non parte, il canale API funziona lo stesso; le CLI non vedrebbero i browser tool.
			tauri::async_runtime::spawn(async {
				if let Err(e) = mcp_server::start().await {
					eprintln!("[mcp] avvio del server browser tool fallito: {e}");
				}
			});
			#[cfg(feature = "diagnostica")]
			diagnostica::applica(app.handle());
			Ok(())
		})
		// Il CSS di diagnosi va iniettato QUI, quando il documento è appena nato e non ha ancora
		// disegnato niente. Iniettarlo dopo è inutile: WebKit alloca i buffer al primo disegno e non
		// li restituisce più — nascondere l'interfaccia a posteriori non libera un solo megabyte.
		.on_page_load(|_webview, _payload| {
			#[cfg(feature = "diagnostica")]
			if matches!(_payload.event(), tauri::webview::PageLoadEvent::Started) {
				diagnostica::su_inizio_pagina(&_webview);
			}
		})
		.manage(agent::AgentState::default())
		.manage(login::LoginState::default())
		.manage(api_transport::session::ApiTransportState::default())
		.manage(local_server::LocalServerState::default())
		.manage(local_server::PassatoServerState::default())
		.manage(dev_server::DevServerState::default())
		.manage(models::ScaricoVoce::default())
		.manage(tts::TtsState::default())
		.manage(mic::MicState::default())
		.manage(notifiche::NotificheState::default())
		.manage(da_fuori::DaFuoriState::dall_avvio())
		// La finestra torna in primo piano: le notifiche ancora esposte non servono più (#355).
		.on_window_event(|finestra, evento| {
			if finestra.label() == "main" && matches!(evento, tauri::WindowEvent::Focused(true)) {
				notifiche::finestra_tornata_in_primo_piano(tauri::Manager::app_handle(finestra));
			}
			// chiusa la principale, la pagina staccata non resta da sola (#428)
			if finestra.label() == "main" && matches!(evento, tauri::WindowEvent::Destroyed) {
				preview::chiudi_con_la_principale(tauri::Manager::app_handle(finestra));
			}
		})
		.invoke_handler(tauri::generate_handler![
			claude::cli_detect,
			claude::cli_access,
			claude::cli_models,
			limiti_codex::cli_limiti,
			profili::cli_profili,
			profili::cli_profilo_nuovo,
			profili::cli_profilo_nome,
			profili::cli_profilo_togli,
			profili::cli_account,
			login::cli_login_start,
			login::cli_login_answer,
			login::cli_login_cancel,
			login::cli_login_key,
			login::cli_key_forget,
			login::cli_login_terminal,
			agent::agent_start,
			agent::agent_send,
			agent::agent_cancel_message,
			agent::agent_steer,
			agent::agent_stop,
			agent::agent_interrupt,
			agent::agent_set_model,
			agent::agent_set_effort,
			ripristino::ripristino_fotografa,
			ripristino::ripristino_anteprima,
			ripristino::ripristino_applica,
			ripristino::ripristino_albero,
			ripristino::ripristino_leggi,
			ripristino::ripristino_foto_adesso,
			ripristino::ripristino_figurina,
			api_transport::key::provider_set_key,
			api_transport::key::provider_key_status,
			api_transport::key::provider_clear_key,
			api_transport::key::provider_models,
			api_transport::key::provider_custom_base,
			api_transport::session::api_agent_start,
			api_transport::session::api_agent_send,
			api_transport::session::api_agent_stop,
			project::pick_project_folder,
			project::project_create,
			project::project_rename,
			project::project_delete,
			archivio::archivio_carica,
			archivio::archivio_salva_chat,
			archivio::archivio_elimina_chat,
			archivio::archivio_salva_bozze,
			archivio::archivio_allegato,
			archivio::archivio_migra,
			project::project_root_get,
			project::project_root_set,
			files::files_list,
			files::files_read,
			files::files_trova,
			files::files_immagine,
			files::files_apri_fuori,
			files::files_mostra_nella_cartella,
			files::cartella_c_e,
			chat_file::chat_file_scrivi,
			anteprime::anteprima_pdf,
			anteprime::anteprima_foglio,
			anteprime::anteprima_word,
			media::read_image_path,
			media::read_attachment_path,
			preview::preview_detach,
			preview::preview_close,
			local_server::preview_serve,
			local_server::preview_serve_stop,
			local_server::preview_serve_punto,
			local_server::preview_serve_punto_stop,
			pilot_vision::pilot_capture,
			pilot_bridge::pilot_result,
			mcp_server::strumenti_anteprima_attivi,
			chiavi::chiave_rispondi,
			dev_server::dev_server_find,
			dev_server::dev_server_suggest,
			dev_server::dev_server_start,
			dev_server::dev_server_stop,
			graphics::graphics_get,
			graphics::graphics_set,
			graphics::graphics_restart,
			updater::updater_uses_tauri,
			updater::updater_gestito_dal_sistema,
			updater::check_update,
			updater::apply_update,
			updater::riavvia_app,
			updater::chiudi_tutte_le_cli,
			models::voice_system_capability,
			models::voice_model_list,
			models::voice_model_download,
			models::voice_model_download_cancel,
			models::voice_model_delete,
			stt::voice_transcribe_file,
			mic::voice_dictation_start,
			mic::voice_dictation_stop,
			mic::voice_dictation_cancel,
			suoni::suoni_cosa_manca,
			notifiche::notifica_sistema,
			da_fuori::da_fuori_iniziale,
			parole::parole_imposta_lingua,
			registro::registro_salva,
			registro::registro_carica,
			registro::registro_aggiungi,
			crash::crash_precedente,
			tts::tts_speak,
			tts::tts_stop
		])
		.build(tauri::generate_context!())
		.expect("errore nell'avvio dell'applicazione Tauri")
		.run(|app, evento| {
			if let tauri::RunEvent::Exit = evento {
				spegni_all_uscita(app);
			}
		});
}

/// Chiusa l'app (la × della barra, Alt F4, l'ultima finestra), niente resta acceso a nome suo: le CLI degli agenti con i loro alberi
/// (un'AI al lavoro continuerebbe a spendere a finestra chiusa) e il server del progetto avviato da «Avvia il progetto» («lo spengo
/// quando chiudi»). L'uscita di Tauri non fa scattare il `kill_on_drop` di tokio (giornata tipo, #426, 18/12/2026).
fn spegni_all_uscita(app: &tauri::AppHandle) {
	use tauri::Manager;
	app.state::<agent::AgentState>().abbatti_tutte();
	dev_server::spegni_all_uscita(&app.state::<dev_server::DevServerState>());
}

#[cfg(test)]
mod comandi_e_permessi {
	//! Ogni comando dell'app (`generate_handler!` qui sopra) è permesso alla finestra principale: in `build.rs`, che genera
	//! i permessi `allow-<comando>`, e in `capabilities/default.json`. Un comando dimenticato funziona nel computer finto
	//! delle prove e nell'app vera è rifiutato («<comando> not allowed. Command not found»): è successo con il punto di
	//! ripristino (#353, 07/11/2026), trovato dalla prova dell'app vera. `preview_event` è fuori apposta (vedi `build.rs`).
	const LIB: &str = include_str!("lib.rs");
	const BUILD: &str = include_str!("../build.rs");
	const CAPACITA: &str = include_str!("../capabilities/default.json");

	fn comandi() -> Vec<String> {
		let inizio = LIB.find("generate_handler![").expect("il generate_handler") + "generate_handler![".len();
		let fine = inizio + LIB[inizio..].find("])").expect("la fine del generate_handler");
		LIB[inizio..fine]
			.split(',')
			.filter_map(|pezzo| {
				let riga = pezzo.lines().map(str::trim).filter(|r| !r.is_empty() && !r.starts_with("//") && !r.starts_with("#[")).last()?;
				Some(riga.rsplit("::").next()?.to_string())
			})
			.collect()
	}

	#[test]
	fn ogni_comando_e_permesso_alla_finestra() {
		let tutti = comandi();
		assert!(tutti.len() > 50, "il generate_handler non si legge più: {tutti:?}");
		assert!(tutti.iter().any(|c| c == "ripristino_applica"));
		let da_permettere = tutti.iter().filter(|c| *c != "preview_event");
		let senza_build: Vec<_> = da_permettere.clone().filter(|c| !BUILD.contains(&format!("\"{c}\""))).collect();
		let senza_capacita: Vec<_> = da_permettere
			.filter(|c| !CAPACITA.contains(&format!("\"allow-{}\"", c.replace('_', "-"))))
			.collect();
		assert!(
			senza_build.is_empty() && senza_capacita.is_empty(),
			"comandi non permessi — build.rs: {senza_build:?}; capabilities/default.json: {senza_capacita:?}"
		);
	}
}
