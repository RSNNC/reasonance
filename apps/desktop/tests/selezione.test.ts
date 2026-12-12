import { test, expect } from 'vitest';

// Il testo selezionato ha i colori del disegno, non quelli del sistema (porting, passo 1): con la selezione del sistema il
// nome della cartella selezionato nella finestra del primo invio misurava 2,72-3,56:1. La regola sta nel design system
// (componenti/base.css, da percorso-v1.1): la coppia del comando primario, --c-accento con --c-accento-testo.

function selezione(): { fondo: string; testo: string } {
	const p = document.createElement('p');
	p.textContent = 'cartella';
	document.body.append(p);
	const s = getComputedStyle(p, '::selection');
	const r = { fondo: s.backgroundColor, testo: s.color };
	p.remove();
	return r;
}

test('di notte: il blu chiaro col testo scuro', () => {
	document.documentElement.setAttribute('data-tema', 'notte');
	expect(selezione()).toEqual({ fondo: 'rgb(0, 145, 255)', testo: 'rgb(18, 18, 18)' });
});

test('di giorno: il blu scuro col testo bianco', () => {
	document.documentElement.setAttribute('data-tema', 'giorno');
	expect(selezione()).toEqual({ fondo: 'rgb(0, 94, 184)', testo: 'rgb(255, 255, 255)' });
});
