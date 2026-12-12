import { test, expect, afterEach } from 'vitest';
import {
	ciSonoFinestreSotto,
	entraFinestra,
	finestraAperta,
	finestraChiusa,
	veloEntra
} from '../src/lib/aspetto/entrata';

/**
 * L'entrata delle finestre col velo (`aspetto/entrata.ts`; percorso-v1.8.2, passo 7), nel browser vero: il velo (il
 * `::backdrop`) da 0 a 1 in `--t-medio` con `--curva-dissolvenza`, non se sotto c'è già un'altra finestra aperta (le
 * Impostazioni sopra Collega: `giaVelo` del percorso); la finestra sfuma e sale con `translate` (non `transform`, che i fogli
 * usano per centrarla), con meno movimento solo la dissolvenza in `--t-medio`.
 */

const aperte: HTMLDialogElement[] = [];
afterEach(() => {
	for (const d of aperte.splice(0)) {
		if (d.open) d.close();
		d.remove();
	}
	// le prove girano con meno movimento (tests/setup.ts): si rimette com'era
	document.documentElement.setAttribute('data-movimento', 'ridotto');
	document.documentElement.removeAttribute('data-tranquilla');
});
function finestra(): HTMLDialogElement {
	const d = document.createElement('dialog');
	d.textContent = 'una finestra';
	document.body.append(d);
	aperte.push(d);
	return d;
}
/** Le animazioni di Web Animations di questa finestra, con ciò che animano. */
const animazioni = (d: HTMLDialogElement) =>
	document
		.getAnimations()
		.filter((a) => (a.effect as KeyframeEffect).target === d)
		.map((a) => {
			const e = a.effect as KeyframeEffect;
			const kf = e.getKeyframes();
			return {
				proprieta: Object.keys(kf[0]!).filter(
					(p) => !['offset', 'computedOffset', 'easing', 'composite'].includes(p)
				),
				durata: Number(e.getTiming().duration),
				curva: String(e.getTiming().easing),
				da: kf[0]!,
				a: kf.at(-1)!
			};
		});

test('il velo di una finestra appena aperta sfuma da 0 a 1 in --t-medio, con la curva della dissolvenza', () => {
	const d = finestra();
	d.showModal();
	veloEntra(d);
	const a = animazioni(d);
	expect(a).toHaveLength(1);
	expect(a[0]!.proprieta).toEqual(['opacity']);
	expect(a[0]!.durata).toBe(300);
	expect(a[0]!.curva).toBe('ease');
	expect([Number(a[0]!.da.opacity), Number(a[0]!.a.opacity)]).toEqual([0, 1]);
	// e si vede: subito dopo il velo non è ancora pieno
	expect(Number(getComputedStyle(d, '::backdrop').opacity)).toBeLessThan(0.5);
});

test('sopra un’altra finestra aperta (col suo velo) il velo non rifà l’entrata', () => {
	const sotto = finestra();
	sotto.showModal();
	veloEntra(sotto);
	const sopra = finestra();
	sopra.showModal();
	veloEntra(sopra);
	expect(animazioni(sotto)).toHaveLength(1);
	expect(animazioni(sopra), 'il velo di sopra non parte da zero').toHaveLength(0);
	expect(Number(getComputedStyle(sopra, '::backdrop').opacity)).toBe(1);
});

test('la finestra sfuma e sale con translate (non transform), in --t-entrata e con la curva dell’entrata', () => {
	// con movimento pieno: le prove girano con meno movimento (tests/setup.ts), questa lo toglie
	document.documentElement.removeAttribute('data-movimento');
	const d = finestra();
	d.showModal();
	entraFinestra(d);
	const a = animazioni(d);
	expect(a).toHaveLength(1);
	expect([...a[0]!.proprieta].sort()).toEqual(['opacity', 'translate']);
	expect(a[0]!.durata).toBe(500);
	expect(a[0]!.curva).toBe('cubic-bezier(0.22, 1, 0.36, 1)');
	expect(Number(a[0]!.da.opacity)).toBe(0);
	expect(String(a[0]!.da.translate)).toMatch(/^0(px)? 8px$/);
	expect(Number(a[0]!.a.opacity)).toBe(1);
});

test('con meno movimento la finestra solo sfuma, in --t-medio, senza salire', () => {
	expect(document.documentElement.getAttribute('data-movimento')).toBe('ridotto');
	const d = finestra();
	d.showModal();
	entraFinestra(d);
	const a = animazioni(d);
	expect(a).toHaveLength(1);
	expect(a[0]!.durata).toBe(300);
	expect(String(a[0]!.da.translate)).toMatch(/^0(px)?( 0px)?$/);
});

test('con la modalità tranquilla la finestra solo sfuma, in --t-medio (300 ms) come con meno movimento', () => {
	// issue #1 del design system (percorso-v1.8.4): nel percorso `entra()` di app.js usava --t-entrata anche nella tranquilla (che lì dà
	// 200 ms), mentre Collega e l'app usavano 300 ms; ora è 300 ms ovunque. Qui c'è la sola tranquilla: né meno movimento né la preferenza
	// del sistema. Se `ridotto()` non contasse la tranquilla, la durata sarebbe quella di --t-entrata e la prova cadrebbe.
	const radice = document.documentElement;
	radice.removeAttribute('data-movimento');
	radice.setAttribute('data-tranquilla', '');
	const d = finestra();
	d.showModal();
	entraFinestra(d);
	const a = animazioni(d);
	expect(a).toHaveLength(1);
	expect(a[0]!.durata).toBe(300);
	expect(a[0]!.curva).toBe('cubic-bezier(0.22, 1, 0.36, 1)');
	expect(String(a[0]!.da.translate)).toMatch(/^0(px)?( 0px)?$/);
});

// #373 (P19, giudizio 1 e 5): il velo è uno solo, quello della finestra più bassa (`giaVelo` del percorso).
test('una finestra aperta sopra un’altra non porta un secondo velo; se quella di sotto si chiude e si riapre sopra, il velo passa a chi resta', () => {
	const a = finestra();
	const b = finestra();
	a.showModal();
	expect(ciSonoFinestreSotto(a)).toBe(false);
	finestraAperta(a);
	b.showModal();
	expect(ciSonoFinestreSotto(b)).toBe(true);
	finestraAperta(b);
	expect(a.hasAttribute('data-senza-velo')).toBe(false);
	expect(b.hasAttribute('data-senza-velo')).toBe(true);
	// le Impostazioni sopra Collega: quella di sotto si chiude e si riapre sopra; il velo passa a Collega, che resta sotto
	a.close();
	finestraChiusa(a);
	expect(b.hasAttribute('data-senza-velo')).toBe(false);
	a.showModal();
	finestraAperta(a);
	expect(a.hasAttribute('data-senza-velo')).toBe(true);
	expect(b.hasAttribute('data-senza-velo')).toBe(false);
	// chiusa quella di sotto, resta una finestra sola e il velo è suo
	b.close();
	finestraChiusa(b);
	expect(a.hasAttribute('data-senza-velo')).toBe(false);
});

test('la pila non tiene finestre morte: una tolta dalla pagina senza passare da finestraChiusa non conta più', () => {
	const a = finestra();
	const b = finestra();
	a.showModal();
	finestraAperta(a);
	a.close();
	a.remove(); // chiusa e tolta dalla pagina senza avvisare
	b.showModal();
	finestraAperta(b);
	expect(b.hasAttribute('data-senza-velo')).toBe(false);
});

test('il velo sfuma solo se sotto non c’è un’altra finestra', () => {
	const a = finestra();
	const b = finestra();
	a.showModal();
	veloEntra(a);
	expect(animazioni(a)).toHaveLength(1);
	b.showModal();
	veloEntra(b);
	expect(animazioni(b)).toHaveLength(0);
});
