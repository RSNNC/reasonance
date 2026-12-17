import { test, expect } from 'vitest';
import {
	cheFaUnContenutoNuovo,
	larghezzaInRem,
	larghezzaRicordata,
	limitiChat,
	nelLimite,
	passoTastiera,
	percento,
	spostamentoDaTasto
} from '../src/lib/lavoro/colonne';

/**
 * #418, «la chat più grande» (design system `percorso-v1.8.25`): i conti delle colonne, senza interfaccia. La chat sta fra
 * `--conversazione-minima` (17 rem) e `--risultato-minimo` (26 rem) dal bordo opposto; il confine si sposta del 5% della
 * finestra (con Maiusc il 20%); la misura si ricorda in rem; un contenuto che arriva col risultato nascosto non lo riapre.
 */

const REM = 16;
const misure = (finestra: number) => ({
	finestra,
	chatMinima: 17 * REM,
	risultatoMinimo: 26 * REM
});

test('i limiti: la chat non scende sotto 17 rem e il risultato non sotto 26 rem', () => {
	expect(limitiChat(misure(1440))).toEqual({ min: 272, max: 1024 }); // 1440 − 416
	expect(limitiChat(misure(1920))).toEqual({ min: 272, max: 1504 });
});

test('i limiti in una finestra stretta: il massimo non scende mai sotto il minimo', () => {
	// 800 − 416 = 384 > 272: ancora c'è un intervallo
	expect(limitiChat(misure(800))).toEqual({ min: 272, max: 384 });
	// 640 − 416 = 224 < 272: la chat tiene il suo minimo (il CSS tiene il resto)
	expect(limitiChat(misure(640))).toEqual({ min: 272, max: 272 });
});

test('la larghezza ai limiti: si ferma e dice quale limite ha toccato', () => {
	const l = limitiChat(misure(1440));
	expect(nelLimite(500, l)).toEqual({ px: 500, limite: '' });
	expect(nelLimite(100, l)).toEqual({ px: 272, limite: 'min' });
	expect(nelLimite(272, l)).toEqual({ px: 272, limite: 'min' });
	expect(nelLimite(5000, l)).toEqual({ px: 1024, limite: 'max' });
	expect(nelLimite(1024, l)).toEqual({ px: 1024, limite: 'max' });
});

test('il valore per il lettore di schermo: in per cento della finestra', () => {
	expect(percento(432, 1440)).toBe(30);
	expect(percento(272, 1440)).toBe(19);
	expect(percento(1024, 1440)).toBe(71);
	expect(percento(100, 0)).toBe(0);
});

test('il passo di una freccia: il 5% della finestra, con Maiusc il 20%', () => {
	expect(passoTastiera(1440, 5)).toBe(72);
	expect(passoTastiera(1440, 20)).toBe(288);
	// 30% + una freccia = 35%
	expect(percento(432 + passoTastiera(1440, 5), 1440)).toBe(35);
});

test('le frecce: destra allarga, sinistra stringe; da destra a sinistra al contrario', () => {
	expect(spostamentoDaTasto('ArrowRight', 72)).toBe(72);
	expect(spostamentoDaTasto('ArrowLeft', 72)).toBe(-72);
	expect(spostamentoDaTasto('ArrowRight', 72, { destraSinistra: true })).toBe(-72);
	expect(spostamentoDaTasto('ArrowLeft', 72, { destraSinistra: true })).toBe(72);
	expect(spostamentoDaTasto('Home', 72)).toBeNull();
	expect(spostamentoDaTasto('a', 72)).toBeNull();
});

test('si ricorda in rem: la misura segue il testo', () => {
	expect(larghezzaInRem(432, 16)).toBe('27.000');
	expect(larghezzaInRem(432, 24)).toBe('18.000'); // col testo al 150% la stessa chat è 18 rem
	expect(larghezzaInRem(300, 0)).toBe('18.750'); // un corpo che non si legge vale 16
	expect(larghezzaRicordata('27.000')).toBe(27);
	expect(larghezzaRicordata('18.5')).toBe(18.5);
});

test('un ricordo che non è una misura non conta: la misura di serie', () => {
	for (const v of [null, undefined, '', '  ', 'abc', '0', '-3', 'NaN', 'Infinity', '9999'])
		expect(larghezzaRicordata(v)).toBeNull();
});

test('un contenuto nuovo: col risultato visibile si apre come sempre, nascosto accende il segno e non riapre', () => {
	expect(cheFaUnContenutoNuovo({ nascosto: false, stretta: false })).toBe('apri');
	expect(cheFaUnContenutoNuovo({ nascosto: true, stretta: false })).toBe('novita');
});

test('al telefono il risultato nascosto non esiste: niente apertura e niente segno', () => {
	expect(cheFaUnContenutoNuovo({ nascosto: false, stretta: true })).toBe('niente');
	expect(cheFaUnContenutoNuovo({ nascosto: true, stretta: true })).toBe('niente');
});
