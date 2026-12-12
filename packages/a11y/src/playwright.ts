import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { WCAG_TAGS, type WcagTag } from './wcag-tags';
import { formatViolations } from './format';

/** Scansione axe a livello di PAGINA (per gli e2e Playwright sull'app reale). */
export async function axeScanPage(
	page: Page,
	tags: readonly WcagTag[] = WCAG_TAGS,
	escludi: readonly string[] = []
) {
	const b = new AxeBuilder({ page }).withTags([...tags]);
	for (const sel of escludi) b.exclude(sel);
	return b.analyze();
}

/**
 * Aspetta che i passaggi in corso siano finiti: le transizioni CSS e le entrate e uscite (le transizioni di Svelte sono
 * animazioni del browser, `element.animate`; le infinite, come il respiro, no). A metà di un cambio di tema i colori sono
 * mescolati: il contrasto misurato lì non è quello che la persona vede (06/11/2026, `settings.spec.ts` rosso nel giro da
 * capo: il testo con i colori quasi della Notte sullo sfondo già Carta). Lo stesso a metà dell'entrata di un menu, che
 * sfuma (28/11/2026, porting passo 2: «Chi lavora con te» misurato a 4,4:1 mentre entrava, `chat-nuova-ai.spec.ts`). Le
 * transizioni di Svelte partono un fotogramma dopo l'elemento: prima si lasciano passare due fotogrammi. Un passaggio
 * finisce sempre; dopo 5 s si misura comunque.
 */
export async function aspettaIPassaggi(page: Page): Promise<void> {
	await page
		.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
		.catch(() => {});
	await page
		.waitForFunction(
			() =>
				!document
					.getAnimations()
					.some((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity),
			undefined,
			{ timeout: 5_000 }
		)
		.catch(() => {});
}

/**
 * Gate hard-fail a livello di pagina: zero violazioni WCAG 2.2 AA, misurate a passaggi finiti. `escludi`: selettori di
 * ciò che il disegno approvato vuole smorzato (decorazione già detta a parole altrove) e che la prova dichiara, uno per
 * uno, con il suo motivo accanto.
 */
export async function expectNoPageA11yViolations(
	page: Page,
	tags: readonly WcagTag[] = WCAG_TAGS,
	escludi: readonly string[] = []
): Promise<void> {
	await aspettaIPassaggi(page);
	const { violations } = await axeScanPage(page, tags, escludi);
	if (violations.length > 0) {
		throw new Error(`Violazioni a11y (pagina, WCAG 2.2 AA):\n${formatViolations(violations)}`);
	}
}

/** Emula Windows High Contrast / forced-colors. */
export async function withForcedColors(page: Page): Promise<void> {
	await page.emulateMedia({ forcedColors: 'active' });
}

/** Emula prefers-reduced-motion: reduce. */
export async function withReducedMotion(page: Page): Promise<void> {
	await page.emulateMedia({ reducedMotion: 'reduce' });
}
