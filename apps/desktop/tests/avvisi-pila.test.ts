// Più avvisi insieme (design system, `percorso-v1.2`, #avvisi): si impilano dal bordo, il più nuovo sul bordo e gli altri
// a un passo; al massimo tre; lo stesso titolo non si ripete ma aggiorna l'avviso già in vista.
import { afterEach, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Avvisi from '../src/lib/interfaccia/avvisi/Avvisi.svelte';
import { avvisa, avvisi } from '../src/lib/avvisi.svelte';

afterEach(() => {
	avvisi.splice(0);
});

const spostamento = (el: Element) =>
	parseFloat(getComputedStyle(el).translate.split(' ')[1] ?? '0') || 0;

test('si impilano dal bordo: il più nuovo in cima, gli altri sotto di un passo; al quarto il più vecchio esce', async () => {
	const screen = await render(Avvisi);
	avvisa('Apro relazione.docx', 'Con il programma del computer.');
	avvisa('Copiato', 'Il percorso è negli appunti.');
	avvisa('Il sito è spento');
	await expect.poll(() => document.querySelectorAll('.avviso').length).toBe(3);
	const titoli = () => [...document.querySelectorAll('.avviso__titolo')].map((p) => p.textContent);
	expect(titoli()).toEqual(['Il sito è spento', 'Copiato', 'Apro relazione.docx']);
	// il più nuovo resta sul bordo; ognuno degli altri scende di quanto sono alti quelli prima, più il passo
	await expect.poll(() => spostamento(document.querySelectorAll('.avviso')[1]!)).toBeGreaterThan(0);
	const [a, b, c] = [...document.querySelectorAll<HTMLElement>('.avviso')];
	expect(spostamento(a!)).toBe(0);
	await expect.poll(() => spostamento(c!)).toBeGreaterThan(spostamento(b!) + b!.offsetHeight);

	avvisa('Allegato aggiunto');
	await expect.poll(titoli).toEqual(['Allegato aggiunto', 'Il sito è spento', 'Copiato']);
	await expect.element(screen.getByText('Apro relazione.docx')).not.toBeInTheDocument();
});

test('lo stesso titolo non si ripete: l’avviso già in vista dice la cosa nuova', async () => {
	const screen = await render(Avvisi);
	avvisa('Apro relazione.docx', 'Con il programma del computer.');
	avvisa('Apro relazione.docx', 'Ci mette qualche secondo.');
	await expect.element(screen.getByText('Ci mette qualche secondo.')).toBeVisible();
	expect(document.querySelectorAll('.avviso')).toHaveLength(1);
});
