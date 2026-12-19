/**
 * Gli esempi che stanno (design system `percorso-v1.8.33`, `app.js`: `esempiCheStanno`; #434). La casa mostra solo gli esempi che
 * stanno **interi** sopra il campo: a 800×600, o col testo grande, il terzo esempio restava tagliato dal campo (e nella casa col progetto,
 * al telefono, anche il saluto). Si tolgono dal fondo quelli che non ci stanno, finché quelli che restano si vedono interi.
 *
 * - Dove «I tuoi progetti» vengono sotto gli esempi, nella stessa colonna (il telefono, la casa senza cartella), la colonna scorre
 *   comunque: gli esempi restano tutti.
 * - Al telefono col testo grande scorre tutto il corpo, non la casa (col tocco il campo è più alto) e il campo resta fermo in basso: il
 *   bordo è la cima del campo (o il fondo dello schermo) e le posizioni si contano a corpo fermo in cima.
 * - Se nessun esempio sta intero, il taglio cade fra un blocco e l'altro, mai dentro un esempio né dentro il saluto: il primo blocco che il
 *   campo taglierebbe comincia un passo (`--s-4`) sotto la cima del campo, e si raggiunge scorrendo. Se la casa scorre da sé (800×600)
 *   restano tutti.
 *
 * Si rifà quando cambiano gli esempi (le parole vanno a capo altrove), la forma, la misura del testo e la finestra. Le posizioni si
 * contano senza lo spostamento dell'arrivo in corso (`translateY` della casa e del campo tolto).
 */
import { token } from './movimento';

const q = <T extends Element = HTMLElement>(s: string, da: ParentNode = document): T | null =>
	da.querySelector<T>(s);

/** Di quanto un pezzo è spostato adesso da un'animazione (l'arrivo): lo si toglie dalle misure. */
function spostamento(el: Element | null): number {
	if (!el) return 0;
	const t = getComputedStyle(el).transform;
	return t && t !== 'none' ? new DOMMatrixReadOnly(t).m42 : 0;
}

/** Mostra gli esempi che stanno interi sopra il campo e nasconde gli altri. Ritorna quanti ne restano visibili (prova e diario). */
export function esempiCheStanno(): number {
	const casa = q('#casa-inizio');
	const lis = [...document.querySelectorAll<HTMLElement>('.casa__esempi li')];
	if (!casa || !lis.length) return lis.length;
	const blocchi = ['.casa__saluto', '.casa__domanda', '.casa__esempi']
		.map((s) => q(s, casa))
		.filter((b): b is HTMLElement => !!b);
	for (const li of lis) li.hidden = false;
	for (const b of blocchi) b.style.removeProperty('margin-top');
	if (!casa.offsetParent) return lis.length;
	// dove «I tuoi progetti» vengono sotto gli esempi, nella stessa colonna, la colonna scorre comunque: gli esempi restano tutti
	const progetti = q('.casa__progetti');
	const rp = progetti?.offsetParent ? progetti.getBoundingClientRect() : null;
	const rc = casa.getBoundingClientRect();
	if (
		rp &&
		rp.left < rc.right - 1 &&
		rp.right > rc.left + 1 &&
		rp.top >= lis.at(-1)!.getBoundingClientRect().bottom - 1
	)
		return lis.length;
	const campo = q('.conversazione__campo');
	const corpo = casa.closest<HTMLElement>('.app__corpo');
	const su = (): number => corpo?.scrollTop || 0;
	const sposta = spostamento(casa);
	const bordo = (): number =>
		Math.min(
			campo?.offsetParent ? campo.getBoundingClientRect().top - spostamento(campo) : innerHeight,
			innerHeight
		);
	const interi = (): boolean => {
		const ultimo = lis.filter((li) => !li.hidden).at(-1);
		return (
			!!ultimo &&
			casa.scrollHeight <= casa.clientHeight + 1 &&
			ultimo.getBoundingClientRect().bottom - sposta + su() <= bordo() + 0.5
		);
	};
	for (let k = lis.length; k > 0; k--) {
		lis.forEach((li, i) => {
			li.hidden = i >= k;
		});
		if (interi()) return k;
	}
	for (const li of lis) li.hidden = false;
	// nessun esempio sta intero sopra il campo: il taglio cade fra un blocco e l'altro (saluto, frase, «Per cominciare» con gli esempi)
	if (casa.scrollHeight > casa.clientHeight + 1) return lis.length; // la casa scorre da sé (800×600): lì restano tutti
	const radice = document.documentElement;
	const passo = parseFloat(getComputedStyle(radice).fontSize) * parseFloat(token('--s-4') || '1');
	for (const b of blocchi) {
		const r = b.getBoundingClientRect();
		if (!r.height) continue;
		const cima = r.top - sposta + su();
		const sotto = bordo();
		if (cima < sotto - 0.5 && r.bottom - sposta + su() > sotto + 0.5) {
			b.style.marginTop = `${sotto - cima + passo}px`;
			return lis.length;
		}
	}
	return lis.length;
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
		giro = requestAnimationFrame(() => void esempiCheStanno());
	};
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
			esempiCheStanno();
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
