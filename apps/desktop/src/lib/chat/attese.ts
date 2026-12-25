/**
 * Lo stato di ogni messaggio che la persona ha scritto mentre l'AI lavora, in un posto solo (#396, terzo giro di correzioni).
 *
 * Regole, scritte prima del codice:
 *
 * 1. **Nessuna ipotesi a tempo.** Reasonance non decide mai lo stato di un messaggio per un timer. Lo decidono soltanto gli eventi della CLI (Claude: `queued`, `started`,
 *    `completed`, `cancelled` della sua fila; Codex: la risposta a `turn/steer`, o il suo errore) e la fine del processo, che l'adattatore dice con un `cancelled` per ogni
 *    messaggio che la CLI non aveva ancora letto (`chiuso`). Finché non c'è un evento il messaggio resta com'è: «in attesa», o «Ritira» che aspetta.
 * 2. **Un messaggio consegnato alla CLI non si rimanda mai.** Non esiste un ripiego che lo ritira e lo rimanda con un id nuovo: o la CLI lo legge, o lo toglie lei dalla fila (e
 *    allora torna nel campo), o il processo finisce. Lo steer ancora in volo si risolve con la sua risposta o con il suo errore.
 * 3. **Ogni interruzione passa da una strada sola** (`interruzione`: «Ferma», la domanda di Claude, il limite d'uso, e a modo suo il cambio chat): si chiede alla CLI di fermarsi e
 *    di svuotare la sua fila (`cancel_queued`), e i messaggi che non erano stati letti tornano nel campo quando la CLI dice che li ha tolti.
 * 4. **Il testo che torna nel campo va nella bozza della sua chat nello stesso passo della transizione** (lo fa chi esegue l'azione `torna`); il movimento viene dopo e non porta dati.
 *
 * Dato lo stato di un messaggio e un evento, `transizione` dice il nuovo stato e che cosa fare. È pura: stessi argomenti, stesso risultato. Il `Turno` la chiama un evento alla volta
 * (`#evento`, con la sua coda) e le cose lente tornano come eventi, non come codice che riprende dopo un `await` su uno stato che intanto è cambiato.
 *
 *   attesa ──ritira (CLI)──▶ ritiro ──cancelled──▶ torna nel campo
 *      │                        ├──started──▶ presa (già letto: resta nella chat, una volta sola)
 *      │                        └── (nessun evento: resta com'è)
 *      ├──ritira (chat)──────▶ torna nel campo
 *      ├──interruzione (CLI)─▶ ritiro ──cancelled──▶ torna nel campo (con la frase del perché)
 *      ├──manda ora (CLI)────▶ parte ──started──▶ il turno nuovo è il suo (la CLI lo comincia dopo aver fermato l'altro)
 *      ├──manda ora (chat)───▶ parte ──fine del turno fermato──▶ parte come turno nuovo
 *      ├──started────────────▶ presa ──sfumata──▶ presa-via ──▶ (fuori dalla lista)
 *      └──fine del turno─────▶ (chat) parte / torna nel campo; (CLI) aspetta ciò che la CLI dice
 *
 * Una cosa non c'è mai due volte: un messaggio già `presa` o `presa-via` non diventa «preso» un'altra volta (l'ordine in cui arrivano `started` e l'esito del ritiro non conta).
 */

export type StatoAttesa = 'attesa' | 'ritiro' | 'parte' | 'presa' | 'presa-via';

/** Perché si è chiesto alla CLI di togliere il messaggio dalla fila: che cosa dire quando torna nel campo. */
export type PercheRitiro = 'ritira' | 'ferma' | 'errore' | 'domanda';

/** Com'è andato un ritiro (`WithdrawOutcome` del trasporto: `removed` e `closed` sono lo stesso, il messaggio non partirà). */
/** `fallito`: la richiesta di ritiro non è arrivata alla CLI: il messaggio è dov'era, «non ritirato». */
export type EsitoRitiro = 'tolto' | 'preso' | 'fallito';

/** Come finisce un turno, per chi aspetta. */
/** `domanda`: il turno è finito perché Claude ha fatto una domanda alla persona. */
export type FineDelTurno = 'bene' | 'fermato' | 'errore' | 'domanda';

/** Che parte ha un messaggio della chat alla fine di un turno. */
/** `prima-di-ferma`: la persona ha premuto «Ferma» dopo averlo scritto: qualunque cosa succeda, torna nel campo. */
export type RuoloAllaFine =
	'scelto' | 'primo' | 'altro' | 'dopo-ferma' | 'dietro' | 'prima-di-ferma';

/** Ciò che serve sapere del messaggio per decidere (un pezzo di `MessaggioInAttesa`). */
export interface VistaAttesa {
	stato: StatoAttesa;
	/** Chi lo tiene: la fila della CLI (`cli`: Claude Code, e Codex per il tempo dello steer) o la chat. */
	chi: 'cli' | 'chat';
	/** La riga è in volo verso la CLI: ancora non ha risposto (`consegna`). */
	inVolo?: boolean | undefined;
	/** Codex: entra subito nel turno, non ha una fila. */
	subito?: boolean | undefined;
	/** Perché è in `ritiro`. */
	ritiroPerche?: PercheRitiro | undefined;
	/** «Ferma e manda ora» è stato premuto mentre la riga era ancora in volo: la CLI lo saprà appena risponde. */
	ora?: boolean | undefined;
}

export interface ContestoAttese {
	/** Un turno è in corso. */
	streaming: boolean;
	/** «Ferma» (o «Ferma e manda ora») ha interrotto il turno e il turno non è ancora chiuso. */
	interrupting: boolean;
	/** Il turno che sta finendo (o è finito da poco) è finito con un errore. */
	errore: boolean;
}

export type EventoAttesa =
	/** La CLI dice di un messaggio che teneva in fila. `chiuso`: l'adattatore lo dice perché il processo è finito (la CLI non lo leggerà mai). */
	| { t: 'cli'; stato: 'started' | 'completed' | 'cancelled' | 'queued'; chiuso?: boolean }
	/** «Ritira». */
	| { t: 'ritira' }
	/** «Ferma e manda ora». */
	| { t: 'manda-ora' }
	/** L'app ferma il turno (e chiede alla CLI di svuotare la sua fila): «Ferma», la domanda di Claude, un errore. */
	| { t: 'interruzione'; perche: Exclude<PercheRitiro, 'ritira'> }
	/** La CLI ha risposto al ritiro. */
	| { t: 'ritiro-esito'; esito: EsitoRitiro }
	/** Com'è finito il passaggio alla CLI: `queued` è in fila, `taken` è dentro il turno (Codex), `no-turn` non c'era un turno, `errore` la riga non è arrivata. */
	| { t: 'consegna'; esito: 'queued' | 'taken' | 'no-turn' | 'errore' }
	/** Il turno è finito. */
	| { t: 'turno-finito'; fine: FineDelTurno; ruolo: RuoloAllaFine };

export type Azione =
	/** L'AI l'ha letto: sale nella risposta. `annuncio`: si dice «ha letto». */
	| { a: 'preso'; annuncio: boolean }
	/** Codex lo ha letto senza aspettare. */
	| { a: 'preso-subito' }
	/** Sotto il campo: «{nome} ha già letto il tuo messaggio.» */
	| { a: 'avviso-tardi' }
	/** Torna nel campo; `perche` sceglie la frase. */
	| { a: 'torna'; perche: PercheRitiro }
	/** Chiede alla CLI di toglierlo dalla fila; l'esito torna come `cli cancelled` o `started`. */
	| { a: 'chiedi-ritiro' }
	/** «Ferma e manda ora» su un messaggio che la CLI ha in fila: `interrupt` con `send_now`, e la CLI lo comincia da sola. */
	| { a: 'manda-subito' }
	/** «Ferma e manda ora» su un messaggio della chat: si ferma il turno, e a turno fermato parte. */
	| { a: 'ferma-e-passa' }
	/** Parte come turno nuovo (con gli altri che aspettano dietro di lui). `passaggio`: dopo «Ferma e manda ora». */
	| { a: 'parte'; passaggio: boolean; subito?: boolean }
	/** La CLI lo ha cominciato da sola dopo la fine del turno: è il turno di adesso. */
	| { a: 'adotta' }
	/** … ma la persona aveva già chiesto di fermare: il turno si apre e si ferma subito. */
	| { a: 'ferma-subito' }
	/** Lo tiene la chat (la CLI non lo prende). */
	| { a: 'alla-chat' }
	/** Il campo non è più «al lavoro» per il passaggio. */
	| { a: 'chiudi-passaggio' };

export interface Transizione {
	/** Il nuovo stato; `null` = il messaggio esce dalla lista (è tornato nel campo, è partito, o sta altrove). */
	stato: StatoAttesa | null;
	ritiroPerche?: PercheRitiro | undefined;
	ora?: boolean | undefined;
	azioni: Azione[];
}

const resta = (m: VistaAttesa, azioni: Azione[] = []): Transizione => ({
	stato: m.stato,
	ritiroPerche: m.ritiroPerche,
	ora: m.ora,
	azioni
});
const esce = (azioni: Azione[]): Transizione => ({ stato: null, azioni });
const passaggio = (m: VistaAttesa): Azione[] =>
	m.stato === 'parte' ? [{ a: 'chiudi-passaggio' }] : [];

/** Il messaggio che non c'è (già salito nella risposta, o tornato nel campo) può ancora ricevere solo l'esito di un ritiro, e solo per dire «già letto». */
export function transizioneSenzaMessaggio(ev: EventoAttesa): Azione[] {
	return ev.t === 'ritiro-esito' && ev.esito === 'preso' ? [{ a: 'avviso-tardi' }] : [];
}

/**
 * Che cosa succede a un messaggio quando arriva un evento. Pura: stessi argomenti, stesso risultato.
 */
export function transizione(m: VistaAttesa, ev: EventoAttesa, ctx: ContestoAttese): Transizione {
	// già letto: è nella risposta una volta sola, qualunque cosa arrivi dopo (`started` e l'esito del ritiro si incrociano in tutti e due gli ordini)
	if (m.stato === 'presa' || m.stato === 'presa-via')
		return resta(m, ev.t === 'ritiro-esito' && ev.esito === 'preso' ? [{ a: 'avviso-tardi' }] : []);

	switch (ev.t) {
		case 'cli': {
			// `completed` senza che nessuno abbia visto `started` vale lo stesso: la CLI ha eseguito il messaggio, quindi lo ha letto
			if (ev.stato === 'started' || ev.stato === 'completed') {
				if (m.chi !== 'cli') return resta(m);
				if (ctx.streaming)
					return {
						stato: 'presa',
						azioni: [
							{ a: 'preso', annuncio: m.stato === 'attesa' },
							// «Ferma e manda ora» su un messaggio che la CLI aveva già letto: vale come il ritiro tardivo, e il campo non resta «al lavoro» per un turno che non partirà
							...(m.stato === 'parte'
								? ([{ a: 'avviso-tardi' }, { a: 'chiudi-passaggio' }] as Azione[])
								: [])
						]
					};
				// la CLI lo ha cominciato da sola dopo la fine del turno (o dopo «Ferma e manda ora»): è il turno di adesso. Se la persona aveva già chiesto di fermare (anche con
				// «Ferma» premuto durante il passaggio di «Ferma e manda ora»), si ferma subito
				return esce([
					{ a: 'adotta' },
					...((m.stato === 'ritiro' || m.stato === 'parte') &&
					m.ritiroPerche &&
					m.ritiroPerche !== 'ritira'
						? ([{ a: 'ferma-subito' }] as Azione[])
						: [])
				]);
			}
			if (ev.stato === 'cancelled') {
				// la CLI lo ha tolto dalla fila senza leggerlo (il ritiro, l'interruzione, la fine del processo): non partirà. Torna nel campo, con la frase del perché
				const perche: PercheRitiro = ev.chiuso
					? 'errore'
					: m.stato === 'ritiro'
						? (m.ritiroPerche ?? 'ritira')
						: m.stato === 'parte' || ctx.interrupting
							? 'ferma'
							: 'ritira';
				return esce([{ a: 'torna', perche }, ...passaggio(m)]);
			}
			return resta(m);
		}

		case 'ritira': {
			// Codex: finché l'app-server non risponde il messaggio non si vede, e non c'è niente da ritirare
			if (m.stato !== 'attesa' || m.subito) return resta(m);
			// lo tiene la chat: torna nel campo. Lo tiene la CLI: si chiede a lei (se la riga è ancora in volo, lo si chiede appena risponde `consegna`)
			if (m.chi === 'chat') return esce([{ a: 'torna', perche: 'ritira' }]);
			return {
				stato: 'ritiro',
				ritiroPerche: 'ritira',
				azioni: m.inVolo ? [] : [{ a: 'chiedi-ritiro' }]
			};
		}

		case 'manda-ora': {
			if (m.stato !== 'attesa' || m.subito) return resta(m);
			if (m.chi === 'cli') {
				// la riga è ancora in volo: la CLI non lo sa, lo saprà appena risponde
				if (m.inVolo) return { stato: 'parte', ora: true, azioni: [] };
				// a turno finito non c'è niente da fermare: la CLI comincia da sola ciò che ha in fila, e lo dirà
				if (!ctx.streaming) return resta(m);
				return { stato: 'parte', azioni: [{ a: 'manda-subito' }] };
			}
			// lo tiene la chat: a turno finito parte subito (un invio come un altro); se no si ferma il turno e parte appena è fermato
			return ctx.streaming
				? { stato: 'parte', azioni: [{ a: 'ferma-e-passa' }] }
				: { stato: 'parte', azioni: [{ a: 'parte', passaggio: false, subito: true }] };
		}

		case 'interruzione': {
			// «Ferma e manda ora» già chiesto e adesso «Ferma»: nessun messaggio comincia dopo «Ferma», nemmeno quello. Lo tiene la CLI: la sua interruzione lo toglie (se lo ha già
			// cominciato, il turno si apre e si ferma subito); lo tiene la chat: non parte, torna nel campo
			if (m.stato === 'parte')
				return m.chi === 'cli'
					? { stato: 'parte', ritiroPerche: ev.perche, azioni: [] }
					: // lo tiene la chat: non parte più, e a fine turno torna nel campo con gli altri (si raccolgono insieme)
						{ stato: 'attesa', azioni: [{ a: 'chiudi-passaggio' }] };
			// quello che la CLI tiene in fila (o sta per tenere: la riga è in volo) sarà tolto dalla sua interruzione: torna nel campo quando lo dice. Quello della chat torna a fine turno
			if (m.stato === 'attesa' && m.chi === 'cli')
				return { stato: 'ritiro', ritiroPerche: ev.perche, azioni: [] };
			return resta(m);
		}

		case 'ritiro-esito': {
			if (m.stato !== 'ritiro') return resta(m);
			if (ev.esito === 'tolto') return esce([{ a: 'torna', perche: m.ritiroPerche ?? 'ritira' }]);
			// la richiesta non è arrivata alla CLI: il messaggio è ancora nella sua fila. Se lo aveva ritirato la persona torna «in attesa», con «Ritira» di nuovo usabile; se era un'interruzione
			// (la CLI toglie la fila con la sua) lo decidono i suoi eventi o la fine del processo, come sempre
			if (ev.esito === 'fallito')
				return m.ritiroPerche === 'ritira' || m.ritiroPerche === undefined
					? { stato: 'attesa', azioni: [] }
					: resta(m);
			// la CLI lo aveva già letto: resta nella chat come letto, e la persona lo sa. Se il turno è finito lo ha cominciato lei (`started` lo adotta)
			return {
				stato: ctx.streaming ? 'presa' : 'ritiro',
				ritiroPerche: m.ritiroPerche,
				azioni: [
					...(ctx.streaming ? ([{ a: 'preso', annuncio: false }] as Azione[]) : []),
					{ a: 'avviso-tardi' }
				]
			};
		}

		case 'consegna': {
			const inVolo = { ...m, inVolo: undefined };
			switch (ev.esito) {
				case 'errore':
					// la riga non è arrivata alla CLI: nessuno lo leggerà. Torna nel campo (con la frase del perché, se ce n'era uno)
					return esce([
						{ a: 'torna', perche: m.stato === 'ritiro' ? (m.ritiroPerche ?? 'errore') : 'errore' },
						...passaggio(m)
					]);
				case 'taken':
					// Codex: è dentro il turno, letto subito
					return esce([{ a: 'preso-subito' }, ...passaggio(m)]);
				case 'no-turn': {
					// non c'era un turno a cui darlo, e la CLI non lo ha: dopo «Ferma» o un errore torna nel campo (mai un turno nuovo partito da solo), se no è un invio come un altro
					if (m.stato === 'ritiro')
						return esce([{ a: 'torna', perche: m.ritiroPerche ?? 'ritira' }]);
					if (ctx.interrupting || ctx.errore)
						return esce([{ a: 'torna', perche: ctx.errore ? 'errore' : 'ferma' }, ...passaggio(m)]);
					// Codex: il turno è appena finito. Se la chat non lo sa ancora (la fine non è arrivata) aspetta come per le altre CLI; se no parte come un invio qualunque
					if (m.subito)
						return ctx.streaming
							? { ...resta(inVolo), azioni: [{ a: 'alla-chat' }] }
							: esce([{ a: 'parte', passaggio: false, subito: true }, ...passaggio(m)]);
					// Claude: la CLI non ha la sua fila (o il turno è appena finito): lo tiene la chat, come per le altre CLI
					return m.stato === 'parte'
						? {
								stato: 'parte',
								azioni: [
									{ a: 'alla-chat' },
									ctx.streaming
										? { a: 'ferma-e-passa' }
										: { a: 'parte', passaggio: false, subito: true }
								]
							}
						: { ...resta(inVolo), azioni: [{ a: 'alla-chat' }] };
				}
				case 'queued':
					// la CLI lo ha in fila. Se intanto la persona ha chiesto di toglierlo o di fermare, lo si toglie adesso che la CLI lo conosce
					if (m.stato === 'ritiro') return { ...resta(inVolo), azioni: [{ a: 'chiedi-ritiro' }] };
					if (m.stato === 'parte' && m.ora)
						return { ...resta({ ...inVolo, ora: undefined }), azioni: [{ a: 'manda-subito' }] };
					return resta(inVolo);
			}
			return resta(m);
		}

		case 'turno-finito': {
			// scritto prima di «Ferma»: la persona ha fermato tutto, e un messaggio della chat non parte da solo, comunque finisca il turno
			if (ev.ruolo === 'prima-di-ferma' && m.chi === 'chat' && m.stato === 'attesa')
				return esce([{ a: 'torna', perche: ev.fine === 'errore' ? 'errore' : 'ferma' }]);
			if (ev.fine === 'bene') {
				if (ev.ruolo !== 'primo') return resta(m);
				return m.chi === 'chat' ? resta(m, [{ a: 'parte', passaggio: false }]) : resta(m);
			}
			// fermato o con un errore. Quello che la CLI aveva in fila lo toglie lei (`cancelled`); il messaggio scelto da «Ferma e manda ora» parte; chi sta dietro aspetta il turno nuovo
			if (m.chi === 'cli' || m.stato === 'ritiro') return resta(m);
			if (ev.ruolo === 'dietro') return resta(m);
			const perche = ev.fine === 'errore' ? 'errore' : ev.fine === 'domanda' ? 'domanda' : 'ferma';
			if (ev.ruolo === 'scelto' && m.stato === 'parte')
				return resta(m, [{ a: 'parte', passaggio: true }]);
			if (ev.ruolo === 'dopo-ferma') return resta(m, [{ a: 'parte', passaggio: false }]);
			return esce([{ a: 'torna', perche }]);
		}
	}
}
