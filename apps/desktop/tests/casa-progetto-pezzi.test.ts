import { test, expect, beforeEach, afterEach } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { expectNoA11yViolations } from '@reasonance/a11y';
import Casa from '../src/lib/interfaccia/casa/Casa.svelte';
import { composerDraft } from '../src/lib/chat/composerDraft.svelte';
import { miniature } from '../src/lib/lavoro/miniature.svelte';
import type { StatoProgetto } from '../src/lib/lavoro/progetto';
import { animazioniFinite } from './aiuti/chat';
import { esempiArrivano, esempiVia } from '../src/lib/aspetto/passaggi';

// La casa col progetto (#426), il pezzo: gli esempi sul progetto o quelli di sempre (o nessuno finché non si sa), e il progetto in figurina (la riga, al
// telefono) con il suo stato detto una volta sola. La logica che sceglie sta in `casa-col-progetto.test.ts`; qui si guarda che cosa si vede e che cosa
// legge un lettore di schermo.

/** La radice dice la scena come la dice la conversazione: i fogli della casa (`casa.css`) mostrano la casa solo così. */
function laScena(quale: 'casa' | 'col-progetto'): void {
	const r = document.documentElement;
	r.dataset.scena = quale === 'casa' ? 'casa' : 'lavoro';
	if (quale === 'col-progetto') {
		r.dataset.primaDomanda = '';
		r.dataset.stretta = ''; // il telefono: dove la figurina si vede
	}
}

beforeEach(async () => {
	await page.viewport(390, 844);
	composerDraft.set('');
	laScena('col-progetto');
});
afterEach(() => {
	const r = document.documentElement;
	delete r.dataset.scena;
	delete r.dataset.primaDomanda;
	delete r.dataset.stretta;
});

const PROGETTO = (stato: StatoProgetto) => ({
	nome: 'Ciclofficina Rossi',
	cartella: '/home/persona/progetti/ciclofficina',
	stato
});

const STATI: [StatoProgetto, string][] = [
	['sito', 'La pagina, com’è adesso'],
	['avviabile', 'Il sito è spento. Puoi avviarlo.'],
	['pagina', 'Sito spento. La pagina è pronta'],
	['vuota', 'Ancora nessuna pagina']
];

for (const [stato, parole] of STATI)
	test(`la figurina del progetto (${stato}) dice il nome e lo stato, una volta sola, e il suo nome per il lettore li ha insieme`, async () => {
		const screen = await render(Casa, {
			ai: 'Claude',
			esempi: 'progetto',
			progetto: PROGETTO(stato)
		});
		const figurina = screen.getByRole('button', {
			name: `Apri «La pagina» per Ciclofficina Rossi. ${parole}`
		});
		await expect.element(figurina).toBeInTheDocument();
		// il nome e lo stato sono scritti sotto (o accanto), non nella figura: nella figura c'è il segno o la foto
		const scritto = figurina.element().textContent ?? '';
		expect(scritto).toContain('Ciclofficina Rossi');
		expect(scritto).toContain(parole);
		// lo stato è detto una volta sola: il segno nella figura non porta parole
		expect(scritto.split(parole).length - 1).toBe(1);
		expect(figurina.element().querySelector('[aria-hidden="true"]')).not.toBeNull();
	});

test('la figurina apre «La pagina»: un tocco chiama chi apre il foglio, con l’evento (da lì il fuoco torna alla figurina)', async () => {
	const aperture: Event[] = [];
	const screen = await render(Casa, {
		ai: 'Claude',
		progetto: PROGETTO('sito'),
		onApriPagina: (e: Event) => aperture.push(e)
	});
	await screen.getByRole('button', { name: /^Apri «La pagina» per Ciclofficina Rossi/ }).click();
	expect(aperture).toHaveLength(1);
	expect((aperture[0]!.target as Element).closest('[data-tessera-progetto]')).not.toBeNull();
});

test('finché la ricerca non finisce la figurina e gli esempi aspettano: non si leggono, non si raggiungono col Tab, non scelgono', async () => {
	const screen = await render(Casa, {
		ai: 'Claude',
		esempi: 'attesa',
		progetto: PROGETTO('cerca')
	});
	const figurina = document.querySelector('[data-tessera-progetto]') as HTMLElement;
	expect(figurina.inert).toBe(true);
	expect(getComputedStyle(figurina).visibility).toBe('hidden');
	const elenco = document.querySelector('[data-esempi]') as HTMLElement;
	expect(elenco.dataset.esempi).toBe('attesa');
	expect(elenco.inert).toBe(true);
	expect(getComputedStyle(elenco).visibility).toBe('hidden');
	// il saluto e la frase ci sono: la casa non è vuota mentre aspetta
	await expect
		.element(screen.getByText('Che cosa facciamo?', { exact: false }))
		.toBeInTheDocument();
});

test('gli esempi sul progetto hanno la forma di quelli di sempre: il nome è il pulsante, il testo va nel campo senza mandarlo', async () => {
	const screen = await render(Casa, { ai: 'Claude', esempi: 'progetto' });
	const lista = screen.getByRole('list', { name: 'Per cominciare' });
	await expect.element(lista).toBeInTheDocument();
	const nomi = [...lista.element().querySelectorAll('button')].map((b) => b.textContent);
	expect(nomi).toEqual([
		'Spiegami il progetto',
		'Cambia i colori della pagina',
		'Aggiungi una pagina dei contatti'
	]);
	await screen.getByRole('button', { name: 'Spiegami il progetto' }).click();
	expect(composerDraft.text).toBe(
		'Spiegami che cosa fa questo progetto, com’è organizzato e come aprire il sito nel browser.'
	);
});

test('senza progetto e con gli esempi di sempre la casa è quella di sempre, e non ha la figurina', async () => {
	laScena('casa');
	const screen = await render(Casa, { ai: 'Claude' });
	const nomi = [
		...screen.getByRole('list', { name: 'Per cominciare' }).element().querySelectorAll('button')
	].map((b) => b.textContent);
	expect(nomi).toEqual([
		'Una pagina per il negozio',
		'Riordina le foto di una cartella',
		'Fai i conti dal file della banca'
	]);
	expect(document.querySelector('[data-tessera-progetto]')).toBeNull();
});

test('la casa col progetto è a norma: la figurina e gli esempi non rompono l’accessibilità', async () => {
	await render(Casa, { ai: 'Claude', esempi: 'progetto', progetto: PROGETTO('avviabile') });
	await animazioniFinite();
	await expectNoA11yViolations(document.body);
});

test('col sito acceso e senza la foto della pagina la figurina è la riga (data-senza-foto); con la foto è la figurina; negli altri stati non cambia (M2)', async () => {
	const cartella = '/home/persona/progetti/senza-foto-nel-test';
	const mia = { ...PROGETTO('sito'), cartella };
	await render(Casa, { ai: 'Claude', esempi: 'progetto', progetto: mia });
	const fig = () => document.querySelector('[data-tessera-progetto]') as HTMLElement;
	expect(fig().hasAttribute('data-senza-foto')).toBe(true);
	expect(getComputedStyle(fig().querySelector('.tessera__figura')!).display).toBe('none');
	// negli altri stati la figurina ha il suo segno: non è mai «senza foto»
	for (const stato of ['avviabile', 'pagina', 'vuota'] as const) {
		document.body.innerHTML = '';
		await render(Casa, { ai: 'Claude', progetto: { ...mia, stato } });
		expect(fig().hasAttribute('data-senza-foto'), stato).toBe(false);
	}
	// con la foto (la prende l'app quando il sito si vede in grande) è la figurina
	miniature.salva(
		cartella,
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
	);
	document.body.innerHTML = '';
	await render(Casa, { ai: 'Claude', esempi: 'progetto', progetto: mia });
	expect(fig().hasAttribute('data-senza-foto')).toBe(false);
	expect(getComputedStyle(fig().querySelector('.tessera__figura')!).display).not.toBe('none');
});

test('i riquadri degli esempi portano le parole in uno span (percorso v1.8.31): il nome del pulsante è lo stesso, e le parole sono un pezzo solo da sfumare', async () => {
	const screen = await render(Casa, { ai: 'Claude', esempi: 'progetto' });
	const bottone = screen.getByRole('button', { name: 'Spiegami il progetto' });
	await expect.element(bottone).toBeInTheDocument();
	expect(bottone.element().querySelector('.esempio__nome')?.textContent).toBe(
		'Spiegami il progetto'
	);
});

test('nei passaggi cambiano insieme le parole degli esempi e, dove la frase della linea cambia con la cartella, anche quella (N1 del secondo giudizio dell’app)', () => {
	const pezzo = (varia: boolean) => {
		document.body.innerHTML = `<div class="casa__esempi"><ul>${[1, 2, 3]
			.map((n) => `<li><button><span class="esempio__nome">esempio ${n}</span></button></li>`)
			.join('')}</ul></div><p class="linea__vuota"><span class="linea__vuota-testo" ${
			varia ? 'data-varia' : ''
		}>La linea comincia.</span></p>`;
	};
	// dove le miniature si possono prendere la frase cambia con la cartella: sfuma via con gli esempi, e arriva dopo di loro, ultima
	pezzo(true);
	const vie = esempiVia(300);
	expect(vie).toHaveLength(4);
	expect(vie.map((a) => (a.effect as KeyframeEffect).target?.className)).toEqual([
		'esempio__nome',
		'esempio__nome',
		'esempio__nome',
		'linea__vuota-testo'
	]);
	esempiArrivano(vie, 0);
	const frase = document.querySelector('.linea__vuota-testo')!;
	// le nuove arrivano: una animazione per parola, la frase per ultima (il ritardo dipende dai token, che il banco non carica)
	expect(frase.getAnimations()).toHaveLength(1);
	expect(document.querySelectorAll('.esempio__nome')).toHaveLength(3);
	for (const n of document.querySelectorAll('.esempio__nome'))
		expect(n.getAnimations()).toHaveLength(1);
	// altrove (la frase è sempre la stessa) non si tocca: nessun lampo di un testo che non cambia
	pezzo(false);
	expect(esempiVia(300)).toHaveLength(3);
});
