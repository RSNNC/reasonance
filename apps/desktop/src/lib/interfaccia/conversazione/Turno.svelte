<!--
	Un turno (design system, componenti/turno.css): la domanda della persona e ciò che l'AI ne ha fatto. La domanda in alto,
	più grande; la risposta sotto, in frasi che capisce chiunque; l'esito in una riga sola, «Fatto» e il tempo, con «Che
	cosa ha fatto» a un clic (le azioni con il nome vero dello strumento). L'ora (#354, `percorso-v1.8.40`) non ha più una
	colonna a sinistra: è l'ultima cosa della riga in fondo al blocco, a destra (l'esito, i comandi del passo in corso, la
	scheda d'errore, la domanda dell'AI); il lettore di schermo la sente alla fine del blocco. I comandi della risposta
	stanno su una piccola carta sotto il turno, a destra, in vista al passaggio o col fuoco; al tocco stanno nella riga,
	insieme all'ora (`.turno__fine`).
	Mentre l'AI lavora, al posto dell'esito c'è il passo in corso: che cosa fa, in parole, da quanto, Ferma e Pausa. Un
	turno che finisce con un errore ha la sua scheda al posto dell'esito. Un turno che finisce su una domanda dell'AI (#356)
	ha, al posto dell'esito, la sua carta («Claude ti chiede: …», «Rispondi qui sotto: Claude aspetta.»): si risponde dal
	campo, scrivendo, senza pulsanti e senza limite di tempo. Risposta la domanda, la carta resta (chi rilegge vede che cosa
	gli era stato chiesto) senza la riga che aspetta, e l'esito dice «Ti ha chiesto», non «Fatto» (decisione dell'08/12/2026,
	giudizio b8). Un turno fermato dice sotto l'esito che cosa è rimasto dei file (giudizio b24).
-->
<script lang="ts">
	import Icona from '../../aspetto/Icona.svelte';
	import { arriva } from '../../aspetto/arrivo';
	import { passoVia } from '../../aspetto/transizioni';
	import type { UiMessage, UiBlock } from '../../chat/types';
	import type { CliId } from '../../transport/cli';
	import { startupState } from '../../transport/startupState.svelte';
	import { profili } from '../../transport/profili.svelte';
	import { quota } from '../../transport/quota.svelte';
	import { ACCESSO_PERSO } from '../../transport/accesso-perso';
	import { CARTELLA_SPARITA } from '../../file/cartella';
	import {
		passi as passiDi,
		fileToccati,
		durataInParole,
		riepilogoAzioni,
		spiegaErrore,
		classificaErrore
	} from '../../chat/lavoro';
	import { ora as oraDi, quandoPreciso } from '../../chat/ore';
	import { costoDellaRisposta } from '../../chat/quotaInParole';
	import { chiede, pezziDellaDomanda, sceltaInParole } from '../../chat/domanda';
	import { rimastoDopoIlFermo } from '../../chat/fermato';
	import { progetto } from '../../file/contesto';
	import { percorsiNominati, type Percorso } from '../../file/percorsi';
	import {
		apriPercorso,
		doveSiApre,
		immagine,
		nomeDi,
		siApreQui,
		trova,
		type Trovato
	} from '../../file/apri';
	import Testo from '../Testo.svelte';
	import Immagine from '../Immagine.svelte';
	import SchedaErrore from './SchedaErrore.svelte';
	import MessaggioInAttesa from './MessaggioInAttesa.svelte';
	import MessaggioPreso from './MessaggioPreso.svelte';
	import ChiaveRichiesta from './ChiaveRichiesta.svelte';
	import type { MessaggioInAttesa as InAttesaDelTurno } from '../../chat/turno.svelte';
	import { m } from '../../paraglide/messages.js';
	import { SEGNO, dividi } from '../Frase.svelte';

	let {
		domanda,
		risposta,
		inCorso = false,
		inPausa = false,
		inizio,
		nuovo = false,
		arrivaDopo,
		nomeAi,
		modello = '',
		frase = '',
		anteprima = false,
		soloCartella = false,
		copiato = false,
		leggendo = false,
		ultimo = false,
		interrotta = false,
		interrottaUltima = false,
		inAttesa = false,
		senzaPunto = false,
		cliAccesso = null,
		accountAccesso,
		nomeAccount,
		onAnnuncia,
		attese = [],
		modoDelleAttese = 'next-step',
		tuttiInAttesa = 0,
		ultimaInAttesa,
		onRitira,
		onMandaOra,
		appenaFermato = false,
		passaggioRapido = false,
		presiInAttesaDiSalire = [],
		presaDa,
		soloSfuma = false,
		senzaAnnuncioDelRimasto = false,
		onPausa,
		onSalvaChiave,
		onNonOraChiave,
		onFile,
		onAnteprima,
		onCopia,
		onLeggi,
		onRifai,
		onTornaPrima,
		onAttivita,
		onCollega,
		onNuovaChat,
		onApriLaTuaAi,
		altraAiOra = false,
		onContinua
	}: {
		/** La domanda della persona; assente solo in una chat che comincia con una risposta. */
		domanda?: UiMessage | undefined;
		/** La risposta dell'AI, se è già arrivata (o sta arrivando). */
		risposta?: UiMessage | undefined;
		/** L'AI sta lavorando su questo turno. */
		inCorso?: boolean;
		inPausa?: boolean;
		/** Quando è partita la domanda (ms): l'orologio del passo. */
		inizio?: number | undefined;
		/** Il turno nasce adesso (la persona ha appena mandato la domanda): arriva salendo e sfumando (giudizio b1). */
		nuovo?: boolean;
		/**
		 * Il turno è la prima domanda della casa col progetto (#426): sale dopo che la casa ha finito di sfumare (`'uscita'`), invece di salire
		 * mentre la sua colonna è ancora coperta dalla casa.
		 */
		arrivaDopo?: 'uscita' | undefined;
		nomeAi: string;
		/** Il modello che ha risposto davvero («Opus 5.5»), per chi lo vuole sapere: nel dettaglio. */
		modello?: string;
		/** La frase che riempie l'attesa prima della prima azione. */
		frase?: string;
		/** C'è una pagina pronta da guardare (al telefono, «Guarda la pagina»). */
		anteprima?: boolean;
		/** La cartella è fatta di documenti e non ha una pagina (#436): il comando dice «Guarda la cartella». */
		soloCartella?: boolean;
		copiato?: boolean;
		leggendo?: boolean;
		/** È l'ultima risposta: lei sola si può rifare. */
		ultimo?: boolean;
		/**
		 * La domanda è rimasta senza risposta e nessuno ci lavora: Reasonance si è chiusa (o è caduta) mentre l'AI lavorava, e
		 * della risposta non si è salvato niente (la giornata tipo, i gesti sbagliati, #426). Prima sotto la domanda non c'era niente.
		 */
		interrotta?: boolean;
		/** …ed è l'ultima domanda della chat: lei sola si può riprovare. */
		interrottaUltima?: boolean;
		/** L'AI ha fatto una domanda e aspetta: la risposta è l'ultima cosa della chat (#356). */
		inAttesa?: boolean;
		/** La cartella era troppo grande per il punto di ripristino, e questo è il primo turno che lo dice (CONTENUTI D15). */
		senzaPunto?: boolean;
		cliAccesso?: CliId | null;
		/** L'account aggiunto con cui lavora la chat (#373, l'id), se non è quello di sempre. */
		accountAccesso?: string | undefined;
		/** Il nome dell'account, solo se l'AI ne ha più d'uno: gli errori lo nominano (C29). */
		nomeAccount?: string | undefined;
		onAnnuncia?: ((testo: string) => void) | undefined;
		/**
		 * I messaggi che la persona ha scritto mentre l'AI lavora e che Claude Code tiene in fila (#396): stanno qui sotto il passo, «in attesa», finché
		 * l'AI non li legge. Quelli delle CLI di un messaggio per volta stanno in un turno loro (`Conversazione`).
		 */
		attese?: readonly InAttesaDelTurno[];
		/** Che cosa farà la CLI di un messaggio scritto adesso: le parole dello stato dei messaggi in attesa. */
		modoDelleAttese?: 'next-step' | 'immediate' | 'after-turn';
		/** Quanti messaggi aspettano in tutta la chat: da due in su i comandi dicono di quale messaggio sono. */
		tuttiInAttesa?: number;
		/** L'ultimo mandato di tutti: i suoi comandi si vedono sempre. */
		ultimaInAttesa?: string | undefined;
		onRitira?: ((id: string) => void) | undefined;
		onMandaOra?: ((id: string) => void) | undefined;
		/** «Ferma e manda ora» ha appena fermato questo turno: la carta dei suoi comandi, sotto il puntatore rimasto lì, non passa sopra il turno nuovo (giudizio 9). */
		appenaFermato?: boolean;
		/** «Ferma e manda ora» sta fermando questo turno: il passo sfuma in `--t-rapido` e il turno nuovo non aspetta di più (#396, `percorso-v1.8.47`). */
		passaggioRapido?: boolean;
		/** La presa (#396): i blocchi `preso` che aspettano di salire (la riga e il passo stanno sfumando) e da dove salgono (la cima che avevano «in attesa»). */
		presiInAttesaDiSalire?: readonly string[];
		presaDa?: ReadonlyMap<string, { cima: number; posto: number }> | undefined;
		/** Questo turno è nato da «Ferma e manda ora»: arriva sfumando al posto del messaggio che se n'è andato, senza salire. */
		soloSfuma?: boolean;
		/** L'esito di questo turno lo ha scritto «Ferma e manda ora»: l'annuncio dice «Fermato dopo N secondi» e il messaggio che parte, e non anche ciò che resta dei file. */
		senzaAnnuncioDelRimasto?: boolean;
		onPausa?: (() => void) | undefined;
		/** «Salva» della carta di una chiave che l'AI chiede (#398): il valore va al lato Rust, nel `.env`. Lancia se non riesce. */
		onSalvaChiave?: ((id: string, valore: string) => Promise<void>) | undefined;
		onNonOraChiave?: ((id: string) => Promise<void>) | undefined;
		onFile?: ((percorso: string, riga?: number) => void) | undefined;
		onAnteprima?: (() => void) | undefined;
		onCopia?: (() => void) | undefined;
		onLeggi?: (() => void) | undefined;
		onRifai?: (() => void) | undefined;
		onTornaPrima?: (() => void) | undefined;
		onAttivita?: (() => void) | undefined;
		onCollega?: ((cli: CliId, account?: string) => void) | undefined;
		/** Il limite d'uso: «Apri una chat nuova» è il recupero principale (percorso, I2). */
		onNuovaChat?: (() => void) | undefined;
		/** La CLI non parte: porta a Impostazioni › La tua AI. */
		onApriLaTuaAi?: (() => void) | undefined;
		/** La chat adesso è con un'altra AI (o un altro account) di quella che ha lavorato in questo turno (#345): il limite non è più il suo ostacolo. */
		altraAiOra?: boolean;
		/** «Continua con un'altra AI» dal limite: apre «Chi lavora con te» sul gruppo delle AI; riceve il comando da cui parte (Esc ci torna). */
		onContinua?: ((da: HTMLElement) => void) | undefined;
	} = $props();

	const id = $props.id();
	/**
	 * Questo turno ha lavorato mentre lo si guardava: ciò che nasce dopo (l'esito, la scheda d'errore, la domanda dell'AI)
	 * arriva come nel percorso; in una chat riaperta c'era già, e non rifà l'arrivo.
	 */
	let vistoLavorare = $state(false);
	$effect(() => {
		if (inCorso) vistoLavorare = true;
	});
	/** Il passo in corso sta sfumando: ciò che nasce a turno finito non è ancora nel disegno (aspetto.css). */
	let passoInUscita = $state(false);
	// se il turno riparte mentre il passo sfuma, l'uscita si interrompe e `onoutroend` non arriva: il segno non resta acceso
	$effect(() => {
		if (inCorso) passoInUscita = false;
	});
	/** Ciò che nasce a turno finito aspetta che il passo in corso sia sfumato (come nel percorso). */
	const dopoIlPasso = $derived({
		quando: vistoLavorare,
		dopo: 'uscita' as const,
		// «Ferma e manda ora»: il passo sfuma in `--t-rapido` e l'esito sale in `--t-breve` (come `chiudiTurno(..., {rapido})` del disegno)
		rapido: passaggioRapido
	});
	const blocchi = $derived(risposta?.blocks ?? []);
	const lista = $derived(passiDi(blocchi));
	const ultimoPasso = $derived(lista.at(-1));
	const ragiona = $derived(inCorso && blocchi.at(-1)?.kind === 'thinking');
	/**
	 * Le chiavi che l'AI ha chiesto in questo turno (#398). Una carta alla volta: la prima aperta si vede, le altre aspettano la loro volta. Mentre una carta è aperta il
	 * passo in corso non c'è (la carta prende il suo posto); quando si chiude il passo torna **sotto** la riga della chiave, non sopra (m5 del disegno: il turno ha
	 * una riga che ricorda dove sta la chiave, e ciò che l'AI fa dopo viene dopo).
	 */
	const chiavi = $derived(
		blocchi.filter((b): b is Extract<UiBlock, { kind: 'chiave' }> => b.kind === 'chiave')
	);
	const chiaveInVista = $derived(chiavi.find((b) => b.stato === 'aperta'));
	const chiaveAperta = $derived(!!chiaveInVista);
	const conChiavi = $derived(chiavi.length > 0);
	/**
	 * I messaggi che la persona ha scritto mentre l'AI lavorava e l'AI ha letto (#396): stanno sotto la domanda del turno, con gli allegati che portavano (i blocchi
	 * `image` e `file` che li seguono nella risposta). Nella storia hanno il posto in cui sono entrati; qui stanno insieme, come nel disegno.
	 */
	const presi = $derived(
		blocchi.flatMap((b, i) => {
			if (b.kind !== 'preso') return [];
			const allegati: UiBlock[] = [];
			for (const x of blocchi.slice(i + 1)) {
				if (x.kind !== 'image' && x.kind !== 'file') break;
				allegati.push(x);
			}
			return [{ blocco: b, allegati }];
		})
	);
	/** La presa sta avvenendo: il passo sfuma insieme alla riga del messaggio, e ricompare quando il messaggio è salito (#396). */
	const inPresa = $derived(presi.some((p) => presiInAttesaDiSalire.includes(p.blocco.id)));
	/** Gli ultimi presi sono nati mentre si guardava (salgono); quelli di una chat riaperta c'erano già. */
	let presiAlMontaggio = $state<Set<string> | null>(null);
	$effect(() => {
		if (presiAlMontaggio === null) presiAlMontaggio = new Set(presi.map((p) => p.blocco.id));
	});
	const errori = $derived(
		blocchi.filter((b): b is Extract<UiBlock, { kind: 'error' }> => b.kind === 'error')
	);
	const haTesto = $derived(
		blocchi.some((b) => b.kind === 'text' && [...b.sentences, b.draft].join('').trim() !== '')
	);
	// l'account della chat (#373) che Reasonance non usa (l'indirizzo è di un altro account, o non è quello di prima): con lui non si lavora,
	// e «Riprova la stessa domanda» non può riuscire. Negli altri casi di accesso perso c'è, come nel percorso (giudizio b16).
	const nonInUso = $derived(!!cliAccesso && profili.bloccato(cliAccesso, accountAccesso));
	/**
	 * Quando torna disponibile l'AI di questa chat, se la misura lo sa (#354): l'errore del limite dice la stessa ora del menu. **Solo la
	 * scheda dell'ultima risposta**: la misura è di adesso, e l'errore di un turno di ieri (o di prima della risposta dopo) non può dire l'ora
	 * di rinnovo di oggi.
	 */
	const rinnovoDelLimite = $derived(
		ultimo && cliAccesso ? quota.rinnovoDelLimite(cliAccesso, accountAccesso) : undefined
	);
	// l'account della chat (#373): se ha ritrovato l'accesso lo dice lui, non quello di sempre
	const ricollegata = $derived(
		cliAccesso
			? accountAccesso
				? profili.conto(cliAccesso, accountAccesso)?.stato === 'pronto'
				: startupState.cliReady(cliAccesso)
			: false
	);
	/**
	 * La domanda su cui è finito il turno (#356): quella che l'AI ha fatto con lo strumento delle domande, o l'ultimo paragrafo
	 * a parole. Resta la carta della domanda anche dopo la risposta (decisione dell'08/12/2026, giudizio b8): chi rilegge la chat
	 * vede che cosa gli era stato chiesto, anche riaprendola dall'archivio.
	 */
	const chiesta = $derived(!inCorso && risposta && !errori.length ? chiede(risposta) : null);
	/** La domanda a cui l'AI aspetta ancora la risposta: la carta dice di rispondere e il turno è vivo. */
	const sospesa = $derived(inAttesa ? chiesta : null);
	/**
	 * L'AI ha solo fatto una domanda: nessuna azione, niente da raccontare in «Che cosa ha fatto». Vale anche dopo la risposta:
	 * il turno resta com'era mentre aspettava, senza ciò che dice che aspetta.
	 */
	const soloDomanda = $derived(!!chiesta && lista.length === 0);

	// ---------- L'ora e l'orologio del passo ----------
	const at = $derived(domanda?.at ?? risposta?.at);
	let adesso = $state(Date.now());
	$effect(() => {
		if (!inCorso) return;
		const t = setInterval(() => (adesso = Date.now()), 1000);
		return () => clearInterval(t);
	});
	const tempo = $derived(inCorso && inizio ? adesso - inizio : risposta?.durata);
	/** «42 s», «1 min 12 s»: il tempo in cifre intere, senza decimi. */
	const tempoPasso = $derived(
		tempo === undefined
			? ''
			: tempo < 60_000
				? m.conversazione_turno_secondi({ s: Math.floor(tempo / 1000) })
				: m.conversazione_turno_minuti({
						min: Math.floor(tempo / 60_000),
						s: Math.floor((tempo % 60_000) / 1000)
					})
	);

	// ---------- Il passo in corso, in parole ----------
	const frasePasso = $derived(
		inPausa
			? m.conversazione_turno_in_pausa({ nome: nomeAi })
			: ultimoPasso
				? `${ultimoPasso.cosa}${ultimoPasso.file ? ` ${ultimoPasso.file}` : ''}`
				: ragiona
					? m.conversazione_turno_ragiono()
					: frase || m.conversazione_turno_leggo()
	);
	// il passo vero allo screen reader, una volta (#379); le frasi d'attesa che girano no
	const passoInParole = $derived(
		inCorso && !inPausa && ultimoPasso
			? `${ultimoPasso.cosa}${ultimoPasso.file ? ` ${ultimoPasso.file}` : ''}`
			: inCorso && ragiona
				? m.conversazione_turno_ragiono()
				: ''
	);
	let detto = '';
	$effect(() => {
		const p = passoInParole;
		if (p && p !== detto) onAnnuncia?.(p);
		detto = p;
	});

	/** La scheda d'errore dice in grassetto la prima frase e poi il resto, come il disegno («Claude si è fermato: …»). */
	function primaFrase(t: string): { titolo: string; resto: string } {
		const i = t.search(/[.:!?](\s|$)/);
		return i < 0
			? { titolo: t, resto: '' }
			: { titolo: t.slice(0, i + 1), resto: t.slice(i + 1).trim() };
	}

	// «Copiata» si dice anche al lettore di schermo (SC 4.1.3): il nome del comando cambia, e l'annunciatore lo dice
	let eraCopiato = false;
	$effect(() => {
		if (copiato && !eraCopiato) onAnnuncia?.(m.conversazione_turno_copiata());
		eraCopiato = copiato;
	});

	// ---------- I file della risposta (#376): dove si aprono, detto prima ----------
	const pr = progetto();
	const toccati = $derived(fileToccati(lista));
	const testoRisposta = $derived(
		blocchi.map((b) => (b.kind === 'text' ? [...b.sentences, b.draft].join('') : '')).join('\n')
	);
	const nominati = $derived(inCorso ? [] : percorsiNominati(testoRisposta));
	let esiti = $state<Record<string, Trovato>>({});
	$effect(() => {
		const base = pr?.base;
		if (!base || inCorso) return;
		const tutti = [...toccati.map((f) => f.percorso), ...nominati.map((n) => n.percorso)];
		let vivo = true;
		void Promise.all(tutti.map((p) => trova(base, p).then((t) => [p, t] as const))).then(
			(coppie) => {
				if (vivo) esiti = Object.fromEntries(coppie);
			}
		);
		return () => {
			vivo = false;
		};
	});
	const dentro = (percorso: string) => {
		const t = esiti[percorso];
		return t?.stato === 'dentro' ? t : undefined;
	};
	const immaginiRisposta = $derived.by(() => {
		const out: string[] = [];
		for (const p of [...toccati.map((f) => f.percorso), ...nominati.map((n) => n.percorso)]) {
			const t = dentro(p);
			if (t?.natura === 'immagine' && !out.includes(t.rel)) out.push(t.rel);
		}
		return out;
	});
	// le immagini hanno il loro nome nella riga dei file, come gli altri, e in più la miniatura sotto (#foto-miniature)
	const cambiati = $derived(toccati);
	/**
	 * Dopo «Ferma»: che cosa è rimasto dei file, in una frase di Reasonance, sotto «Fermato dopo N secondi» (decisione
	 * dell'08/12/2026, giudizio b24). La conosce l'app: i file che gli strumenti hanno scritto e quelli che il punto vede cambiati,
	 * come la linea e il ritorno. Se l'AI ha scritto lei una frase, la sua resta sopra com'è. Finché il punto sta contando non si
	 * dice «nessuno»: sarebbe una promessa senza prova.
	 */
	const rimasto = $derived(
		risposta?.fermata ? rimastoDopoIlFermo(cambiati.length, risposta.ripristino) : null
	);
	// i nomi dei file e, se c'è il punto, come si torna a com'era: la nota del percorso (`percorso-v1.3`), ora sempre sotto
	// «Fermato»; se il punto vede cambiati file che gli strumenti non hanno nominato, si dice solo quanti
	const rimastoInParole = $derived.by(() => {
		if (rimasto === null) return '';
		if (rimasto === 0) return m.conversazione_turno_nessun_file();
		const nomi = cambiati.map((f) => f.nome);
		if (nomi.length !== rimasto)
			return rimasto === 1
				? m.conversazione_turno_resta_un_file()
				: m.conversazione_turno_restano_file({ n: rimasto });
		const torna = !!risposta?.ripristino?.punto;
		if (nomi.length === 1) {
			const elenco = m.conversazione_turno_elenco_uno({ nome: nomi[0] ?? '' });
			return torna
				? m.conversazione_turno_fermo_uno_punto({ elenco })
				: m.conversazione_turno_fermo_uno({ elenco });
		}
		const elenco = m.conversazione_turno_elenco_molti({
			n: nomi.length,
			primi: nomi.slice(0, -1).join(', '),
			ultimo: nomi.at(-1) ?? ''
		});
		return torna
			? m.conversazione_turno_fermo_molti_punto({ elenco })
			: m.conversazione_turno_fermo_molti({ elenco });
	});
	// chi ha fermato il turno mentre lo guardava lo sente anche, una volta (il percorso lo annuncia con «Fermato dopo N secondi»);
	// in una chat riaperta c'era già, e si legge nel testo
	let rimastoDetto = '';
	$effect(() => {
		const f = rimastoInParole;
		if (f && vistoLavorare && !senzaAnnuncioDelRimasto && f !== rimastoDetto) onAnnuncia?.(f);
		rimastoDetto = f;
	});
	/** Le miniature sotto la riga dei file: al massimo quattro, poi «e altre N» (design system, `percorso-v1.2`). */
	const MINIATURE = 4;
	const soloNominati = $derived.by(() => {
		const giaCambiati = toccati.map((f) => dentro(f.percorso)?.rel ?? f.percorso);
		const out: (Percorso & { rel: string })[] = [];
		for (const n of nominati) {
			const t = dentro(n.percorso);
			if (!t || t.natura === 'cartella') continue;
			if (giaCambiati.includes(t.rel) || out.some((o) => o.rel === t.rel)) continue;
			out.push({ ...n, rel: t.rel });
		}
		return out;
	});
	const MOSTRATI = 5;
	let tuttiINominati = $state(false);
	const nominatiInVista = $derived(tuttiINominati ? soloNominati : soloNominati.slice(0, MOSTRATI));
	const figure = $state<Record<string, string | null>>({});
	$effect(() => {
		const base = pr?.base;
		if (!base) return;
		const rels = immaginiRisposta;
		const fatti: string[] = [];
		let vivo = true;
		for (const rel of rels)
			immagine(base, rel).then(
				(i) => {
					if (!vivo) return URL.revokeObjectURL(i.url);
					fatti.push(i.url);
					figure[rel] = i.url;
				},
				() => {
					if (vivo) figure[rel] = null;
				}
			);
		return () => {
			vivo = false;
			fatti.forEach((u) => URL.revokeObjectURL(u));
		};
	});
	function apriFile(percorso: string, riga?: number): void {
		if (pr?.base) void apriPercorso(pr.base, { percorso, riga }, pr.nelCodice);
		else onFile?.(percorso, riga);
	}
	/** Dove si apre, nelle parole del disegno: il testo e le immagini «si aprono qui», nella cartella del risultato. */
	const dove = (percorso: string) => {
		const t = dentro(percorso);
		return !t || siApreQui(t.natura) ? m.conversazione_turno_si_apre_qui() : doveSiApre(t.natura);
	};
	const conFile = $derived(
		!inCorso &&
			!errori.length &&
			!!(cambiati.length || nominatiInVista.length || immaginiRisposta.length)
	);

	// ---------- Che cosa ha fatto ----------
	let dettaglio = $state(false);
	/** Il momento di ogni azione dall'inizio della risposta, «0:41». */
	const partenza = $derived(lista.find((p) => p.inizio)?.inizio ?? at);
	function quando(ms: number | undefined): string {
		if (!ms || !partenza) return '';
		const s = Math.max(0, Math.round((ms - partenza) / 1000));
		return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
	}
	const quantiFile = $derived(Math.max(toccati.length, risposta?.ripristino?.cambiati ?? 0));
	/** Ciò che chiude «Che cosa ha fatto» prima del modello: le azioni e l'AI. Il modello sta a parte (`.modello-intero`: non si spezza al trattino). */
	const riepilogo = $derived(
		[riepilogoAzioni(lista.length, quantiFile, risposta?.durata), nomeAi]
			.filter(Boolean)
			.join(' · ')
	);

	const testoDomanda = $derived(
		(domanda?.blocks ?? [])
			.map((b) => (b.kind === 'text' ? [...b.sentences, b.draft].join('') : ''))
			.join('')
	);
	const immaginiDomanda = $derived(
		(domanda?.blocks ?? []).flatMap((b) => (b.kind === 'image' ? b.images : []))
	);
	const fileDomanda = $derived(
		(domanda?.blocks ?? []).flatMap((b) => (b.kind === 'file' ? b.files : []))
	);
</script>

<li
	class="turno"
	data-vivo={inCorso || !!sospesa || undefined}
	data-passo-in-uscita={passoInUscita || undefined}
	data-appena-fermato={appenaFermato || undefined}
	data-turno={domanda?.id}
	data-risposta={risposta?.id}
	use:arriva={{ quando: nuovo, dopo: arrivaDopo, soloSfuma }}
>
	{#if domanda}
		<span class="solo-lettore">{m.conversazione_turno_tu()}</span>
		<p class="turno__domanda">
			{#each domanda.parti ?? [] as parte, i (`${i}-${parte}`)}<span class="parte"
					><Icona nome="indica" />{parte}</span
				>{/each}{testoDomanda}
		</p>
		{#if immaginiDomanda.length || fileDomanda.length}
			<ul class="campo__allegati" aria-label={m.conversazione_turno_allegati()}>
				{#each immaginiDomanda as img, k (k)}
					<li>
						<Immagine immagine={img} alt={m.conversazione_turno_immagine_allegata({ n: k + 1 })} />
					</li>
				{/each}
				{#each fileDomanda as f, k (k)}
					<li class="allegato">
						<Icona nome="file" /><span class="allegato__nome">{f.name}</span>
					</li>
				{/each}
			</ul>
		{/if}
	{/if}

	{#each presi as p (p.blocco.id)}
		<MessaggioPreso
			blocco={p.blocco}
			allegati={p.allegati}
			vivo={inCorso}
			arriva={vistoLavorare && !presiAlMontaggio?.has(p.blocco.id)}
			inAttesaDiSalire={presiInAttesaDiSalire.includes(p.blocco.id)}
			da={presaDa?.get(p.blocco.id)}
		/>
	{/each}

	{@render passoInCorso(false)}

	{#each attese as a (a.id)}
		<MessaggioInAttesa
			messaggio={a}
			modo={modoDelleAttese}
			{nomeAi}
			tutti={tuttiInAttesa}
			ultima={a.id === ultimaInAttesa}
			sfumaSubito={passaggioRapido}
			onRitira={(id) => onRitira?.(id)}
			onMandaOra={(id) => onMandaOra?.(id)}
		/>
	{/each}

	{#each blocchi as b (b.id)}
		{#if b.kind === 'text' && b.role === 'assistant'}
			{#if chiesta?.dividi?.id === b.id}
				<!-- il testo finisce su una domanda: ciò che sta prima è la risposta, la domanda sta nella sua carta -->
				{#if chiesta.dividi.prima.trim()}
					<div class="turno__risposta">
						<Testo
							blocco={{ ...b, sentences: [chiesta.dividi.prima], draft: '' }}
							inArrivo={false}
						/>
					</div>
				{/if}
			{:else}
				<div class="turno__risposta"><Testo blocco={b} inArrivo={inCorso} /></div>
			{/if}
		{:else if b.kind === 'chiave'}
			<!-- la chiave che l'AI chiede (#398): la carta con il campo privato, poi la riga che dice dove sta. Una carta alla volta -->
			{#if b.stato !== 'aperta' || b.id === chiaveInVista?.id}
				<ChiaveRichiesta
					blocco={b}
					{nomeAi}
					ora={oraDelTurno}
					onSalva={onSalvaChiave}
					onNonOra={onNonOraChiave}
					{onAnnuncia}
				/>
			{/if}
		{:else if b.kind === 'permission'}
			{@const [prima, dopo] = dividi(
				m.conversazione_turno_permesso({ nome: nomeAi, strumento: SEGNO })
			)}
			<p class="turno__nota" role="status">
				{prima}<code>{b.toolName}</code>{dopo}
			</p>
		{/if}
	{/each}

	{@render passoInCorso(true)}

	{#if conFile}
		<div class="turno__file" use:arriva={dopoIlPasso}>
			{#each cambiati as f (f.percorso)}
				<button
					type="button"
					class="file-nome"
					title={f.percorso}
					aria-label={f.piu
						? m.conversazione_turno_file_piu_aria({
								nome: f.nome,
								piu: f.piu,
								dove: dove(f.percorso)
							})
						: m.conversazione_turno_file_aria({ nome: f.nome, dove: dove(f.percorso) })}
					onclick={() => apriFile(f.percorso)}
					><b>{f.nome}</b>
					<span>· {f.piu ? `+${f.piu}, ` : ''}{dove(f.percorso)}</span></button
				>
			{/each}
			{#each nominatiInVista as n (n.rel)}
				<button
					type="button"
					class="file-nome"
					title={n.rel}
					aria-label={n.riga
						? m.conversazione_turno_nominato_riga_aria({
								nome: nomeDi(n.rel),
								riga: n.riga,
								dove: dove(n.percorso)
							})
						: m.conversazione_turno_file_aria({ nome: nomeDi(n.rel), dove: dove(n.percorso) })}
					onclick={() => apriFile(n.percorso, n.riga)}
					><b>{nomeDi(n.rel)}</b>
					<span
						>· {n.riga
							? m.conversazione_turno_nominato_riga({ riga: n.riga, dove: dove(n.percorso) })
							: dove(n.percorso)}</span
					></button
				>
			{/each}
			{#if soloNominati.length > MOSTRATI && !tuttiINominati}
				<button
					type="button"
					class="comando comando--discreto"
					onclick={() => (tuttiINominati = true)}
					>{m.conversazione_turno_altri({ n: soloNominati.length - MOSTRATI })}</button
				>
			{/if}
		</div>
		{#if immaginiRisposta.length}
			<ul
				class="turno__immagini"
				aria-label={m.conversazione_turno_immagini()}
				use:arriva={dopoIlPasso}
			>
				{#each immaginiRisposta.slice(0, MINIATURE) as rel (rel)}
					<li>
						<button
							type="button"
							class="miniatura"
							aria-label={m.conversazione_turno_miniatura({ nome: nomeDi(rel) })}
							title={rel}
							onclick={() => pr?.nelCodice(rel)}
							>{#if figure[rel]}<img src={figure[rel]} alt="" />{/if}</button
						>
					</li>
				{/each}
				{#if immaginiRisposta.length > MINIATURE}
					<li class="turno__immagini-altre">
						{m.conversazione_turno_e_altre({ n: immaginiRisposta.length - MINIATURE })}
					</li>
				{/if}
			</ul>
		{/if}
	{/if}

	{#if chiesta}
		<!-- la domanda dell'AI (#356, percorso `domanda-agente`, `.turno__chiede`): al posto dell'esito. Le scelte che l'AI ha
		     offerto sono parole, non pulsanti: si risponde scrivendo, e l'AI aspetta quanto serve. Risposta la domanda la carta
		     resta, senza ciò che dice che aspetta (decisione dell'08/12/2026). -->
		<div class="turno__chiede" data-domanda={chiesta.origine} use:arriva={dopoIlPasso}>
			{#each chiesta.domande as d, k (k)}
				<p>
					{#if k === 0}{m.conversazione_turno_ti_chiede({ nome: nomeAi }) +
							' '}{/if}{#each pezziDellaDomanda(d) as pezzo, n (n)}{#if pezzo.codice}<code
								>{pezzo.testo}</code
							>{:else}{pezzo.testo}{/if}{/each}
				</p>
			{:else}
				<p>{m.conversazione_turno_ti_chiede_una_cosa({ nome: nomeAi })}</p>
			{/each}
			{#if chiesta.opzioni.length}
				<small>{chiesta.opzioni.map(sceltaInParole).join(' · ')}</small>
			{/if}
			{#if sospesa}<small
					>{m.conversazione_turno_rispondi_sotto({ nome: nomeAi })}{@render oraDelTurno()}</small
				>{/if}
		</div>
	{/if}

	{#each errori as e, k (e.id)}
		<!-- l'ora del turno sta una volta sola: in fondo alla scheda (il messaggio al telefono, i comandi al computer) dell'ultimo errore -->
		{@const oraScheda = k === errori.length - 1 ? at : undefined}
		{#if e.code === ACCESSO_PERSO}
			{@render schedaAccesso(e, oraScheda)}
		{:else if e.code === CARTELLA_SPARITA}
			<!-- la cartella della chat spostata o rinominata con l'app aperta (#426): lo dice, e «Riprova» quando è tornata -->
			<SchedaErrore
				arrivo={vistoLavorare}
				titolo={m.chat_errore_cartella_sparita_titolo()}
				frase={m.chat_errore_cartella_sparita_frase()}
				vero={e.message}
				registro={e.registro}
				riprova={ultimo ? onRifai : undefined}
				at={oraScheda}
			/>
		{:else}
			{@const specie = classificaErrore(e.message)}
			<!-- il limite (#345): «Continua con un'altra AI» è il primo comando, «Apri una chat nuova» il secondo, «Riprova la stessa domanda» discreto.
			     A cambio fatto «Continua…» non c'è più e «Riprova la stessa domanda» è il primo: rimanda la domanda all'AI nuova -->
			{@const alLimite = ultimo && specie === 'limite' && !!onContinua}
			{@const recupero =
				alLimite && !altraAiOra
					? { nome: m.conversazione_continua_altra_ai(), fa: onContinua! }
					: specie === 'programma-mancante' && onApriLaTuaAi
						? { nome: m.conversazione_ritirata_impostazioni(), fa: onApriLaTuaAi }
						: undefined}
			<SchedaErrore
				arrivo={vistoLavorare}
				titolo={primaFrase(
					spiegaErrore(e.message, nomeAi, nomeAccount, Date.now(), rinnovoDelLimite)
				).titolo}
				frase={primaFrase(
					spiegaErrore(e.message, nomeAi, nomeAccount, Date.now(), rinnovoDelLimite)
				).resto}
				vero={e.message}
				registro={e.registro}
				primo={recupero}
				altro={alLimite && onNuovaChat
					? { nome: m.conversazione_apri_chat_nuova(), fa: onNuovaChat }
					: undefined}
				riprovaPrimario={alLimite && altraAiOra}
				riprovaDiscreto={alLimite && !altraAiOra}
				riprova={ultimo ? onRifai : undefined}
				at={oraScheda}
			/>
		{/if}
	{/each}

	{#if senzaPunto && risposta?.senzaPunto}
		<!-- una cartella troppo grande non ha il punto di ripristino (D15): lo dice il turno, una volta -->
		<p class="turno__nota">{m.conversazione_turno_senza_punto({ nome: nomeAi })}</p>
	{/if}

	{#if interrotta && !inCorso && !risposta}
		<!-- Reasonance chiusa mentre l'AI lavorava (#426): come la chat lasciata (#382, E6), lo dice e offre «Riprova» -->
		<div class="turno__esito" data-interrotta use:arriva={dopoIlPasso}>
			<span>{m.conversazione_turno_fermato_chiusa()}</span>
			{#if interrottaUltima && onRifai}<button type="button" class="comando" onclick={onRifai}
					>{m.conversazione_turno_riprova()}</button
				>{/if}{@render oraDelTurno()}
		</div>
	{:else if !inCorso && !risposta && !errori.length}
		<!-- una domanda senza risposta né esito (una chat riaperta a metà): l'ora ha comunque il suo posto in fondo, a destra -->
		<div class="turno__esito" data-senza-esito>{@render oraDelTurno()}</div>
	{/if}

	{#if !inCorso && risposta && !errori.length}
		<div class="turno__esito" use:arriva={dopoIlPasso}>
			{#if risposta.lasciata}
				<!-- la persona ha cambiato chat mentre l'AI lavorava (#382, E6): la risposta a metà è qui, e «Riprova» rimanda la
				     domanda -->
				<span>{m.conversazione_turno_fermato_cambio()}</span>
				{#if ultimo && onRifai}<button type="button" class="comando" onclick={onRifai}
						>{m.conversazione_turno_riprova()}</button
					>{/if}
			{:else if risposta.fermata}
				<span>{m.conversazione_turno_fermato()}</span>
				{#if risposta.durata}<span
						>{m.conversazione_turno_dopo({ durata: durataInParole(risposta.durata) })}</span
					>{/if}
			{:else if sospesa}
				<!-- aspetta la risposta: la carta dice tutto, l'esito non c'è ancora -->
			{:else if chiesta}
				<!-- risposta la domanda: il turno ha solo chiesto, non «fatto» (decisione dell'08/12/2026, giudizio b8) -->
				<span>{m.conversazione_turno_ti_ha_chiesto()}</span>
				{#if risposta.durata}<span
						>{m.conversazione_turno_in({ durata: durataInParole(risposta.durata) })}</span
					>{/if}
			{:else}
				<span class="fatto">{m.conversazione_turno_fatto()}</span>
				{#if risposta.durata}<span
						>{m.conversazione_turno_in({ durata: durataInParole(risposta.durata) })}</span
					>{/if}
			{/if}
			<!-- una domanda senza lavoro prima (percorso `domanda-agente`) non ha niente da raccontare: i dettagli ci sono se l'AI ha fatto
			     qualcosa -->
			{#if !soloDomanda}<button
					type="button"
					class="comando comando--discreto"
					aria-expanded={dettaglio}
					aria-controls="{id}-dettaglio"
					onclick={() => (dettaglio = !dettaglio)}
					>{dettaglio
						? m.conversazione_turno_nascondi()
						: m.conversazione_turno_cosa_ha_fatto()}</button
				>{/if}
			<!-- una domanda che aspetta la risposta sta da sola (percorso, #domanda-agente): né «Guarda la pagina» né copia, leggi,
			     rifai (giudizio b21: «Rifai» su una domanda a cui non si è risposto confonde) -->
			{#if anteprima && onAnteprima && !sospesa}
				<button
					type="button"
					class="comando solo-telefono"
					data-apri-anteprima
					onclick={onAnteprima}
					><Icona nome="occhio" />{soloCartella
						? m.conversazione_turno_guarda_la_cartella()
						: m.conversazione_turno_guarda_la_pagina()}</button
				>
			{/if}
			<!-- i comandi della risposta e l'ora, insieme in fondo alla riga, a destra: al tocco vanno a capo insieme, e se non ci stanno
			     l'uno accanto all'altra l'ora va sotto, ancora a destra; col puntatore i comandi sono la carta sotto il turno (turno.css) -->
			<span class="turno__fine">
				<span class="turno__azioni" hidden={!!sospesa}>
					{#if onTornaPrima}
						<button
							type="button"
							class="comando comando--discreto comando--icona"
							aria-label={m.conversazione_turno_torna_prima()}
							title={m.conversazione_turno_torna_prima()}
							onclick={onTornaPrima}><Icona nome="indietro" /></button
						>
					{/if}
					{#if haTesto}
						<button
							type="button"
							class="comando comando--discreto comando--icona"
							aria-label={copiato
								? m.conversazione_turno_copiata_etichetta()
								: m.conversazione_turno_copia()}
							title={copiato
								? m.conversazione_turno_copiata_etichetta()
								: m.conversazione_turno_copia()}
							onclick={onCopia}><Icona nome={copiato ? 'spunta' : 'copia'} /></button
						>
						<button
							type="button"
							class="comando comando--discreto comando--icona"
							aria-label={leggendo
								? m.conversazione_turno_ferma_lettura()
								: m.conversazione_turno_leggi()}
							title={leggendo
								? m.conversazione_turno_ferma_lettura()
								: m.conversazione_turno_leggi()}
							aria-pressed={leggendo}
							onclick={onLeggi}><Icona nome="leggi" /></button
						>
					{/if}
					{#if ultimo && onRifai}
						<button
							type="button"
							class="comando comando--discreto comando--icona"
							aria-label={m.conversazione_turno_rifai()}
							title={m.conversazione_turno_rifai()}
							onclick={onRifai}><Icona nome="rifai" /></button
						>
					{/if}
				</span>
				{#if !sospesa}{@render oraDelTurno()}{/if}
			</span>
		</div>
		{#if rimasto !== null}
			<!-- dopo «Ferma»: che cosa è rimasto dei file, una frase di Reasonance sotto l'esito (decisione dell'08/12/2026, giudizio
			     b24). La frase che l'AI ha scritto, se l'ha scritta, sta sopra com'è. -->
			<p class="turno__nota turno__nota--rimasto" use:arriva={dopoIlPasso}>{rimastoInParole}</p>
		{/if}
		{#if risposta && !soloDomanda}
			<div class="dettaglio" id="{id}-dettaglio" data-aperto={dettaglio || undefined}>
				<ol aria-label={m.conversazione_turno_azioni()}>
					{#each lista as p (p.id)}
						<li>
							<span class="numeri">{quando(p.inizio)}</span><span
								>{#if p.strumento}<code>{p.strumento}</code
									>{/if}{`${p.strumento ? ' ' : ''}${p.file || p.cosa}${p.errore ? ` · ${m.conversazione_turno_non_riuscita()}` : ''}`}</span
							>
						</li>
					{/each}
					<li>
						<span class="numeri"></span><span
							>{`${riepilogo}${modello ? ' · ' : ''}`}{#if modello}<span class="modello-intero"
									>{modello}</span
								>{/if}{risposta.costo !== undefined
								? ' '
								: ''}{#if risposta.costo !== undefined}<span class="costo"
									>{costoDellaRisposta(risposta.costo)}</span
								>{/if}</span
						>
					</li>
					{#if onAttivita && lista.length}
						<li class="dettaglio__storia">
							<span></span><button type="button" class="dettaglio__vai" onclick={onAttivita}
								>{m.conversazione_turno_storia()}</button
							>
						</li>
					{/if}
				</ol>
			</div>
		{/if}
	{/if}
</li>

{#snippet passoInCorso(sotto: boolean)}
	{#if inCorso && !chiaveAperta && conChiavi === sotto}
		<div
			class="passo"
			data-in-pausa={inPausa || undefined}
			data-presa={inPresa || undefined}
			out:passoVia={{
				subito: errori.length > 0,
				rapido: passaggioRapido,
				perLaChiave: chiaveAperta
			}}
			onoutrostart={() => (passoInUscita = true)}
			onoutroend={() => (passoInUscita = false)}
		>
			<p class="passo__frase">
				<span data-testo>{frasePasso}</span>
				{#if tempoPasso}<span class="passo__tempo">{tempoPasso}</span>{/if}{@render oraDelTurno(
					true
				)}
			</p>
			<div class="passo__comandi">
				<button
					type="button"
					class="comando comando--discreto"
					aria-pressed={inPausa}
					onclick={onPausa}
					><Icona nome={inPausa ? 'riprendi' : 'pausa'} /><span
						>{inPausa ? m.conversazione_turno_riprendi() : m.conversazione_turno_pausa()}</span
					></button
				>{@render oraDelTurno()}
			</div>
		</div>
	{/if}
{/snippet}

<!-- L'ora del turno, in fondo al blocco (turno.css, `.ora`). Nel turno in corso porta «adesso» (nell'accento); `nelTesto` è la copia che
     sta in fondo alla frase del passo al telefono (due `<time>` nel markup, uno solo si vede e uno solo si sente: `.ora--testo`). -->
{#snippet oraDelTurno(nelTesto = false)}
	{#if at}
		<time
			class={['ora', nelTesto && 'ora--testo']}
			datetime={new Date(at).toISOString()}
			title={quandoPreciso(at)}
			>{#if inCorso}<span>{oraDi(at)}</span><span data-adesso-testo
					>{m.conversazione_turno_adesso()}</span
				>{:else}{oraDi(at)}{/if}</time
		>
	{/if}
{/snippet}

{#snippet schedaAccesso(e: Extract<UiBlock, { kind: 'error' }>, oraScheda: number | undefined)}
	<SchedaErrore
		arrivo={vistoLavorare}
		titolo={ricollegata
			? nomeAccount
				? m.conversazione_turno_ricollegata_account({ nome: nomeAi, account: nomeAccount })
				: m.conversazione_turno_ricollegata({ nome: nomeAi })
			: nomeAccount
				? m.conversazione_turno_accesso_perso_account({ nome: nomeAi, account: nomeAccount })
				: m.conversazione_turno_accesso_perso({ nome: nomeAi })}
		frase={ricollegata
			? m.conversazione_turno_riprova_riparte()
			: // la frase nomina l'account («… con lavoro@studio.it»): è lui che si ricollega; se nomina l'AI, è lei (P19, C21 e C29)
				nomeAccount
				? m.conversazione_turno_ricollega_riprova_account()
				: m.conversazione_turno_ricollega_riprova()}
		vero={e.message}
		registro={e.registro}
		primo={ultimo && !ricollegata && cliAccesso && onCollega
			? {
					nome: m.conversazione_turno_collega({ nome: nomeAi }),
					// con più account, «Collega» si apre sull'account della chat (C29)
					fa: () => cliAccesso && onCollega(cliAccesso, accountAccesso)
				}
			: undefined}
		riprova={ultimo && !nonInUso ? onRifai : undefined}
		at={oraScheda}
	/>
{/snippet}

<style>
	/* La presa (#396, `percorso-v1.8.47`): il passo sfuma in `--t-rapido` mentre la riga del messaggio sfuma, il messaggio sale in `--t-breve`, e il passo ricompare sotto di lui in
	   `--t-rapido` quando il messaggio è fermo (`--t-breve`): mentre il messaggio sale, la chat scende e il passo attraversa il posto del messaggio, e se ricomparisse prima i due testi
	   si leggerebbero uno sull'altro (quinto giro: due fotogrammi di sovrapposizione col ritardo `--t-scatto` del disegno) */
	.passo {
		transition: opacity var(--t-rapido) var(--curva-dissolvenza) var(--t-breve);
	}
	.passo[data-presa] {
		opacity: 0;
		transition: opacity var(--t-rapido) var(--curva-sfuma-via);
	}
</style>
