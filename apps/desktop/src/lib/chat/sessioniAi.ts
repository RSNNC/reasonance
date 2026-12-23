/**
 * Una sessione per ogni AI dentro la chat (#345). Prima la chat ricordava una `sessionId` sola, e per un'altra AI (o un altro
 * account) se ne apriva una chat nuova. Adesso la chat resta, e per ogni AI che ha lavorato ricorda due cose: la sua sessione
 * (l'id con cui la sua CLI riprende, il filo di Codex, la sessione del fornitore con la chiave) e fin dove ha visto la chat.
 *
 * La chiave è quella dell'AI (`chiaveAi`: `sub`, `cli:codex`, `api:openrouter`, con l'account dopo una chiocciola). Un id di
 * sessione non va mai a un'AI che non è la sua: è l'errore che il passaggio renderebbe possibile («--resume» di Claude dato a
 * Codex), e per questo la sessione si cerca sempre per chiave, mai «l'ultima della chat».
 *
 * «Fin dove ha visto» è l'indice dell'ultimo messaggio della chat che quell'AI ha ricevuto, o ha scritto lei: la prima volta che
 * un'AI entra nella chat non c'è (riceve la chat intera); tornando, riceve solo ciò che viene dopo quell'indice.
 */
import { chiaveAi, type ModelSelection } from './modelSelection';

export interface SessioneAi {
	/** L'id della sessione di questa AI; assente finché la sua CLI non ne ha detto uno (un primo turno caduto prima). */
	sessionId?: string;
	/** L'indice dell'ultimo messaggio della chat che questa AI ha visto (la sua risposta compresa); -1 = nessuno. */
	visto: number;
}

/** Le sessioni di una chat, per chiave d'AI. */
export type SessioniAi = Record<string, SessioneAi>;

/** La parte di una chat che serve a ritrovare le sessioni: quelle nuove, o la `sessionId` di prima. */
export interface ChatConSessioni {
	sessioni?: SessioniAi | undefined;
	/** La sessione di prima del #345: una sola, dell'AI della chat. */
	sessionId?: string | undefined;
	modelSel?: ModelSelection | undefined;
	/** Quanti messaggi ha la chat. */
	messaggi: number;
}

/**
 * Le sessioni di una chat. Una chat di prima del #345 ha una sola `sessionId`, e la sua AI è quella del `modelSel`
 * (senza `modelSel` è Claude, come ha sempre fatto la ripresa: #195): quella sessione va alla chiave di quell'AI, e quell'AI
 * ha visto tutta la chat (l'ha scritta lei). Così le chat vecchie si aprono uguali, e riprendono con la loro sessione.
 *
 * Una chat con un'AI che non ha mai avuto un id (il primo turno è caduto) ha comunque la sua voce, senza `sessionId`: per lei la
 * chat è già «vista» e il messaggio dopo non riceve la chat da sé stessa.
 */
export function sessioniDellaChat(c: ChatConSessioni): SessioniAi {
	if (c.sessioni)
		return Object.fromEntries(Object.entries(c.sessioni).map(([k, s]) => [k, { ...s }]));
	if (c.messaggi === 0 && !c.sessionId) return {};
	const chiave = chiaveAi(c.modelSel ?? { channel: 'subscription', model: 'default' });
	return {
		[chiave]: { ...(c.sessionId ? { sessionId: c.sessionId } : {}), visto: c.messaggi - 1 }
	};
}
