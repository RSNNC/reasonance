/**
 * Lo stato di ogni messaggio che la persona ha scritto mentre l'AI lavora, in un posto solo (#396, secondo giro di correzioni).
 *
 * Perché. Un messaggio in attesa ha più interlocutori che parlano quando vogliono: la persona (i gesti «Ritira», «Ferma», «Ferma e manda ora»), la CLI (`started`,
 * `cancelled`, la risposta a un ritiro che può non arrivare, un processo che si chiude) e la fine del turno. Le prime correzioni toppavano una corsa alla volta, e la
 * revisione ne ha trovate altre sei dello stesso genere: ognuna era un incrocio fra due di questi interlocutori che chi scriveva il secondo gestore non aveva in
 * mente. Qui ogni gesto e ogni evento è un **evento** della stessa macchina, e ciò che ne segue lo dice **una funzione sola**, pura (`transizione`): dato lo stato del
 * messaggio e l'evento, il nuovo stato e che cosa fare. Il `Turno` la chiama un evento alla volta (`#evento`, con la sua coda: un evento che ne provoca un altro lo
 * aspetta), e le cose lente (il ritiro alla CLI, lo steer) tornano come eventi, non come codice che continua dopo un `await` su uno stato che intanto è cambiato.
 *
 * Gli stati di un messaggio (`StatoAttesa`), e come si esce:
 *
 *   attesa ──ritira (CLI)──▶ ritiro ──tolto──▶ torna nel campo
 *      │                        ├──preso──▶ presa (già letto: resta nella chat, una volta sola) + «ha già letto»
 *      │                        ├──chiuso──▶ torna nel campo (un errore ha fermato l'AI)
 *      │                        └──senza risposta──▶ attesa (decide un evento, o la fine del turno)
 *      ├──ritira (chat)──────▶ torna nel campo
 *      ├──manda ora──────────▶ parte ──turno fermato──▶ parte come turno nuovo
 *      │                        └──started (l'aveva già letto)──▶ presa + «ha già letto», il passaggio si chiude
 *      ├──started────────────▶ presa ──sfumata──▶ presa-via ──▶ (fuori dalla lista)
 *      └──fine del turno─────▶ parte / torna nel campo / aspetta la CLI
 *
 * Una cosa non c'è mai due volte: un messaggio già `presa` o `presa-via` non diventa «preso» un'altra volta (l'ordine in cui arrivano `started` e l'esito del ritiro non conta).
 */

export type StatoAttesa = 'attesa' | 'ritiro' | 'parte' | 'presa' | 'presa-via';

/** Perché si è chiesto alla CLI di togliere il messaggio dalla fila: che cosa farne se lo ha tolto. */
export type PercheRitiro = 'ritira' | 'ferma' | 'errore' | 'parte';

/** Com'è andato il ritiro di un messaggio dalla fila della CLI (il contratto del trasporto, `WithdrawOutcome`). */
export type EsitoRitiro = 'tolto' | 'preso' | 'senza-risposta' | 'chiuso';

/** Come finisce un turno, per chi aspetta. */
export type FineDelTurno = 'bene' | 'fermato' | 'errore';

/** Che parte ha un messaggio alla fine di un turno. */
export type RuoloAllaFine = 'scelto' | 'primo' | 'altro' | 'dopo-ferma' | 'dietro';

/** Ciò che serve sapere del messaggio per decidere (un pezzo di `MessaggioInAttesa`). */
export interface VistaAttesa {
	stato: StatoAttesa;
	/** Chi lo tiene: la fila di Claude Code (`cli`) o la chat. */
	chi: 'cli' | 'chat';
	/** Lo steer verso la CLI è ancora in volo: la CLI non ha ancora detto di averlo in fila. */
	inVolo?: boolean | undefined;
	/** Perché è in `ritiro`. */
	ritiroPerche?: PercheRitiro | undefined;
	/** La fine del turno ha già deciso che deve tornare nel campo, ma lo steer era in volo: lo si decide quando la CLI risponde. */
	daTornare?: 'ferma' | 'errore' | undefined;
}

export interface ContestoAttesa {
	/** Un turno è in corso. */
	streaming: boolean;
	/** «Ferma» (o «Ferma e manda ora») ha interrotto il turno e il turno non è ancora chiuso, o si è chiuso fermato. */
	interrupting: boolean;
	/** La schermata è smontata (la chat è stata lasciata): niente più parte, niente si mostra. */
	smontata: boolean;
}

export type EventoAttesa =
	/** La CLI dice di un messaggio che teneva in fila (`message`). `completed` e `queued` non cambiano niente. */
	| { t: 'cli'; stato: 'started' | 'cancelled' | 'completed' | 'queued' }
	/** «Ritira». */
	| { t: 'ritira' }
	/** «Ferma e manda ora». */
	| { t: 'manda-ora' }
	/** La CLI ha risposto (o no) al ritiro. */
	| { t: 'ritiro-esito'; esito: EsitoRitiro }
	/** Com'è finito lo steer verso la CLI. */
	| { t: 'consegna'; esito: 'queued' | 'no-turn' | 'errore' }
	/** Il turno è finito. */
	| { t: 'turno-finito'; fine: FineDelTurno; ruolo: RuoloAllaFine }
	/** Il turno è finito da un po' e la CLI non ha detto niente del primo messaggio in fila (`ATTESA_PARTENZA`). */
	| { t: 'cli-silenziosa' };

export type Azione =
	/** L'AI l'ha letto: sale nella risposta. `annuncio`: si dice «ha letto»; `tardi`: la persona aveva chiesto di ritirarlo («ha già letto»). */
	| { a: 'preso'; annuncio: boolean }
	/** Sotto il campo: «{nome} ha già letto il tuo messaggio.» */
	| { a: 'avviso-tardi' }
	/** Torna nel campo; `perche` sceglie la frase. */
	| { a: 'torna'; perche: 'ritira' | 'ferma' | 'errore' }
	/** Chiede alla CLI di toglierlo dalla fila; l'esito torna come `ritiro-esito`. */
	| { a: 'chiedi-ritiro' }
	/** «Ferma e manda ora» a turno in corso: si ferma il turno e il campo resta «al lavoro» fino al turno nuovo. */
	| { a: 'ferma-e-passa' }
	/** Parte come turno nuovo (con gli altri che aspettano dietro di lui). `passaggio`: dopo «Ferma e manda ora». */
	| { a: 'parte'; passaggio: boolean; subito?: boolean }
	/** La CLI lo ha cominciato da sola dopo la fine del turno: è il turno di adesso. */
	| { a: 'adotta' }
	/** Resta nella fila della CLI finché dice qualcosa; se tace, `cli-silenziosa`. */
	| { a: 'aspetta-la-cli' }
	/** Lo tiene la chat (la CLI non lo prende). */
	| { a: 'alla-chat' }
	/** Il campo non è più «al lavoro» per il passaggio. */
	| { a: 'chiudi-passaggio' }
	/** Il turno che la CLI ha cominciato da sola con un messaggio già tornato nel campo non si mostra: si interrompe e si butta. */
	| { a: 'scarta-il-turno-della-cli' };

export interface Transizione {
	/** Il nuovo stato; `null` = il messaggio esce dalla lista (è tornato nel campo, è partito, o sta altrove). */
	stato: StatoAttesa | null;
	ritiroPerche?: PercheRitiro | undefined;
	daTornare?: 'ferma' | 'errore' | undefined;
	azioni: Azione[];
}

const resta = (m: VistaAttesa, azioni: Azione[] = []): Transizione => ({
	stato: m.stato,
	ritiroPerche: m.ritiroPerche,
	daTornare: m.daTornare,
	azioni
});
const esce = (azioni: Azione[]): Transizione => ({ stato: null, azioni });

/** Il messaggio che non c'è (già salito nella risposta, o tornato nel campo) può ancora ricevere solo l'esito di un ritiro, e solo per dire «già letto». */
export function transizioneSenzaMessaggio(ev: EventoAttesa): Azione[] {
	return ev.t === 'ritiro-esito' && ev.esito === 'preso' ? [{ a: 'avviso-tardi' }] : [];
}

/**
 * Che cosa succede a un messaggio quando arriva un evento. Pura: stessi argomenti, stesso risultato.
 */
export function transizione(m: VistaAttesa, ev: EventoAttesa, ctx: ContestoAttesa): Transizione {
	// già letto: è nella risposta una volta sola, qualunque cosa arrivi dopo (`started` e l'esito del ritiro si incrociano in tutti e due gli ordini)
	if (m.stato === 'presa' || m.stato === 'presa-via')
		return resta(m, ev.t === 'ritiro-esito' && ev.esito === 'preso' ? [{ a: 'avviso-tardi' }] : []);

	switch (ev.t) {
		case 'cli': {
			// `completed` senza che nessuno abbia visto `started` vale lo stesso: la CLI ha eseguito il messaggio, quindi lo ha letto
			if (ev.stato === 'started' || ev.stato === 'completed') {
				if (m.chi !== 'cli') return resta(m);
				const tardi = m.stato === 'ritiro' || m.stato === 'parte';
				// la CLI lo ha cominciato da sola dopo la fine del turno: è il turno di adesso, tranne quando la persona lo ha già rimesso nel campo (un errore, «Ferma»)
				if (!ctx.streaming)
					return m.stato === 'ritiro' && (m.ritiroPerche === 'ferma' || m.ritiroPerche === 'errore')
						? esce([{ a: 'scarta-il-turno-della-cli' }])
						: esce([{ a: 'adotta' }]);
				return {
					stato: 'presa',
					azioni: [
						{ a: 'preso', annuncio: !tardi },
						// «Ferma e manda ora» su un messaggio che la CLI aveva già letto: vale come il ritiro tardivo, e il campo non resta «al lavoro» per un turno che non partirà
						...(m.stato === 'parte'
							? ([{ a: 'avviso-tardi' }, { a: 'chiudi-passaggio' }] as Azione[])
							: [])
					]
				};
			}
			if (ev.stato === 'cancelled') {
				// tolto dalla fila senza che la persona l'abbia chiesto (e non è «Ferma», che li rimette tutti a fine turno): non parte più, tornerebbe ad aspettare per sempre
				if (m.stato === 'attesa' && !ctx.interrupting)
					return esce([{ a: 'torna', perche: 'ritira' }]);
				return resta(m);
			}
			return resta(m);
		}

		case 'ritira': {
			if (m.stato !== 'attesa') return resta(m);
			if (m.chi === 'cli' && !m.inVolo)
				return {
					stato: 'ritiro',
					ritiroPerche: 'ritira',
					azioni: [{ a: 'chiedi-ritiro' }]
				};
			// lo tiene la chat, o lo steer è ancora in volo (la CLI non lo ha in fila: quando risponde `consegna` lo toglie): torna nel campo
			return esce([{ a: 'torna', perche: 'ritira' }]);
		}

		case 'manda-ora': {
			if (m.stato !== 'attesa') return resta(m);
			// a turno finito non c'è niente da fermare: il messaggio parte come turno nuovo e la fila resta usabile. Se la CLI lo ha ancora in fila, prima lo si toglie (se no lo
			// comincerebbe lei, e sarebbero due)
			if (!ctx.streaming && !ctx.interrupting)
				return m.chi === 'cli' && !m.inVolo
					? { stato: 'ritiro', ritiroPerche: 'parte', azioni: [{ a: 'chiedi-ritiro' }] }
					: { stato: 'parte', azioni: [{ a: 'parte', passaggio: false, subito: true }] };
			return { stato: 'parte', azioni: [{ a: 'ferma-e-passa' }] };
		}

		case 'ritiro-esito': {
			if (m.stato !== 'ritiro' && m.stato !== 'attesa' && m.stato !== 'parte') return resta(m);
			const perche = m.ritiroPerche ?? 'ritira';
			switch (ev.esito) {
				case 'tolto':
					if (m.stato !== 'ritiro') return resta(m);
					return perche === 'parte'
						? { stato: 'parte', azioni: [{ a: 'parte', passaggio: false, subito: true }] }
						: esce([{ a: 'torna', perche }]);
				case 'preso':
					// la CLI lo aveva già letto: resta nella chat come letto, e la persona lo sa. Se il turno è finito lo ha cominciato lei (`started` lo adotta)
					return {
						stato: ctx.streaming ? 'presa' : m.stato === 'ritiro' ? 'attesa' : m.stato,
						azioni: [
							...(ctx.streaming ? ([{ a: 'preso', annuncio: false }] as Azione[]) : []),
							{ a: 'avviso-tardi' },
							...(m.stato === 'parte' ? ([{ a: 'chiudi-passaggio' }] as Azione[]) : [])
						]
					};
				case 'chiuso':
					// il processo non c'è più: la CLI non lo leggerà mai. Torna nel campo, con la frase di un errore che ha fermato l'AI
					return esce([
						{ a: 'torna', perche: 'errore' },
						...(m.stato === 'parte' ? ([{ a: 'chiudi-passaggio' }] as Azione[]) : [])
					]);
				case 'senza-risposta':
					// non si sa: non si dà per letto né per tolto. Resta com'era, e lo decide un evento (`started`, `cancelled`) o la fine del turno
					if (perche === 'parte' && !ctx.streaming) return esce([{ a: 'torna', perche: 'errore' }]);
					return {
						stato: m.stato === 'ritiro' ? 'attesa' : m.stato,
						// il turno è già finito e nessun evento verrà a deciderlo da solo: si aspetta che la CLI dica qualcosa, e se tace si chiede di nuovo (mai «in attesa» per sempre)
						azioni: !ctx.streaming && m.chi === 'cli' ? [{ a: 'aspetta-la-cli' }] : []
					};
			}
			return resta(m);
		}

		case 'consegna': {
			const inVolo = { ...m, inVolo: undefined };
			if (ev.esito === 'errore') return esce([{ a: 'torna', perche: 'ritira' }]);
			if (ev.esito === 'no-turn')
				// la CLI non lo prende: il turno è appena finito, o non ha la sua fila. Aspetta come quelli delle altre CLI
				return { ...resta(inVolo), azioni: [{ a: 'alla-chat' }] };
			// `queued`: la CLI lo ha in fila. Se intanto la persona ha fermato (o il turno è finito fermato) non deve restarci: si toglie, e solo quando è tolto si dice «tornato»
			if (m.daTornare)
				return {
					stato: 'ritiro',
					ritiroPerche: m.daTornare,
					azioni: [{ a: 'chiedi-ritiro' }]
				};
			if (ctx.interrupting || ctx.smontata)
				return {
					stato: 'ritiro',
					ritiroPerche: 'ferma',
					azioni: [{ a: 'chiedi-ritiro' }]
				};
			return resta(inVolo);
		}

		case 'turno-finito': {
			if (ctx.smontata) return resta(m);
			if (ev.fine === 'bene') {
				if (ev.ruolo !== 'primo') return resta(m);
				return m.chi === 'chat'
					? resta(m, [{ a: 'parte', passaggio: false }])
					: resta(m, [{ a: 'aspetta-la-cli' }]);
			}
			// fermato o con un errore. Un ritiro già chiesto lo decide la risposta della CLI; chi sta dietro al messaggio scelto aspetta il turno nuovo
			if (m.stato === 'ritiro' || ev.ruolo === 'dietro') return resta(m);
			const perche = ev.fine === 'errore' ? 'errore' : 'ferma';
			if (ev.ruolo === 'scelto' && m.stato === 'parte')
				return resta(m, [{ a: 'parte', passaggio: true }]);
			if (ev.ruolo === 'dopo-ferma')
				return m.chi === 'chat' && !m.inVolo
					? resta(m, [{ a: 'parte', passaggio: false }])
					: resta(m);
			// lo steer è in volo: la CLI potrebbe averlo in fila fra poco. Non si dice «tornato nel campo» finché non si sa se è davvero tolto
			if (m.chi === 'cli' && m.inVolo) return { ...resta(m), daTornare: perche };
			return esce([{ a: 'torna', perche }]);
		}

		case 'cli-silenziosa': {
			if (m.chi !== 'cli' || m.stato !== 'attesa' || ctx.streaming || ctx.smontata) return resta(m);
			// il turno è finito e la CLI non lo ha cominciato: si chiede se lo ha ancora in fila. Tolto, parte come turno nuovo; senza risposta o a processo chiuso torna nel campo
			return { stato: 'ritiro', ritiroPerche: 'parte', azioni: [{ a: 'chiedi-ritiro' }] };
		}
	}
}
