import { test, expect, afterEach } from 'vitest';
import { sfumaVia } from '../src/lib/aspetto/uscita';

/**
 * L'uscita delle finestre col velo (porting, passo 6b, difetto 10 del giudice; `aspetto/uscita.ts`). Il percorso le chiude
 * sfumando (finestra e velo, `--t-uscita`, `--curva-sfuma-via`); l'app le toglieva di colpo. Qui il pezzo da solo, nel
 * browser vero con i fogli veri: la finestra si chiude subito (è la logica di chi la usa), e al suo posto sfuma la sua
 * immagine. Le tre finestre dell'app (Impostazioni, Collega, Conferma) e il fuoco: e2e/aspetto/movimento.spec.ts.
 */

const montati: HTMLElement[] = [];
afterEach(() => {
	for (const e of montati.splice(0)) e.remove();
	for (const e of document.querySelectorAll('[data-fantasma]')) e.remove();
});

/** Una finestra come le nostre: <dialog> col velo, un titolo, un corpo che scorre e un campo. */
function finestra(): HTMLDialogElement {
	const d = document.createElement('dialog');
	d.className = 'impostazioni';
	d.style.margin = '0';
	d.style.padding = '0';
	d.innerHTML = `
		<h2 id="titolo-prova">Impostazioni</h2>
		<div class="corpo" style="overflow-y: auto; height: 120px">
			<div style="height: 600px">
				<label for="campo-prova">Cartella</label>
				<input id="campo-prova" name="cartella" />
				<input type="radio" name="scelta" value="a" /><input type="radio" name="scelta" value="b" />
			</div>
		</div>`;
	document.body.append(d);
	montati.push(d);
	d.showModal();
	return d;
}

const fantasmi = () => [...document.querySelectorAll<HTMLElement>('[data-fantasma]')];

test('la finestra resta dov’era: una copia ferma al suo posto, non una finestra, che nessuno legge né tocca', () => {
	const d = finestra();
	const prima = d.getBoundingClientRect();
	const u = sfumaVia(d);
	expect(u).not.toBeNull();
	d.close();
	const [velo, copia] = fantasmi();
	expect(fantasmi().length).toBe(2);
	expect(velo!.className).toBe('velo');
	// non è una <dialog> (non conta come «finestra aperta» per Esc e per il fuoco) e nessuno la legge
	expect(copia!.tagName).toBe('DIV');
	expect(document.querySelectorAll('dialog[open]').length).toBe(0);
	expect(copia!.getAttribute('aria-hidden')).toBe('true');
	expect(copia!.hasAttribute('inert')).toBe(true);
	expect(getComputedStyle(copia!).pointerEvents).toBe('none');
	// ferma dov'era, della stessa misura
	const r = copia!.getBoundingClientRect();
	for (const k of ['left', 'top', 'width', 'height'] as const)
		expect(r[k], k).toBeCloseTo(prima[k], 0);
	// la copia non porta con sé gli id e i nomi: non esistono due volte nella pagina
	expect(copia!.querySelectorAll('[id], [name]').length).toBe(0);
	expect(document.querySelectorAll('#campo-prova').length).toBe(1);
	u!.annulla();
});

test('sta sopra a tutto, come la finestra vera nel livello superiore: la barra della finestra (100) e «Vai alla domanda» (110) sotto il velo', () => {
	const barra = document.createElement('header');
	barra.style.cssText = 'position: relative; z-index: 100; height: 20px';
	const salta = document.createElement('a');
	salta.style.cssText = 'position: absolute; z-index: 110';
	document.body.append(barra, salta);
	montati.push(barra, salta);
	const d = finestra();
	const u = sfumaVia(d)!;
	d.close();
	const [velo, copia] = fantasmi();
	const z = (e: Element) => Number(getComputedStyle(e).zIndex);
	expect(z(velo!), 'il velo sopra la barra e «Vai alla domanda»').toBeGreaterThan(110);
	expect(z(copia!), 'la finestra sopra il suo velo').toBeGreaterThan(z(velo!));
	// e sono i figli diretti della pagina vicino alla finestra, senza un antenato che li tenga sotto
	expect(copia!.parentElement).toBe(d.parentElement);
	u.annulla();
});

test('la copia ha ciò che si vedeva: il testo, il campo scritto, lo scorrimento', () => {
	const d = finestra();
	d.querySelector<HTMLInputElement>('#campo-prova')!.value = 'Ciclofficina Rossi';
	d.querySelectorAll<HTMLInputElement>('input[type=radio]')[1]!.checked = true;
	const corpo = d.querySelector<HTMLElement>('.corpo')!;
	corpo.scrollTop = 200;
	const u = sfumaVia(d)!;
	d.close();
	const copia = fantasmi().find((e) => e.tagName === 'DIV' && e.className !== 'velo')!;
	expect(copia.textContent).toContain('Impostazioni');
	expect(copia.querySelector('input')!.value).toBe('Ciclofficina Rossi');
	const scelta = copia.querySelectorAll<HTMLInputElement>('input[type=radio]');
	expect([scelta[0]!.checked, scelta[1]!.checked]).toEqual([false, true]);
	// il gruppo di scelta della finestra vera non l'ha toccato la copia
	expect(
		[...d.querySelectorAll<HTMLInputElement>('input[type=radio]')].map((i) => i.checked)
	).toEqual([false, true]);
	expect(copia.querySelector<HTMLElement>('.corpo')!.scrollTop).toBe(corpo.scrollTop);
	expect(corpo.scrollTop).toBeGreaterThan(0);
	u.annulla();
});

test('sfuma con i tempi del disegno: --t-uscita, passo costante, solo l’opacità; anche con meno movimento', async () => {
	// le prove girano con meno movimento (tests/setup.ts): l'uscita è una dissolvenza, non uno spostamento, e resta quella
	expect(document.documentElement.getAttribute('data-movimento')).toBe('ridotto');
	const d = finestra();
	let finita = 0;
	const u = sfumaVia(d, { alFine: () => finita++ })!;
	d.close();
	const animazioni = document.getAnimations();
	expect(animazioni.length, 'la finestra e il velo').toBe(2);
	const token = getComputedStyle(document.documentElement).getPropertyValue('--t-uscita').trim();
	expect(token).toBe('300ms');
	for (const a of animazioni) {
		const t = (a.effect as KeyframeEffect).getTiming();
		expect(t.duration).toBe(300);
		expect(t.easing).toBe('linear'); // --curva-sfuma-via
		const kf = (a.effect as KeyframeEffect).getKeyframes();
		expect(kf.length).toBe(2);
		expect(
			kf.map((k) =>
				Object.keys(k).filter(
					(p) => !['offset', 'computedOffset', 'easing', 'composite'].includes(p)
				)
			),
			'solo l’opacità'
		).toEqual([['opacity'], ['opacity']]);
		expect(kf.map((k) => Number(k.opacity))).toEqual([1, 0]);
	}
	expect(finita).toBe(0);
	await Promise.all(animazioni.map((a) => a.finished));
	await new Promise((ok) => setTimeout(ok, 0));
	expect(fantasmi().length, 'finita, se ne va').toBe(0);
	expect(finita).toBe(1);
	u.annulla(); // già finita: non fa niente e non lo dice due volte
	expect(finita).toBe(1);
});

test('con il movimento pieno è la stessa dissolvenza (il tempo è un solo token)', async () => {
	const r = document.documentElement;
	const era = r.getAttribute('data-movimento');
	r.removeAttribute('data-movimento');
	try {
		const d = finestra();
		const u = sfumaVia(d)!;
		d.close();
		for (const a of document.getAnimations())
			expect((a.effect as KeyframeEffect).getTiming().duration).toBe(300);
		u.annulla();
	} finally {
		if (era !== null) r.setAttribute('data-movimento', era);
	}
});

test('una scheda in secondo piano non disegna: se l’animazione non avanza, la copia se ne va lo stesso', async () => {
	const d = finestra();
	let finita = 0;
	const u = sfumaVia(d, { alFine: () => finita++ })!;
	d.close();
	// come in una scheda nascosta: l'orologio delle animazioni non corre, i timer sì
	for (const a of document.getAnimations()) a.pause();
	expect(fantasmi().length).toBe(2);
	await new Promise((ok) => setTimeout(ok, 300 + 300 + 100));
	expect(fantasmi().length, 'la rete di sicurezza ha tolto la copia').toBe(0);
	expect(finita).toBe(1);
	u.annulla();
	expect(finita).toBe(1);
});

test('riaperta a metà: annulla() toglie subito la copia e il velo', () => {
	const d = finestra();
	let finita = 0;
	const u = sfumaVia(d, { alFine: () => finita++ })!;
	d.close();
	expect(fantasmi().length).toBe(2);
	u.annulla();
	expect(fantasmi().length).toBe(0);
	expect(document.getAnimations().length).toBe(0);
	expect(finita).toBe(1);
});

test('sopra un’altra finestra il velo non sfuma (è il suo): sfuma solo la copia', () => {
	const d = finestra();
	const u = sfumaVia(d, { velo: false })!;
	d.close();
	expect(fantasmi().map((e) => e.className === 'velo')).toEqual([false]);
	expect(document.getAnimations().length).toBe(1);
	u.annulla();
});

test('niente da far sfumare: una finestra che non si vede non lascia niente', () => {
	const d = document.createElement('dialog');
	d.innerHTML = '<p>chiusa</p>';
	document.body.append(d);
	montati.push(d);
	expect(sfumaVia(d)).toBeNull();
	expect(fantasmi().length).toBe(0);
});

// #373 (P19, giudizio 2): Collega sopra le Impostazioni «usciva in un fotogramma». Una finestra modale sta nel livello superiore del
// browser, e la sua immagine ordinaria restava sotto le Impostazioni (ancora aperte): non si vedeva sfumare. Misurato con
// `movimento-visibile.mjs`: 66 ms, tutti i punti di colpo; nel percorso sfuma in 300 ms.
test('sopra un’altra finestra modale ancora aperta l’immagine sta nel livello superiore: si vede sfumare', () => {
	const sotto = finestra();
	const sopra = finestra();
	const u = sfumaVia(sopra, { velo: false })!;
	sopra.close();
	const copia = fantasmi().find((e) => e.tagName === 'DIV')!;
	expect(copia.matches(':popover-open'), 'nel livello superiore, dopo la finestra che resta').toBe(
		true
	);
	// e senza un secondo velo: il suo `::backdrop` si toglie come a ogni finestra sopra un'altra (aspetto/entrata.ts)
	expect(copia.hasAttribute('data-senza-velo')).toBe(true);
	expect(sotto.open).toBe(true);
	u.annulla();
	expect(fantasmi().length).toBe(0);
});

test('da sola, o dentro la finestra che resta aperta, l’immagine non ha bisogno del livello superiore', () => {
	const d = finestra();
	const u = sfumaVia(d)!;
	d.close();
	const copia = fantasmi().find((e) => e.tagName === 'DIV')!;
	expect(copia.hasAttribute('popover')).toBe(false);
	u.annulla();
	// la conferma dentro le Impostazioni: la sua copia sta già dentro la finestra aperta
	const fuori = finestra();
	const dentro = document.createElement('dialog');
	dentro.className = 'conferma';
	dentro.textContent = 'dentro';
	fuori.append(dentro);
	dentro.showModal();
	const u2 = sfumaVia(dentro, { velo: false })!;
	dentro.close();
	const copia2 = fantasmi().find((e) => e.tagName === 'DIV')!;
	expect(copia2.closest('dialog')).toBe(fuori);
	expect(copia2.hasAttribute('popover')).toBe(false);
	u2.annulla();
});
