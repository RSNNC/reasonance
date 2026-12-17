import { test, expect } from '@playwright/test';
import { controlliDellaSkill, nonNoti } from './controlli-skill';

/**
 * I controlli della skill (`controlli-skill.ts`) provati su pagine fatte apposta: ognuno deve scattare sul difetto vero e
 * stare zitto su chi fa bene. Un controllo che non si è mai visto scattare non dice niente quando tace (è così che il
 * parser del collaudo segnalava rosso un test verde senza che nessuno se ne accorgesse: `tools/collauda.test.mjs`).
 */

const PAGINA = (
	corpo: string,
	stile = ''
) => `<!doctype html><html lang="it"><head><meta charset="utf-8"><style>
	body { font: 16px sans-serif; color: #222; background: #fff; margin: 20px; }
	.pulsante { display: inline-block; padding: 8px 18px; border: 1px solid #0a5; border-radius: 6px; background: #eef; }
	${stile}
</style></head><body>${corpo}</body></html>`;

test.use({ viewport: { width: 800, height: 600 } });

test('pulsanti finti: una scritta con l’aspetto di un pulsante che non si tocca scatta; il pulsante vero e un testo semplice no', async ({
	page
}) => {
	await page.setContent(
		PAGINA(`
			<button class="pulsante" type="button">Salva</button>
			<span class="pulsante">Finto</span>
			<p>Un paragrafo qualsiasi, senza aspetto da pulsante.</p>
			<span class="pulsante"><a href="#x">Dentro c'è un link: si tocca</a></span>`)
	);
	const r = await controlliDellaSkill(page);
	expect(r.pulsantiFinti).toHaveLength(1);
	expect(r.pulsantiFinti[0]).toContain('«Finto»');
	expect(r.aspettiDiPulsante, 'ha imparato un aspetto dal pulsante vero').toBe(1);
});

test('pulsanti finti: senza pulsanti veri da cui imparare l’aspetto non si inventa un modello (nessun indizio)', async ({
	page
}) => {
	await page.setContent(PAGINA('<span class="pulsante">Solo una scritta</span>'));
	const r = await controlliDellaSkill(page);
	expect(r.pulsantiFinti).toEqual([]);
	expect(r.aspettiDiPulsante, 'e lo dice: nessun esempio, nessun giudizio').toBe(0);
});

test('link spenti: un link dentro una frase senza sottolineatura né colore scatta; sottolineato, colorato o a riga intera no', async ({
	page
}) => {
	await page.setContent(
		PAGINA(
			`
			<p>Leggi <a class="spento" href="#a">le istruzioni</a> prima di cominciare.</p>
			<p>Leggi <a class="sotto" href="#b">la guida</a> prima di cominciare.</p>
			<p>Leggi <a class="colore" href="#c">il manuale</a> prima di cominciare.</p>
			<nav><p>Vai a <a class="spento" href="#d">casa</a> o altrove</p></nav>
			<ul><li><a class="spento" href="#e">Una riga che è tutta un link</a></li></ul>`,
			`a { color: inherit; text-decoration: none; }
			 a.sotto { text-decoration: underline; }
			 a.colore { color: #06c; }`
		)
	);
	const r = await controlliDellaSkill(page);
	expect(r.linkSpenti).toHaveLength(1);
	expect(r.linkSpenti[0]).toContain('le istruzioni');
});

test('transizioni cancellate: una regola «transition: filter» che sostituisce quella buona scatta; una che si aggiunge no', async ({
	page
}) => {
	await page.setContent(
		PAGINA(
			`<div class="pannello">Pannello</div><div class="sano">Sano</div>`,
			// il pannello ha la sua transizione (opacità e movimento), poi una regola scritta per un'altra cosa la cancella
			`.pannello { transition: opacity 200ms, transform 200ms; }
			 .pannello.fuori { transition: filter 300ms; }
			 .pannello { transition: filter 300ms; }
			 .sano { transition: opacity 200ms, transform 200ms; }
			 .sano:hover { transition-property: opacity, transform, filter; transition-duration: 200ms; }`
		)
	);
	const prima = await page.evaluate(() => [...document.styleSheets[0]!.cssRules].length);
	const r = await controlliDellaSkill(page);
	expect(r.transizioniCancellate.some((x) => x.startsWith('div.pannello'))).toBe(true);
	expect(r.transizioniCancellate.some((x) => x.startsWith('div.sano'))).toBe(false);
	// il controllo non lascia la pagina diversa: le regole tolte per la prova sono tornate dov'erano
	expect(await page.evaluate(() => [...document.styleSheets[0]!.cssRules].length)).toBe(prima);
	expect(
		await page.evaluate(
			() => getComputedStyle(document.querySelector('.pannello')!).transitionProperty
		)
	).toBe('filter');
});

test('sull’app vera: un pulsante finto messo accanto a uno vero scatta, e nient’altro della casa scatta con lui', async ({
	page
}) => {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await page.goto('/');
	await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible({
		timeout: 20_000
	});
	const pulita = await controlliDellaSkill(page);
	expect(
		pulita.aspettiDiPulsante,
		'nella casa ci sono pulsanti veri da cui imparare'
	).toBeGreaterThan(0);
	expect(pulita.pulsantiFinti).toEqual([]);
	// una coppia nella pagina vera, fuori dai contenitori che si toccano: il pulsante vero, e una scritta che ne ha l'aspetto
	await page.evaluate(() => {
		const stile =
			'display:inline-block;padding:8px 18px;border:1px solid #0a5;border-radius:6px;background:#eef;margin:4px';
		for (const [tag, testo] of [
			['button', 'Vero'],
			['span', 'Finto']
		] as const) {
			const e = document.createElement(tag);
			e.style.cssText = stile;
			e.textContent = testo;
			document.body.append(e);
		}
	});
	const sporca = await controlliDellaSkill(page);
	expect(sporca.pulsantiFinti).toHaveLength(1);
	expect(sporca.pulsantiFinti[0]).toContain('«Finto»');
});

test('i noti: un indizio già giudicato, con la sua ragione, non fa cadere; uno nuovo sì', () => {
	// `controlli-skill-noti.json` all'inizio è vuoto: ogni indizio è nuovo
	const indizi = {
		aspettiDiPulsante: 1,
		pulsantiFinti: ['span.x «Prova»'],
		transizioniCancellate: [],
		linkSpenti: ['«qui» in p']
	};
	expect(nonNoti('luogo-che-non-esiste', '1440x900', indizi)).toEqual([
		'pulsante finto: span.x «Prova»',
		'link spento: «qui» in p'
	]);
});
