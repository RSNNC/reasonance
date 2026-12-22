// Gli esempi che stanno (#434, `aspetto/esempi.ts`, `percorso-v1.8.33`: `esempiCheStanno` di `app.js`): la casa mostra solo gli esempi che stanno INTERI sopra il
// campo; mai uno tagliato quando ce n'è uno intero; se nessuno sta, tutti, col taglio fra un blocco e l'altro; dove «I tuoi progetti» vengono
// sotto gli esempi, nella stessa colonna, restano tutti. Qui una scena costruita a mano con altezze note; la casa vera, a 800×600, al
// telefono col testo grande e nei due temi, è in `e2e/aspetto/esempi-interi.spec.ts`.
import { afterEach, beforeEach, expect, test } from 'vitest';
import { aggiornaGliEsempi, esempiCheStanno, tieniGliEsempi } from '../src/lib/aspetto/esempi';
import { progettiDopo, progettiPrima } from '../src/lib/aspetto/passaggi';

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
afterEach(() => {
	scena.remove();
	for (const a of [
		'data-stretta',
		'data-scena',
		'data-prima-domanda',
		'data-misura',
		'data-casa-scorre',
		'data-testata-occhio'
	])
		document.documentElement.removeAttribute(a);
});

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

test('dove «I tuoi progetti» vengono sotto gli esempi, nella stessa colonna, si mostrano solo gli esempi interi sopra il campo (#436, punto 10)', () => {
	// la colonna non è tagliata da sé (il testo grande: scorre tutta la finestra): è l'unico posto in cui «I tuoi progetti» stanno sotto gli esempi (#441)
	scena.querySelector<HTMLElement>('#casa-inizio')!.style.overflow = 'visible';
	scena
		.querySelector('#casa-inizio')!
		.insertAdjacentHTML(
			'beforeend',
			'<section class="casa__progetti" style="display:block;height:100px">I tuoi progetti</section>'
		);
	campoA(fondo(0) + 5);
	expect(esempiCheStanno()).toBe(1);
	expect(lis().map((li) => li.hidden)).toEqual([false, true, true]);
	// «I tuoi progetti» vengono dopo, e il campo li taglierebbe: cominciano sotto il campo, si raggiungono scorrendo
	const progetti = scena.querySelector<HTMLElement>('.casa__progetti')!;
	expect(progetti.style.marginTop).not.toBe('');
	expect(progetti.getBoundingClientRect().top).toBeGreaterThanOrEqual(
		campo().getBoundingClientRect().top
	);
});

test('se «Per cominciare» non sta insieme al primo esempio intero, l’etichetta sparisce e il primo esempio si vede intero (#436, punto 11)', () => {
	const etichetta = scena.querySelector<HTMLElement>('.casa__etichetta')!;
	// il campo lascia posto al primo esempio ma non all'etichetta più il primo esempio
	campoA(fondo(0) - 10);
	expect(esempiCheStanno()).toBe(1);
	expect(etichetta.hidden).toBe(true);
	expect(lis().map((li) => li.hidden)).toEqual([false, true, true]);
	expect(fondo(0)).toBeLessThanOrEqual(campo().getBoundingClientRect().top + 0.5);
	// con posto per tutti e due, l'etichetta resta
	campoA(fondo(2) + 4);
	expect(esempiCheStanno()).toBe(3);
	expect(etichetta.hidden).toBe(false);
});

test('il taglio non cade dentro la tessera del progetto, che al telefono sta sopra il saluto (#436, punto 9)', () => {
	const casa = scena.querySelector<HTMLElement>('#casa-inizio')!;
	casa.insertAdjacentHTML(
		'afterbegin',
		'<button class="tessera tessera--progetto" style="display:block;height:140px">Ciclofficina</button>'
	);
	const tessera = casa.querySelector<HTMLElement>('.tessera--progetto')!;
	// il campo taglierebbe la tessera a metà: nessun esempio sta sopra, tutti restano e la tessera comincia sotto il campo
	campoA(tessera.getBoundingClientRect().top + 70);
	esempiCheStanno();
	expect(tessera.style.marginTop).not.toBe('');
	expect(tessera.getBoundingClientRect().top).toBeGreaterThanOrEqual(
		campo().getBoundingClientRect().top
	);
});

test('gli esempi che non stanno più escono sfumando, non spariscono di colpo (#436, I2)', async () => {
	const [b2, b3] = [fondo(1), fondo(2)] as [number, number];
	campoA(b3 + 3);
	aggiornaGliEsempi();
	expect(visibili()).toBe(3);
	campoA((b2 + b3) / 2);
	aggiornaGliEsempi();
	const terzo = lis()[2]!;
	// l'esempio che non sta più c'è ancora, fermo al suo posto e spento per la tastiera, mentre sfuma
	expect(terzo.hidden).toBe(false);
	expect(terzo.hasAttribute('data-esce')).toBe(true);
	expect(terzo.inert).toBe(true);
	expect(terzo.getAnimations().length).toBe(1);
	// finita l'uscita non c'è più
	await Promise.all(terzo.getAnimations().map((a) => a.finished.catch(() => undefined)));
	await new Promise((r) => setTimeout(r, 30));
	expect(terzo.hidden).toBe(true);
	expect(terzo.hasAttribute('data-esce')).toBe(false);
	expect(terzo.inert).toBe(false);
	// se torna a starci prima di finire, torna com'era: niente resta a metà
	campoA(b3 + 3);
	aggiornaGliEsempi();
	expect(visibili()).toBe(3);
	expect(lis().every((li) => !li.inert && !li.hasAttribute('data-esce'))).toBe(true);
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
	// quello che non sta più sfuma e poi non c'è (`aggiornaGliEsempi`)
	await Promise.all(
		lis().flatMap((li) => li.getAnimations().map((a) => a.finished.catch(() => 0)))
	);
	await new Promise((r) => setTimeout(r, 30));
	expect(visibili(), 'quando la finestra cambia misura').toBe(2);
	azione.destroy();
});

// ---------- #441 (`percorso-v1.8.37`, `app.js`: `esempiCheStanno0`): la colonna non scorre da sé, e un occhio solo ----------

/** La casa nella forma stretta (il telefono), con la colonna tagliata e non scorrevole come nel foglio: `overflow-y: clip`. */
function formaStretta(): HTMLElement {
	const radice = document.documentElement;
	radice.setAttribute('data-stretta', '');
	radice.dataset.scena = 'casa';
	const casa = scena.querySelector<HTMLElement>('#casa-inizio')!;
	casa.style.overflow = 'clip';
	return casa;
}

test('#441 B1/B2: se gli esempi stanno interi dentro la colonna, la finestra non scorre e «I tuoi progetti» restano dove sono', () => {
	formaStretta();
	campoA(fondo(2) + 4);
	esempiCheStanno();
	expect(document.documentElement.hasAttribute('data-casa-scorre')).toBe(false);
	expect(visibili()).toBe(3);
});

test('#441 B1/B2: se nessun esempio sta intero sopra il campo, la finestra scorre tutta (`data-casa-scorre`) e «I tuoi progetti» vanno sotto il campo', () => {
	formaStretta();
	campoA(20); // il campo taglia il saluto: nessun esempio può stare
	esempiCheStanno();
	expect(document.documentElement.hasAttribute('data-casa-scorre')).toBe(true);
	// tornando a starci l'attributo si toglie: si decide a ogni misura
	campoA(fondo(2) + 4);
	esempiCheStanno();
	expect(document.documentElement.hasAttribute('data-casa-scorre')).toBe(false);
});

test('#441 B1/B2: se un pezzo della colonna resta tagliato dal fondo della colonna stessa (non dal campo), la finestra scorre', () => {
	const casa = formaStretta();
	casa.insertAdjacentHTML(
		'beforeend',
		'<section class="casa__progetti" style="display:block;height:60px">I tuoi progetti</section>'
	);
	campoA(fondo(2) + 200);
	// gli esempi stanno interi, ma «I tuoi progetti» finiscono oltre il fondo della colonna: li taglierebbe
	casa.style.height = `${fondo(2) + 10}px`;
	esempiCheStanno();
	expect(visibili()).toBe(3);
	expect(document.documentElement.hasAttribute('data-casa-scorre')).toBe(true);
	// se ci stanno anche loro, la colonna basta
	casa.style.height = `${fondo(2) + 80}px`;
	esempiCheStanno();
	expect(document.documentElement.hasAttribute('data-casa-scorre')).toBe(false);
});

test('#441: col testo grande, o fuori dalla forma stretta, o fuori dalla casa, l’attributo non si mette mai (c’è già la regola del testo grande)', () => {
	const radice = document.documentElement;
	const casa = formaStretta();
	campoA(20);
	radice.setAttribute('data-misura', '200');
	esempiCheStanno();
	expect(radice.hasAttribute('data-casa-scorre'), 'testo al 200%').toBe(false);
	radice.removeAttribute('data-misura');
	radice.removeAttribute('data-stretta');
	esempiCheStanno();
	expect(radice.hasAttribute('data-casa-scorre'), 'forma larga').toBe(false);
	radice.setAttribute('data-stretta', '');
	delete radice.dataset.scena;
	esempiCheStanno();
	expect(radice.hasAttribute('data-casa-scorre'), 'fuori dalla casa').toBe(false);
	// con la casa col progetto (la prima domanda) vale come la casa
	radice.setAttribute('data-prima-domanda', '');
	esempiCheStanno();
	expect(radice.hasAttribute('data-casa-scorre'), 'casa col progetto').toBe(true);
	void casa;
});

test('#441 m2: quando «La pagina» in testata è solo l’occhio (misura del testo zero) la testata lo dice, e la riga del progetto non ripete l’occhio', () => {
	scena.insertAdjacentHTML(
		'beforeend',
		'<div class="conversazione__progetto"><button class="comando" data-apri-anteprima style="font-size:0">La pagina</button></div>'
	);
	const radice = document.documentElement;
	esempiCheStanno();
	expect(radice.hasAttribute('data-testata-occhio')).toBe(true);
	scena.querySelector<HTMLElement>('[data-apri-anteprima]')!.style.fontSize = '14px';
	esempiCheStanno();
	expect(radice.hasAttribute('data-testata-occhio')).toBe(false);
	// senza il comando in testata (il computer col risultato in vista) non c'è nessun occhio da non ripetere
	scena.querySelector('.conversazione__progetto')!.remove();
	esempiCheStanno();
	expect(radice.hasAttribute('data-testata-occhio')).toBe(false);
});

test('#441 B1: i progetti che vanno sotto il campo (o tornano) scivolano e sfumano; gli esempi che ora ci stanno entrano dopo; con meno movimento solo la dissolvenza', () => {
	const radice = document.documentElement;
	const casa = formaStretta();
	casa.insertAdjacentHTML(
		'beforeend',
		'<section class="casa__progetti" style="display:block;height:60px">I tuoi progetti</section>'
	);
	const progetti = scena.querySelector<HTMLElement>('.casa__progetti')!;
	// prima: i progetti stanno in colonna; poi la finestra scorre
	const prima = progettiPrima();
	expect(prima.progetti).toBe(progetti);
	expect(prima.scorreva).toBe(false);
	radice.setAttribute('data-casa-scorre', '');
	progetti.style.marginTop = '50px';
	progettiDopo(prima);
	const animazioni = progetti.getAnimations();
	expect(animazioni.length, 'i progetti che vanno via sfumano e scivolano').toBe(1);
	const frame = (animazioni[0]!.effect as KeyframeEffect).getKeyframes();
	expect(frame[0]!.opacity).toBe('1');
	expect(frame.at(-1)!.opacity).toBe('0');
	// nessun cambio di stato: niente da animare
	for (const a of progetti.getAnimations()) a.cancel();
	progettiDopo(progettiPrima());
	expect(progetti.getAnimations().length).toBe(0);
	// e senza i progetti in vista (la casa col progetto non li ha) niente da fare
	progetti.style.display = 'none';
	const senza = progettiPrima();
	expect(senza.progetti).toBe(null);
	radice.removeAttribute('data-casa-scorre');
	progettiDopo(senza);
});

test('#441 B1: col movimento pieno i progetti scivolano (translate) e sfumano, con meno movimento solo la dissolvenza', () => {
	const radice = document.documentElement;
	const casa = formaStretta();
	casa.insertAdjacentHTML(
		'beforeend',
		'<section class="casa__progetti" style="display:block;height:60px">I tuoi progetti</section>'
	);
	const progetti = scena.querySelector<HTMLElement>('.casa__progetti')!;
	const giro = (movimento: 'ridotto' | null): KeyframeEffect => {
		for (const a of progetti.getAnimations()) a.cancel();
		radice.removeAttribute('data-casa-scorre');
		if (movimento) radice.setAttribute('data-movimento', movimento);
		else radice.removeAttribute('data-movimento');
		const prima = progettiPrima();
		radice.setAttribute('data-casa-scorre', '');
		progetti.style.marginTop = '40px';
		progettiDopo(prima);
		return progetti.getAnimations()[0]!.effect as KeyframeEffect;
	};
	const pieno = giro(null).getKeyframes();
	expect(
		pieno.some((k) => 'translate' in k && k.translate !== 'none'),
		'scivolano'
	).toBe(true);
	expect(pieno.length, 'sfumano subito, poi arrivano al loro posto').toBe(3);
	const ridotto = giro('ridotto').getKeyframes();
	expect(
		ridotto.some((k) => 'translate' in k && k.translate !== 'none'),
		'con meno movimento non si spostano'
	).toBe(false);
	expect(ridotto.map((k) => k.opacity)).toEqual(['1', '0']);
});
