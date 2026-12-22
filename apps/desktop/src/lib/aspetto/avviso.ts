/**
 * Gli avvisi: dove stanno e quanto restano (design system `percorso-v1.8.33`, `cartella.js`: `sottoLaTesta` e `aTempo`; #432).
 *
 * **Il posto.** Un avviso che passa non copre i comandi del risultato. Con il risultato in vista (al computer sempre; al telefono e
 * nella finestra stretta quando il suo foglio è aperto) la pila parte *dentro la finestra della pagina*, a `--s-4` dal suo bordo in alto
 * e da quello a destra (e, nella forma stretta, da quello a sinistra): «La pagina», «Indica una parte», «In una finestra» e il «…» restano
 * scoperti. Dove la finestra non c'è (un'altra vista del risultato) parte sotto la testata del risultato. Senza il risultato in vista,
 * nella forma stretta (il foglio chiuso, la casa) sta sotto la testata della chat e, chiudendosi il foglio, scivola lì da dove stava
 * (`--t-medio`, il foglio `cartella.css`). Altrimenti vale il posto di sempre (in alto a destra; in basso con «Progetti e chat» aperto).
 * Qui si misura e si scrivono `data-avvisi-sotto` e `--avvisi-da`, `--avvisi-sinistra`, `--avvisi-destra` sulla radice; il resto lo dice
 * il foglio. Si misura senza lo spostamento dell'arrivo in corso (il `translateY` del risultato tolto).
 *
 * **Il tempo.** Un avviso che passa resta `--t-avviso` (5200 ms). Si ferma solo se la persona ci va sopra davvero: il puntatore che *si
 * muove* sopra l'avviso (non un puntatore che c'era già: chi ha appena scelto una voce di un menu e non si muove non lo ferma), oppure il
 * fuoco che entra (Tab, o un tocco su un comando). Il tocco da solo non lo ferma. Riparte quando il puntatore esce e il fuoco non c'è
 * più, con il tempo che restava e mai meno di `--t-avviso-ripresa`. Lo stesso avviso aggiornato riparte da capo (fermo se ha il fuoco
 * o il puntatore che si è mosso sopra). L'avviso fermo (`fermo`) non ha tempo. Mentre è fermo porta `data-in-pausa`.
 */
import { durata, ridotto, token } from './movimento';
import { stretta as formaStretta } from './radice';

const q = <T extends Element = HTMLElement>(s: string): T | null => document.querySelector<T>(s);

/** L'elemento c'è, si vede (non nascosto) e ha un'altezza: la testata di un risultato chiuso o fuori dal foglio non conta. */
function siVede(el: Element | null | undefined): el is Element {
	if (!el) return false;
	const visibile =
		typeof el.checkVisibility === 'function'
			? el.checkVisibility({ visibilityProperty: true })
			: !!(el as HTMLElement).offsetParent;
	return visibile && el.getBoundingClientRect().height > 0;
}

/** Un token in rem, in pixel con la misura vera del testo. */
const px = (nome: string, radice: HTMLElement = document.documentElement): number =>
	parseFloat(token(nome, radice)) * parseFloat(getComputedStyle(radice).fontSize);

/** Gli avvisi della pila (non la riga della casa) che si vedono adesso, anche chi sta uscendo: chi nasce in attesa non c'è ancora nel documento. */
export const carteDellaPila = (): HTMLElement[] =>
	[
		...document.querySelectorAll<HTMLElement>(
			'.avvisi .avviso:not([data-attesa]):not([data-in-riga]):not([data-esce="finito"])'
		)
	].filter((a) => !a.hidden);

/** La casa è in vista nella forma stretta (il telefono, la finestra stretta): lì un avviso fermo non copre la casa, è una riga della casa (#436, punto 3). */
export function casaInVista(radice: HTMLElement = document.documentElement): boolean {
	return (
		formaStretta(radice) &&
		(radice.dataset.scena === 'casa' || radice.hasAttribute('data-prima-domanda')) &&
		!!q('#casa-inizio')?.offsetParent
	);
}

const NOMI_POSTO = [
	'--avvisi-da',
	'--avvisi-fondo',
	'--avvisi-sinistra',
	'--avvisi-destra',
	'--avvisi-largo-max'
];
const ATTRIBUTI_POSTO = ['data-avvisi-sotto', 'data-avvisi-in-basso'];

/** Da che parte sta la pila adesso: `basso` (sopra il campo, o con «Progetti e chat» aperto), `sotto` (sotto una testata) o la sua posizione di sempre. */
export const latoDegliAvvisi = (radice: HTMLElement = document.documentElement): string =>
	radice.hasAttribute('data-avvisi-in-basso')
		? 'basso'
		: radice.hasAttribute('data-avvisi-sotto')
			? 'sotto'
			: '';

/**
 * Quando la chat avrà finito di fare posto all'avviso fermo (`performance.now()`): l'avviso che nasce adesso aspetta (#441, punto 7: prima la
 * chat fa posto, poi entra la carta; mai una carta sopra ciò che si muove).
 */
export const riservaDegliAvvisi = { ferma: 0 };

/**
 * Il posto dell'avviso fermo in fondo alla chat (#441, punto 7; `cartella.js`: `riserva`): `--avvisi-riserva`, il margine sopra il campo
 * (`cartella.css`). Quando il posto si apre la chat sale di quanto è alto (ciò che si leggeva sopra il campo resta in vista sopra la carta, come
 * la casa che fa posto alla riga): scorre subito di quanto serve e le sue parti scivolano dal posto di prima (`--t-colonne`, `--curva-entrata`);
 * la carta entra dopo (`riservaDegliAvvisi.ferma`). Con meno movimento la chat cambia posto di colpo. Quando si chiude (la carta è già uscita)
 * il margine scivola via e la chat torna giù dove può: chi era in fondo la vede scendere, non saltare.
 */
function riserva(radice: HTMLElement, h: number, daScorrimento = false): void {
	const prima = parseFloat(radice.style.getPropertyValue('--avvisi-riserva')) || 0;
	if (Math.abs(prima - h) < 1) return;
	// il posto cambia perché la persona scorre (la testata esce dalla vista): niente da far scorrere né scivolare, il margine si mette e basta
	if (daScorrimento) {
		radice.style.setProperty('--avvisi-riserva', `${Math.round(h)}px`);
		return;
	}
	// chi scorre: il corpo della finestra (il testo grande), o la chat; lo scorrimento si legge prima di cambiare il margine (lo scroll anchoring
	// del browser sposta da sé la pagina, e il salto non è il nostro)
	const chi = [q('.app__corpo'), q('.conversazione__turni')].find(
		(el): el is HTMLElement =>
			!!el &&
			el.getClientRects().length > 0 &&
			/(auto|scroll)/.test(getComputedStyle(el).overflowY) &&
			el.scrollHeight > el.clientHeight + 1
	);
	const su = chi?.scrollTop ?? 0;
	radice.style.setProperty('--avvisi-riserva', `${Math.round(h)}px`);
	if (chi && h > prima) {
		const d = Math.max(0, Math.min(h - prima, chi.scrollHeight - chi.clientHeight - su));
		chi.scrollTo({ top: su + d, behavior: 'instant' });
		if (d > 0.5 && !ridotto()) {
			const t = durata('--t-colonne');
			for (const el of chi.children)
				if (el.getClientRects().length && !el.matches('.conversazione__campo'))
					el.animate([{ translate: `0 ${d}px` }, { translate: '0 0' }], {
						duration: t,
						easing: token('--curva-entrata') || 'ease'
					});
			riservaDegliAvvisi.ferma = performance.now() + t;
		}
	}
	// quando si chiude il posto si richiude scivolando (la carta è già uscita); con meno movimento di colpo
	const campo = q('.conversazione__campo');
	if (h < prima && campo && !ridotto() && radice.hasAttribute('data-avvisi-in-basso'))
		campo.animate(
			[{ marginBlockStart: `${prima}px` }, { marginBlockStart: `${Math.round(h)}px` }],
			{ duration: durata('--t-colonne'), easing: token('--curva-entrata') || 'ease' }
		);
}

/**
 * Quali carte cambierebbero posto sullo schermo con `fai`: si prova, si misura e si torna com'era, nello stesso fotogramma (le
 * transizioni spente per il momento). Percorso `chiSiMuove`.
 */
function chiSiMuove(carte: HTMLElement[], fai: () => void, radice: HTMLElement): HTMLElement[] {
	const vars = NOMI_POSTO.map((n) => radice.style.getPropertyValue(n));
	const at = ATTRIBUTI_POSTO.map((n) => radice.hasAttribute(n));
	const tutte = [...document.querySelectorAll<HTMLElement>('.avviso')];
	for (const a of tutte) a.style.transition = 'none';
	const dove = (): number[][] =>
		carte.map((a) => {
			const r = a.getBoundingClientRect();
			return [r.top, r.left, r.width];
		});
	const prima = dove();
	fai();
	const dopo = dove();
	NOMI_POSTO.forEach((n, i) => {
		if (vars[i]) radice.style.setProperty(n, vars[i]!);
		else radice.style.removeProperty(n);
	});
	ATTRIBUTI_POSTO.forEach((n, i) => radice.toggleAttribute(n, at[i]!));
	void radice.offsetHeight;
	for (const a of tutte) a.style.transition = '';
	return carte.filter((_, i) => prima[i]!.some((x, k) => Math.abs(x - dopo[i]![k]!) > 0.5));
}

/** Le sfumature che stanno cambiando il posto di una carta: una per carta, per rifarle senza accavallarle. */
const sfumature = new WeakMap<HTMLElement, Animation>();

/**
 * Con meno movimento niente scivola (#436, punto 2): ciò che cambia posto sfuma via (metà di `--t-dissolvenza`, `--curva-sfuma-via`),
 * cambia posto di colpo mentre non si vede, e torna (l'altra metà, `--curva-dissolvenza`). Vale per la pila e per il cambio di lato
 * (sotto la testata ↔ sopra il campo), che anche col movimento pieno non attraversa lo schermo. Ritorna quanto dura tutto: quando le carte
 * sono di nuovo ferme.
 */
export function dentroSfumatura(carte: HTMLElement[], fai: () => void): number {
	const meta = durata('--t-dissolvenza') / 2;
	for (const a of carte) {
		sfumature.get(a)?.cancel();
		if (typeof a.animate === 'function')
			sfumature.set(
				a,
				a.animate([{ opacity: 1 }, { opacity: 0 }], {
					duration: meta,
					easing: token('--curva-sfuma-via', a) || 'linear',
					fill: 'forwards'
				})
			);
	}
	setTimeout(() => {
		const tutte = [...document.querySelectorAll<HTMLElement>('.avviso')];
		for (const a of tutte) a.style.transition = 'none';
		fai();
		void document.documentElement.offsetHeight;
		for (const a of tutte) a.style.transition = '';
		for (const a of carte) {
			sfumature.get(a)?.cancel();
			sfumature.delete(a);
			if (!a.hasAttribute('data-esce') && typeof a.animate === 'function')
				a.animate([{ opacity: 0 }, { opacity: 1 }], {
					duration: meta,
					easing: token('--curva-dissolvenza', a) || 'linear',
					fill: 'backwards'
				});
		}
	}, meta);
	return meta * 2;
}

/**
 * Decide dove parte la pila degli avvisi e lo scrive sulla radice (`data-avvisi-sotto` o `data-avvisi-in-basso` e le misure), o lo toglie. Si
 * chiama a ogni avviso che entra o esce, a ogni cambio di forma o di misura, e quando il risultato si apre o si chiude.
 *
 * #436 (punti 5, 8 e 2; `percorso-v1.8.35`, `cartella.js`: `sottoLaTesta`):
 * - **punto 5 (M3)**: nella forma stretta col risultato chiuso, sotto la testata della chat solo se la pila ci sta intera fra la testata e la
 *   cima del campo; altrimenti (il testo al 175-200%, la testata fuori vista, la finestra bassa) in basso, un passo sopra il campo, e sale
 *   (`data-avvisi-in-basso`, `--avvisi-fondo`): copre ciò che scorre sopra il campo, mai la testata della chat né la cima del campo;
 * - **punto 8 (M6)**: dove accanto all'avviso largo come al computer resta almeno `--s-16` (il tablet), l'avviso è largo come al computer
 *   (`--avvisi-largo-max`); al telefono resta largo quanto il suo posto;
 * - **punto 2**: se il posto cambia lato, o col meno movimento cambia comunque, le carte che si muovono davvero lo fanno dentro una sfumatura.
 *
 * #441 (`percorso-v1.8.37`, `cartella.js`: `sottoLaTesta`, `riserva`; decisione 1 e punto 7 dell'incarico):
 * - **decisione 1**: un avviso fermo non si schiaccia: se la pila con un avviso fermo non sta intera fra la testata e il campo parte dalla cima
 *   della finestra e copre la testata finché lo si chiude (già nell'app: `nonCiSta`). Un avviso che passa tiene la regola.
 * - **scorrere** (aggiunta dell'app, non del disegno): il posto dipende da ciò che si vede (la testata intera, il campo) e scorrendo la finestra cambia;
 *   con un avviso fermo in vista `Avvisi.svelte` lo rimisura a ogni fotogramma di scorrimento (`daScorrimento`: il posto cambia, ma la chat non scorre per
 *   lui né le sue parti scivolano: è la persona che sta scorrendo). Senza, la scelta presa col saluto della testata intera (la pila sotto di lei) restava
 *   mentre la finestra si portava sull'ultima richiesta, e la carta copriva ciò che si leggeva.
 * - **punto 7**: con un avviso fermo la testata è «in vista» solo se si vede intera (a 1440×900 col testo al 200% ne restava in vista una
 *   striscia di 10 px, l'avviso andava sotto di lei e copriva la fine del link nel turno); e un avviso fermo nel lavoro, in basso sopra il campo,
 *   ha un posto suo: `--avvisi-riserva`, il margine sopra il campo, alto quanto la pila più un passo sopra e uno sotto. La chat finisce sopra la
 *   carta e la fine dell'ultimo turno non resta sotto di lei (`riserva`).
 */
export function postoDegliAvvisi(
	radice: HTMLElement = document.documentElement,
	{ daScorrimento = false }: { daScorrimento?: boolean } = {}
): void {
	const larghezza = radice.clientWidth;
	const prima = latoDegliAvvisi(radice);
	const primaVar = NOMI_POSTO.slice(0, 4)
		.map((n) => radice.style.getPropertyValue(n))
		.join();
	const via = (): void => {
		riserva(radice, 0, daScorrimento);
		radice.removeAttribute('data-avvisi-sotto');
		radice.removeAttribute('data-avvisi-in-basso');
		radice.style.setProperty('--avvisi-largo-max', 'none');
	};
	const larghezzaMassima = (sinistra: number, destra: number): void => {
		radice.style.setProperty(
			'--avvisi-largo-max',
			destra - sinistra - 2 * px('--s-4', radice) >=
				px('--scheda-larghezza', radice) + px('--s-16', radice)
				? 'var(--scheda-larghezza)'
				: 'none'
		);
	};
	/** Il posto nuovo: se cambia lato, o se cambia con meno movimento, le carte che si muovono davvero cambiano dentro una sfumatura. */
	const metti = (attr: 'sotto' | 'basso', vars: Record<string, number>): void => {
		const fai = (): void => {
			for (const [n, x] of Object.entries(vars)) radice.style.setProperty(n, `${Math.round(x)}px`);
			radice.toggleAttribute('data-avvisi-sotto', attr === 'sotto');
			radice.toggleAttribute('data-avvisi-in-basso', attr === 'basso');
		};
		const cambiaLato = !!prima && prima !== attr;
		const cambia =
			cambiaLato ||
			primaVar !==
				Object.keys(vars)
					.map((n) => `${Math.round(vars[n]!)}px`)
					.join();
		// dentro la sfumatura vanno solo le carte che si spostano davvero (la riga della casa e chi resta dov'è no)
		const carte = carteDellaPila();
		if (cambia && carte.length && (cambiaLato || ridotto())) {
			const si = chiSiMuove(carte, fai, radice);
			if (si.length) dentroSfumatura(si, fai);
			else fai();
		} else fai();
	};
	// con «Progetti e chat» aperto l'avviso sta in basso (il foglio lo dice): niente da misurare
	if (q('.elenco:not([hidden])')) return via();
	const risultato = q('.anteprima');
	const testa = q('.anteprima__testa');
	if (!risultato || risultato.hasAttribute('hidden') || !siVede(testa)) {
		// la forma stretta, senza il risultato in vista: sotto la testata della chat, dove prima copriva «Nuova chat», «La pagina»; se la pila
		// non ci sta intera fra la testata e il campo, in basso sopra il campo
		if (!formaStretta(radice)) return via();
		const chat = q('.conversazione__testa');
		const campo = q('.conversazione__campo');
		const rc = siVede(chat) ? chat.getBoundingClientRect() : null;
		const rf = siVede(campo) ? campo.getBoundingClientRect() : null;
		const cima = rf && rf.top < innerHeight ? rf.top : innerHeight;
		// #441 punto 7: con un avviso fermo nella pila la testata conta «in vista» solo se si vede intera (la riga non sta nella pila: la tessera non si copre)
		const conFermo = carteDellaPila().some((x) => x.hasAttribute('data-fermo'));
		const testaInVista =
			!!rc && rc.bottom > 0 && rc.bottom < innerHeight / 2 && (!conFermo || rc.top >= -1);
		const fermoInCasa = casaInVista(radice) && conFermo;
		const altezza = carteDellaPila().reduce(
			(h, x, i) => h + x.offsetHeight + (i ? px('--s-2', radice) : 0),
			0
		);
		if (
			testaInVista &&
			!fermoInCasa &&
			rc.bottom + px('--s-4', radice) + altezza <= cima - px('--s-3', radice)
		) {
			riserva(radice, 0, daScorrimento);
			larghezzaMassima(rc.left, rc.right);
			return metti('sotto', {
				'--avvisi-da': rc.bottom,
				'--avvisi-sinistra': rc.left,
				'--avvisi-destra': larghezza - rc.right
			});
		}
		if (rf && cima > innerHeight / 3) {
			larghezzaMassima(rf.left, rf.right);
			// mai sopra la testata della chat: l'avviso è alto al massimo quanto lo spazio fra la testata (se è in vista) e il campo (la regola del disegno, che
			// scorre dentro di sé quando non ci sta). Ma un avviso fermo (l'archivio che non salva, l'aggiornamento) resta finché la persona non lo legge e non
			// si schiaccia (#436, giudizio dell'app B-app1: a 360×640 col testo al 200% restava alto 48 px di 222, il titolo e la × tagliati): se la pila con un
			// avviso fermo non sta intera fra la testata e il campo, parte dalla cima della finestra e sale sopra la testata, che è meno di una carta che non si
			// legge. Un avviso che passa non ha fretta: tiene la regola del disegno. Se nemmeno così ci sta, scorre dentro di sé.
			const naturale = carteDellaPila().reduce(
				(h, x, i) => h + Math.max(x.offsetHeight, x.scrollHeight) + (i ? px('--s-2', radice) : 0),
				0
			);
			const spazio = cima - (testaInVista ? rc!.bottom : 0) - 2 * px('--s-3', radice);
			const nonCiSta = conFermo && spazio < naturale;
			metti('basso', {
				'--avvisi-fondo': innerHeight - cima,
				'--avvisi-da': testaInVista && !nonCiSta ? rc!.bottom : 0,
				'--avvisi-sinistra': rf.left,
				'--avvisi-destra': larghezza - rf.right
			});
			// #441 punto 7: un avviso fermo nel lavoro ha un posto suo sopra il campo; fuori dal lavoro (la casa, «Progetti e chat») vale 0.
			// Dopo il posto: il margine vale con `data-avvisi-in-basso`
			return riserva(
				radice,
				conFermo && !casaInVista(radice) ? altezza + 2 * px('--s-3', radice) : 0,
				daScorrimento
			);
		}
		if (!testaInVista) return via();
		riserva(radice, 0, daScorrimento);
		larghezzaMassima(rc!.left, rc!.right);
		return metti('sotto', {
			'--avvisi-da': rc!.bottom,
			'--avvisi-sinistra': rc!.left,
			'--avvisi-destra': larghezza - rc!.right
		});
	}
	const trasformata = getComputedStyle(risultato).transform;
	const sposta = trasformata && trasformata !== 'none' ? new DOMMatrixReadOnly(trasformata).m42 : 0;
	const finestra = q('.anteprima__finestra');
	const rt = testa.getBoundingClientRect();
	const rf = siVede(finestra) ? finestra.getBoundingClientRect() : undefined;
	const usa =
		rf && rf.top - sposta >= rt.bottom - sposta - 1
			? { alto: rf.top - sposta, sinistra: rf.left, destra: rf.right }
			: { alto: rt.bottom - sposta, sinistra: rt.left, destra: rt.right };
	if (usa.destra <= 0 || usa.sinistra >= larghezza || usa.alto <= 0 || usa.alto >= innerHeight / 2)
		return via();
	riserva(radice, 0, daScorrimento);
	larghezzaMassima(usa.sinistra, usa.destra);
	metti('sotto', {
		'--avvisi-da': usa.alto,
		'--avvisi-sinistra': usa.sinistra,
		'--avvisi-destra': larghezza - usa.destra
	});
}

// ---------- Il tempo ----------

/** Dov'era l'ultimo punto del puntatore (non da tocco), fuori da ogni avviso: serve a sapere se un avviso nasce sotto un puntatore fermo. */
let ultimoPunto: [number, number] | null = null;

/** Tiene l'ultimo punto del puntatore. Ritorna la funzione che smette. */
export function seguiIlPuntatore(): () => void {
	const segna = (e: PointerEvent): void => {
		if (e.pointerType !== 'touch') ultimoPunto = [e.clientX, e.clientY];
	};
	document.addEventListener('pointermove', segna, { capture: true, passive: true });
	return () => {
		document.removeEventListener('pointermove', segna, { capture: true });
		ultimoPunto = null;
	};
}

export interface OpzioniTempoAvviso {
	/** Quanto resta, in ms; senza, `--t-avviso`. */
	dura?: number | undefined;
	/** Cresce quando lo stesso avviso si aggiorna: il suo tempo riparte. */
	volta: number;
	/** L'avviso fermo non ha tempo. */
	fermo: boolean;
	/** Il tempo è finito: l'avviso va via. */
	scade: () => void;
}

/**
 * Un avviso che entra dopo che la pila si è mossa (o dopo che la casa ha fatto posto alla sua riga) non c'è ancora per la persona: il suo tempo
 * (`--t-avviso`) parte da quando compare (#436, punti 1 e 3). Chi lo sa lo dice con `ritardaIlTempo`, prima o dopo che l'azione sia partita.
 */
const ritardi = new WeakMap<HTMLElement, number>();
const posticipi = new WeakMap<HTMLElement, (ms: number) => void>();
export function ritardaIlTempo(el: HTMLElement, ms: number): void {
	if (ms <= 0) return;
	const posticipa = posticipi.get(el);
	if (posticipa) posticipa(ms);
	else ritardi.set(el, ms);
}

/** `use:tempoDellAvviso={…}` su un avviso: la regola del tempo qui sopra. */
export function tempoDellAvviso(el: HTMLElement, opz: OpzioniTempoAvviso) {
	let o = opz;
	interface Stato {
		resta: number;
		partito: number;
		/** Dov'era il puntatore quando l'avviso è comparso (o l'ultimo punto visto sopra): un punto uguale non è un movimento. */
		punto: [number, number] | null;
		sopra: boolean;
		fuoco: boolean;
		pausa: boolean;
	}
	let s: Stato = { resta: 0, partito: 0, punto: null, sopra: false, fuoco: false, pausa: false };
	let t: ReturnType<typeof setTimeout> | undefined;

	const parti = (): void => {
		s.partito = performance.now();
		clearTimeout(t);
		t = Number.isFinite(s.resta) ? setTimeout(o.scade, s.resta) : undefined;
	};
	const ferma = (): void => {
		if (s.pausa) return;
		clearTimeout(t);
		s.resta -= performance.now() - s.partito;
		s.pausa = true;
		el.setAttribute('data-in-pausa', '');
	};
	const riparti = (): void => {
		if (!s.pausa || s.sopra || s.fuoco) return;
		s.pausa = false;
		el.removeAttribute('data-in-pausa');
		s.resta = Math.max(durata('--t-avviso-ripresa', el), s.resta);
		parti();
	};
	/** Il tempo di un avviso appena arrivato o aggiornato: da capo, fermo solo se ha già il fuoco o il puntatore che si è mosso sopra. */
	const ricomincia = (prima?: Stato): void => {
		clearTimeout(t);
		const attesa = ritardi.get(el) ?? 0;
		ritardi.delete(el);
		s = {
			resta: (o.dura ?? durata('--t-avviso', el)) + attesa,
			partito: performance.now(),
			punto: ultimoPunto,
			sopra: !!prima?.sopra && el.matches(':hover'),
			fuoco: el.contains(document.activeElement),
			pausa: false
		};
		el.removeAttribute('data-in-pausa');
		if (o.fermo) return;
		if (s.sopra || s.fuoco) {
			s.pausa = true;
			el.setAttribute('data-in-pausa', '');
		} else parti();
	};

	const muovi = (e: PointerEvent): void => {
		if (o.fermo || e.pointerType === 'touch') return;
		const p: [number, number] = [e.clientX, e.clientY];
		if (!s.punto) {
			// il puntatore non si era mai mosso: il primo evento dice solo dov'è
			s.punto = p;
			return;
		}
		// fermo dov'era (il browser ripete il punto quando l'avviso compare sotto): non è un movimento
		if (p[0] === s.punto[0] && p[1] === s.punto[1]) return;
		s.sopra = true;
		ferma();
	};
	const esce = (): void => {
		if (o.fermo) return;
		s.sopra = false;
		s.punto = null;
		riparti();
	};
	const dentro = (): void => {
		if (o.fermo) return;
		s.fuoco = true;
		ferma();
	};
	const fuori = (e: FocusEvent): void => {
		if (o.fermo || el.contains(e.relatedTarget as Node | null)) return;
		s.fuoco = false;
		riparti();
	};
	posticipi.set(el, (ms) => {
		if (o.fermo) return;
		if (s.pausa) s.resta += ms;
		else {
			s.resta -= performance.now() - s.partito - ms;
			parti();
		}
	});
	el.addEventListener('pointermove', muovi);
	el.addEventListener('pointerleave', esce);
	el.addEventListener('focusin', dentro);
	el.addEventListener('focusout', fuori);
	ricomincia();
	return {
		update(nuovo: OpzioniTempoAvviso): void {
			o = nuovo;
			ricomincia(s);
		},
		destroy(): void {
			clearTimeout(t);
			posticipi.delete(el);
			el.removeEventListener('pointermove', muovi);
			el.removeEventListener('pointerleave', esce);
			el.removeEventListener('focusin', dentro);
			el.removeEventListener('focusout', fuori);
		}
	};
}

// ---------- Il fuoco: da dove nasce un avviso, dove torna ----------

/** Un controllo raggiungibile col Tab, fuori dagli avvisi e dai menu chiusi: dove il fuoco può tornare, o da cui un avviso può farsi raggiungere. */
export function tabulabile(el: Element | null | undefined): el is HTMLElement {
	if (!el || !document.contains(el) || el === document.body) return false;
	const h = el as HTMLElement;
	if (
		h.tabIndex < 0 ||
		(h as HTMLButtonElement).disabled ||
		el.closest('[hidden], [inert], .avviso')
	)
		return false;
	return typeof el.checkVisibility === 'function'
		? el.checkVisibility({ visibilityProperty: true })
		: !!h.offsetParent;
}

/** L'ultimo controllo toccato fuori dagli avvisi, e quando. */
let ultimoGesto: { el: HTMLElement; t: number } | null = null;

/** Tiene l'ultimo controllo toccato (clic o tocco, o Invio da tastiera: il browser manda un clic). Ritorna la funzione che smette. */
export function seguiIlGesto(): () => void {
	const segna = (e: MouseEvent): void => {
		const el = (e.target as Element | null)?.closest?.<HTMLElement>(
			'button, a[href], input, textarea, select, [tabindex]'
		);
		if (el && !el.closest('.avviso')) ultimoGesto = { el, t: performance.now() };
	};
	document.addEventListener('click', segna, true);
	return () => {
		document.removeEventListener('click', segna, true);
		ultimoGesto = null;
	};
}

/** Un comando di un avviso rimette il gesto da cui l'avviso era nato: l'avviso che ne nasce («Indirizzo copiato») ha la stessa origine. */
export function ricordaIlGesto(el: HTMLElement | null | undefined): void {
	if (el) ultimoGesto = { el, t: performance.now() };
}

/**
 * Il controllo del gesto che ha fatto nascere un avviso, se il gesto è di poco prima (entro `--t-avviso-ripresa`: c'è l'attesa del menu che
 * esce). Se il controllo non c'è più (la voce di un menu chiuso) è dove è tornato il fuoco (il «…» che aveva aperto il menu).
 */
export function gestoRecente(): HTMLElement | null {
	return ultimoGesto && performance.now() - ultimoGesto.t < durata('--t-avviso-ripresa')
		? ultimoGesto.el
		: null;
}

/** Da dove si raggiunge un avviso col Tab: il controllo del gesto che l'ha fatto nascere, o dove è tornato il fuoco dopo di lui (#436, punto 7). */
export function origineDelGesto(gesto: HTMLElement | null | undefined): HTMLElement | null {
	if (!gesto) return null;
	if (tabulabile(gesto) && !gesto.closest('.menu')) return gesto;
	return tabulabile(document.activeElement) ? document.activeElement : null;
}

/** Lo spostamento verticale di una carta della pila, in pixel (`style.translate`, che scrive `impila`). */
export const spostamentoDellaCarta = (a: HTMLElement): number =>
	parseFloat((a.style.translate || '0 0').split(' ')[1] ?? '') || 0;

/**
 * Dove sta ogni carta della pila: dal bordo, il più nuovo prima, ognuna spostata di quanto sono alte quelle più nuove più il passo (`--s-2`). Chi
 * sta uscendo conta ancora e non si muove: tiene il suo posto finché non è uscito del tutto (`data-esce="finito"`), così né quelli sotto salgono
 * mentre sfuma né lui scivola in un posto che si è liberato sopra. `verso`: 1 se la pila scende dal bordo alto, -1 se sale dal basso.
 */
export function posizioniDellaPila(
	pila: HTMLElement,
	verso: 1 | -1
): { el: HTMLElement; y: number }[] {
	const passo = px('--s-2');
	let y = 0;
	const posti: { el: HTMLElement; y: number }[] = [];
	const carte = [
		...pila.querySelectorAll<HTMLElement>('.avviso:not([data-esce="finito"]):not([data-in-riga])')
	].sort((a, b) => Number(b.dataset.avviso) - Number(a.dataset.avviso));
	for (const a of carte) {
		if (a.getAttribute('data-esce') === '') {
			// chi sta uscendo resta dov'è: quelli sotto cominciano dopo di lui, qualunque cosa sia successa sopra
			y = Math.max(y, spostamentoDellaCarta(a) * verso + a.offsetHeight + passo);
			continue;
		}
		posti.push({ el: a, y: verso * y });
		y += a.offsetHeight + passo;
	}
	return posti;
}

/** Gli avvisi già entrati una volta: passando dalla pila alla riga della casa (o al contrario) non entrano di nuovo (#436, punto 3). */
export const entrati = new Set<number>();

/** Che cosa ricorda una carta del fuoco: dov'era prima che ci entrasse, e da quale controllo è nata. */
export const memoriaDelFuoco = new WeakMap<
	HTMLElement,
	{ prima?: HTMLElement | null; origine?: HTMLElement | null }
>();

/**
 * Chiudendosi, un avviso rimette il fuoco dov'era prima di entrarci (Tab), o sul controllo da cui è nato (il «…» del menu, come dopo «Apri nel
 * browser»); mai sul corpo della pagina (#436, punto 4). `campo`: se non c'è né l'uno né l'altro, il campo della domanda. Se il fuoco è già
 * altrove (un campo, una finestra) resta lì.
 */
export function rimettiIlFuoco(carta: HTMLElement, campo = true): void {
	const f = document.activeElement;
	if (f && f !== document.body && !carta.contains(f)) return;
	const m = memoriaDelFuoco.get(carta);
	const torna = [m?.prima, m?.origine].find((x) => tabulabile(x)) ?? null;
	(torna ?? (campo ? q('#domanda') : null))?.focus({ preventScroll: true });
}

/** Il primo comando dopo una carta, nella colonna della casa (la tessera del progetto, un esempio): dove va il fuoco dopo la × toccata, senza anello. */
export function prossimoNellaColonna(carta: HTMLElement): HTMLElement | null {
	const comando = 'button, a[href], [tabindex]:not([tabindex="-1"])';
	for (let el = carta.nextElementSibling; el; el = el.nextElementSibling) {
		const c = [el, ...el.querySelectorAll(comando)].find(
			(x): x is HTMLElement =>
				x.matches?.(comando) &&
				!(x as HTMLButtonElement).disabled &&
				!x.closest('[hidden], [inert]') &&
				(typeof x.checkVisibility === 'function'
					? x.checkVisibility({ visibilityProperty: true })
					: !!(x as HTMLElement).offsetParent)
		);
		if (c) return c;
	}
	return null;
}

/**
 * Col mouse (o col tocco) sulla × di un avviso, se il fuoco non ha un posto dove tornare non resta sul corpo della pagina: va alla conversazione
 * (la colonna della casa o i turni), il posto sotto la carta, senza anello (fuoco dato dal programma dopo un clic). Non nel campo: al telefono
 * aprirebbe la tastiera (#441, giudizio V5; `cartella.js`: `dopoIlPuntatore`).
 */
export function fuocoDopoIlPuntatore(): void {
	const f = document.activeElement;
	if (f && f !== document.body && !f.closest('.avviso')) return;
	const dove = [q('#casa-inizio'), q('#turni')].find(
		(el): el is HTMLElement =>
			!!el && el.getClientRects().length > 0 && !el.closest('[hidden], [inert]')
	);
	if (!dove) return;
	if (!dove.hasAttribute('tabindex')) dove.setAttribute('tabindex', '-1');
	dove.focus({ preventScroll: true });
}

const comandiDi = (carta: HTMLElement): HTMLButtonElement[] =>
	[...carta.querySelectorAll<HTMLButtonElement>('button')]
		.filter((b) => !b.hidden)
		// i comandi, poi la × (ultima, come nell'app)
		.sort(
			(x, y) =>
				Number(x.classList.contains('avviso__chiudi')) -
				Number(y.classList.contains('avviso__chiudi'))
		);

/**
 * L'ordine del Tab (#436, punto 7): un avviso nato da un gesto (la voce di un menu, un comando) viene subito dopo il controllo da cui è nato:
 * dal «…» un Tab porta a «Copia l'indirizzo», un altro alla ×, il terzo dove sarebbe andato senza l'avviso; Maiusc+Tab fa la strada al
 * contrario. Prima l'avviso stava in fondo alla pagina, otto Tab dopo il «…». Un avviso senza origine (nato da un tempo, da un errore) resta in
 * fondo. Il lettore di schermo lo annuncia come prima (la zona `role="status"`): cambia solo dove lo trova il Tab. `pila`: la zona degli avvisi.
 */
export function ordineDelTab(e: KeyboardEvent, pila: HTMLElement): void {
	if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
	const tutte = [...pila.querySelectorAll<HTMLElement>('.avviso')];
	const vive = tutte.filter(
		(x) => !x.hasAttribute('data-esce') && !x.hasAttribute('data-in-arrivo')
	);
	const origine = (a: HTMLElement): HTMLElement | null => {
		const o = memoriaDelFuoco.get(a)?.origine;
		return tabulabile(o) ? o : null;
	};
	// chi ha un'origine usabile esce dall'ordine naturale (tabindex −1: lo porta questo ascoltatore); chi non ce l'ha resta in fondo alla pagina
	for (const a of tutte) {
		const fuori = vive.includes(a) && !!origine(a);
		for (const b of comandiDi(a)) {
			if (fuori) b.tabIndex = -1;
			else b.removeAttribute('tabindex');
		}
	}
	const conOrigine = vive.filter((a) => origine(a));
	if (!conOrigine.length) return;
	const f = document.activeElement as HTMLElement | null;
	const dentro = conOrigine.find((a) => a.contains(f));
	// più avvisi dalla stessa origine: il più nuovo prima
	const catena = (o: HTMLElement | null): HTMLButtonElement[] =>
		conOrigine
			.filter((a) => origine(a) === o)
			.sort((x, y) => Number(y.dataset.avviso) - Number(x.dataset.avviso))
			.flatMap(comandiDi);
	const dopoDi = (o: HTMLElement): HTMLElement | undefined => {
		const tutti = [
			...document.querySelectorAll<HTMLElement>(
				'a[href], button, input, textarea, select, [tabindex]'
			)
		].filter((x) => tabulabile(x));
		return tutti[tutti.indexOf(o) + 1];
	};
	const vai = (el: HTMLElement | null | undefined): void => {
		if (!el) return;
		e.preventDefault();
		el.focus();
	};
	if (dentro) {
		const o = origine(dentro)!;
		const c = catena(o);
		const i = c.indexOf(f as HTMLButtonElement);
		return vai(e.shiftKey ? (c[i - 1] ?? o) : (c[i + 1] ?? dopoDi(o)));
	}
	if (!e.shiftKey) return vai(conOrigine.some((a) => origine(a) === f) ? catena(f)[0] : null);
	// Maiusc+Tab dal controllo dopo l'origine: l'ultimo comando dell'avviso
	const o = conOrigine.map(origine).find((x) => x && dopoDi(x) === f);
	if (o) vai(catena(o).at(-1));
}
