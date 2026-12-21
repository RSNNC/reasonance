/**
 * Gli esempi che stanno (design system `percorso-v1.8.35`, `app.js`: `esempiCheStanno`; #434, #436). La casa mostra solo gli esempi che
 * stanno **interi** sopra il campo: a 800×600, o col testo grande, il terzo esempio restava tagliato dal campo (e nella casa col progetto,
 * al telefono, anche il saluto). Si tolgono dal fondo quelli che non ci stanno, finché quelli che restano si vedono interi.
 *
 * - Anche dove «I tuoi progetti» vengono sotto gli esempi nella stessa colonna e dove la casa scorre da sé (#436, punti 9 e 10): il bordo è
 *   la cima del campo o dove la casa finisce di vedersi; «I tuoi progetti» cominciano sotto, se il campo li taglierebbe.
 * - Al telefono col testo grande scorre tutto il corpo, non la casa (col tocco il campo è più alto) e il campo resta fermo in basso: le
 *   posizioni si contano a corpo fermo in cima.
 * - Se «Per cominciare» non sta sopra il campo insieme al primo esempio intero, l'etichetta sparisce (#436, punto 11).
 * - Se nessun esempio sta intero, il taglio cade fra un blocco e l'altro, mai dentro un esempio, dentro il saluto o dentro la tessera: il
 *   primo blocco che il campo taglierebbe comincia un passo (`--s-4`) sotto la cima del campo, e si raggiunge scorrendo.
 * - Quelli che non stanno più escono sfumando (#436, I2: `aggiornaGliEsempi`).
 *
 * Si rifà quando cambiano gli esempi (le parole vanno a capo altrove), la forma, la misura del testo e la finestra. Le posizioni si
 * contano senza lo spostamento dell'arrivo in corso (`translateY` della casa e del campo tolto).
 */
import { durata, token } from './movimento';

const q = <T extends Element = HTMLElement>(s: string, da: ParentNode = document): T | null =>
	da.querySelector<T>(s);

/** Di quanto un pezzo è spostato adesso da un'animazione (l'arrivo): lo si toglie dalle misure. */
function spostamento(el: Element | null): number {
	if (!el) return 0;
	const t = getComputedStyle(el).transform;
	return t && t !== 'none' ? new DOMMatrixReadOnly(t).m42 : 0;
}

/**
 * Mostra gli esempi che stanno interi sopra il campo e nasconde gli altri. Ritorna quanti ne restano visibili (prova e diario).
 *
 * #436 (`percorso-v1.8.35`, `app.js`: `esempiCheStanno0`):
 * - **punto 9 (N1)**: i blocchi che il campo non deve tagliare sono tutti i pezzi della colonna, nell'ordine (la riga di un avviso fermo, la
 *   tessera del progetto che al telefono sta sopra il saluto, il saluto, la frase, «Per cominciare» con gli esempi) e «I tuoi progetti» quando
 *   vengono sotto: il taglio cade fra un blocco e l'altro, mai dentro la tessera;
 * - **punto 10 (N2)**: gli esempi interi sono quelli che stanno sopra il campo anche dove la casa scorre da sé (800×600 e 1440×900 al
 *   175-200%) e dove «I tuoi progetti» vengono sotto nella stessa colonna: il bordo è dove la casa finisce di vedersi (la cima del campo, il
 *   fondo della casa), e le posizioni si contano con la casa in cima;
 * - **punto 11**: se «Per cominciare» non sta sopra il campo insieme al primo esempio intero, l'etichetta sparisce e il primo esempio si vede
 *   intero (niente sfumatura).
 */
export function esempiCheStanno(): number {
	const casa = q('#casa-inizio');
	const lis = [...document.querySelectorAll<HTMLElement>('.casa__esempi li')];
	if (!casa || !lis.length) return lis.length;
	const etichetta = q('.casa__esempi .casa__etichetta', casa);
	const progetti = q('.casa__progetti');
	const pezzi = (): HTMLElement[] => [
		...new Set(
			[...(casa.children as HTMLCollectionOf<HTMLElement>), progetti].filter(
				(el): el is HTMLElement => !!el
			)
		)
	];
	const blocchi = (): HTMLElement[] =>
		pezzi().filter((el) => el.offsetParent && el.getBoundingClientRect().height);
	for (const li of lis) li.hidden = false;
	if (etichetta) etichetta.hidden = false;
	for (const el of pezzi()) el.style.removeProperty('margin-top');
	if (!casa.offsetParent) return lis.length;
	const visibili = (): number => lis.filter((li) => !li.hidden).length;
	// dove «I tuoi progetti» vengono sotto gli esempi, nella stessa colonna (il telefono, la finestra stretta col testo grande), la colonna scorre
	// comunque: anche lì si mostrano solo gli esempi interi sopra il campo, e «I tuoi progetti» cominciano sotto se il campo li taglierebbe
	const rp = progetti?.offsetParent ? progetti.getBoundingClientRect() : null;
	const rc = casa.getBoundingClientRect();
	const sotto =
		!!rp &&
		rp.left < rc.right - 1 &&
		rp.right > rc.left + 1 &&
		rp.top >= lis.at(-1)!.getBoundingClientRect().bottom - 1;
	const campo = q('.conversazione__campo');
	const corpo = casa.closest<HTMLElement>('.app__corpo');
	// le posizioni si contano a corpo e casa fermi in cima, e senza lo spostamento dell'arrivo in corso
	const su = (): number => (corpo?.scrollTop || 0) + casa.scrollTop;
	const sposta = spostamento(casa);
	const bordo = (): number =>
		Math.min(
			campo?.offsetParent ? campo.getBoundingClientRect().top - spostamento(campo) : innerHeight,
			innerHeight,
			sotto ? innerHeight : casa.getBoundingClientRect().bottom - sposta + (corpo?.scrollTop || 0)
		);
	const interi = (): boolean => {
		const ultimo = lis.filter((li) => !li.hidden).at(-1);
		return !!ultimo && ultimo.getBoundingClientRect().bottom - sposta + su() <= bordo() + 0.5;
	};
	const prova = (): boolean => {
		for (let k = lis.length; k > 0; k--) {
			lis.forEach((li, i) => {
				li.hidden = i >= k;
			});
			if (interi()) return true;
		}
		for (const li of lis) li.hidden = false;
		return false;
	};
	let fatto = prova();
	if (!fatto && etichetta) {
		etichetta.hidden = true;
		fatto = prova();
		if (!fatto) etichetta.hidden = false;
	}
	if (fatto && !sotto) return visibili();
	// nessun esempio sta intero sopra il campo (o vengono sotto «I tuoi progetti»): il taglio cade fra un blocco e l'altro, mai dentro un
	// esempio, dentro il saluto o dentro la tessera. Il primo blocco che il campo taglierebbe comincia un passo (`--s-4`) sotto la cima del
	// campo, e si raggiunge scorrendo. Il blocco degli esempi conta fin dove arrivano quelli in vista.
	const radice = document.documentElement;
	const passo = parseFloat(getComputedStyle(radice).fontSize) * parseFloat(token('--s-4') || '1');
	for (const b of blocchi()) {
		const r = b.getBoundingClientRect();
		const fine = b.matches('.casa__esempi')
			? Math.max(
					...[etichetta, ...lis]
						.filter((x): x is HTMLElement => !!x && !x.hidden)
						.map((x) => x.getBoundingClientRect().bottom)
				)
			: r.bottom;
		const cima = r.top - sposta + su();
		const giu = bordo();
		if (cima < giu - 0.5 && fine - sposta + su() > giu + 0.5) {
			b.style.marginTop = `${giu - cima + passo + (parseFloat(getComputedStyle(b).marginTop) || 0)}px`;
			return visibili();
		}
	}
	return visibili();
}

/** Le uscite degli esempi che non stanno più: una per esempio, per rifarle senza accavallarle. */
const uscite = new WeakMap<HTMLElement, Animation>();

/**
 * La stessa cosa con la regola dell'uscita (giudizio #436, I2): gli esempi che non stanno più escono sfumando (`--t-uscita`,
 * `--curva-sfuma-via`) invece di sparire di colpo; restano al loro posto mentre sfumano (sono gli ultimi della colonna: niente si sposta
 * per loro), non si raggiungono (`inert`) e poi si tolgono. Quelli che tornano arrivano come prima, di colpo.
 *
 * A metà di uno scivolo della casa (la riga dell'avviso fermo che entra, un passaggio) le posizioni sono quelle spostate: si aspetta che lo
 * scivolo sia finito e si rifà (`subito`: lo chiede chi ha appena cambiato la casa e rifà prima di misurare, non a metà dello scivolo).
 */
export function aggiornaGliEsempi(subito = false): void {
	const casa = q('#casa-inizio');
	const lis = [...document.querySelectorAll<HTMLElement>('.casa__esempi li')];
	const scivoli = casa
		? casa
				.getAnimations({ subtree: true })
				.filter(
					(a) =>
						a.playState === 'running' &&
						(a.effect as KeyframeEffect | null)?.getKeyframes?.().some((k) => 'translate' in k)
				)
		: [];
	if (scivoli.length && !subito) {
		void Promise.all(scivoli.map((a) => a.finished.catch(() => undefined))).then(() =>
			requestAnimationFrame(() => aggiornaGliEsempi())
		);
		return;
	}
	const cheSiVedevano = lis.map((li) => !li.hidden && !li.hasAttribute('data-esce'));
	for (const li of lis) {
		uscite.get(li)?.cancel();
		uscite.delete(li);
		li.removeAttribute('data-esce');
		li.inert = false;
	}
	esempiCheStanno();
	lis.forEach((li, i) => {
		if (!li.hidden || !cheSiVedevano[i] || (!li.offsetParent && !li.parentElement?.offsetParent))
			return;
		if (typeof li.animate !== 'function') return;
		li.hidden = false;
		li.inert = true;
		li.setAttribute('data-esce', '');
		const via = li.animate([{ opacity: 1 }, { opacity: 0 }], {
			duration: durata('--t-uscita', li),
			easing: token('--curva-sfuma-via', li) || 'ease',
			fill: 'forwards'
		});
		uscite.set(li, via);
		via.onfinish = () => {
			if (uscite.get(li) !== via) return;
			uscite.delete(li);
			li.removeAttribute('data-esce');
			li.inert = false;
			li.hidden = true;
			via.cancel();
		};
	});
}

/**
 * `use:tieniGliEsempi={…}` sulla casa: li mette a posto quando la casa nasce, quando il suo parametro cambia (gli esempi, la figurina del
 * progetto che passa dalla riga alla foto) e quando cambiano forma, finestra e misura del testo. Il parametro serve solo a far girare
 * `update`.
 */
export function tieniGliEsempi(casa: HTMLElement, _quando?: unknown) {
	let giro = 0;
	const rifai = (): void => {
		cancelAnimationFrame(giro);
		giro = requestAnimationFrame(() => aggiornaGliEsempi());
	};
	// alla nascita, di colpo: gli esempi che non stanno non sono mai stati in vista, non hanno niente da sfumare
	esempiCheStanno();
	// i caratteri che arrivano cambiano le righe: si rifà quando ci sono tutti
	void document.fonts?.ready.then(rifai);
	addEventListener('forma', rifai);
	addEventListener('resize', rifai);
	const radice = new MutationObserver(rifai);
	radice.observe(document.documentElement, {
		attributes: true,
		attributeFilter: [
			'data-misura',
			'data-stretta',
			'data-bassa',
			'data-media',
			'data-schermo-basso',
			'data-altezza-corta',
			'data-testo-grande'
		]
	});
	// la casa che cambia misura (si mostra, si accorcia): ciò che c'è da mostrare cambia con lei
	const misura = new ResizeObserver(rifai);
	misura.observe(casa);
	return {
		update(): void {
			aggiornaGliEsempi();
		},
		destroy(): void {
			cancelAnimationFrame(giro);
			removeEventListener('forma', rifai);
			removeEventListener('resize', rifai);
			radice.disconnect();
			misura.disconnect();
		}
	};
}
