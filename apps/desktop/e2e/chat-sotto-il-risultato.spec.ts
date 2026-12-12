import { test, expect, type Page } from '@playwright/test';
import { campo, invia } from './aiuti';

// Nella forma stretta il risultato a tutto schermo copre la chat (#386): quello che sta sotto non si vede, e perciò non si
// deve poter raggiungere col Tab né sentire dal lettore di schermo. Nel percorso lo fa `inert` su tutto ciò che sta
// accanto al risultato (`.app__corpo > :not(#anteprima)`); qui la prova è da tastiera, piano e svelta, e dalla finestra
// che cambia forma col fuoco nel risultato.

const palco = (page: Page) => page.locator('#palco');
const COPERTI = '.conversazione__testa, .conversazione__turni, .conversazione__campo, .linea';

/** Dove sta il fuoco: dentro il risultato, dentro la chat, o altrove (il corpo, la barra). */
const doveFuoco = (page: Page) =>
	page.evaluate(() => {
		const f = document.activeElement;
		if (!f || f === document.body) return 'corpo';
		if (f.closest('#palco')) return 'risultato';
		if (f.closest('.conversazione__testa, .conversazione__turni, .conversazione__campo, .linea'))
			return 'chat';
		return 'altrove';
	});

/**
 * Il campo della domanda come lo vede un lettore di schermo: nell'albero di accessibilità del browser (non nel DOM), dove
 * un elemento inerte è «ignorato».
 */
async function ilCampoSiSente(page: Page): Promise<boolean> {
	const cdp = await page.context().newCDPSession(page);
	try {
		const { nodes } = (await cdp.send('Accessibility.getFullAXTree')) as {
			nodes: { ignored?: boolean; role?: { value?: string }; name?: { value?: string } }[];
		};
		return nodes.some(
			(n) => !n.ignored && n.role?.value === 'textbox' && n.name?.value === 'La tua domanda'
		);
	} finally {
		await cdp.detach();
	}
}

async function conUnaChatAlTelefono(page: Page): Promise<void> {
	await page.setViewportSize({ width: 390, height: 800 });
	await page.goto('/');
	await invia(page, 'Leggi il progetto');
	await expect(campo(page)).toBeVisible();
}

async function apriIlRisultato(page: Page): Promise<void> {
	await page.locator('.conversazione__testa').getByRole('button', { name: 'La pagina' }).click();
	await expect(palco(page)).toBeVisible();
	await expect(palco(page).getByRole('button', { name: 'Torna alla chat' })).toBeFocused();
}

test('il risultato a tutto schermo: la chat sotto è inerte, e il Tab non la raggiunge (piano e svelto)', async ({
	page
}) => {
	await conUnaChatAlTelefono(page);
	await apriIlRisultato(page);
	// la chat non si vede e non si sente: inerte, e fuori dall'albero di accessibilità
	for (const c of await page.locator(COPERTI).all()) await expect(c).toHaveAttribute('inert', '');
	expect(
		await ilCampoSiSente(page),
		'il lettore di schermo non trova il campo sotto il risultato'
	).toBe(false);

	// a passo di persona: ogni Tab (avanti e indietro) resta nel risultato
	for (const verso of ['Tab', 'Shift+Tab']) {
		for (let i = 0; i < 14; i++) {
			await page.keyboard.press(verso);
			await page.waitForTimeout(30);
			expect(await doveFuoco(page), `${verso} n. ${i + 1}, piano`).not.toBe('chat');
		}
	}
	// e svelto: una raffica di Tab senza fermarsi
	const viste = new Set<string>();
	for (let i = 0; i < 25; i++) {
		await page.keyboard.press('Tab');
		viste.add(await doveFuoco(page));
	}
	expect([...viste], 'una raffica di Tab non entra mai nella chat').not.toContain('chat');
});

test('col risultato a tutto schermo «Vai alla domanda» non c’è (porterebbe a un campo coperto); tornati alla chat c’è di nuovo', async ({
	page
}) => {
	await conUnaChatAlTelefono(page);
	await expect(page.getByRole('link', { name: 'Vai alla domanda' })).toHaveCount(1);
	await apriIlRisultato(page);
	await expect(page.getByRole('link', { name: 'Vai alla domanda' })).toHaveCount(0);
	// un giro intero di Tab non passa da un collegamento che non porta da nessuna parte
	for (let i = 0; i < 30; i++) {
		await page.keyboard.press('Tab');
		const nome = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
		expect(nome, `Tab n. ${i + 1}`).not.toBe('Vai alla domanda');
	}
	await palco(page).getByRole('button', { name: 'Torna alla chat' }).click();
	await expect(palco(page)).toBeHidden();
	await expect(page.getByRole('link', { name: 'Vai alla domanda' })).toHaveCount(1);
});

test('«Torna alla chat» la riporta in vita: niente più inerte, il fuoco è nel campo, il Tab gira fra le cose della chat', async ({
	page
}) => {
	await conUnaChatAlTelefono(page);
	await apriIlRisultato(page);
	await palco(page).getByRole('button', { name: 'Torna alla chat' }).click();
	await expect(palco(page)).toBeHidden();
	for (const c of await page.locator(COPERTI).all()) await expect(c).not.toHaveAttribute('inert');
	await expect(campo(page)).toBeFocused();
	expect(await ilCampoSiSente(page)).toBe(true);
	// la chat si raggiunge: il Tab indietro dal campo arriva a qualcosa della chat
	await page.keyboard.press('Shift+Tab');
	expect(await doveFuoco(page)).toBe('chat');
});

test('al cambio di forma la chat è inerte se e solo se il risultato la copre (mai una chat invisibile e raggiungibile, né un risultato che copre una chat viva)', async ({
	page
}) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/');
	await invia(page, 'Leggi il progetto');
	// largo: il risultato sta accanto, la chat è viva
	for (const c of await page.locator(COPERTI).all()) await expect(c).not.toHaveAttribute('inert');
	await palco(page).getByRole('tab', { name: 'La storia' }).focus();
	await page.setViewportSize({ width: 390, height: 800 });
	await expect(page.locator('html')).toHaveAttribute('data-stretta');
	// due fotogrammi: la pagina ha fatto i suoi conti sulla nuova forma
	await page.evaluate(
		() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))
	);
	// col fuoco nel risultato il risultato resta e copre la chat (percorso, P12); se il browser ha già tolto il fuoco prima che
	// la pagina se ne accorga resta la chat. In tutti e due i casi lo stato è coerente, e il Tab non esce da ciò che si vede.
	const coperta = await palco(page).isVisible();
	for (const c of await page.locator(COPERTI).all())
		if (coperta) await expect(c).toHaveAttribute('inert', '');
		else await expect(c).not.toHaveAttribute('inert');
	expect(await ilCampoSiSente(page)).toBe(!coperta);
	for (let i = 0; i < 12; i++) {
		await page.keyboard.press('Tab');
		expect(await doveFuoco(page), `Tab n. ${i + 1} dopo il cambio di forma`).not.toBe(
			coperta ? 'chat' : 'risultato'
		);
	}
	await page.setViewportSize({ width: 1280, height: 800 });
	for (const c of await page.locator(COPERTI).all()) await expect(c).not.toHaveAttribute('inert');
	await expect(campo(page)).toBeVisible();
	expect(await ilCampoSiSente(page)).toBe(true);
});

test('accanto, nella forma larga, la chat non è mai inerte anche col risultato «aperto»', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 800 });
	await page.goto('/');
	await invia(page, 'Leggi il progetto');
	await apriIlRisultato(page);
	await page.setViewportSize({ width: 1280, height: 800 });
	await expect(campo(page)).toBeVisible();
	for (const c of await page.locator(COPERTI).all()) await expect(c).not.toHaveAttribute('inert');
	await campo(page).focus();
	await expect(campo(page)).toBeFocused();
});
