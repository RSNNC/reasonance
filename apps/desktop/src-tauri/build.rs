// ATTENZIONE — perché questo file non è più il `tauri_build::build()` di default.
//
// Aggiungere ANCHE UN SOLO permesso all'app (la nostra `permissions/preview-event.toml`,
// necessaria alla capability `preview-remote` confinata) fa scattare in Tauri il flag interno
// `has_app_manifest = true`. Da quel momento Tauri smette di applicare il "permissive default"
// ai comandi locali dell'app e passa alla modalità **allow-list**: OGNI comando invocato dalla
// webview deve essere esplicitamente permesso da una capability, altrimenti a runtime viene
// rifiutato con «Command <x> not allowed by ACL» (tracciato in tauri 2.11.5
// `webview/mod.rs::on_message`, confermato in `gen/schemas/acl-manifests.json`).
//
// Perciò dobbiamo (1) far autogenerare i permessi `allow-<comando>` per TUTTI i comandi dell'app
// via `AppManifest::commands([...])`, e (2) concederli alla finestra `main` in
// `capabilities/default.json`. L'unico comando volutamente ESCLUSO è `preview_event`: resta
// governato solo da `permissions/preview-event.toml` e concesso solo alla capability
// `preview-remote` (webview d'anteprima, origine remota loopback) — così NON è invocabile da main.
//
// L'elenco DEVE restare allineato a `invoke_handler![...]` in `src/lib.rs`: se aggiungi/rimuovi un
// comando lì, aggiornalo qui e in `capabilities/default.json` (gli id sono `allow-<comando con _→->`).
fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            // claude / multi-CLI
            "claude_detect",
            "cli_detect",
            "cli_access",
            "cli_models",
            // i limiti dell'abbonamento di Codex prima del primo messaggio (#354)
            "cli_limiti",
            // gli account della stessa AI (#373)
            "cli_profili",
            "cli_profilo_nuovo",
            "cli_profilo_nome",
            "cli_profilo_togli",
            "cli_account",
            "cli_login_start",
            "cli_login_answer",
            "cli_login_cancel",
            "cli_login_key",
            "cli_key_forget",
            "cli_login_terminal",
            // agente (transport CLI)
            "agent_start",
            "agent_send",
            "agent_cancel_message",
            "agent_steer",
            "agent_stop",
            "agent_interrupt",
            "agent_set_model",
            "agent_set_effort",
            // il punto di ripristino dei file del progetto (#353)
            "ripristino_fotografa",
            "ripristino_anteprima",
            "ripristino_applica",
            // guardare com'era (#387): l'albero e i file di un punto, la foto di fine turno e le figurine
            "ripristino_albero",
            "ripristino_leggi",
            "ripristino_foto_adesso",
            "ripristino_figurina",
            // provider API (chiavi + sessione)
            "provider_set_key",
            "provider_key_status",
            "provider_clear_key",
            "provider_models",
            "provider_custom_base",
            "api_agent_start",
            "api_agent_send",
            "api_agent_stop",
            // auth / oauth / keychain
            "oauth_start_loopback",
            "oauth_cancel_loopback",
            "keychain_set",
            "keychain_get",
            "keychain_delete",
            "save_to_downloads",
            // progetti / file
            "pick_project_folder",
            // il registro (D23, #384)
            "registro_salva",
            "registro_carica",
            "registro_aggiungi",
            // il crash dell'ultima volta (#414)
            "crash_precedente",
            "read_project_files",
            "project_create",
            "project_rename",
            "project_delete",
            "project_root_get",
            "project_root_set",
            // archivio delle chat su disco (#308 P-03)
            "archivio_carica",
            "archivio_salva_chat",
            "archivio_elimina_chat",
            "archivio_salva_bozze",
            "archivio_allegato",
            "archivio_migra",
            "files_list",
            "files_read",
            "files_trova",
            "files_immagine",
            "files_apri_fuori",
            "files_mostra_nella_cartella",
            "cartella_c_e",
            // il file della chat dentro il progetto (#345)
            "chat_file_scrivi",
            // le anteprime di PDF, Word, fogli e CSV (#388)
            "anteprima_pdf",
            "anteprima_foglio",
            "anteprima_word",
            "read_image_path",
            "read_attachment_path",
            // anteprima
            "preview_detach",
            "preview_close",
            // server dell'anteprima (serve la cartella o fa da reverse-proxy)
            "preview_serve",
            "preview_serve_stop",
            "preview_serve_punto",
            "preview_serve_punto_stop",
            // pilota dell'anteprima (#249): cattura nativa + esito delle azioni browser
            "pilot_capture",
            "pilot_result",
            "strumenti_anteprima_attivi",
            // le chiavi che l'AI chiede (#398): la risposta della persona
            "chiave_rispondi",
            // dev-server del progetto (rilevamento per cwd + avvio/arresto)
            "dev_server_find",
            "dev_server_suggest",
            "dev_server_start",
            "dev_server_stop",
            // accelerazione grafica (letta all'avvio, cambiabile da Opzioni → riavvio)
            "graphics_get",
            "graphics_set",
            "graphics_restart",
            // updater
            "updater_uses_tauri",
            "updater_gestito_dal_sistema",
            "check_update",
            "apply_update",
            "riavvia_app",
            "chiudi_tutte_le_cli",
            // voce (STT/TTS/modelli)
            "voice_system_capability",
            "voice_model_list",
            "voice_model_download",
            "voice_model_download_cancel",
            "voice_model_delete",
            "voice_transcribe_file",
            "voice_dictation_start",
            "voice_dictation_stop",
            "voice_dictation_cancel",
            "suoni_cosa_manca",
            // le notifiche del sistema (#355)
            "notifica_sistema",
            "da_fuori_iniziale",
            // la lingua dell'interfaccia, detta al lato Rust (#383)
            "parole_imposta_lingua",
            "tts_speak",
            "tts_stop",
        ])),
    )
    .expect("tauri_build failed");
}
