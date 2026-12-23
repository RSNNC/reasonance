import { test, expect, type Page } from '@playwright/test';
import { benvenutoVisto, campo, log } from './aiuti';
import { chiamate, computer, MODELLI_CON_LIVELLI, type Computer } from './personas/computer';

// #417 — il livello di ragionamento nel menu «Chi lavora con te» (design system `percorso-v1.8.24`): le CLI dicono per ogni modello
// quanto può ragionare (Claude `low … max`, Codex per modello con il suo livello di serie), il menu lo offre sotto i modelli, la scelta
// vale dal messaggio dopo e arriva al trasporto (`agent_start` con `effort`, o `agent_set_effort` sul processo vivo), la chat lo ricorda.
// Il computer finto recita le CLI come le dicono quelle vere (`MODELLI_CON_LIVELLI`, le forme di `claude.rs`: `livelli_di_…`).

const CLI: Computer['cli'] = {
	claude: { installata: true, collegata: true },
	codex: { installata: true, collegata: true }
};

async function conLivelli(page: Page, c: Partial<Computer> = {}): Promise<void> {
	await page.addInitScript(benvenutoVisto);
	await computer(page, { cli: CLI, ritmo: 40, modelliCli: MODELLI_CON_LIVELLI, ...c });
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	// i modelli arrivano dalle CLI dopo il controllo dell'accesso: il menu li ha quando la sonda ha risposto
	await expect.poll(async () => (await chiamate(page, 'cli_models')).length).toBeGreaterThan(1);
	await page.waitForTimeout(150);
}

const aiNellaFrase = (page: Page) => page.locator('.conversazione__dove .testata__scelta').nth(1);
const menu = (page: Page) => page.getByRole('dialog', { name: 'Chi lavora con te' });
const gruppo = (page: Page, nome = 'Claude') =>
	menu(page).getByRole('radiogroup', { name: `Quanto ragiona ${nome}` });
const nomi = (page: Page, nome = 'Claude') =>
	gruppo(page, nome)
		.getByRole('radio')
		.evaluateAll((e) => e.map((x) => x.textContent?.trim()));
/** Una scelta chiude il menu: prima di riaprirlo si aspetta che sia uscito (riaperto mentre sfuma, il ramo che esce torna e il gruppo si ridisegna sotto gli occhi). */
const chiuso = (page: Page) => expect(menu(page)).toBeHidden();
/** Il testo che si vede nella frase (senza ciò che è solo per il lettore di schermo), con gli spazi che non vanno a capo ridotti a spazi. */
const visto = (l: ReturnType<Page['locator']>) =>
	l.evaluate((e) => {
		const c = e.cloneNode(true) as HTMLElement;
		c.querySelectorAll('.solo-lettore').forEach((x) => x.remove());
		return (c.textContent ?? '')
			.replace(/\u2060/g, '')
			.replace(/\s+/g, ' ')
			.trim();
	});

async function apri(page: Page): Promise<void> {
	await chiuso(page);
	await aiNellaFrase(page).click();
	await expect(menu(page)).toBeVisible();
}

/** Il primo messaggio chiede il nome della cartella: si accetta quello proposto. */
async function manda(page: Page, testo: string): Promise<void> {
	await campo(page).fill(testo);
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false))
		await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
}

test('con Claude il gruppo c’è sotto i modelli, con Automatico scelto e i cinque livelli', async ({
	page
}) => {
	await conLivelli(page);
	await apri(page);
	await expect(gruppo(page)).toBeVisible();
	expect(await nomi(page)).toEqual([
		'Decide l’AI',
		'Basso',
		'Medio',
		'Alto',
		'Molto alto',
		'Massimo'
	]);
	await expect(
		gruppo(page).getByRole('radio', { name: 'Decide l’AI', exact: true })
	).toHaveAttribute('aria-checked', 'true');
	await expect(gruppo(page)).toHaveAccessibleDescription(
		'Più ragiona, più tempo ci mette e più consuma.'
	);
	// sotto i modelli, dentro la riga di Claude
	const sotto = await page.evaluate(() => {
		const m = document.querySelector('.menu__modelli')!.getBoundingClientRect();
		const g = document.querySelector('.menu__livelli')!.getBoundingClientRect();
		return g.top >= m.bottom - 1;
	});
	expect(sotto, 'il gruppo non sta sotto i modelli').toBe(true);
	// Automatico: la frase non dice niente del livello
	await page.keyboard.press('Escape');
	expect(await visto(aiNellaFrase(page))).toBe('Claude');
});

test('scegliere un livello: il menu si chiude, la frase lo dice, il messaggio parte col suo livello e i cambi vanno al processo vivo', async ({
	page
}) => {
	await conLivelli(page);
	await apri(page);
	await gruppo(page).getByRole('radio', { name: 'Alto', exact: true }).click();
	await expect(menu(page)).toBeHidden();
	// la frase dice «Claude · Ragionamento: Alto», le stesse parole che sente il lettore di schermo (giudizio M4)
	await expect.poll(() => visto(aiNellaFrase(page))).toBe('Claude · Ragionamento: Alto');
	await expect(aiNellaFrase(page)).toHaveAccessibleName(/^Claude\s*Ragionamento:\s*Alto$/);
	await expect(aiNellaFrase(page)).toBeFocused();

	await manda(page, 'Fammi una pagina per il negozio');
	const avvio = (await chiamate(page, 'agent_start')).at(-1);
	expect(avvio?.args).toMatchObject({ effort: 'high' });

	// il secondo messaggio, con un altro livello: il processo vivo cambia livello e non riparte
	await apri(page);
	await gruppo(page).getByRole('radio', { name: 'Massimo', exact: true }).click();
	await expect.poll(() => visto(aiNellaFrase(page))).toBe('Claude · Ragionamento: Massimo');
	const avviiPrima = (await chiamate(page, 'agent_start')).length;
	await manda(page, 'Un titolo più grande');
	expect((await chiamate(page, 'agent_set_effort')).at(-1)?.args).toMatchObject({ effort: 'max' });
	expect(await chiamate(page, 'agent_start')).toHaveLength(avviiPrima);

	// Automatico torna indietro: la frase non dice più niente, e il processo lo sa
	await apri(page);
	await gruppo(page).getByRole('radio', { name: 'Decide l’AI', exact: true }).click();
	await expect.poll(() => visto(aiNellaFrase(page))).toBe('Claude');
	await manda(page, 'Ancora un ritocco');
	expect((await chiamate(page, 'agent_set_effort')).at(-1)?.args).toMatchObject({
		effort: 'default'
	});
});

test('cambiando modello il gruppo segue: Sonnet ha un livello in meno, Haiku nessuno, e un modello che ha il livello lo riprende', async ({
	page
}) => {
	await conLivelli(page);
	await apri(page);
	await menu(page).getByRole('radio', { name: 'Opus 5.5' }).click();
	await apri(page);
	await gruppo(page).getByRole('radio', { name: 'Molto alto', exact: true }).click();
	await expect.poll(() => visto(aiNellaFrase(page))).toBe('Claude · Ragionamento: Molto alto');

	// Sonnet non ha «Molto alto»: il livello torna Automatico e la frase non lo dice più
	await apri(page);
	await menu(page).getByRole('radio', { name: 'Sonnet 5.5' }).click();
	await expect(menu(page)).toBeHidden();
	await expect.poll(() => visto(aiNellaFrase(page))).toBe('Claude');
	await apri(page);
	expect(await nomi(page)).toEqual(['Decide l’AI', 'Basso', 'Medio', 'Alto', 'Massimo']);
	await expect(
		gruppo(page).getByRole('radio', { name: 'Decide l’AI', exact: true })
	).toHaveAttribute('aria-checked', 'true');

	// Haiku non ha livelli: il controllo non c'è, né il titolo né la nota
	await menu(page).getByRole('radio', { name: 'Haiku 4.5' }).click();
	await apri(page);
	await expect(gruppo(page)).toHaveCount(0);
	await expect(menu(page).getByText('Quanto ragiona')).toHaveCount(0);
	await expect(menu(page).getByText(/^Più ragiona/)).toHaveCount(0);
	// il giro di Tab non passa da livelli che non ci sono
	const giro: string[] = [];
	for (let i = 0; i < 14; i++) {
		await page.keyboard.press('Tab');
		giro.push(await page.evaluate(() => document.activeElement?.textContent?.trim() ?? ''));
	}
	// (Automatico dei modelli c'è sempre: i livelli di Claude no)
	expect(
		giro.filter((x) => ['Basso', 'Medio', 'Alto', 'Molto alto', 'Massimo'].includes(x))
	).toEqual([]);

	// tornato a Opus, il livello scelto prima («Molto alto») è di nuovo lì
	await menu(page).getByRole('radio', { name: 'Opus 5.5' }).click();
	await expect.poll(() => visto(aiNellaFrase(page))).toBe('Claude · Ragionamento: Molto alto');
});

test('Codex: i livelli sono quelli che dice per il modello, senza «ultra» e «persistent»', async ({
	page
}) => {
	await conLivelli(page);
	await apri(page);
	await menu(page)
		.getByRole('button', { name: /^Codex/ })
		.click();
	await expect.poll(() => visto(aiNellaFrase(page))).toBe('Codex');
	await apri(page);
	// Automatico passa il primo modello dell'elenco (GPT-6.3 Astra): low, medium, high e i due che non sono livelli
	expect(await nomi(page, 'Codex')).toEqual(['Decide l’AI', 'Basso', 'Medio', 'Alto']);
	await menu(page).getByRole('radio', { name: 'GPT-6.2 Sol' }).click();
	await apri(page);
	expect(await nomi(page, 'Codex')).toEqual(['Decide l’AI', 'Medio', 'Massimo']);
	await gruppo(page, 'Codex').getByRole('radio', { name: 'Massimo', exact: true }).click();
	await expect.poll(() => visto(aiNellaFrase(page))).toBe('Codex · Ragionamento: Massimo');
});

// giudizio #417, M3: il livello scelto che il modello nuovo non ha torna al livello di serie senza che la persona lo scelga; la riga della chat lo dice
// (con le parole di Codex) e va alla regione viva; se la CLI non dice il livello di serie, la riga è quella di prima. Il Claude vero non dice un livello
// di serie (Codex sì: `default_reasoning_level`): qui il computer finto lo insegna a Claude, perché la riga vale per ogni CLI che lo dice e Claude è la
// sola che il computer finto fa rispondere ai turni.
const CON_SERIE = {
	...MODELLI_CON_LIVELLI,
	claude: MODELLI_CON_LIVELLI.claude.map((m) =>
		m.id === 'sonnet'
			? { ...m, livello_predefinito: 'medium' }
			: m.id === 'opus'
				? { ...m, livello_predefinito: 'high' }
				: m
	)
};
test('cambiando modello il livello che non c’è più torna a quello di serie, e la riga della chat lo dice', async ({
	page
}) => {
	await conLivelli(page, { modelliCli: CON_SERIE });
	await apri(page);
	await gruppo(page).getByRole('radio', { name: 'Molto alto', exact: true }).click();
	await expect.poll(() => visto(aiNellaFrase(page))).toBe('Claude · Ragionamento: Molto alto');
	await manda(page, 'uno');
	// Sonnet non ha «Molto alto» e dice il suo livello di serie, «Medio»: la domanda parte con quello, e la riga lo dice
	await apri(page);
	await menu(page).getByRole('radio', { name: 'Sonnet 5.5' }).click();
	await expect.poll(() => visto(aiNellaFrase(page))).toBe('Claude');
	await manda(page, 'due');
	await expect(page.locator('.evento-riga--modello')).toHaveText(
		/Da qui risponde Sonnet 5\.5, con il suo livello di ragionamento predefinito \(Medio\)\./
	);
	// con Haiku, che non ha livelli e non ha un livello di serie, la riga è quella di prima
	await apri(page);
	await menu(page).getByRole('radio', { name: 'Haiku 4.5' }).click();
	await manda(page, 'tre');
	await expect(page.locator('.evento-riga--modello').last()).toHaveText(
		/Da qui risponde Haiku 4\.5\s*\d\d:\d\d$/
	);
});

test('senza livelli dalla CLI (niente modelli detti) il gruppo non c’è', async ({ page }) => {
	await page.addInitScript(benvenutoVisto);
	await computer(page, { cli: CLI, ritmo: 40 });
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	await apri(page);
	await expect(menu(page).getByRole('radiogroup', { name: 'Modelli di Claude' })).toBeVisible();
	await expect(menu(page).getByRole('radiogroup', { name: /^Quanto ragiona/ })).toHaveCount(0);
});

test('la chat riaperta ricorda il suo livello, e la chat nuova riparte dall’ultimo scelto', async ({
	page
}) => {
	await conLivelli(page);
	await apri(page);
	await gruppo(page).getByRole('radio', { name: 'Medio', exact: true }).click();
	await manda(page, 'Fammi una pagina per il negozio');
	await expect.poll(() => visto(aiNellaFrase(page))).toBe('Claude · Ragionamento: Medio');

	// riaperta l'app, la chat è com'era e dice il suo livello
	await page.reload();
	await expect(campo(page)).toBeVisible();
	await expect.poll(() => visto(aiNellaFrase(page))).toBe('Claude · Ragionamento: Medio');

	// una chat nuova parte dall'ultimo livello scelto, se il suo modello lo ha
	await page.locator('.testata__progetto').click();
	await page
		.getByRole('dialog', { name: 'Il progetto' })
		.getByRole('button', { name: /^Nuova chat/ })
		.click();
	await expect(campo(page)).toBeVisible();
	await expect.poll(() => visto(aiNellaFrase(page))).toBe('Claude · Ragionamento: Medio');
});

test('tastiera e lettore di schermo: il gruppo è un gruppo di scelta col suo nome, le frecce ci girano dentro, Invio sceglie, Esc chiude senza scegliere', async ({
	page
}) => {
	await conLivelli(page);
	await aiNellaFrase(page).focus();
	await page.keyboard.press('Enter');
	await expect(menu(page)).toBeVisible();
	// il fuoco parte dal modello scelto; le frecce giù passano ai livelli (i modelli sono quattro: Automatico, Opus, Sonnet, Haiku)
	for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
	await expect(gruppo(page).getByRole('radio', { name: 'Decide l’AI', exact: true })).toBeFocused();
	await page.keyboard.press('ArrowRight');
	await expect(gruppo(page).getByRole('radio', { name: 'Basso', exact: true })).toBeFocused();
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.press('ArrowLeft');
	// dal primo, a sinistra, si va all'ultimo del gruppo, non fuori
	await expect(gruppo(page).getByRole('radio', { name: 'Massimo', exact: true })).toBeFocused();
	// Esc chiude senza scegliere, e il fuoco torna al comando
	await page.keyboard.press('Escape');
	await expect(menu(page)).toBeHidden();
	await expect(aiNellaFrase(page)).toBeFocused();
	expect(await visto(aiNellaFrase(page))).toBe('Claude');

	// con Invio si sceglie; il comando che riprende il fuoco dice il livello
	await page.keyboard.press('Enter');
	await expect(menu(page)).toBeVisible();
	for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('Enter');
	await expect(menu(page)).toBeHidden();
	await expect(aiNellaFrase(page)).toBeFocused();
	await expect(aiNellaFrase(page)).toHaveAccessibleName(/Ragionamento:\s*Medio/);
	// il giro di Tab, a ritmo veloce, passa da ognuno dei sei segmenti
	await page.keyboard.press('Enter');
	await expect(menu(page)).toBeVisible();
	const visti = new Set<string>();
	for (let i = 0; i < 20; i++) {
		await page.keyboard.press('Tab');
		visti.add(await page.evaluate(() => document.activeElement?.textContent?.trim() ?? ''));
	}
	for (const l of ['Decide l’AI', 'Basso', 'Medio', 'Alto', 'Molto alto', 'Massimo'])
		expect(visti.has(l), `il giro di Tab non passa da «${l}»`).toBe(true);
});

// giudizio #417, I2: con più AI collegate e il gruppo dei livelli il menu è più alto di una finestra bassa. Non copre mai il comando che l'ha aperto, sta dentro la
// finestra, e il blocco della chat (le sue righe, il gruppo e la sua nota) si vede per intero senza scorrere; se il resto non ci sta, scorre dentro il menu
// (`aspetto/Menu.svelte`: sotto il comando, se no sopra, se no accanto, se no sotto con lo scorrimento; RG37)
const TUTTE: Computer['cli'] = {
	claude: { installata: true, collegata: true },
	codex: { installata: true, collegata: true },
	antigravity: { installata: true, collegata: false },
	qwen: { installata: true, collegata: true },
	opencode: { installata: true, collegata: true }
};
for (const [W, H] of [
	[1440, 900],
	[1366, 768],
	[1280, 720],
	[800, 600]
] as const)
	test(`in una chat, a ${W}×${H}, con cinque AI il menu col gruppo non copre il comando che l’ha aperto, sta nella finestra e mostra per intero il suo blocco`, async ({
		page
	}) => {
		await page.setViewportSize({ width: W, height: H });
		await conLivelli(page, { cli: TUTTE });
		await manda(page, 'Fammi una pagina per il negozio');
		await apri(page);
		await expect(gruppo(page)).toBeVisible();
		await page.waitForTimeout(700);
		const r = await page.evaluate(() => {
			const carta = document.querySelector('#menu-ai')!;
			const m = carta.getBoundingClientRect();
			const t = document
				.querySelectorAll('.conversazione__dove .testata__scelta')[1]!
				.getBoundingClientRect();
			const nota = document.querySelector('.menu__livelli-nota')!.getBoundingClientRect();
			return {
				copre: m.left < t.right && m.right > t.left && m.top < t.bottom && m.bottom > t.top,
				dentro: m.top >= 0 && m.bottom <= innerHeight && m.left >= 0 && m.right <= innerWidth,
				notaInVista: nota.bottom <= Math.min(m.bottom, innerHeight),
				scorre: carta.scrollHeight - carta.clientHeight,
				righe: carta.querySelectorAll('.menu__voce').length
			};
		});
		expect(r.righe, 'il computer finto non ha le AI che servono').toBeGreaterThanOrEqual(4);
		expect(r.copre, 'il menu copre il comando che l’ha aperto').toBe(false);
		expect(r.dentro, 'il menu esce dalla finestra').toBe(true);
		expect(r.notaInVista, 'il gruppo con la sua nota non si vede per intero').toBe(true);
		// dove il menu ci sta intero, non scorre
		if (H >= 900) expect(r.scorre).toBe(0);
	});

// giudizio #417, I3: la scala ha colonne uguali e fisse a ogni misura e per ogni modello: nessun livello più grande degli altri (al telefono «Molto alto» e «Massimo» lo erano)
for (const [nome, W, H, tocco] of [
	['al computer', 1440, 900, false],
	['al telefono', 390, 844, true]
] as const)
	test(`la scala ha colonne uguali ${nome}: ogni livello largo quanto gli altri, anche con un modello che ne ha di meno`, async ({
		browser
	}) => {
		const ctx = await browser.newContext({
			viewport: { width: W, height: H },
			hasTouch: tocco,
			isMobile: tocco
		});
		const page = await ctx.newPage();
		await conLivelli(page);
		await apri(page);
		const larghezze = () =>
			gruppo(page)
				.getByRole('radio')
				.evaluateAll((e) => e.map((x) => Math.round(x.getBoundingClientRect().width * 10) / 10));
		const sei = await larghezze();
		expect(sei).toHaveLength(6);
		expect(Math.max(...sei) - Math.min(...sei)).toBeLessThanOrEqual(1);
		// Sonnet ha un livello in meno: gli altri non si allargano
		await menu(page).getByRole('radio', { name: 'Sonnet 5.5' }).click();
		await chiuso(page);
		await apri(page);
		const cinque = await larghezze();
		expect(cinque).toHaveLength(5);
		expect(Math.max(...cinque) - Math.min(...cinque)).toBeLessThanOrEqual(1);
		expect(Math.abs(cinque[0]! - sei[0]!)).toBeLessThanOrEqual(1);
		await ctx.close();
	});

// giudizio dell'esame (17/12/2026): al testo 200% di un telefono «Ragionamento: Molto alto» non sta in una riga; con tutte le parole unite da spazi che non spezzano
// si spezzava a metà parola («Molto», «Ragionamento»). Il nome del livello resta intero, e dopo i due punti si va a capo.
test('al testo 200% su un telefono il livello nella frase non spezza nessuna parola a metà', async ({
	browser
}) => {
	const ctx = await browser.newContext({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true
	});
	const page = await ctx.newPage();
	await conLivelli(page);
	await page.evaluate(() => document.documentElement.setAttribute('data-misura', '200'));
	await apri(page);
	await gruppo(page).getByRole('radio', { name: 'Molto alto', exact: true }).tap();
	await expect.poll(() => visto(aiNellaFrase(page))).toBe('Claude · Ragionamento: Molto alto');
	await page.waitForTimeout(900);
	const parole = await page.evaluate(() => {
		const n = document.querySelector('.testata__livello span:last-child')!;
		const t = n.firstChild as Text;
		const out: [string, number][] = [];
		const re = /[^\s\u00a0]+/g;
		let m: RegExpExecArray | null;
		while ((m = re.exec(t.data))) {
			const r = document.createRange();
			r.setStart(t, m.index);
			r.setEnd(t, m.index + m[0].length);
			out.push([m[0], new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size]);
		}
		return out;
	});
	expect(parole.length).toBeGreaterThanOrEqual(2);
	expect(parole.filter((x) => x[1] > 1)).toEqual([]);
	await ctx.close();
});
