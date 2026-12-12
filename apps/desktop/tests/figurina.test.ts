import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Figurina from '../src/lib/interfaccia/linea/Figurina.svelte';
import type { Disegno } from '../src/lib/file/comEra.svelte';

// Una figurina (#387) è un disegno: fuori dal lettore di schermo e dal giro del Tab, e il suo testo non è testo del pulsante
// che la contiene (sta in `data-t`, lo disegna `::before`), così il nome del pulsante resta l'ora e la richiesta.

const disegni: [string, Disegno][] = [
	['foto', { tipo: 'foto', url: 'data:image/png;base64,iVBORw0KGgo=' }],
	['immagine', { tipo: 'immagine', url: 'blob:x' }],
	['documento', { tipo: 'documento', markdown: '# Curriculum\n\nMaria Rossi, **cuoca**.' }],
	['codice', { tipo: 'codice', nome: 'app.js', testo: 'const a = 1;\n// ciao\n', riga: 1 }],
	['provino', { tipo: 'provino', immagini: [{ nome: 'mare.jpg', url: 'blob:y' }], altre: 3 }],
	['nome', { tipo: 'nome', nome: 'bilancio.xlsx', frase: 'si apre con il suo programma' }],
	['vuota', { tipo: 'vuota', frase: 'La cartella era ancora vuota.' }]
];

for (const [nome, disegno] of disegni) {
	test(`la figurina «${nome}» è un disegno fermo e il suo testo non è testo del pulsante`, async () => {
		const schermo = await render(Figurina, { disegno });
		const f = schermo.container.querySelector<HTMLElement>('.sito.figura')!;
		expect(f).not.toBeNull();
		expect(f.getAttribute('aria-hidden')).toBe('true');
		expect(f.inert).toBe(true);
		// nessun nodo di testo visibile: ciò che si legge sta in `data-t`
		const testo = [...f.querySelectorAll('*')]
			.flatMap((e) => [...e.childNodes])
			.filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim());
		expect(testo.map((n) => n.textContent)).toEqual([]);
		expect(f.querySelector('.vetro, img')).not.toBeNull();
	});
}

test('il documento passa al vetro anche dentro i titoli e il grassetto', async () => {
	const schermo = await render(Figurina, {
		disegno: { tipo: 'documento', markdown: '# Curriculum\n\nMaria Rossi, **cuoca**.' }
	});
	const dati = [...schermo.container.querySelectorAll<HTMLElement>('.vetro')].map(
		(e) => e.dataset.t
	);
	expect(dati.join('')).toContain('Curriculum');
	expect(dati.join('')).toContain('Maria Rossi,');
	expect(dati.join('')).toContain('cuoca');
	expect(schermo.container.querySelector('h1')).not.toBeNull();
	expect(schermo.container.querySelector('b, strong')).not.toBeNull();
});

test('il codice porta i numeri di riga e segna la riga citata', async () => {
	const schermo = await render(Figurina, {
		disegno: { tipo: 'codice', nome: 'app.js', testo: 'uno\ndue\ntre\n', riga: 2 }
	});
	const righe = schermo.container.querySelectorAll('.sorgente__riga');
	// tre righe vere: l'ultimo a capo del file non è una quarta riga
	expect(righe.length).toBe(3);
	expect(
		schermo.container.querySelector('.sorgente__riga--citata .sorgente__n')?.getAttribute('data-t')
	).toBe('2');
});

test('una figurina che non si riesce a fare dice «non so com’era», non resta bianca per sempre', async () => {
	const schermo = await render(Figurina, {
		carica: () => Promise.reject(new Error('no')),
		chiave: 'x'
	});
	await expect
		.poll(() => schermo.container.querySelector('.figura__vuota')?.getAttribute('data-t'))
		.toBe('Non so com’era.');
});
