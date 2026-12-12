/**
 * Bridge verso il **server dell'Anteprima** (Rust, crate `preview-server`).
 *
 * L'anteprima non usa più una webview NATIVA: su Linux non si posiziona (Tauri #10420/#13071 — le
 * webview figlie vengono impilate da GTK; `build_as_child` è documentata «Linux X11 Only», e noi
 * siamo su Wayland). La webview nativa serviva solo a iniettare il bridge in una pagina di ALTRA
 * origine — cosa che un `<iframe>` non può fare.
 *
 * Adesso **la pagina la serviamo noi** e le infiliamo il bridge nell'HTML mentre passa. Così il
 * problema dell'origine sparisce alla radice e l'anteprima torna a essere un normale `<iframe>`,
 * posizionato dal CSS, identico su tutti i sistemi. Due modi:
 *
 *  - `serveFolder(path)`  → sito statico (la cartella che l'agente ha appena scritto);
 *  - `serveUpstream(url)` → **reverse-proxy** a un dev-server (vite/next) o a un sito in cloud, con
 *                           relay del WebSocket così l'hot-reload continua a funzionare.
 *
 * L'iframe punta SEMPRE al nostro server loopback, mai al sito remoto → è cross-origin rispetto
 * all'app, quindi la pagina non può raggiungere l'IPC di Tauri (la capability `remote` e il comando
 * `preview_event` sono stati rimossi).
 *
 * `previewBridgeSource` resta l'unica fonte di verità del bridge (qui in TS): il Rust si limita a
 * iniettarlo. `invoke` è iniettabile → testabile con un finto.
 */
import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { previewBridgeSource } from './edit-bridge';
import { registra, registraErrore } from '../registro.svelte';
import { m } from '../paraglide/messages.js';

type Invoke = typeof tauriInvoke;

/** Un dev-server acceso che appartiene alla cartella del progetto (chiunque l'abbia avviato). */
export interface DevServer {
	readonly pid: number;
	readonly port: number;
	readonly url: string;
}

/** Come si avvia il progetto: dedotto, ma MOSTRATO all'utente e modificabile. */
export interface SuggestedCommand {
	readonly manager: string;
	readonly script: string;
	readonly commandLine: string;
}

export interface PreviewServerBridge {
	/** Apre il dialog nativo; ritorna il path assoluto scelto o `null` se annullato. */
	pickFolder(): Promise<string | null>;
	/** Serve una CARTELLA (sito statico). Ritorna l'URL del nostro server. Errore se manca l'index.html. */
	serveFolder(path: string): Promise<string>;
	/** Fa da REVERSE-PROXY a un dev-server/sito. Ritorna l'URL del nostro server. */
	serveUpstream(url: string): Promise<string>;
	/** Ferma il server (no-op se non c'è). */
	stop(): Promise<void>;
	/** Stacca la pagina in una finestra sua; `nome` è il nome del progetto, per il titolo e la nota della finestra. */
	detach(url: string, nome?: string): Promise<void>;
	/** Chiude la finestra staccata. */
	closeDetached(): Promise<void>;

	// ── dev-server del progetto ──
	/**
	 * C'è già un dev-server acceso per questa cartella? Riconosciuto per **working directory**, non
	 * per porta: quindi vale anche se l'hai avviato TU da un tuo terminale, o se è sopravvissuto a
	 * un riavvio dell'app. Se c'è, l'anteprima ci si attacca subito — **zero token, zero click**.
	 */
	findDevServer(projectDir: string): Promise<DevServer | null>;
	/** Come si avvia questo progetto (lockfile + package.json). `null` se non è avviabile. */
	suggestDevCommand(projectDir: string): Promise<SuggestedCommand | null>;
	/** Avvia il dev-server come processo NOSTRO; l'URL lo leggiamo dal suo output. */
	startDevServer(projectDir: string, command: string): Promise<DevServer>;
	/** Ferma il dev-server avviato da noi, con tutto il suo albero (niente `node` orfano). */
	stopDevServer(): Promise<void>;
}

export function createTauriPreviewServer(invoke: Invoke = tauriInvoke): PreviewServerBridge {
	const script = previewBridgeSource;
	return {
		pickFolder: () => invoke<string | null>('pick_project_folder'),
		serveFolder: (folder) => invoke<string>('preview_serve', { folder, script }),
		serveUpstream: (upstream) => invoke<string>('preview_serve', { upstream, script }),
		stop: () => invoke<void>('preview_serve_stop'),
		detach: (url, nome) => invoke<void>('preview_detach', { url, nome: nome || null }),
		closeDetached: () => invoke<void>('preview_close'),

		findDevServer: (projectDir) => invoke<DevServer | null>('dev_server_find', { projectDir }),
		suggestDevCommand: (projectDir) =>
			invoke<SuggestedCommand | null>('dev_server_suggest', { projectDir }),
		// il registro (D23): le anteprime avviate e fermate, e perché non sono partite
		startDevServer: async (projectDir, command) => {
			const nome = projectDir.split(/[\\/]/).filter(Boolean).pop() ?? projectDir;
			try {
				const s = await invoke<DevServer>('dev_server_start', { projectDir, command });
				registra(
					m.registro_area_anteprima(),
					m.preview_server_avviata({ nome, porta: s?.port ?? '' }),
					`${command} · PID ${s?.pid}\n${s?.url}`
				);
				return s;
			} catch (e) {
				registraErrore(
					m.registro_area_anteprima(),
					m.preview_server_non_partita({ nome }),
					`${command}\n${String(e)}`
				);
				throw e;
			}
		},
		stopDevServer: async () => {
			await invoke<void>('dev_server_stop');
			registra(m.registro_area_anteprima(), m.preview_server_fermata());
		}
	};
}
