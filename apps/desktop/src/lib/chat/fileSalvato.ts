/**
 * Il file della chat sul disco (#345): il comando del lato Rust (`chat_file.rs`) che lo scrive dentro la cartella del progetto,
 * in modo atomico, e lo nasconde a git. Il nome è solo minuscole, cifre e trattini (`fileChat.ts`, `nomeDelFile`): il lato Rust
 * non scrive mai un nome che viene dalla pagina senza controllarlo. Torna il percorso relativo al progetto.
 */
import { invoke } from '@tauri-apps/api/core';

export async function scriviFileDellaChat(
	cartella: string,
	nome: string,
	contenuto: string
): Promise<string> {
	return invoke<string>('chat_file_scrivi', { cartella, nome, contenuto });
}
