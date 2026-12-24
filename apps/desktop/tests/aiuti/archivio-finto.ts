import type { ArchivioChat } from '../../src/lib/chat/archivio';
import type { Chat } from '../../src/lib/chat/chatStore.svelte';

/** Ciò che sta sul disco: i file delle chat (senza la bozza) e il file delle bozze, che si scrivono separati e in momenti diversi, come nell'archivio vero (#396, prova a proprietà). */
export class Disco {
	chats = new Map<string, Chat>();
	bozze: Record<string, string> = {};
	/** Chiamato dopo ogni scrittura: la prova guarda che a ogni scrittura nessun testo sia perso. */
	dopoScrittura: (() => void) | undefined;

	/** Come le legge l'avvio: le chat, ciascuna con la sua bozza. */
	leggi(): Chat[] {
		return [...this.chats.values()].map((c) => ({
			...structuredClone(c),
			...(this.bozze[c.id] ? { draft: this.bozze[c.id] } : {})
		}));
	}
}

/** L'archivio di una vita dell'app: dopo la morte le sue scritture in sospeso non arrivano sul disco. */
export class ArchivioFinto implements ArchivioChat {
	morto = false;
	constructor(private readonly disco: Disco) {}
	async salvaChat(chat: Chat): Promise<void> {
		if (this.morto) return;
		const { draft: _bozza, ...resto } = structuredClone(chat);
		this.disco.chats.set(chat.id, resto as Chat);
		this.disco.dopoScrittura?.();
	}
	async eliminaChat(id: string): Promise<void> {
		if (this.morto) return;
		this.disco.chats.delete(id);
	}
	async salvaBozze(bozze: Record<string, string>): Promise<void> {
		if (this.morto) return;
		this.disco.bozze = { ...bozze };
		this.disco.dopoScrittura?.();
	}
}
