import { test, expect, vi } from 'vitest';

/**
 * #425 (17/12/2026): Claude accende `python3 -m http.server 8765` e scrive `http://localhost:8765/`; il clic sul link andava al
 * browser del sistema (che nel contenitore non apre niente) invece che all'anteprima. Deciso il 14-15/12: il sito del progetto si
 * guarda nell'anteprima, i siti esterni nel browser del sistema.
 */
const esterni: string[] = [];
vi.mock('../src/lib/chat/markdown', () => ({
	apriNelBrowser: async (u: string) => void esterni.push(u)
}));
const { linkFuori, sitoDelComputer } = await import('../src/lib/file/link');

test('un sito di questo computer, con la sua porta, è un sito del computer', () => {
	for (const u of [
		'http://localhost:8765/',
		'http://localhost:5173',
		'https://localhost:4321/blog',
		'http://127.0.0.1:8000/index.html',
		'http://[::1]:3000/',
		'http://0.0.0.0:8080/'
	])
		expect(sitoDelComputer(u), u).toBe(true);
	for (const u of [
		'http://localhost/',
		'https://reasonance.build/',
		'http://localhost.example.com:8000/',
		'http://192.168.1.4:8000/',
		'mailto:marta@casa.it',
		'file:///etc/hosts',
		'non un indirizzo'
	])
		expect(sitoDelComputer(u), u).toBe(false);
});

function conUnLink(href: string, nelSito?: (u: string) => void) {
	const nodo = document.createElement('div');
	nodo.innerHTML = `<p>Lo vedi qui: <a href="${href}">${href}</a></p>`;
	document.body.append(nodo);
	linkFuori(nodo, { base: '/progetti/pasticceria', nelSito });
	nodo.querySelector('a')!.click();
	nodo.remove();
}

test('il clic sul link di un sito del computer apre l’anteprima, non il browser', () => {
	esterni.length = 0;
	const nellAnteprima: string[] = [];
	conUnLink('http://localhost:8765/', (u) => nellAnteprima.push(u));
	expect(nellAnteprima).toEqual(['http://localhost:8765/']);
	expect(esterni).toEqual([]);
});

test('un sito esterno va al browser del sistema anche dove l’anteprima c’è', () => {
	esterni.length = 0;
	const nellAnteprima: string[] = [];
	conUnLink('https://reasonance.build/', (u) => nellAnteprima.push(u));
	expect(nellAnteprima).toEqual([]);
	expect(esterni).toEqual(['https://reasonance.build/']);
});

test('senza anteprima (nel browser, un README) anche il sito del computer va al browser del sistema', () => {
	esterni.length = 0;
	conUnLink('http://localhost:8765/');
	expect(esterni).toEqual(['http://localhost:8765/']);
});
