/**
 * Il file della chat sul disco (#345): il comando del lato Rust (`chat_file.rs`) che lo scrive dentro la cartella del progetto,
 * in modo atomico, e lo nasconde a git. Il nome è solo minuscole, cifre e trattini (`fileChat.ts`, `nomeDelFile`): il lato Rust
 * non scrive mai un nome che viene dalla pagina senza controllarlo. Torna il percorso relativo al progetto. `chiave` è il pezzo dell'id della chat nel
 * nome: se c'è già un file della chat con quella chiave e un altro nome (il titolo è cambiato), il lato Rust lo rinomina invece di lasciarlo.
 */
import { invoke } from '@tauri-apps/api/core';

export async function scriviFileDellaChat(
	cartella: string,
	nome: string,
	contenuto: string,
	chiave: string
): Promise<string> {
	return invoke<string>('chat_file_scrivi', { cartella, nome, contenuto, chiave });
}
