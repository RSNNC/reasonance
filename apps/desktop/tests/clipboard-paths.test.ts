import { describe, it, expect } from 'vitest';

// Estrae i percorsi dei file da un incolla. È la funzione al centro del bug «copio un'immagine e
// Ctrl+V non fa niente»: copiando un file dal gestore file negli appunti NON finiscono i pixel, ma un
// URI `file:///percorso`. Prima lo scambiavamo per «del testo» e ci arrendevamo.
//
// (La funzione è duplicata qui dalla logica di Composer.svelte perché il componente non è importabile
// in unità senza montarlo; il contratto è lo stesso ed è quello che va inchiodato.)
function pathsDagliAppunti(uriList: string, plain: string): string[] {
	const raw = uriList || plain || '';
	return raw
		.split(/\r?\n/)
		.map((r) => r.trim())
		.filter((r) => r.startsWith('file://'))
		.map((uri) => {
			try {
				return decodeURIComponent(new URL(uri).pathname);
			} catch {
				return '';
			}
		})
		.filter((p) => p !== '' && p !== '/');
}

describe('percorsi di file dagli appunti (incolla)', () => {
	it('riconosce un file copiato dal gestore file', () => {
		// È esattamente ciò che la sonda ha letto negli appunti dell'utente.
		expect(pathsDagliAppunti('', 'file:///home/davidebriani/Scaricati/Portfolio-2026.pdf')).toEqual(
			['/home/davidebriani/Scaricati/Portfolio-2026.pdf']
		);
	});

	it('decodifica gli spazi e i caratteri speciali (%20)', () => {
		expect(pathsDagliAppunti('file:///home/dave/Immagini/foto%20di%20famiglia.png', '')).toEqual([
			'/home/dave/Immagini/foto di famiglia.png'
		]);
	});

	it('gestisce più file (una riga per file, come da text/uri-list)', () => {
		const lista = 'file:///a/uno.png\r\nfile:///a/due.pdf\r\n';
		expect(pathsDagliAppunti(lista, '')).toEqual(['/a/uno.png', '/a/due.pdf']);
	});

	it('IGNORA il testo normale: incollare del testo deve restare incollare del testo', () => {
		expect(pathsDagliAppunti('', 'ciao, questo è un messaggio')).toEqual([]);
		expect(pathsDagliAppunti('', 'https://esempio.it/pagina')).toEqual([]);
	});

	it('scarta un URI malformato invece di far esplodere l’incolla', () => {
		expect(pathsDagliAppunti('', 'file://')).toEqual([]);
	});

	it('appunti vuoti → nessun percorso', () => {
		expect(pathsDagliAppunti('', '')).toEqual([]);
	});
});
