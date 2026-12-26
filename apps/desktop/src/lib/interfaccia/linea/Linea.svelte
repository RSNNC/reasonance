<!--
	La linea del lavoro (design system, componenti/linea.css e scheda.css; luogo 12): sotto il risultato corre il tempo della
	chat, in ore del dispositivo. Ogni richiesta lascia un punto, che respira finché l'AI lavora e poi si posa; sotto il
	punto, sull'asse, il tratto del tempo in cui l'AI ha lavorato; la testina segna adesso. Fra un giorno e l'altro la linea
	salta la notte («ieri · oggi»), e le ore di ieri lo dicono. Il segno neutro del cambio di modello sta dove comincia a
	rispondere l'altro; il punto fermato e quello in errore lo dicono (l'errore con l'anello rosso); da un punto senza il suo
	punto di ripristino non si torna. Fermarsi su un punto (mouse) o arrivarci (Tab, frecce) apre la sua scheda, con
	«Torna qui»; toccarlo porta anche al suo turno. Il ritorno lascia un rombo sull'asse, e anche il suo annullamento.

	Le figurine (#387, PIANO §4.1): ogni punto porta la figurina di com'era il lavoro in quel momento, e in fondo, sotto la
	testina, quella di adesso. Se non ci stanno tutte senza toccarsi, o la finestra è bassa o il testo grande, la linea
	prende la forma compatta del disegno (`.linea[data-compatta]`, punti e ore); le figurine restano nella scheda del
	punto. «Guarda com'era» (il punto, la scheda o Invio) porta il risultato a com'era, con il chip «Com'era alle…» e
	«Torna ad adesso»; da lì si guarda un altro punto o si torna. Senza una cartella di progetto nell'app vera (il
	browser, il telefono come telecomando) non ci sono figurine né «com'era»: la linea è sempre punti e ore, e non si
	promette ciò che non c'è (D19). Nella casa la linea è vuota e dice che cosa diventerà.
-->
<script lang="ts">
	import { flushSync, tick, untrack } from 'svelte';
	import { escPrima, pista as tastieraPista } from '../../aspetto/tastiera';
	import { durata, ridotto, token } from '../../aspetto/movimento';
	import { stretta as formaStretta } from '../../aspetto/radice';
	import { colonne } from '../../aspetto/colonne.svelte';
	import {
		disposizione,
		linea,
		tacche as tacheDelleOre,
		titoloDelGiorno,
		type PuntoLinea
	} from '../../chat/linea';
	import { quandoGiorno, ora as oraDi, type QuandoGiorno } from '../../chat/ore';
	import { formeDellEtichetta, parteDi, scegliForma, titoloCorto } from '../../chat/titolo-corto';
	import { passato } from '../../lavoro/passato.svelte';
	import { ui } from '../../lavoro/stato.svelte';
	import type { ConfermaRitorno } from '../../chat/turno.svelte';
	import type { UiMessage } from '../../chat/types';
	import { annuncia } from '../../annunci.svelte';
	import { fraseDelCambio } from '../../chat/cambioAi';
	import { disegnaAdesso, figurinaDelPunto, foto, relativo, siPuo } from '../../file/comEra.svelte';
	import { fileCambiati } from '../../file/ripristino.svelte';
	import { preferences } from '../../preferences.svelte';
	import Figurina from './Figurina.svelte';
	import SchedaPunto from './SchedaPunto.svelte';
	import { m } from '../../paraglide/messages.js';
	import { getLocale } from '../../paraglide/runtime.js';

	let {
		messaggi,
		primaDomanda = false,
		inCorso = false,
		nomeAi = m.linea_l_ai(),
		conferma = null,
		evidenza = null,
		cartella,
		puntoInCorso,
		guardato = null,
		onGuarda,
		onTornaAdesso,
		onAdesso,
		onPunto,
		onTorna,
		onConferma,
		onLasciaStare,
		onEvidenza
	}: {
		messaggi: readonly UiMessage[];
		/**
		 * La casa col progetto (#426): la linea tiene già il suo posto e la sua altezza (la testa e la pista ci sono, nascoste dal foglio),
		 * con la frase in cima: alla prima domanda il risultato sopra di lei non si accorcia, e il suo primo punto si disegna dove c'era la pista.
		 */
		primaDomanda?: boolean;
		inCorso?: boolean;
		nomeAi?: string;
		/** La conferma di un ritorno chiesta (dalla scheda, dal margine della risposta, dalla storia). */
		conferma?: ConfermaRitorno | null;
		/** Il turno su cui sta il puntatore: il suo punto si alza (si indicano a vicenda). */
		evidenza?: string | null;
		/** La cartella del progetto della chat: senza (o fuori dall'app vera) niente figurine e niente «com'era». */
		cartella?: string | undefined;
		/** Il punto di ripristino preso prima del turno in corso (la risposta lo ricorda solo a fine turno). */
		puntoInCorso?: string | undefined;
		/** Il punto che la persona sta guardando (l'id della richiesta), se ne guarda uno. */
		guardato?: string | null;
		/** «Guarda com'era»: il punto da guardare. */
		onGuarda?: ((p: PuntoLinea) => void) | undefined;
		/** «Torna ad adesso». `silenzio`: lo fa il ritorno, che ha il suo annuncio e il suo fuoco («Annulla il ritorno»). */
		onTornaAdesso?: ((opzioni?: { silenzio?: boolean }) => void) | undefined;
		/** La figurina di adesso, toccata: il risultato com'è adesso (al telefono, a tutto schermo). */
		onAdesso?: (() => void) | undefined;
		/** Il punto toccato: l'id della richiesta. */
		onPunto?: ((id: string) => void) | undefined;
		/** «Torna qui»: l'indice della risposta fra i messaggi. */
		onTorna?: ((idx: number) => void) | undefined;
		onConferma?: (() => void) | undefined;
		onLasciaStare?: (() => void) | undefined;
		onEvidenza?: ((id: string | null) => void) | undefined;
	} = $props();

	// ---------- I punti e dove stanno ----------
	const punti = $derived(linea(messaggi, { inCorso, puntoInCorso }));
	/** L'orologio della testina: avanza ogni mezzo minuto. */
	let adesso = $state(Date.now());
	/**
	 * Il tempo passa e i punti si spostano: lo fanno piano, non a scatti (giudizio, minore 13). Il movimento c'è solo per
	 * il tempo che passa e per una richiesta nuova, non quando la finestra cambia misura (lì i punti seguono subito).
	 */
	/**
	 * L'altezza vera della linea (#396, `percorso-v1.8.47`, giudizio 8): quando il campo cresce (i messaggi rimessi da «Ferma», un testo lungo) la riga in basso si alza, e il
	 * risultato occupa anche quella riga, fino alla cima della linea: lo spazio in più va alla pagina e non a un vuoto sotto le figurine. È una misura che i fogli non
	 * possono sapere (`mentre.css` la legge come `--linea-alta`, di serie `0px`), come l'altezza del campo.
	 */
	function altezzaDellaLinea(nodo: HTMLElement) {
		const radice = document.documentElement;
		const misura = () => radice.style.setProperty('--linea-alta', `${nodo.offsetHeight}px`);
		const o = new ResizeObserver(misura);
		o.observe(nodo);
		misura();
		return {
			destroy() {
				o.disconnect();
				radice.style.removeProperty('--linea-alta');
			}
		};
	}
	let siMuove = $state(false);
	let tempoMuove: ReturnType<typeof setTimeout> | undefined;
	function avanza(): void {
		siMuove = true;
		clearTimeout(tempoMuove);
		tempoMuove = setTimeout(() => (siMuove = false), (durata('--t-entrata') || 0) + 150);
		adesso = Date.now();
	}
	$effect(() => {
		const t = setInterval(avanza, 30_000);
		return () => {
			clearInterval(t);
			clearTimeout(tempoMuove);
		};
	});
	let primoGiro = true;
	$effect(() => {
		// una richiesta nuova, o la fine di un turno: la testina va ad adesso subito
		void punti.length;
		void inCorso;
		if (primoGiro) {
			primoGiro = false;
			adesso = Date.now();
		} else untrack(avanza);
	});
	let larghezza = $state(0);
	/** Lo spazio minimo fra due punti: quanto un'ora scritta sotto il punto («18:36»), più un poco. */
	const passoPx = $derived.by(() => {
		void preferences.fontSize;
		if (typeof window === 'undefined') return 56;
		return parseFloat(getComputedStyle(document.documentElement).fontSize || '16') * 3.5;
	});

	// ---------- Le figurine: dove stanno, e quando la linea è compatta ----------
	/** «Guarda com'era» c'è: l'app vera, con la cartella di un progetto. */
	const conComEra = $derived(siPuo(cartella));
	/** Le misure di una figurina (token) per la larghezza di adesso e il testo di adesso. */
	const misure = $derived.by(() => {
		void preferences.fontSize;
		void larghezza;
		if (typeof document === 'undefined') return { rem: 16, piena: 80, gap: 8 };
		const cs = getComputedStyle(document.documentElement);
		const rem = parseFloat(cs.fontSize) || 16;
		return {
			rem,
			piena: (parseFloat(cs.getPropertyValue('--fotogramma-l')) || 5) * rem,
			gap: rem * 0.5
		};
	});
	/** Almeno un punto ha il suo punto di ripristino (una cartella troppo grande, o chat di prima, non ne hanno). */
	const conFigurine = $derived(conComEra && punti.some((p) => !!p.punto));
	/** Quella di adesso c'è a turno finito (mentre l'AI lavora la pagina cambia: la testina dice adesso). */
	const conAdesso = $derived(conFigurine && !inCorso);
	/** Se le figurine, tutte, non ci stanno senza toccarsi la linea è compatta (punti e ore), come col testo grande. */
	const compatta = $derived.by(() => {
		// la casa col progetto (#426): la prima richiesta avrà il suo punto con la figurina, e la linea ha già la forma di allora (con la testa), così alla
		// prima domanda non cambia altezza e il risultato sopra di lei non si accorcia
		if (!conFigurine && !(primaDomanda && !punti.length && conComEra)) return true;
		// col risultato nascosto la linea sta sotto il campo e non più accanto al risultato (#418): dove l'altezza è poca prende
		// la forma compatta, e la chat tiene 72 px in più (design system, `percorso-v1.8.25`)
		if (colonne.nascostoVisto && colonne.corta && !ui.stretta) return true;
		const n = punti.length + (conAdesso ? 1 : 0);
		return larghezza > 0 && n * misure.piena + (n - 1) * misure.gap > larghezza;
	});
	/** Quanto è larga davvero una figurina (o un punto, se la forma è compatta per i fogli): si misura dopo il disegno. */
	let segnoL = $state(0);
	$effect(() => {
		void larghezza;
		void compatta;
		void punti.length;
		void misure;
		void tick().then(() => {
			segnoL = pistaEl?.querySelector<HTMLElement>('.segno[data-punto]')?.offsetWidth ?? 0;
		});
	});
	const pieno = $derived(conFigurine && segnoL > misure.rem * 2);
	const passo = $derived(
		larghezza ? Math.min(0.3, Math.max(passoPx, pieno ? segnoL + misure.gap : 0) / larghezza) : 0.05
	);
	/** Dove stanno i punti e la figurina di adesso quando l'orologio segna `t` (adesso, o fra mezz'ora per le etichette). */
	function posti(t: number) {
		const p = disposizione(punti, {
			adesso: t,
			passo,
			...(pieno && larghezza
				? {
						massimo: 1 - ((conAdesso ? 2 : 1) * segnoL + (conAdesso ? misure.gap : 0)) / larghezza
					}
				: {})
		});
		/** Dove sta la figurina di adesso, in px (il suo bordo sinistro): sotto la testina, ma dentro la linea. */
		const x =
			pieno && conAdesso && larghezza
				? Math.max(
						(p.pos.at(-1) ?? 0) * larghezza + segnoL + misure.gap,
						Math.min(p.testina * larghezza, larghezza - segnoL)
					)
				: null;
		return { posto: p, adessoX: x };
	}
	const subito = $derived(posti(adesso));
	const posto = $derived(subito.posto);
	const pct = (f: number) => `${(f * 100).toFixed(3)}%`;
	const adessoX = $derived(subito.adessoX);
	/** Il punto che si guarda: la sua posizione fra i punti, o -1. */
	const iGuardato = $derived(guardato ? punti.findIndex((p) => p.id === guardato) : -1);
	/** Dove sta la testina: adesso, o sul punto che si guarda. */
	const testinaPos = $derived(
		iGuardato >= 0 && larghezza
			? `${posto.pos[iGuardato]! * larghezza + (segnoL ? segnoL / 2 : 0)}px`
			: adessoX !== null
				? `${adessoX}px`
				: pct(posto.testina)
	);
	/** Quanto può essere larga l'etichetta sotto una figurina, in px: fino alla prossima (o alla figurina di adesso). */
	const liberoDi = (i: number, d: { posto: typeof posto; adessoX: number | null }) => {
		const x = d.posto.pos[i]! * larghezza;
		const dopo = i + 1 < punti.length ? d.posto.pos[i + 1]! * larghezza : (d.adessoX ?? larghezza);
		return Math.max(segnoL, dopo - misure.gap - x);
	};
	const etichettaL = (i: number) =>
		pieno && larghezza ? `${liberoDi(i, { posto, adessoX })}px` : undefined;
	/** Le tacche dell'asse (una al minuto, più rade se la linea copre ore o giorni) e la riga che dice il giorno. */
	const dellOre = $derived(tacheDelleOre(posto.pezzi, larghezza, misure.rem * 0.5));
	const giornoDi = $derived(titoloDelGiorno(punti, adesso));
	/** Le ore che non stanno: se i punti sono più fitti di un'ora scritta, restano la prima, l'ultima e quella in corso. */
	const oreFitte = $derived(larghezza > 0 && punti.length * passoPx > larghezza * 0.95);

	// ---------- Che cosa disegna ogni figurina ----------
	const preferitiDi = (i: number): string[] =>
		(punti[i - 1]?.file ?? []).map((f) => relativo(cartella, f)).filter((x): x is string => !!x);
	const caricaPunto = (p: PuntoLinea, i: number) =>
		cartella && p.punto && conComEra
			? () => figurinaDelPunto(cartella, p.punto!, preferitiDi(i))
			: undefined;
	/** La figurina di adesso si rilegge a ogni fine turno, a ogni foto nuova e a ogni ritorno. */
	const chiaveAdesso = $derived(`${foto.giro}|${fileCambiati.giro}|${punti.at(-1)?.id ?? ''}`);
	const caricaAdesso = () =>
		disegnaAdesso(
			cartella!,
			(punti.at(-1)?.file ?? []).map((f) => relativo(cartella, f)).filter((x): x is string => !!x)
		);

	/** La richiesta com'è scritta, su una riga. */
	function richiesta(id: string): string {
		const m = messaggi.find((x) => x.id === id);
		return (m?.blocks ?? [])
			.map((b) => (b.kind === 'text' ? [...b.sentences, b.draft].join('') : ''))
			.join('')
			.replace(/\s+/g, ' ')
			.trim();
	}
	/** Il titolo corto della richiesta (la regola del disegno, `chat/titolo-corto.ts`), o '' se la regola non è sicura. */
	const titoloDi = (id: string): string =>
		titoloCorto(richiesta(id), parteDi(messaggi.find((x) => x.id === id)?.parti));
	/**
	 * Il nome del punto, per il lettore e per la scheda: il titolo corto, o la richiesta quando la regola non è sicura
	 * (percorso-v1.8.6, `nomeDi`). La richiesta lunga si accorcia a una frase, con i puntini: sotto il punto non va mai.
	 */
	function nomeDi(id: string): string {
		const corto = titoloDi(id);
		if (corto) return corto;
		const t = richiesta(id);
		if (t.length <= 60) return t;
		const taglio = t.slice(0, 60);
		const spazio = taglio.lastIndexOf(' ');
		return `${(spazio > 30 ? taglio.slice(0, spazio) : taglio).replace(/[\s,.;:]+$/, '')}…`;
	}
	/** Lo stato che il disegno scrive dopo il titolo («Il titolo · in corso»). */
	const parolaDello = (p: PuntoLinea): string =>
		p.aspettaChiave
			? m.chiave_linea_aspetta()
			: p.esito === 'in-corso'
				? m.linea_stato_in_corso()
				: p.esito === 'fermato'
					? m.linea_stato_fermato()
					: p.esito === 'errore' || p.esito === 'accesso-perso'
						? m.linea_stato_errore()
						: '';

	// ---------- Il testo sotto ogni punto: il titolo intero, o l'ora sola ----------
	// (percorso-v1.8.6, `impagina`) Mai accorciato a parole e mai tre puntini. Nel disegno i punti sono tre per sempre; qui ne
	// arrivano altri: una richiesta nuova cambia i vicini, e la scelta si rifà (solo allora). Con uno stato, se il tutto non ci sta resta lo
	// stato da solo. Al telefono l'ora sola. La scelta si fa una volta per testo e per forma della linea (larghezza, misura del
	// testo, telefono) con lo spazio più stretto fra adesso e fra mezz'ora: col passare dei minuti l'etichetta non si allunga né
	// si accorcia. Se dopo la mezz'ora non ci stesse più, diventa l'ora sola una volta e resta così.
	const decise: Record<string, { chiave: string; scelta: string }> = {};
	let caratteriPronti = $state(0);
	$effect(() => {
		void document.fonts?.ready.then(() => (caratteriPronti += 1));
	});
	/** La larghezza di un testo come lo scrive un'etichetta (il suo carattere e la sua misura, dal foglio). */
	function misuraEtichette(): ((t: string) => number) | null {
		const ctx = document.createElement('canvas').getContext('2d');
		if (!ctx) return null;
		// il carattere dell'etichetta: quello della pagina, alla misura del token (`--testo-minimo`, in rem). La famiglia è quella del
		// corpo, non della radice: `<html>` non la scrive (è «Times New Roman») e il testo risultava più stretto del vero di un settimo
		const radiceCs = getComputedStyle(document.documentElement);
		const rem = parseFloat(radiceCs.fontSize) || 16;
		const misura = token('--testo-minimo');
		const px = misura.endsWith('rem')
			? parseFloat(misura) * rem
			: misura.endsWith('px')
				? parseFloat(misura)
				: rem * 0.75;
		ctx.font = `400 ${px}px ${getComputedStyle(document.body).fontFamily}`;
		return (t) => ctx.measureText(t).width;
	}
	const testiSotto = $derived.by((): string[] => {
		void caratteriPronti;
		void preferences.fontSize;
		const vuoto = punti.map(() => '');
		if (!pieno || !larghezza || ui.stretta) return vuoto;
		const misura = misuraEtichette();
		if (!misura) return vuoto;
		const poi = posti(adesso + 30 * 60_000);
		return punti.map((p, i) => {
			const forme = formeDellEtichetta(titoloDi(p.id), parolaDello(p));
			const chiave = `${forme.join('|')}|${Math.round(larghezza)}|${misure.rem}|${punti.length}`;
			const libero = liberoDi(i, { posto, adessoX });
			let d = decise[p.id];
			if (!d || d.chiave !== chiave) {
				const spazio = Math.min(libero, liberoDi(i, poi));
				d = { chiave, scelta: scegliForma(forme, spazio, misura) };
				decise[p.id] = d;
			}
			if (d.scelta && misura(d.scelta) > libero) d.scelta = '';
			return d.scelta;
		});
	});

	/** L'ora del punto; quella di un altro giorno lo dice («ieri 18:31»). */
	function oraDelPunto(p: PuntoLinea): string {
		if (!p.at) return '';
		const quando = quandoGiorno(p.at, adesso);
		if (quando === 'oggi') return oraDi(p.at);
		if (quando === 'ieri') return m.linea_ieri_ora({ ora: oraDi(p.at) });
		const breve = new Date(p.at).toLocaleDateString(getLocale(), {
			day: 'numeric',
			month: 'short'
		});
		return `${breve} ${oraDi(p.at)}`;
	}
	const stato: Partial<Record<PuntoLinea['esito'], () => string>> = {
		'in-corso': m.linea_segno_in_corso,
		aspetta: m.linea_segno_aspetta,
		fermato: m.linea_segno_fermato,
		errore: m.linea_segno_errore,
		'accesso-perso': m.linea_segno_accesso_perso,
		'senza-risposta': m.linea_segno_senza_risposta
	};
	/**
	 * Il segno del cambio di chi risponde: per un altro modello le parole di sempre; per un'altra AI o un altro account (#345) la riga com'è nella
	 * chat («Da qui risponde Codex · GPT-5.5»), nel titolo del segno e per il lettore.
	 */
	function frasePerIlCambio(p: PuntoLinea): string | undefined {
		const c = p.cambio ? ui.cambio?.(p.indice) : null;
		return c?.ai ? fraseDelCambio(c.ai) : undefined;
	}
	/** Il nome del punto per il lettore: le frasi, una dopo l'altra, e che cosa fa Invio. */
	function etichettaSegno(p: PuntoLinea, ora: string): string {
		const frasi = [
			ora,
			m.linea_segno_prima({ titolo: nomeDi(p.id) }),
			p.aspettaChiave ? m.chiave_linea_aspetta() : (stato[p.esito]?.() ?? ''),
			p.cambio ? (frasePerIlCambio(p) ?? m.linea_segno_cambio()) : '',
			p.tornato ? m.linea_segno_tornato() : '',
			guardato === p.id ? m.linea_segno_guardato() : ''
		].filter(Boolean);
		const invio =
			conComEra && p.punto
				? guardato === p.id
					? m.linea_segno_invio_adesso()
					: m.linea_segno_invio_comera()
				: m.linea_segno_invio_apri();
		return `${frasi.join(', ')}. ${invio}`;
	}
	/** Il giorno da una parte all'altra del salto: «ieri · oggi», in minuscolo; gli altri giorni come sono («Giovedì 5 novembre»). */
	const salto = (t: string, quando: QuandoGiorno) =>
		quando === 'oggi' || quando === 'ieri' ? t.toLowerCase() : t;

	// ---------- I ritorni e i cambi di modello sull'asse ----------
	const eventi = $derived.by(() => {
		const out: { id: string; pos: number; titolo: string }[] = [];
		for (const p of punti)
			p.ritorni.forEach((r, k) => {
				out.push({
					id: `${p.id}-r${k}`,
					pos: posto.quando(r.at),
					titolo: m.linea_evento_tornato({ ora: oraDi(r.at), titolo: nomeDi(p.id) })
				});
				if (r.annullato)
					out.push({
						id: `${p.id}-a${k}`,
						pos: posto.quando(r.annullato),
						titolo: m.linea_evento_annullato({ ora: oraDi(r.annullato) })
					});
			});
		return out;
	});

	// ---------- Il punto che respira e poi si posa ----------
	let posato = $state<string | null>(null);
	let vivoPrima: string | null = null;
	$effect(() => {
		const vivo = punti.find((p) => p.esito === 'in-corso')?.id ?? null;
		untrack(() => {
			if (vivoPrima && vivoPrima !== vivo) {
				const id = vivoPrima;
				posato = id;
				setTimeout(
					() => {
						if (posato === id) posato = null;
					},
					durata('--t-lungo') || 0
				);
			}
			vivoPrima = vivo;
		});
	});

	// ---------- Il volo: la foto del risultato si posa nella linea (percorso, «Fatto») ----------
	let adessoEl = $state<HTMLElement>();
	let posatoAdesso = $state(false);
	/** Una foto nuova della pagina: una copia si stacca dal risultato e si posa come figurina di adesso. */
	$effect(() => {
		if (!foto.giro) return;
		untrack(() => void vola());
	});
	async function vola(): Promise<void> {
		const { url, da, volo: siVola } = foto;
		// il volo è solo di «Fatto» (percorso, `posaNellaLinea`): non dopo un ritorno o il suo annullamento, né a un turno finito in
		// errore, fermato o in attesa di una risposta (c P8)
		if (!siVola || punti.at(-1)?.esito !== 'fatto') return;
		await tick();
		const a = adessoEl?.getBoundingClientRect();
		if (!url || !da || !a || !a.width || !da.width || ridotto() || telefono() || guardato) return;
		const volo = document.createElement('div');
		volo.className = 'volo';
		volo.setAttribute('aria-hidden', 'true');
		volo.style.setProperty('--x', `${da.left}px`);
		volo.style.setProperty('--y', `${da.top}px`);
		volo.style.setProperty('--l', `${da.width}px`);
		volo.style.setProperty('--a', `${da.height}px`);
		const img = new Image();
		img.src = url;
		img.alt = '';
		img.style.cssText =
			'display:block;inline-size:100%;block-size:100%;object-fit:cover;object-position:top left';
		volo.append(img);
		document.body.append(volo);
		const sx = a.width / da.width;
		const sy = a.height / da.height;
		if (adessoEl) adessoEl.style.opacity = '0';
		// la foto è una copia della pagina: non compare di colpo sopra la pagina viva ma si fa vedere in `--t-rapido` mentre comincia a
		// rimpicciolire (dissolvenza d'entrata), e il tragitto dura quanto nel percorso, `--t-lungo` con `--curva-standard`
		const lungo = durata('--t-lungo');
		const anim = volo.animate(
			[
				{ transform: 'none', opacity: 0, borderRadius: token('--r-finestra'), offset: 0 },
				{ opacity: 1, offset: lungo ? Math.min(1, durata('--t-rapido') / lungo) : 0 },
				{
					transform: `translate(${a.left - da.left}px, ${a.top - da.top}px) scale(${sx}, ${sy})`,
					opacity: 1,
					borderRadius: `calc(${token('--r-comando')} / ${sx})`,
					offset: 1
				}
			],
			{ duration: lungo, easing: token('--curva-standard'), fill: 'forwards' }
		);
		anim.onfinish = () => {
			if (adessoEl) adessoEl.style.opacity = '';
			posatoAdesso = false;
			void tick().then(() => (posatoAdesso = true));
			volo.animate([{ opacity: 1 }, { opacity: 0 }], {
				duration: durata('--t-rapido'),
				easing: token('--curva-uscita'),
				fill: 'forwards'
			}).onfinish = () => volo.remove();
		};
	}

	// ---------- La scheda del punto ----------
	let pistaEl = $state<HTMLElement>();
	let schedaEl = $state<HTMLElement>();
	let aperta = $state<string | null>(null);
	let chiusura: ReturnType<typeof setTimeout> | undefined;
	/** La forma del telefono: `data-stretta` della radice, con la misura vera del testo (aspetto/radice.ts). */
	const telefono = () => typeof document !== 'undefined' && formaStretta();
	const puntoAperto = $derived(punti.find((p) => p.id === aperta));
	/**
	 * L'ultimo punto che la scheda ha mostrato: chiudendosi, la scheda sfuma con il suo contenuto (non si svuota di colpo e
	 * lascia una striscia bianca: percorso-v1.8.6, `scheda.css` esce in `--t-uscita`).
	 */
	let ultimoAperto = $state<PuntoLinea | undefined>();
	$effect(() => {
		if (puntoAperto) ultimoAperto = puntoAperto;
	});
	const mostrato = $derived(puntoAperto ?? ultimoAperto);
	const idxRisposta = (p: PuntoLinea | undefined) =>
		p?.risposta ? messaggi.findIndex((m) => m.id === p.risposta) : -1;
	/** La conferma vale per il punto della sua risposta. */
	const confermaQui = $derived(
		conferma && !conferma.annulla && puntoAperto && idxRisposta(puntoAperto) === conferma.idx
			? conferma
			: null
	);
	let centro = $state(0);
	let scarto = $state(0);
	/** Dove sta il punto e quanto la scheda deve spostarsi per restare dentro la pista. */
	function calcolaIlPosto(id: string): void {
		const b = pistaEl?.querySelector<HTMLElement>(`.segno[data-punto="${CSS.escape(id)}"]`);
		if (!b || !pistaEl) return;
		const W = pistaEl.clientWidth;
		// dai numeri della disposizione, non da `offsetLeft`: il punto si muove piano col passare dei minuti e a metà strada
		// la sua posizione letta sarebbe quella di un momento prima
		const i = punti.findIndex((p) => p.id === id);
		const x = (i >= 0 ? posto.pos[i]! * W : b.offsetLeft) + (segnoL || b.offsetWidth) / 2;
		centro = x;
		const meta = (schedaEl?.offsetWidth ?? 0) / 2;
		scarto = telefono() ? 0 : Math.max(meta - x, Math.min(0, W - x - meta));
	}
	async function posiziona(id: string): Promise<void> {
		await tick();
		calcolaIlPosto(id);
	}
	// il tempo passa e i punti si spostano: la scheda aperta li segue
	$effect(() => {
		void posto;
		void larghezza;
		void segnoL;
		const id = untrack(() => aperta);
		if (id) untrack(() => void posiziona(id));
	});
	function apri(id: string): void {
		clearTimeout(chiusura);
		// chiusa, la scheda va prima sopra il suo punto e poi sale: non scivola da dove stava (il percorso mette `--pos` prima di
		// `data-aperta`, e lo legge per forzare il disegno; la scivolata `left` è solo da un punto a un altro)
		if (aperta === null && schedaEl) {
			calcolaIlPosto(id);
			flushSync();
			void schedaEl.offsetWidth;
		}
		aperta = id;
		void posiziona(id);
	}
	function chiudi(): void {
		clearTimeout(chiusura);
		aperta = null;
		if (confermaQui) onLasciaStare?.();
	}
	const chiudiPresto = () => {
		clearTimeout(chiusura);
		if (confermaQui) return;
		chiusura = setTimeout(chiudi, durata('--t-medio') || 0);
	};
	// la conferma chiesta da fuori (il margine della risposta, la storia): la scheda del punto si apre lì
	$effect(() => {
		const c = conferma;
		if (!c || c.annulla) return;
		const p = untrack(() => punti.find((x) => idxRisposta(x) === c.idx));
		if (!p) return;
		untrack(() => apri(p.id));
		// il fuoco va a «Sì, torna alle …» (il primo comando), o al primo comando se da qui non si torna; e il comando si porta in
		// vista: col testo al 200% il foglio è più alto dello schermo, e il fuoco su un comando fuori dal bordo non lo vede nessuno
		void tick().then(() =>
			fuocoInVista(
				schedaEl?.querySelector<HTMLElement>('[data-torna]') ??
					schedaEl?.querySelector<HTMLElement>('.scheda__comandi .comando')
			)
		);
	});
	/**
	 * Il fuoco su un comando della scheda, e il comando in vista. Il fuoco senza scorrere (la scheda sta ancora salendo: la sua
	 * posizione di quel momento non è quella finale), poi lo scorrimento nel giro dopo; la finestra che scorre (testo dal 150%)
	 * tiene conto del campo (`scroll-padding-block-end`, primo.css).
	 */
	function fuocoInVista(el: HTMLElement | null | undefined): void {
		if (!el) return;
		el.focus({ preventScroll: true });
		requestAnimationFrame(() => {
			if (!el.isConnected) return;
			el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
		});
	}
	// il punto che non c'è più (o niente da rimettere): «Sì, torna alle …», che aveva il fuoco, se ne va; il fuoco va a
	// «Chiudi», non nel vuoto
	$effect(() => {
		const c = confermaQui;
		const senza =
			!!c?.errore ||
			(!!c?.piano && c.piano.tornano.length + c.piano.tolti.length + c.piano.rimessi.length === 0);
		if (!senza) return;
		void tick().then(() => {
			const a = document.activeElement;
			if (a && a !== document.body && a.isConnected) return;
			fuocoInVista(schedaEl?.querySelector<HTMLElement>('.scheda__comandi .comando'));
		});
	});
	// il ritorno riuscito: la scheda si chiude (il fuoco va ad «Annulla il ritorno», nel turno); lasciato stare: la
	// scheda resta, e il fuoco torna a «Torna qui»
	let confermaPrima: ConfermaRitorno | null = null;
	/** Come si è usciti dalla conferma senza tornare: «Lascia stare» (il fuoco va a «Torna qui») o Esc (va al punto). */
	let lasciato: 'lascia' | 'esc' | null = null;
	$effect(() => {
		const c = conferma;
		untrack(() => {
			if (confermaPrima && !c && aperta) {
				if (lasciato === 'lascia')
					void tick().then(() =>
						fuocoInVista(schedaEl?.querySelector<HTMLElement>('[data-torna]'))
					);
				// Esc: un passo alla volta, come il percorso. La conferma si chiude, la scheda resta con «Torna qui», e il
				// fuoco va al punto; un secondo Esc chiude anche la scheda
				else if (lasciato === 'esc') alPuntoChiuso(aperta);
				else aperta = null;
			}
			lasciato = null;
			confermaPrima = c;
		});
	});
	/** Esc con la conferma aperta: la conferma si chiude e basta (la scheda resta). Vero se c'era una conferma. */
	function escDallaConferma(): boolean {
		if (!confermaQui) return false;
		lasciato = 'esc';
		restaAperta();
		onLasciaStare?.();
		return true;
	}

	// ---------- La tastiera: un solo punto nel giro del Tab, le frecce fra i punti ----------
	let fuocoSu = $state<string | null>(null);
	const nelGiro = $derived(fuocoSu ?? punti.at(-1)?.id ?? null);
	function tasti(e: KeyboardEvent, p: PuntoLinea): void {
		if (e.key === 'Tab' && !e.shiftKey && aperta === p.id && !telefono()) {
			const primo = schedaEl?.querySelector<HTMLElement>(
				'.scheda__comandi .comando:not([disabled])'
			);
			if (primo && primo.offsetParent !== null) {
				e.preventDefault();
				primo.focus();
			}
			return;
		}
		if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
			e.preventDefault();
			const i = punti.indexOf(p);
			const j = (i + (e.key === 'ArrowRight' ? 1 : punti.length - 1)) % punti.length;
			pistaEl
				?.querySelector<HTMLElement>(`.segno[data-punto="${CSS.escape(punti[j]!.id)}"]`)
				?.focus();
		}
		if (e.key === 'Escape' && aperta) {
			e.preventDefault();
			if (!escDallaConferma()) chiudi();
		}
	}
	function fuori(e: FocusEvent): void {
		const verso = e.relatedTarget as Node | null;
		if (verso && pistaEl?.contains(verso)) return;
		// il comando col fuoco che sparisce (la conferma che si chiude con Esc o «Lascia stare») fa perdere il fuoco senza che
		// la persona se ne vada: la scheda resta, e il fuoco torna dentro (secondo sguardo, c P3)
		if (!confermaQui && performance.now() >= restaFinoA) chiudiPresto();
	}
	/** Fino a quando un fuoco perso non chiude la scheda: la conferma che si chiude toglie il comando che lo aveva. */
	let restaFinoA = 0;
	const restaAperta = () => (restaFinoA = performance.now() + 600);
	/** Esc chiude la scheda anche col fuoco fuori dalla linea, dopo le finestre con il velo e i menu (percorso-v1.3). */
	function escScheda(e: KeyboardEvent): void {
		if (e.key !== 'Escape' || e.defaultPrevented || !aperta || escPrima('lavoro')) return;
		e.preventDefault();
		if (!escDallaConferma()) chiudi();
	}
	/** Chiusa la scheda, il fuoco torna al suo punto senza riaprirla. */
	let senzaRiaprire = false;
	function alPuntoChiuso(id: string): void {
		senzaRiaprire = true;
		pistaEl?.querySelector<HTMLElement>(`.segno[data-punto="${CSS.escape(id)}"]`)?.focus();
		senzaRiaprire = false;
	}
	function schedaTasti(e: KeyboardEvent): void {
		if (e.key !== 'Escape' || !aperta) return;
		e.preventDefault();
		e.stopPropagation();
		if (escDallaConferma()) return;
		const id = aperta;
		chiudi();
		alPuntoChiuso(id);
	}
	/** Il fuoco va al punto, senza aprirne la scheda (chi chiama: «Torna alla chat» al telefono, Esc dalla pagina). */
	export function fuocoAlPunto(id: string): void {
		alPuntoChiuso(id);
	}
	// Tornato ad adesso (P17, minore 12): se il fuoco stava su «Torna ad adesso», sul chip o da nessuna parte, va sul punto che
	// si guardava, e con la tastiera si riprende dalla linea con le frecce. La scheda non si riapre da sola sopra la pagina
	// appena tornata. Al telefono ci pensa «Torna alla chat» (App.svelte).
	let ritornoVisto = untrack(() => passato.ritorno?.giro ?? 0);
	$effect(() => {
		const r = passato.ritorno;
		if (!r || r.giro === ritornoVisto) return;
		ritornoVisto = r.giro;
		if (r.silenzio || untrack(() => ui.stretta)) return;
		void tick().then(() => {
			const a = document.activeElement;
			if (!a || a === document.body || !a.isConnected || a.closest('[data-quando], [data-adesso]'))
				alPuntoChiuso(r.id);
		});
	});
	function torna(): void {
		const i = idxRisposta(puntoAperto);
		if (i >= 0) onTorna?.(i);
	}
	/** Si guarda un altro punto: da questo si guarda prima di tornarci, mai due passati in vista (M12). */
	const guardaAltro = $derived(!!guardato && !!puntoAperto && guardato !== puntoAperto.id);
	/** «Guarda com'era», o, se è il punto che già si guarda, «Torna ad adesso». */
	function guarda(p: PuntoLinea | undefined): void {
		if (!p?.punto || !conComEra) return;
		if (guardato === p.id) onTornaAdesso?.();
		else onGuarda?.(p);
	}
	function conferma_(): void {
		// tornare davvero a quel punto: non si guarda più com'era, i file sono com'erano. In silenzio: il ritorno dice la sua
		// frase e dà il fuoco ad «Annulla il ritorno»; «Torna ad adesso» lo darebbe al punto, prima di lui (c N4)
		if (guardato) onTornaAdesso?.({ silenzio: true });
		onConferma?.();
		const p = puntoAperto;
		if (p?.at) annuncia(m.linea_torno({ ora: oraDi(p.at) }));
	}
</script>

<svelte:window onkeydown={escScheda} />

<section
	class="linea"
	use:altezzaDellaLinea
	data-compatta={compatta || undefined}
	data-si-muove={siMuove || undefined}
	aria-label={m.linea_titolo()}
>
	<!-- la frase è un pezzo solo (`linea__vuota-testo`): nei passaggi della casa col progetto cambia insieme alle parole degli esempi, che sfumano via e arrivano (#426, N1);
	     `data-varia`: dove le miniature si possono prendere (nell'app) la frase cambia con la cartella, altrove no e non si tocca -->
	<p class="linea__vuota">
		<span class="linea__vuota-testo" data-varia={siPuo('/') || undefined}
			>{conComEra ? m.linea_vuota_figurine() : m.linea_vuota()}</span
		>
	</p>
	{#if primaDomanda && !punti.length}
		<!-- il posto della testa e della pista, che il foglio nasconde (casa.css, `data-prima-domanda`): nessuno li vede né li legge -->
		<div class="linea__testa" aria-hidden="true"><span class="linea__giorno">&nbsp;</span></div>
		<div class="linea__pista" aria-hidden="true"></div>
	{/if}
	{#if punti.length}
		<div class="linea__testa">
			<span class="linea__giorno">{giornoDi}</span>
			{#if conComEra}<span class="linea__aiuto"
					><span class="linea__aiuto-testo">{m.linea_aiuto()}</span></span
				>{/if}
		</div>
		<!-- i tasti e il fuoco sono dei punti e della scheda: qui si ascoltano soltanto -->
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<div
			class="linea__pista"
			id="pista"
			role="group"
			aria-label={m.linea_punti()}
			bind:this={pistaEl}
			bind:clientWidth={larghezza}
			use:tastieraPista={{ segni: '.segno[data-punto]' }}
			onfocusout={fuori}
			onkeydown={schedaTasti}
		>
			<div class="linea__asse"></div>
			<div class="linea__ore" aria-hidden="true">
				{#each dellOre as t (t.t)}<span
						class="linea__ora-tacca"
						data-cinque={t.cinque || undefined}
						style:--pos={pct(t.pos)}
					></span>{/each}
			</div>
			{#each punti as p, i (p.id)}
				<span
					class="tratto"
					data-vivo={p.esito === 'in-corso' || undefined}
					style:--da={pct(posto.pos[i]!)}
					style:--a={pct(posto.fine[i]!)}
					style:opacity={iGuardato >= 0 && i >= iGuardato ? '0.35' : undefined}
				></span>
			{/each}
			{#each posto.salti as s (s.pos)}
				<span class="linea__salto" style:--pos={pct(s.pos)} aria-hidden="true"
					><span>{salto(s.da, s.daQuando)} · {salto(s.a, s.aQuando)}</span></span
				>
			{/each}
			{#each punti as p, i (p.id)}
				{#if p.cambio}
					<span
						class="evento evento--modello"
						style:--pos={pct(
							Math.max(0, posto.pos[i]! - (posto.pos[i]! - (posto.pos[i - 1] ?? 0)) / 2)
						)}
						title={frasePerIlCambio(p) ?? m.linea_cambio_titolo()}
						aria-hidden="true"
					></span>
				{/if}
			{/each}
			{#each eventi as ev (ev.id)}
				<span class="evento" style:--pos={pct(ev.pos)} title={ev.titolo} aria-hidden="true"></span>
			{/each}
			{#each punti as p, i (p.id)}
				{@const ora = oraDelPunto(p)}
				<button
					type="button"
					class="segno"
					data-punto={p.id}
					data-segno={i + 1}
					data-vivo={p.esito === 'in-corso' || p.esito === 'aspetta' || undefined}
					data-aspetta={p.esito === 'aspetta' || p.aspettaChiave || undefined}
					data-errore={p.esito === 'errore' || p.esito === 'accesso-perso' || undefined}
					data-senza-punto={p.senzaPunto || undefined}
					data-fermato={p.esito === 'fermato' || undefined}
					data-posato={posato === p.id || undefined}
					data-evidenza={evidenza === p.id || undefined}
					data-dopo={(iGuardato >= 0 && i > iGuardato) || undefined}
					style:--pos={pct(posto.pos[i]!)}
					tabindex={nelGiro === p.id ? 0 : -1}
					aria-expanded={aperta === p.id}
					aria-pressed={conComEra && p.punto ? guardato === p.id : undefined}
					aria-controls="scheda"
					aria-label={etichettaSegno(p, ora)}
					onmouseenter={() => {
						onEvidenza?.(p.id);
						if (!telefono()) apri(p.id);
					}}
					onmouseleave={() => {
						onEvidenza?.(null);
						if (!telefono()) chiudiPresto();
					}}
					onfocus={(e) => {
						fuocoSu = p.id;
						if (senzaRiaprire) return;
						if (!telefono() || (e.currentTarget as HTMLElement).matches(':focus-visible'))
							apri(p.id);
					}}
					onclick={() => {
						apri(p.id);
						onPunto?.(p.id);
						// al computer il punto, toccato, mostra com'era; al telefono apre il foglio, che offre «Guarda com'era»
						if (!telefono()) guarda(p);
						else
							void tick().then(() =>
								schedaEl
									?.querySelector<HTMLElement>('.scheda__comandi .comando:not([disabled])')
									?.focus({ preventScroll: true })
							);
					}}
					onkeydown={(e) => tasti(e, p)}
					><span class="segno__pagina" aria-hidden="true"
						>{#if pieno && p.punto}<Figurina
								carica={caricaPunto(p, i)}
								chiave="{p.punto}|{cartella}"
							/>{/if}</span
					></button
				>
				{#if ora && (!oreFitte || i === 0 || i === punti.length - 1 || p.esito === 'in-corso')}
					<span
						class="segno__etichetta"
						data-vivo={p.esito === 'in-corso' || undefined}
						data-dopo={(iGuardato >= 0 && i > iGuardato) || undefined}
						style:--pos={pct(posto.pos[i]!)}
						style:--etichetta-l={etichettaL(i)}
						aria-hidden="true"
						><b>{ora}</b>{#if testiSotto[i]}<span>{testiSotto[i]}</span>{/if}</span
					>
				{/if}
			{/each}
			{#if conAdesso && !compatta && adessoX !== null}
				<!-- la pagina com'è adesso: la pellicola finisce nel presente (la foto di fine turno, o il file che la richiesta ha toccato) -->
				<button
					type="button"
					class="segno segno--adesso"
					bind:this={adessoEl}
					data-posato={posatoAdesso || undefined}
					style:--pos="{adessoX}px"
					tabindex="-1"
					aria-label={m.linea_adesso_aria()}
					onclick={() => (guardato ? onTornaAdesso?.() : onAdesso?.())}
					><span class="segno__pagina" aria-hidden="true"
						><Figurina carica={caricaAdesso} chiave={chiaveAdesso} /></span
					></button
				>
				<span
					class="segno__etichetta segno__etichetta--adesso"
					style:--pos="{adessoX}px"
					aria-hidden="true"><b>{m.linea_adesso()}</b></span
				>
			{/if}
			<span
				class="testina"
				data-passato={iGuardato >= 0 || undefined}
				style:--pos={testinaPos}
				aria-hidden="true"
			></span>
			<SchedaPunto
				bind:elemento={schedaEl}
				punto={mostrato}
				aperta={!!puntoAperto}
				ora={mostrato ? oraDelPunto(mostrato) : ''}
				titolo={mostrato ? nomeDi(mostrato.id) : ''}
				{nomeAi}
				lavora={inCorso}
				conferma={confermaQui}
				pos={centro}
				{scarto}
				{cartella}
				{conComEra}
				guardato={!!mostrato && guardato === mostrato.id}
				{guardaAltro}
				preferiti={mostrato ? preferitiDi(punti.indexOf(mostrato)) : []}
				onGuarda={() => guarda(puntoAperto)}
				onTorna={torna}
				onConferma={conferma_}
				onLasciaStare={() => {
					lasciato = 'lascia';
					restaAperta();
					onLasciaStare?.();
				}}
				onChiudi={() => {
					const id = aperta;
					chiudi();
					if (id) alPuntoChiuso(id);
				}}
				onDentro={() => clearTimeout(chiusura)}
				onFuori={() => {
					if (!telefono()) chiudiPresto();
				}}
			/>
		</div>
	{/if}
</section>

<style>
	/*
	 * Il tempo passa e i punti si spostano piano, non a scatti (giudizio di «Guarda com'era», minore 13). Il foglio del disegno
	 * (`componenti/linea.css`) non muove `left`: qui lo si aggiunge, con i tempi e le curve dei token, solo mentre il tempo
	 * avanza (`data-si-muove`). Da proporre al disegno come regola della linea.
	 */
	.linea[data-si-muove] .segno {
		transition-property: transform, box-shadow, opacity, left;
		transition-duration: var(--t-breve), var(--t-breve), var(--t-medio), var(--t-entrata);
		transition-timing-function:
			var(--curva-entrata), var(--curva-standard), var(--curva-standard), var(--curva-entrata);
	}
	.linea[data-si-muove] .segno__etichetta {
		transition-property: opacity, color, left, width;
		transition-duration: var(--t-medio), var(--t-rapido), var(--t-entrata), var(--t-entrata);
		transition-timing-function:
			var(--curva-standard), var(--curva-standard), var(--curva-entrata), var(--curva-entrata);
	}
	.linea[data-si-muove] .tratto {
		transition-property: background-color, opacity, left, width;
		transition-duration: var(--t-medio), var(--t-medio), var(--t-entrata), var(--t-entrata);
		transition-timing-function:
			var(--curva-standard), var(--curva-standard), var(--curva-entrata), var(--curva-entrata);
	}
	.linea[data-si-muove] :is(.linea__ora-tacca, .linea__salto, .evento) {
		transition: left var(--t-entrata) var(--curva-entrata);
	}
</style>
