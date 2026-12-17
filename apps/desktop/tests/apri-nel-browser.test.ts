import { test, expect, vi, beforeEach } from 'vitest';

/**
 * #430 (17/12/2026): in vibedrive «Apri nel browser» e i link della chat non aprivano niente e nessuno lo diceva: lo `xdg-open` del
 * contenitore stampa il link su un terminale ed esce con 0. Un'apertura che «riesce» senza aprire non si riconosce: l'app dice che cosa
 * ha chiesto, con l'indirizzo da copiare, e se il programma del computer fallisce lo dice. Il login delle CLI resta com'era (Collega dice
 * da sé quando il browser non si apre).
 */
const aperti: string[] = [];
let fallisce = false;
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: async (u: string) => {
		if (fallisce) throw new Error('nessun browser');
		aperti.push(u);
	}
}));
vi.mock('../src/lib/transport/cli', async (orig) => ({
	...(await orig<object>()),
	inTauri: () => true
}));
const { apriNelBrowser, openExternal } = await import('../src/lib/chat/markdown');
const { avvisi } = await import('../src/lib/avvisi.svelte');

beforeEach(() => {
	aperti.length = 0;
	avvisi.length = 0;
	fallisce = false;
});

test('apre nel browser e dice che lo ha chiesto, con l’indirizzo e «Copia l’indirizzo»', async () => {
	await apriNelBrowser('https://reasonance.build/');
	expect(aperti).toEqual(['https://reasonance.build/']);
	expect(avvisi).toHaveLength(1);
	expect(avvisi[0]!.titolo).toBe('Ho chiesto al browser di aprirlo');
	expect(avvisi[0]!.dettaglio).toBe('https://reasonance.build/');
	expect(avvisi[0]!.errore).toBeFalsy();
	expect(avvisi[0]!.azione?.nome).toBe('Copia l’indirizzo');
});

test('«Copia l’indirizzo» copia l’indirizzo e lo dice', async () => {
	const copiati: string[] = [];
	Object.defineProperty(navigator, 'clipboard', {
		configurable: true,
		value: { writeText: async (t: string) => void copiati.push(t) }
	});
	await apriNelBrowser('http://localhost:8765/');
	avvisi[0]!.azione!.fa();
	await vi.waitFor(() => expect(avvisi.some((a) => a.titolo === 'Indirizzo copiato')).toBe(true));
	expect(copiati).toEqual(['http://localhost:8765/']);
});

test('se il browser non si apre lo dice come errore, con l’indirizzo da copiare', async () => {
	fallisce = true;
	await apriNelBrowser('https://reasonance.build/');
	expect(avvisi).toHaveLength(1);
	expect(avvisi[0]!.titolo).toBe('Il browser non si apre');
	expect(avvisi[0]!.errore).toBe(true);
	expect(avvisi[0]!.azione?.nome).toBe('Copia l’indirizzo');
});

test('ciò che non è una pagina web non si apre e non si annuncia', async () => {
	await apriNelBrowser('file:///etc/passwd');
	await apriNelBrowser('javascript:alert(1)');
	expect(aperti).toEqual([]);
	expect(avvisi).toHaveLength(0);
});

test('il login delle CLI (openExternal) non annuncia niente e riceve l’errore', async () => {
	await openExternal('https://accesso.example/');
	expect(avvisi).toHaveLength(0);
	fallisce = true;
	await expect(openExternal('https://accesso.example/')).rejects.toThrow('nessun browser');
	expect(avvisi).toHaveLength(0);
});
