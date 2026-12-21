<!--
	La cartella, la seconda vista del risultato (design system, componenti/cartella.css; luogo 11; D7-D12, D14): a sinistra
	l'albero della cartella, a destra il file che si è toccato. Il file si apre solo così (D14, risposta 3): nell'albero, o
	dal suo nome nella risposta. Che cosa mostrare lo decide la natura del file (#376, lato Rust, `files_trova`): il codice
	con i numeri di riga e i tre colori del disegno (solo lettura), il markdown anche «letto», l'immagine adattata o a
	grandezza vera, il documento che si apre con il programma del computer, il programma che non parte; il file che non c'è
	o è fuori dalla cartella lo dice in parole.

	Quando nessun file è aperto, a turno finito il risultato non resta vuoto: la carta del lavoro com'è adesso (la pagina
	com'è, o il file che l'ultima richiesta ha toccato, in piccolo) e, accanto, l'ultima richiesta con i file che ha
	cambiato, ognuno con la sua figurina (I1, #387).

	Guardando com'era un punto della linea (#387, `lavoro/passato.svelte.ts`) l'albero e i file sono quelli di allora, letti
	dall'archivio dei punti in sola lettura: «Il lavoro com'era alle …», il file «com'era alle …». Un file che allora non
	c'era, o era troppo grande per il punto, lo dice. Un documento che si apre con un altro programma non si apre da qui.
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { invoke } from '@tauri-apps/api/core';
	import Icona from '../../aspetto/Icona.svelte';
	import { durata, ridotto, token } from '../../aspetto/movimento';
	import { media as formaMedia } from '../../aspetto/radice';
	import Segmenti from '../../aspetto/Segmenti.svelte';
	import { albero as tastieraAlbero } from '../../aspetto/tastiera';
	import { annuncia } from '../../annunci.svelte';
	import { inTauri } from '../../transport/cli';
	import { colora, isMarkdown, langOf, righeNude, type Pezzo } from '../../code/highlight';
	import { renderMarkdown } from '../../chat/markdown';
	import { linkFuori } from '../../file/link';
	import { ui } from '../../lavoro/stato.svelte';
	import { passi, fileToccati } from '../../chat/lavoro';
	import { ora as oraDi } from '../../chat/ore';
	import {
		apriFuori,
		doveSiApre,
		siApreQui,
		immagine,
		mostraNellaCartella,
		nomeDi,
		trova,
		type Natura
	} from '../../file/apri';
	import { programmaDi, tipoAnteprima } from '../../file/anteprima';
	import { fileNelTesto } from '../../file/nelTesto';
	import { dividiNome } from '../../file/percorsi';
	import { fileCambiati, risposteTornateIndietro } from '../../file/ripristino.svelte';
	import {
		disegnaAdesso,
		disegnaFile,
		foto,
		genereDi,
		origineAdesso,
		originePunto,
		principale,
		figurinaDelPunto,
		type Origine
	} from '../../file/comEra.svelte';
	import { passato } from '../../lavoro/passato.svelte';
	import Figurina from '../linea/Figurina.svelte';
	import AnteprimaDocumento from './AnteprimaDocumento.svelte';
	import Albero from './Albero.svelte';
	import { m } from '../../paraglide/messages.js';
	import { getLocale } from '../../paraglide/runtime.js';
	import { SEGNO, dividi } from '../Frase.svelte';

	let {
		base,
		titolo = '',
		conSito = false,
		onPickFolder
	}: {
		base?: string | undefined;
		/** Il nome del progetto come la persona lo conosce («Ciclofficina Rossi»): l'albero e la testata del file lo dicono, non
		 *  il nome tecnico della cartella (c P11). */
		titolo?: string;
		/** Il progetto è un sito (la sua pagina è in vista): «La cartella» mostra il file toccato e basta (percorso `#fatto`). */
		conSito?: boolean;
		onPickFolder?: (() => void) | undefined;
	} = $props();

	const tauri = inTauri();
	const nomeTecnico = $derived(base ? (base.split(/[\\/]/).filter(Boolean).pop() ?? base) : '');
	const nome = $derived(titolo || nomeTecnico);
	const relDi = (percorso: string) => {
		if (!base) return percorso;
		const b = base.replace(/[\\/]+$/, '');
		return percorso.startsWith(b) ? percorso.slice(b.length).replace(/^[\\/]+/, '') : percorso;
	};
	/** Le risposte che un ritorno ha tolto: i loro file non ci sono più, e non si contano né si descrivono (c P19). */
	const tolte = $derived(risposteTornateIndietro(ui.messaggi));
	const cambi = $derived.by(() => {
		const out: Record<string, number> = {};
		ui.messaggi.forEach((m, i) => {
			if (m.role === 'assistant' && !tolte.has(i))
				for (const f of fileToccati(passi(m.blocks)))
					out[relDi(f.percorso)] = (out[relDi(f.percorso)] ?? 0) + f.piu;
		});
		return out;
	});

	// ---------- Il lavoro com'è adesso: l'ultima richiesta finita che ha cambiato dei file ----------
	const esito = $derived.by(() => {
		if (!base) return undefined;
		const msg = ui.messaggi;
		for (let i = msg.length - 1; i >= 0; i--) {
			const m = msg[i]!;
			if (m.role !== 'assistant' || tolte.has(i)) continue;
			// durante il turno restano i file della richiesta di prima (cartella.css, P4 I1)
			if (ui.agenteLavora && i === msg.length - 1) continue;
			const file = fileToccati(passi(m.blocks))
				.map((f) => relDi(f.percorso))
				.filter((r) => !r.startsWith('/') && !r.startsWith('~') && !r.startsWith('..'));
			if (!file.length) continue;
			const domanda = msg.slice(0, i).findLast((x) => x.role === 'user');
			const testo = (domanda?.blocks ?? [])
				.map((b) => (b.kind === 'text' ? [...b.sentences, b.draft].join('') : ''))
				.join('')
				.trim();
			return { at: domanda?.at, domanda: testo, file: [...new Set(file)] };
		}
		return undefined;
	});

	/**
	 * Un sito: la sua pagina è in vista (`conSito`), o il file toccato dall'ultima richiesta è la sua pagina (`index.html`). Il secondo
	 * caso c'è anche quando la pagina non è ancora stata aperta in questa sessione (appena riaperta l'app, al telefono) o il sito è spento.
	 */
	const sito = $derived(conSito || !!esito?.file.includes('index.html'));

	// ---------- Com'era: l'albero e i file di un punto della linea (#387) ----------
	const guardato = $derived(passato.guardato);
	const inPassato = $derived(!!guardato);
	/** L'ora del punto che si guarda («18:36»), o vuota se non la si sa. */
	const oraGuardata = $derived.by(() => {
		const t = guardato?.at ?? passato.albero?.creato;
		return t ? oraDi(t) : '';
	});
	/** Da dove si legge un file: la cartella di adesso, o il punto che si guarda. */
	const origine = $derived<Origine | null>(
		guardato ? originePunto(guardato.cartella, guardato.punto) : base ? origineAdesso(base) : null
	);
	const testoDi = (m: { blocks: readonly { kind: string }[] } | undefined) =>
		(m?.blocks ?? [])
			.map((b) => {
				const t = b as unknown as { kind: string; sentences?: string[]; draft?: string };
				return t.kind === 'text' ? [...(t.sentences ?? []), t.draft ?? ''].join('') : '';
			})
			.join('')
			.trim();
	/** La richiesta del punto che si guarda, e i file che la richiesta di prima ha toccato (per scegliere la carta). */
	const richiestaGuardata = $derived.by(() => {
		if (!guardato) return undefined;
		const i = ui.messaggi.findIndex((m) => m.id === guardato.id);
		if (i < 0) return undefined;
		const prima = ui.messaggi.slice(0, i).findLast((m) => m.role === 'assistant');
		return {
			domanda: testoDi(ui.messaggi[i]),
			preferiti: prima
				? fileToccati(passi(prima.blocks))
						.map((f) => relDi(f.percorso))
						.filter((r) => !r.startsWith('/') && !r.startsWith('~') && !r.startsWith('..'))
				: []
		};
	});
	/** Il file che dice com'era il lavoro in quel punto: la carta grande, e ciò che si apre toccandola. */
	const principaleGuardato = $derived(
		passato.albero ? principale(passato.albero, richiestaGuardata?.preferiti ?? []) : undefined
	);
	/** L'ultimo file toccato che c'è ancora: la carta grande di adesso si apre su di lui. */
	const principaleAdesso = $derived(
		esito?.file.includes('index.html') ? 'index.html' : esito?.file.at(-1)
	);
	/** I file dell'ultima richiesta con quello della carta per ultimo (la figurina prende l'ultimo che c'è). */
	const filePerLaCarta = $derived(
		esito ? [...esito.file.filter((f) => f !== principaleAdesso), principaleAdesso!] : []
	);
	/** Un percorso del punto che si guarda sta nell'albero? (un file nato dopo, allora non c'era) */
	const delPunto = (rel: string) => passato.albero?.file.find((f) => f.percorso === rel);

	/** L'elenco di una cartella com'era nel punto (l'albero legge una cartella alla volta, come `files_list`). */
	function listaDelPunto(a: NonNullable<typeof passato.albero>) {
		return async (rel: string) => {
			const pre = rel ? `${rel}/` : '';
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- elenco locale, non stato
			const voci = new Map<string, boolean>();
			for (const f of a.file)
				if (f.percorso.startsWith(pre)) {
					const resto = f.percorso.slice(pre.length);
					const i = resto.indexOf('/');
					if (i < 0) voci.set(resto, voci.get(resto) ?? false);
					else voci.set(resto.slice(0, i), true);
				}
			for (const c of a.cartelle)
				if (c.startsWith(pre)) voci.set(c.slice(pre.length).split('/')[0]!, true);
			return [...voci]
				.map(([name, is_dir]) => ({ name, is_dir }))
				.sort(
					(x, y) => Number(y.is_dir) - Number(x.is_dir) || x.name.localeCompare(y.name, getLocale())
				);
		};
	}

	let aperto = $state('');
	let contenuto = $state('');
	let errore = $state('');
	/** Una frase intera per la persona (com'era: «Alle 18:36 questo file non c'era ancora.»), al posto del file. */
	let frase = $state('');
	let natura = $state<Natura | null>(null);
	/** La riga che la risposta ha citato (`src/app.ts:42`): segnata e portata al centro. */
	let rigaCitata = $state<number | undefined>(undefined);
	let figura = $state<{ url: string; byte: number } | null>(null);
	let misure = $state<{ l: number; a: number } | null>(null);
	let grandezzaVera = $state(false);
	/** La radice della cartella non ha niente dentro (dopo un ritorno a prima del lavoro, o una cartella nuova): a sinistra non c'è niente da toccare. */
	let radiceVuota = $state(false);
	/** Alla finestra piccola e al telefono si apre sull'esito, con l'albero chiuso (percorso): il suo pulsante lo riapre (c P17). */
	let alberoAperto = $state(typeof document === 'undefined' || !formaMedia());
	let corpo = $state<HTMLElement>();
	let giro = 0;
	function liberaFigura(): void {
		if (figura) URL.revokeObjectURL(figura.url);
		figura = null;
		misure = null;
		grandezzaVera = false;
	}
	/** La finestra piccola e il telefono: il file prende tutto il posto, l'albero si riapre col suo pulsante. */
	const piccola = () => typeof document !== 'undefined' && formaMedia();
	async function apri(
		rel: string,
		riga?: number,
		{ silenzio = false }: { silenzio?: boolean } = {}
	): Promise<void> {
		if (!base) return;
		const mio = ++giro;
		aperto = rel;
		errore = '';
		frase = '';
		contenuto = '';
		natura = null;
		rigaCitata = riga;
		liberaFigura();
		if (piccola()) alberoAperto = false;
		if (inPassato) return apriCom_era(rel, mio, silenzio);
		try {
			const t = await trova(base, rel);
			if (mio !== giro) return;
			if (t.stato !== 'dentro') {
				errore = t.stato === 'fuori' ? m.risultato_cartella_fuori() : m.risultato_cartella_non_ce();
				return;
			}
			aperto = t.rel;
			if (t.natura === 'testo') {
				const testo = await invoke<string>('files_read', { base, rel: t.rel });
				if (mio !== giro) return;
				contenuto = testo;
			} else if (t.natura === 'immagine') {
				const f = await immagine(base, t.rel);
				if (mio !== giro) return URL.revokeObjectURL(f.url);
				figura = f;
			}
			natura = t.natura;
			void tick().then(sfuma);
			if (!silenzio) annuncia(m.risultato_cartella_aperto({ nome: nomeDi(t.rel) }));
		} catch (e) {
			if (mio === giro) errore = String(e);
		}
	}
	/** Apre un file com'era nel punto che si guarda: dall'archivio, in sola lettura. */
	async function apriCom_era(rel: string, mio: number, silenzio: boolean): Promise<void> {
		const o = origine;
		const f = delPunto(rel);
		if (!o || !passato.albero) return; // l'albero di allora sta arrivando: si riapre appena c'è
		if (!f) {
			frase = oraGuardata
				? m.risultato_cartella_non_cera_alle({ ora: oraGuardata })
				: m.risultato_cartella_non_cera_allora();
			return;
		}
		if (!f.siLegge) {
			frase = oraGuardata
				? m.risultato_cartella_troppo_grande_alle({ ora: oraGuardata })
				: m.risultato_cartella_troppo_grande_allora();
			return;
		}
		try {
			const g = genereDi(rel);
			if (g === 'testo' || g === 'markdown') {
				const testo = await o.testo(rel);
				if (mio !== giro) return;
				contenuto = testo;
				natura = 'testo';
			} else if (g === 'immagine') {
				const fig = await o.immagine(rel);
				if (mio !== giro) return URL.revokeObjectURL(fig.url);
				figura = fig;
				natura = 'immagine';
			} else {
				natura = g === 'programma' ? 'programma' : 'altro';
			}
			if (!silenzio)
				annuncia(m.risultato_cartella_aperto_comera({ nome: nomeDi(rel), ora: oraGuardata }));
		} catch (e) {
			if (mio === giro)
				frase = typeof e === 'string' ? e : e instanceof Error ? e.message : String(e);
		}
	}
	/** Il file entra sfumando (`--t-medio`, `--curva-dissolvenza`), come nel percorso; con meno movimento, niente. */
	function sfuma(): void {
		if (ridotto() || !corpo) return;
		corpo.animate([{ opacity: 0 }, { opacity: 1 }], {
			duration: durata('--t-medio'),
			easing: token('--curva-dissolvenza')
		});
	}
	function chiudiFile(): void {
		giro++;
		aperto = '';
		contenuto = '';
		errore = '';
		frase = '';
		natura = null;
		liberaFigura();
		annuncia(
			inPassato
				? m.risultato_cartella_chiudi_comera({ ora: oraGuardata })
				: m.risultato_cartella_chiudi_adesso()
		);
		void tick().then(() => corpo?.focus({ preventScroll: true }));
	}
	$effect(() => {
		void base;
		giro++;
		aperto = '';
		contenuto = '';
		errore = '';
		natura = null;
		// solo al cambio di cartella: liberare l'immagine legge `figura`, che non deve rimettere in moto l'effetto
		untrack(liberaFigura);
	});
	$effect(() => () => liberaFigura());
	// si comincia a guardare com'era, si guarda un altro punto, si torna ad adesso: il file aperto si rilegge da dove sta
	// adesso (quello di allora, o il suo di adesso); se allora non c'era, lo dice. Al ritorno riapre il file di prima.
	let apertoAdesso = '';
	let puntoVisto = '';
	let alberoVisto: unknown = null;
	$effect(() => {
		const k = passato.guardato?.punto ?? '';
		const a = passato.albero;
		untrack(() => {
			if (k === puntoVisto && a === alberoVisto) return;
			const cambiato = k !== puntoVisto;
			puntoVisto = k;
			alberoVisto = a;
			if (!base) return;
			if (k) {
				if (cambiato && !apertoAdesso && aperto) apertoAdesso = aperto;
				if (a && aperto) void apri(aperto, rigaCitata, { silenzio: true });
				else if (!a) {
					contenuto = '';
					frase = '';
					natura = null;
					liberaFigura();
				}
			} else if (cambiato) {
				const prima = apertoAdesso;
				apertoAdesso = '';
				if (prima) void apri(prima, undefined, { silenzio: true });
				else if (aperto) void apri(aperto, undefined, { silenzio: true });
			}
		});
	});
	// i file sono cambiati sotto (un ritorno a prima di una risposta, #353): il file aperto si rilegge, o dice che non c'è.
	// Solo a un ritorno nuovo, e senza seguire ciò che `apri` legge: seguendo l'immagine, ogni lettura ne faceva partire
	// un'altra (trovato dalla suite personas, 07/11/2026)
	let giroVisto = untrack(() => fileCambiati.giro);
	$effect(() => {
		const g = fileCambiati.giro;
		if (g === giroVisto) return;
		giroVisto = g;
		untrack(() => {
			if (aperto) void apri(aperto, undefined, { silenzio: true });
		});
	});
	// un file scelto altrove (i nomi e i link della conversazione)
	$effect(() => {
		const f = ui.fileScelto;
		if (!f || !base) return;
		void apri(relDi(f.percorso), f.riga);
		ui.fileScelto = null;
		// al telefono il file chiesto dalla chat prende tutto il risultato: l'albero si riapre col suo pulsante
		if (untrack(() => ui.stretta)) alberoAperto = false;
	});

	// un README si apre da leggere; la persona può passare a com'è scritto (e il prossimo file riparte dalla sua natura)
	let vista = $derived<'codice' | 'letto'>(isMarkdown(aperto) ? 'letto' : 'codice');
	const md = $derived(isMarkdown(aperto));
	let righe = $state.raw<Pezzo[][]>([]);
	/**
	 * Un file lungo si disegna a blocchi (#199): disegnato tutto insieme, un file di qualche megabyte ferma la finestra
	 * (75.000 righe: 44 secondi). Le righe nuove arrivano scorrendo, un blocco per volta, prima che il lettore arrivi in
	 * fondo; il file intero resta in `contenuto` (Copia il file) e in `righe`.
	 */
	const RIGHE_A_VOLTA = 2000;
	let mostrate = $state(RIGHE_A_VOLTA);
	const visibili = $derived(righe.length > mostrate ? righe.slice(0, mostrate) : righe);
	function piuRighe(): void {
		const el = corpo;
		if (!el || mostrate >= righe.length) return;
		// a un paio di schermate dal fondo di ciò che c'è: il blocco dopo è già lì quando ci si arriva
		if (el.scrollTop + el.clientHeight * 3 >= el.scrollHeight) mostrate += RIGHE_A_VOLTA;
	}
	// finito un blocco, se il fondo è ancora vicino (un lettore alto, un salto in fondo) si continua
	$effect(() => {
		void mostrate;
		void tick().then(piuRighe);
	});
	$effect(() => {
		const src = contenuto;
		const lingua = langOf(aperto);
		const senzaUltima = (r: Pezzo[][]) => (r.length > 1 && !r.at(-1)!.length ? r.slice(0, -1) : r);
		mostrate = RIGHE_A_VOLTA;
		righe = senzaUltima(righeNude(src));
		void colora(src, lingua).then((out) => {
			if (out && src === contenuto) righe = senzaUltima(out);
		});
	});
	const letto = $derived(md ? renderMarkdown(contenuto, { linksFocusable: true }) : '');
	// i link e i file nominati in un README: i percorsi relativi partono dalla sua cartella
	const cartellaDelFile = $derived(
		aperto.includes('/') ? aperto.slice(0, aperto.lastIndexOf('/')) : ''
	);
	const opzioniLink = $derived({
		base,
		relativoA: cartellaDelFile,
		nelCodice: (rel: string, riga?: number) => void apri(rel, riga)
	});
	const opzioniFile = $derived({ base, relativoA: cartellaDelFile, linkFocusable: true });

	// la riga citata: al centro del lettore (scorre solo il lettore, non i contenitori intorno)
	$effect(() => {
		void righe;
		const riga = rigaCitata;
		const el = corpo;
		if (!riga || !el || natura !== 'testo') return;
		// una riga lontana dall'inizio: i blocchi arrivano fin lì (e un po' oltre, per leggerla in mezzo)
		if (riga > untrack(() => mostrate)) mostrate = riga + RIGHE_A_VOLTA / 2;
		void tick().then(() => {
			const r = el.querySelector<HTMLElement>(`[data-riga="${riga}"]`);
			if (!r) return;
			const dove = r.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
			el.scrollTop = Math.max(0, dove - (el.clientHeight - r.offsetHeight) / 2);
		});
	});
	let copiato = $state(false);
	async function copia(): Promise<void> {
		try {
			await navigator.clipboard.writeText(contenuto);
			copiato = true;
			annuncia(m.risultato_cartella_copiato());
			setTimeout(() => (copiato = false), 1500);
		} catch {
			/* appunti non disponibili */
		}
	}
	const dopoBarra = $derived(aperto.lastIndexOf('/') + 1);
	/**
	 * Il nome del file nella testata (c P10): tiene la sua misura, e solo se da solo non sta si taglia a metà, con l'inizio in
	 * puntini e la fine (gli ultimi quattro caratteri e l'estensione) sempre intera. Gli ultimi due pezzi sono disegno: il
	 * lettore di schermo legge il nome intero, una volta, dal terzo.
	 */
	const nomeFile = $derived(aperto.slice(dopoBarra));
	const nomeDiviso = $derived(dividiNome(nomeFile));
	const etichettaCorpo = $derived(
		inPassato
			? aperto
				? m.risultato_cartella_file_comera_alle({ ora: oraGuardata })
				: m.risultato_cartella_lavoro_comera_alle({ ora: oraGuardata })
			: aperto
				? m.risultato_cartella_file_aperto()
				: m.risultato_cartella_lavoro_adesso()
	);
	/** La carta del lavoro (adesso, o com'era) e la colonna accanto: c'è qualcosa da mostrare a file chiuso. */
	const conEsito = $derived(inPassato ? !!passato.albero : !!esito);
	/** Dove si apre un file, per la carta («si apre qui», «con il programma del computer»). */
	/** Dove si apre un file dell'ultima richiesta, nelle parole del disegno. */
	const doveFile = (rel: string) => {
		const natura = /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(rel) ? 'immagine' : 'testo';
		return siApreQui(natura) ? m.risultato_cartella_si_apre_qui() : doveSiApre(natura);
	};
</script>

{#if !tauri}
	<div class="cartella" id="vista-cartella" data-senza-albero>
		<div class="lettore">
			<div class="lettore__testa"></div>
			<p class="lettore__vuoto">{m.risultato_cartella_solo_app()}</p>
		</div>
	</div>
{:else if !base}
	<div class="cartella" id="vista-cartella" data-senza-albero>
		<div class="lettore">
			<div class="lettore__testa"></div>
			<div class="lettore__vuoto fuori">
				<p>{m.risultato_cartella_senza_cartella()}</p>
				{#if onPickFolder}<button
						type="button"
						class="comando comando--pieno"
						onclick={onPickFolder}
						><Icona nome="cartella" /><span>{m.risultato_cartella_altra_cartella()}</span></button
					>{/if}
			</div>
		</div>
	</div>
{:else}
	<div class="cartella" id="vista-cartella" data-senza-albero={!alberoAperto || undefined}>
		<nav class="albero" aria-label={m.risultato_cartella_file_del_progetto()} use:tastieraAlbero>
			<p class="albero__radice">{nome}</p>
			<Albero
				{base}
				{nome}
				{aperto}
				cambi={inPassato ? {} : cambi}
				lista={inPassato && passato.albero ? listaDelPunto(passato.albero) : undefined}
				onApri={(r) => void apri(r)}
				onRadice={(n) => (radiceVuota = n === 0)}
			/>
		</nav>
		<div class="lettore">
			<div class="lettore__testa">
				<button
					type="button"
					class="comando comando--discreto comando--icona lettore__albero"
					aria-label={alberoAperto
						? m.risultato_cartella_nascondi_albero()
						: m.risultato_cartella_mostra_albero()}
					title={alberoAperto
						? m.risultato_cartella_nascondi_albero()
						: m.risultato_cartella_mostra_albero()}
					aria-expanded={alberoAperto}
					onclick={() => (alberoAperto = !alberoAperto)}><Icona nome="albero" /></button
				>
				{#if aperto}
					{#if esito && !inPassato}
						<button
							type="button"
							class="comando comando--discreto comando--icona lettore__torna"
							aria-label={m.risultato_cartella_torna_adesso()}
							title={m.risultato_cartella_torna_adesso()}
							onclick={chiudiFile}><Icona nome="indietro" /></button
						>
					{/if}
					<span class="lettore__percorso"
						><span class="lettore__dove">{nome}/</span><b
							><span class="lettore__cartelle">{aperto.slice(0, dopoBarra)}</span><span
								class="lettore__nome"
								><span class="lettore__nome-inizio" aria-hidden="true">{nomeDiviso.inizio}</span
								><span class="lettore__nome-fine" aria-hidden="true">{nomeDiviso.fine}</span><span
									class="solo-lettore">{nomeFile}</span
								></span
							></b
						></span
					>
					{#if rigaCitata && natura === 'testo' && !(md && vista === 'letto')}<span
							class="lettore__dato">{m.risultato_cartella_riga({ n: rigaCitata })}</span
						>{/if}
					{#if !inPassato && cambi[aperto] && natura === 'testo'}<span class="lettore__piu"
							>{m.risultato_cartella_righe_nuove({ n: cambi[aperto] ?? 0 })}</span
						>{/if}
					{#if natura === 'testo' && md}
						<Segmenti
							etichetta={m.risultato_cartella_come_mostrare_file()}
							scelto={vista}
							opzioni={[
								{ valore: 'letto', nome: m.risultato_cartella_letto() },
								{ valore: 'codice', nome: m.risultato_cartella_come_scritto() }
							]}
							onScegli={(v) => (vista = v)}
						/>
					{/if}
					{#if natura === 'testo'}
						<button type="button" class="comando comando--discreto lettore__copia" onclick={copia}
							><Icona nome="copia" /><span
								>{copiato
									? m.risultato_cartella_copiato_etichetta()
									: m.risultato_cartella_copia_il_file()}</span
							></button
						>
					{:else if natura === 'immagine'}
						{#if misure}<span class="lettore__dato">{misure.l} × {misure.a}</span>{/if}
						<Segmenti
							etichetta={m.risultato_cartella_come_mostrare_immagine()}
							scelto={grandezzaVera ? 'vera' : 'adattata'}
							opzioni={[
								{ valore: 'adattata', nome: m.risultato_cartella_adattata() },
								{ valore: 'vera', nome: m.risultato_cartella_grandezza_vera() }
							]}
							onScegli={(v) => (grandezzaVera = v === 'vera')}
						/>
						{#if !inPassato}
							<button
								type="button"
								class="comando comando--discreto comando--icona lettore__fuori"
								aria-label={m.risultato_cartella_apri_con_programma()}
								title={m.risultato_cartella_apri_con_programma()}
								onclick={() => base && void apriFuori(base, aperto)}><Icona nome="stacca" /></button
							>
						{/if}
					{/if}
				{:else if inPassato}
					<span class="lettore__invito"
						>{passato.albero
							? oraGuardata
								? m.risultato_cartella_lavoro_comera_alle({ ora: oraGuardata })
								: m.risultato_cartella_lavoro_comera()
							: passato.pagina === 'errore'
								? m.risultato_cartella_non_so_comera()
								: m.risultato_cartella_guardo_comera()}</span
					>
				{:else if esito}
					<span class="lettore__invito">{m.risultato_cartella_lavoro_adesso()}</span>
				{:else if !radiceVuota}
					<span class="lettore__invito">{m.risultato_cartella_tocca_un_file()}</span>
				{/if}
			</div>
			<!-- il file scorre: con il fuoco si scorre da tastiera (il disegno) -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div
				class="lettore__corpo"
				class:lettore__corpo--codice={!errore && natura === 'testo' && !(md && vista === 'letto')}
				class:lettore__corpo--carta={!errore && natura === 'testo' && md && vista === 'letto'}
				class:lettore__corpo--figura={!errore && natura === 'immagine'}
				class:lettore__corpo--vera={!errore && natura === 'immagine' && grandezzaVera}
				class:lettore__corpo--fuori={!errore &&
					(natura === 'altro' || natura === 'cartella' || natura === 'programma')}
				class:lettore__corpo--esito={!aperto && conEsito}
				class:lettore__corpo--anteprima={!errore &&
					!inPassato &&
					!!aperto &&
					natura === 'altro' &&
					!!tipoAnteprima(aperto)}
				bind:this={corpo}
				onscroll={piuRighe}
				tabindex="0"
				role="region"
				aria-label={etichettaCorpo}
			>
				{#if frase}
					<p class="lettore__vuoto">{frase}</p>
				{:else if errore}
					<p class="lettore__vuoto">{m.risultato_cartella_non_apro({ errore })}</p>
				{:else if aperto && natura === 'immagine' && figura}
					<img
						src={figura.url}
						alt={nomeDi(aperto)}
						onload={(e) => {
							const i = e.currentTarget as HTMLImageElement;
							misure = { l: i.naturalWidth, a: i.naturalHeight };
						}}
						onerror={() => (errore = m.risultato_cartella_immagine_non_si_mostra())}
					/>
				{:else if aperto && inPassato && (natura === 'altro' || natura === 'programma')}
					{@const [prima, dopo] = dividi(
						natura === 'programma'
							? m.risultato_cartella_passato_programma({ nome: SEGNO })
							: m.risultato_cartella_passato_altro({ nome: SEGNO })
					)}
					<div class="fuori">
						<p>{prima}<b>{nomeDi(aperto)}</b>{dopo}</p>
					</div>
				{:else if aperto && (natura === 'altro' || natura === 'cartella')}
					{@const programma = programmaDi(aperto)}
					{@const [prima, dopo] = dividi(
						programma
							? m.risultato_cartella_si_apre_con({ nome: SEGNO, programma })
							: m.risultato_cartella_si_apre({ nome: SEGNO })
					)}
					<div class="fuori">
						<p>{prima}<b>{nomeDi(aperto)}</b>{dopo}</p>
						<button
							type="button"
							class="comando comando--pieno"
							onclick={() => base && void apriFuori(base, aperto)}
							><Icona nome="stacca" /><span>{m.risultato_cartella_apri_con_programma()}</span
							></button
						>
					</div>
					{#if natura === 'altro' && tipoAnteprima(aperto)}
						<AnteprimaDocumento {base} rel={aperto} />
					{/if}
				{:else if aperto && natura === 'programma'}
					{@const [prima, dopo] = dividi(m.risultato_cartella_e_programma({ nome: SEGNO }))}
					<div class="fuori">
						<p>{prima}<b>{nomeDi(aperto)}</b>{dopo}</p>
						<button
							type="button"
							class="comando comando--pieno"
							onclick={() => base && void mostraNellaCartella(base, aperto)}
							><Icona nome="cartella" /><span>{m.risultato_cartella_mostra_nella_cartella()}</span
							></button
						>
					</div>
				{:else if aperto && natura === 'testo' && md && vista === 'letto'}
					<article class="prosa" use:linkFuori={opzioniLink} use:fileNelTesto={opzioniFile}>
						<!-- eslint-disable-next-line svelte/no-at-html-tags -- micromark esegue l'escape del sorgente -->
						{@html letto}
					</article>
				{:else if aperto && natura === 'testo'}
					<pre class="sorgente">{#each visibili as r, i (i)}<span
								class="sorgente__riga"
								class:sorgente__riga--citata={i + 1 === rigaCitata}
								data-riga={i + 1}
								><span class="sorgente__n" aria-hidden="true">{i + 1}</span
								>{#each r as p, k (k)}{#if p.ruolo}<span class="cod-{p.ruolo}">{p.testo}</span
										>{:else}{p.testo}{/if}{/each}{#if !r.length}&nbsp;{/if}</span
							>{/each}</pre>
				{:else if aperto}
					<p class="lettore__vuoto" aria-busy="true"></p>
				{:else if inPassato && passato.pagina === 'errore'}
					<p class="lettore__vuoto">{passato.errore}</p>
				{:else if inPassato && passato.albero}
					<!-- com'era: la carta del lavoro in quel punto e, accanto, la richiesta che venne dopo (D17) -->
					{@const g = guardato!}
					{@const a = passato.albero}
					{@const pg = principaleGuardato}
					<svelte:element
						this={pg ? 'button' : 'div'}
						class="esito__grande"
						type={pg ? 'button' : undefined}
						role={pg ? undefined : 'img'}
						aria-label={pg
							? m.risultato_cartella_aprilo_comera({
									nome: nomeDi(pg.percorso),
									dove: doveFile(pg.percorso),
									ora: oraGuardata
								})
							: m.risultato_cartella_comera_alle({ ora: oraGuardata })}
						onclick={pg
							? () => {
									void apri(pg.percorso);
									void tick().then(() => corpo?.focus({ preventScroll: true }));
								}
							: undefined}
					>
						<div class="esito__figura">
							<Figurina
								carica={() =>
									figurinaDelPunto(g.cartella, g.punto, richiestaGuardata?.preferiti ?? [])}
								chiave="{g.punto}|{g.cartella}"
							/>
						</div>
						<span class="esito__nome"
							><b class="file">{pg ? nomeDi(pg.percorso) : nome}</b>&#32;<span
								>{pg ? doveFile(pg.percorso) : m.risultato_cartella_la_cartella()}</span
							></span
						>
					</svelte:element>
					<div class="esito__lato">
						<p class="esito__quando">
							{oraGuardata
								? m.risultato_cartella_prima_alle({ ora: oraGuardata })
								: m.risultato_cartella_prima_allora()}
						</p>
						{#if richiestaGuardata?.domanda}<p class="esito__domanda">
								{richiestaGuardata.domanda}
							</p>{/if}
						<p class="esito__titolo">{m.risultato_cartella_si_vede_tornando()}</p>
						{#if !a.file.length}<p class="esito__titolo">{m.risultato_cartella_era_vuota()}</p>{/if}
					</div>
				{:else if esito}
					<button
						type="button"
						class="esito__grande"
						aria-label={m.risultato_cartella_aprilo({
							nome: nomeDi(principaleAdesso ?? ''),
							dove: doveFile(principaleAdesso ?? '')
						})}
						onclick={() => {
							if (principaleAdesso) void apri(principaleAdesso);
							void tick().then(() => corpo?.focus({ preventScroll: true }));
						}}
					>
						<div class="esito__figura">
							<!-- un sito ha già la sua pagina nella vista «La pagina»: qui la carta è il file toccato (il codice), non la foto
							     della pagina chiamata col nome del file (c P9) -->
							<Figurina
								carica={() =>
									sito && principaleAdesso
										? disegnaFile(origineAdesso(base!), { percorso: principaleAdesso })
										: disegnaAdesso(base!, filePerLaCarta)}
								chiave="{base}|{sito}|{esito.file.join('|')}|{foto.giro}|{fileCambiati.giro}"
							/>
						</div>
						<span class="esito__nome"
							><b class="file">{nomeDi(principaleAdesso ?? '')}</b>&#32;<span
								>{doveFile(principaleAdesso ?? '')}</span
							></span
						>
					</button>
					{#if !sito}
						<div class="esito__lato">
							<p class="esito__quando">
								{esito.at
									? m.risultato_cartella_ultima_alle({ ora: oraDi(esito.at) })
									: m.risultato_cartella_ultima()}
							</p>
							{#if esito.domanda}<p class="esito__domanda">{esito.domanda}</p>{/if}
							<p class="esito__titolo">{m.risultato_cartella_cosa_ha_cambiato()}</p>
							<ul class="esito__file">
								{#each esito.file as f (f)}
									{@const n = nomeDi(f)}
									<li>
										<button
											type="button"
											class="esito__carta"
											aria-label={m.risultato_cartella_aprilo({ nome: n, dove: doveFile(f) })}
											onclick={() => {
												void apri(f);
												void tick().then(() => corpo?.focus({ preventScroll: true }));
											}}
											><div class="esito__piccola">
												<Figurina
													carica={() => disegnaFile(origineAdesso(base!), { percorso: f })}
													chiave="{base}|{f}|{fileCambiati.giro}"
												/>
											</div>
											<span class="esito__nome"
												><b class="file">{n}</b> <span>{doveFile(f)}</span></span
											></button
										>
									</li>
								{/each}
							</ul>
						</div>
					{/if}
				{:else}
					<!-- a sinistra non c'è niente da toccare: la riga quieta dice che la cartella è vuota, senza invitare (c N1) -->
					<p class="lettore__vuoto">
						{radiceVuota
							? m.file_com_era_cartella_vuota_adesso()
							: m.risultato_cartella_tocca_a_sinistra()}
					</p>
				{/if}
			</div>
		</div>
	</div>
{/if}

<style>
	/* l'albero non scorre mai di lato: i nomi lunghi si accorciano con i puntini (Albero.svelte); niente barra di sistema (c P12) */
	.albero {
		overflow-x: hidden;
	}
</style>
