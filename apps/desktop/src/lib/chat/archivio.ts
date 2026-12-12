/**
 * L'archivio delle chat su disco, visto dal frontend (#308 P-03, #305 E-01). Il disco lo gestisce
 * Rust (`src-tauri/src/archivio.rs`): una cartella per chat, le immagini come file a parte, le
 * bozze in un file piccolo, scritture atomiche.
 *
 * Fuori da Tauri (browser-dev, Playwright, vitest) non c'è archivio: `ChatStore` resta sulla voce
 * di `localStorage` di sempre, così quei test continuano a valere per ciò che provano.
 */
import type { Chat } from './chatStore.svelte';
import { inTauri } from '../transport/cli';
import { m } from '../paraglide/messages.js';

/** La vecchia voce unica di `localStorage`: da qui si migra, e qui resta il ripiego fuori da Tauri. */
export const CHIAVE_LOCALSTORAGE = 'reasonance.chats.v1';

/** Come `archivio.rs`: l'id di una chat diventa il nome di una cartella. */
const ID_VALIDO = /^[A-Za-z0-9-]{1,64}$/;

/** Ciò su cui `ChatStore` salva. Ogni chiamata riguarda UNA chat, o solo le bozze. */
export interface ArchivioChat {
	salvaChat(chat: Chat): Promise<void>;
	eliminaChat(id: string): Promise<void>;
	salvaBozze(bozze: Record<string, string>): Promise<void>;
}

/** Le chat lette all'avvio, e ciò che l'utente deve sapere se qualcosa non è andato. */
export interface CaricoArchivio {
	chats: Chat[];
	avviso?: string;
}

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

interface CaricoRust {
	chats: Chat[];
	bozze: Record<string, string>;
	illeggibili: string[];
}

const invokeTauri: Invoke = async (cmd, args) => {
	const { invoke } = await import('@tauri-apps/api/core');
	return invoke(cmd, args);
};

function messaggio(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}

/** Le chat ordinate come le mostra la sidebar: la più nuova in cima (come `newChat`, che fa unshift). */
function inOrdine(chats: Chat[]): Chat[] {
	return [...chats].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
}

/** La risposta di `archivio_carica` ha la forma attesa? Se no è un errore come un altro: diventa un
 *  avviso, invece di far saltare il caricamento (e con lui l'app) su un `undefined`. */
function valido(r: CaricoRust | null | undefined): CaricoRust {
	if (
		!r ||
		!Array.isArray(r.chats) ||
		!Array.isArray(r.illeggibili) ||
		typeof r.bozze !== 'object'
	) {
		throw new Error(m.chat_archivio_risposta_inattesa());
	}
	return r;
}

function chatDiLocalStorage(raw: string): Chat[] {
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed) ? (parsed as Chat[]) : [];
	} catch {
		return [];
	}
}

export function archivioTauri(invoke: Invoke = invokeTauri, storage: Storage = localStorage) {
	const archivio: ArchivioChat & { carica(): Promise<CaricoArchivio> } = {
		async salvaChat(chat) {
			const { draft: _bozza, ...senzaBozza } = chat;
			await invoke('archivio_salva_chat', { chat: senzaBozza });
		},
		async eliminaChat(id) {
			await invoke('archivio_elimina_chat', { id });
		},
		async salvaBozze(bozze) {
			await invoke('archivio_salva_bozze', { bozze });
		},

		/**
		 * Legge l'archivio. La prima volta porta dentro le chat di `localStorage`: copia (Rust ne
		 * tiene anche una copia di sicurezza intera), verifica che ci siano tutte, e solo dopo toglie
		 * la vecchia voce. Se qualcosa va storto la voce resta dov'è e si riprova al prossimo avvio.
		 * Non rifiuta mai: un problema diventa un avviso, mai un'app vuota in silenzio.
		 */
		async carica() {
			const avvisi: string[] = [];
			let carico: CaricoRust;
			try {
				carico = valido(await invoke<CaricoRust>('archivio_carica'));
			} catch (e) {
				const vecchie = chatDiLocalStorage(storage.getItem(CHIAVE_LOCALSTORAGE) ?? '');
				return {
					chats: inOrdine(vecchie),
					avviso: m.chat_archivio_non_si_legge({ dettaglio: messaggio(e) })
				};
			}

			const vecchio = storage.getItem(CHIAVE_LOCALSTORAGE);
			if (vecchio !== null) {
				try {
					await invoke('archivio_migra', { json: vecchio });
					carico = valido(await invoke<CaricoRust>('archivio_carica'));
					const presenti = new Set(carico.chats.map((c) => c.id));
					const mancanti = chatDiLocalStorage(vecchio)
						.map((c) => c.id)
						.filter((id) => typeof id === 'string' && ID_VALIDO.test(id) && !presenti.has(id));
					if (mancanti.length > 0) {
						throw new Error(
							mancanti.length === 1
								? m.chat_archivio_manca_dopo_copia()
								: m.chat_archivio_mancano_dopo_copia({ n: mancanti.length })
						);
					}
					storage.removeItem(CHIAVE_LOCALSTORAGE);
				} catch (e) {
					// Per questa sessione si vedono anche le chat rimaste solo in localStorage.
					const suDisco = new Set(carico.chats.map((c) => c.id));
					for (const c of chatDiLocalStorage(vecchio)) {
						if (!suDisco.has(c.id)) carico.chats.push(c);
					}
					avvisi.push(m.chat_archivio_spostamento_fallito({ dettaglio: messaggio(e) }));
				}
			}

			if (carico.illeggibili.length > 0) {
				const elenco = carico.illeggibili.join(', ');
				avvisi.push(
					carico.illeggibili.length === 1
						? m.chat_archivio_file_illeggibili_uno({ elenco })
						: m.chat_archivio_file_illeggibili_molti({ n: carico.illeggibili.length, elenco })
				);
			}
			const chats = inOrdine(
				carico.chats.map((c) => {
					const bozza = carico.bozze[c.id];
					return bozza ? { ...c, draft: bozza } : c;
				})
			);
			return avvisi.length > 0 ? { chats, avviso: avvisi.join(' ') } : { chats };
		}
	};
	return archivio;
}

/** In Tauri: l'archivio su disco e il suo caricamento, già avviato. Fuori: `null` (localStorage). */
export function apriArchivio(): {
	archivio: ArchivioChat;
	carico: Promise<CaricoArchivio>;
} | null {
	if (!inTauri()) return null;
	const archivio = archivioTauri();
	return { archivio, carico: archivio.carica() };
}

/**
 * I byte di un'immagine archiviata, come URL `blob:` da dare a un `<img>` (la CSP lo permette).
 * Chi lo usa lo rilascia con `URL.revokeObjectURL` quando l'immagine sparisce.
 */
export async function urlAllegato(
	rif: string,
	mediaType: string,
	invoke: Invoke = invokeTauri
): Promise<string> {
	const byte = await invoke<ArrayBuffer>('archivio_allegato', { rif });
	return URL.createObjectURL(new Blob([byte], { type: mediaType }));
}
