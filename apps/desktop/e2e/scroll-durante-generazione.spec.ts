import { test, expect, type Page } from '@playwright/test';
import { campo, log } from './aiuti';

/**
 * #276 — «mentre il modello lavora non riesco a scorrere né la chat né le attività», anche con chat e Attività aperte
 * insieme. La causa era l'auto-scroll che a ogni pezzo di testo riscriveva `scrollTop` senza guardare dove fosse chi
 * legge. Qui si guarda l'app, non il ragionamento: con il palco aperto sull'Attività, «due pannelli aperti» e «sta
 * generando» coincidono.
 */

/**
 * La conversazione, rimpicciolita quanto basta per avere davvero da scorrere: chi sale in cima deve stare più lontano
 * dal fondo della soglia del «sono in fondo» (48 px in conversazione/Conversazione.svelte), qualunque sia l'altezza dei pezzi.
 */
async function scorrevole(page: Page) {
	const l = log(page);
	await l.evaluate((el) => {
		el.style.maxHeight = '60px';
		el.style.overflowY = 'auto';
	});
	await page.waitForFunction(
		() => {
			const el = document.querySelector('ol[aria-label="La conversazione"]') as HTMLElement | null;
			return !!el && el.scrollHeight > el.clientHeight + 60;
		},
		undefined,
		{ timeout: 10_000 }
	);
	return l;
}

async function sale(l: ReturnType<typeof log>) {
	await l.evaluate((el) => {
		el.scrollTop = 0;
		el.dispatchEvent(new Event('scroll'));
	});
}

test.beforeEach(async ({ page }) => {
	// la domanda che viaggia (720 ms) non c'entra: con il movimento ridotto il turno parte subito
	await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('#276 durante la generazione la chat resta scorrevole', async ({ page }) => {
	await page.goto('/');
	await campo(page).fill('Ciao, spiegami i landmark');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();

	const l = await scorrevole(page);
	await expect(l).toHaveAttribute('aria-busy', 'true');
	await sale(l);

	// la generazione deve continuare MENTRE chi legge sta su: altrimenti il test non prova niente
	const prima = await l.evaluate((el) => el.scrollHeight);
	await page.waitForTimeout(700);
	const dopo = await l.evaluate((el) => el.scrollHeight);
	expect(dopo, 'il turno era già finito: il test non prova il caso «durante»').toBeGreaterThan(
		prima
	);
	expect(
		await l.evaluate((el) => el.scrollTop),
		"l'auto-scroll ha ributtato giù chi rileggeva (#276)"
	).toBe(0);
});

// L'intermittente della suite intera (1 volta su 4 sotto carico, mai da sola), riprodotto apposta il 05/11/2026: l'app
// era scesa «in fondo» quando la chat era ancora corta (fondo = 0, nessun evento), e annotava 0 come la sua posizione;
// salire in cima (0) sembrava allora l'eco del suo stesso scorrimento, la chat restava agganciata al fondo e al pezzo
// dopo tornava giù. La pausa tiene fermi i pezzi della risposta, così i tempi non contano più.
test('#276 salire in cima appena la chat è diventata lunga: non si torna giù', async ({ page }) => {
	await page.goto('/');
	await campo(page).fill('Ciao, spiegami i landmark');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await expect(log(page)).toHaveAttribute('aria-busy', 'true');
	await page.getByRole('button', { name: 'Pausa' }).click();
	const l = await scorrevole(page);
	await sale(l);
	// «Riprendi» sta nel passo in corso, in fondo alla conversazione: il clic di Playwright lo porterebbe in vista
	// scorrendo la chat, e la prova non distinguerebbe più. Lo si preme senza scorrere (come con la scorciatoia).
	await page.getByRole('button', { name: 'Riprendi' }).dispatchEvent('click');
	await page.waitForTimeout(700);
	expect(await l.evaluate((el) => el.scrollTop), 'la chat è tornata giù da sola (#276)').toBe(0);
});

test('#276 con chat e Attività aperte insieme la chat resta scorrevole', async ({ page }) => {
	await page.goto('/');
	await campo(page).fill('Ciao, spiegami i landmark');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();

	// la persona guarda «La storia» nel risultato accanto (non ci va da sola, 05/11/2026); poi un secondo turno, così
	// si genera MENTRE i due sono aperti
	const palco = page.getByRole('region', { name: 'Il risultato' });
	const scheda = palco.getByRole('tab', { name: 'La storia' });
	await scheda.click();
	await expect(scheda).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 10_000 });

	await campo(page).fill('e adesso continua');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await expect(palco, 'il risultato si è chiuso: sintomo non riprodotto').toBeVisible();
	await expect(scheda).toHaveAttribute('aria-selected', 'true');
	await expect(log(page), 'il turno è già finito').toHaveAttribute('aria-busy', 'true');

	const l = await scorrevole(page);
	await sale(l);
	const prima = await l.evaluate((el) => el.scrollHeight);
	await page.waitForTimeout(700);
	const dopo = await l.evaluate((el) => el.scrollHeight);
	expect(dopo, 'il turno era già finito: il test non prova il caso «durante»').toBeGreaterThan(
		prima
	);
	expect(
		await l.evaluate((el) => el.scrollTop),
		'con chat e Attività aperte insieme la chat non si lascia scorrere (#276)'
	).toBe(0);
});

// porting, passo 5: a 800×600, a turno finito, la fine del turno («Fatto», «Che cosa ha fatto») restava sotto il campo.
// Il risultato che si apre accanto stringe la colonna e il turno cresce senza che cambi niente del turno; e l'ancoraggio
// dello scorrimento del browser spostava la chat in giù da sé, e l'app lo prendeva per chi legge che sale.
test('a 800×600 il turno finito si legge fino in fondo, sopra il campo', async ({ page }) => {
	await page.setViewportSize({ width: 800, height: 600 });
	await page.goto('/');
	await campo(page).fill('Fammi una pagina per il mio ristorante: orari, menù e come prenotare');
	await campo(page).press('Enter');
	const nome = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await nome.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	await expect
		.poll(() =>
			log(page).evaluate((el) => {
				const fondo = el.getBoundingClientRect().bottom;
				const esito = [...el.querySelectorAll('li.turno .turno__esito')].pop();
				return esito ? fondo - esito.getBoundingClientRect().bottom : -1;
			})
		)
		.toBeGreaterThanOrEqual(0);
});
