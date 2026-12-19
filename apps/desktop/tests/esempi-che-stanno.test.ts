// Gli esempi che stanno (#434, `aspetto/esempi.ts`, `percorso-v1.8.33`: `esempiCheStanno` di `app.js`): la casa mostra solo gli esempi che stanno INTERI sopra il
// campo; mai uno tagliato quando ce n'è uno intero; se nessuno sta, tutti, col taglio fra un blocco e l'altro; dove «I tuoi progetti» vengono
// sotto gli esempi, nella stessa colonna, restano tutti. Qui una scena costruita a mano con altezze note; la casa vera, a 800×600, al
// telefono col testo grande e nei due temi, è in `e2e/aspetto/esempi-interi.spec.ts`.
import { afterEach, beforeEach, expect, test } from 'vitest';
import { esempiCheStanno, tieniGliEsempi } from '../src/lib/aspetto/esempi';

let scena: HTMLElement;
beforeEach(() => {
	scena = document.createElement('div');
	// uno spazio nostro, fuori dai fogli (le misure delle classi della casa non c'entrano: contano le altezze scritte qui)
	scena.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:700px';
	document.body.append(scena);
	// i margini li toglie un foglio nostro: la funzione toglie il `margin-top` scritto sul blocco, e uno scritto qui verrebbe tolto con lei
	scena.innerHTML = `
		<style>#casa-inizio * { margin: 0; }</style>
		<section class="casa__inizio" id="casa-inizio" style="position:absolute;left:0;top:0;width:300px;height:620px;overflow:auto;display:block">
			<p class="casa__saluto" style="height:40px">Buonasera.</p>
			<p class="casa__domanda" style="height:30px">Che cosa facciamo?</p>
			<div class="casa__esempi" style="display:block">
				<p class="casa__etichetta" style="height:20px">Per cominciare</p>
				<ul style="display:block;padding:0">
					<li style="height:60px;display:block"><button class="esempio">Uno</button></li>
					<li style="height:60px;display:block"><button class="esempio">Due</button></li>
					<li style="height:60px;display:block"><button class="esempio">Tre</button></li>
				</ul>
			</div>
		</section>
		<form class="conversazione__campo" style="position:absolute;left:0;top:300px;width:300px;height:80px;display:block"></form>`;
});
afterEach(() => scena.remove());

const lis = () => [...scena.querySelectorAll<HTMLLIElement>('.casa__esempi li')];
const campo = () => scena.querySelector<HTMLElement>('.conversazione__campo')!;
const visibili = () => lis().filter((li) => !li.hidden).length;
const fondo = (i: number) => lis()[i]!.getBoundingClientRect().bottom;
/** Mette la cima del campo fra due altezze (i fondi dei riquadri, misurati con tutti visibili). */
function campoA(y: number): void {
	campo().style.top = `${y}px`;
}

test('se ci stanno tutti e tre, si vedono tutti e tre', () => {
	const b3 = fondo(2);
	campoA(b3 + 4);
	expect(esempiCheStanno()).toBe(3);
	expect(visibili()).toBe(3);
});

test('si tolgono dal fondo quelli che non ci stanno interi: mai uno tagliato dal campo', () => {
	const [b1, b2, b3] = [fondo(0), fondo(1), fondo(2)] as [number, number, number];
	// il campo taglierebbe il terzo a metà
	campoA((b2 + b3) / 2);
	expect(esempiCheStanno()).toBe(2);
	expect(visibili()).toBe(2);
	expect(lis()[2]!.hidden).toBe(true);
	expect(fondo(1)).toBeLessThanOrEqual(campo().getBoundingClientRect().top + 0.5);
	// il campo taglierebbe il secondo: resta il primo
	campoA((b1 + b2) / 2);
	expect(esempiCheStanno()).toBe(1);
	expect(lis().map((li) => li.hidden)).toEqual([false, true, true]);
	// il campo si sposta (la finestra cambia misura): si rifà e ne tornano due
	campoA(b2 + 3);
	expect(esempiCheStanno()).toBe(2);
});

test('se nessuno sta intero restano tutti, e il taglio cade fra un blocco e l’altro, mai dentro il saluto o un esempio', () => {
	// il campo taglia il saluto a metà: nessun esempio può stare
	campoA(20);
	scena.querySelector<HTMLElement>('#casa-inizio')!.style.overflow = 'visible';
	expect(esempiCheStanno()).toBe(3);
	expect(visibili()).toBe(3);
	const saluto = scena.querySelector<HTMLElement>('.casa__saluto')!;
	// il blocco che il campo avrebbe tagliato comincia sotto la cima del campo (un passo più in là), così si raggiunge scorrendo
	expect(saluto.style.marginTop).not.toBe('');
	expect(saluto.getBoundingClientRect().top).toBeGreaterThanOrEqual(
		campo().getBoundingClientRect().top
	);
});

test('dove «I tuoi progetti» vengono sotto gli esempi, nella stessa colonna, restano tutti (la colonna scorre già)', () => {
	scena
		.querySelector('#casa-inizio')!
		.insertAdjacentHTML(
			'beforeend',
			'<section class="casa__progetti" style="display:block;height:100px">I tuoi progetti</section>'
		);
	campoA(fondo(0) + 5);
	expect(esempiCheStanno()).toBe(3);
	expect(visibili()).toBe(3);
});

test('l’azione li rifà quando cambia il suo parametro, e quando la finestra cambia misura', async () => {
	const casa = scena.querySelector<HTMLElement>('#casa-inizio')!;
	const [b2, b3] = [fondo(1), fondo(2)] as [number, number];
	campoA((b2 + b3) / 2);
	const azione = tieniGliEsempi(casa, 'uno');
	expect(visibili(), 'li mette a posto subito').toBe(2);
	campoA(b3 + 3);
	azione.update();
	expect(visibili(), 'quando cambia il parametro').toBe(3);
	campoA((b2 + b3) / 2);
	dispatchEvent(new Event('resize'));
	await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	expect(visibili(), 'quando la finestra cambia misura').toBe(2);
	azione.destroy();
});
