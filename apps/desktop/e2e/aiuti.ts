import { expect, type Page } from '@playwright/test';

/**
 * I gesti che tornano in quasi tutte le prove dell'interfaccia (la finestra del design system «La linea del lavoro»),
 * detti come li farebbe una persona: scrivere nella domanda, aspettare che l'agente finisca, aprire «Progetti e chat»
 * dal nome del progetto, aprire le Impostazioni dalla barra. Nel browser l'app usa il MockAdapter: pensa, scrive, legge
 * README.md, scrive ancora, finisce.
 */

/**
 * Il campo della domanda («La tua domanda», design system, porting passo 2). Quando l'AI ha fatto una domanda e aspetta
 * (#356) è lo stesso campo e si chiama «La tua risposta a Claude».
 */
export const campo = (page: Page) =>
	page.getByRole('textbox', { name: /^La tua (domanda|risposta ad? .+)$/ });

/** La conversazione: l'elenco dei turni («La conversazione»), occupato mentre l'agente lavora. */
export const log = (page: Page) => page.getByRole('list', { name: 'La conversazione' });

/** Scrive e invia con Invio; con `aspetta` attende che l'agente abbia finito (la conversazione non è più occupata). */
export async function invia(page: Page, testo: string, { aspetta = true } = {}): Promise<void> {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	if (aspetta) await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
}

/** Il nome del progetto nella testata: apre il suo menu (Nuova chat, I tuoi progetti, Tutte le chat, Impostazioni). */
export const nomeProgetto = (page: Page) => page.locator('.testata__progetto');

/**
 * «I tuoi progetti» dal menu del progetto: la casa senza cartella, con i progetti a destra (#426). Ctrl N e «Nuova chat» da una chat dentro un
 * progetto portano a una chat vuota nella stessa cartella (la casa col progetto): per i progetti si passa da qui.
 */
export async function allaCasaConIProgetti(page: Page): Promise<void> {
	await nomeProgetto(page).click();
	await page
		.getByRole('dialog', { name: 'Il progetto' })
		.getByRole('button', { name: /^I tuoi progetti/ })
		.click();
	await expect(page.locator('html')).toHaveAttribute('data-scena', 'casa');
}

/** «Progetti e chat»: sale dal nome del progetto, con «Tutte le chat». */
export const elenco = (page: Page) => page.getByRole('complementary', { name: 'Progetti e chat' });

/** Apre «Progetti e chat» dal nome del progetto, come farebbe una persona (se non è già aperto). */
export async function colonna(page: Page): Promise<void> {
	// aperto davvero: la conversazione sotto è inerte (un elenco che si sta chiudendo sfuma ancora, ma lei è già viva)
	if ((await page.locator('.app__corpo[inert]').count()) && (await elenco(page).isVisible()))
		return;
	await nomeProgetto(page).click();
	await page
		.getByRole('dialog', { name: 'Il progetto' })
		.getByRole('button', { name: /^Tutte le chat/ })
		.click();
	await expect(elenco(page).getByRole('searchbox')).toBeVisible();
}

/** La riga di una chat in «Progetti e chat» (il titolo, poi il «quando» o lo stato). */
export const rigaChat = (page: Page, titolo: string) =>
	elenco(page).getByRole('link', {
		name: new RegExp(`^${titolo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
	});

/** Un'azione dal menu «…» di una chat in «Progetti e chat» (Rinomina, Elimina). */
export async function azioneChat(page: Page, titolo: string, cosa: 'Rinomina' | 'Elimina') {
	await elenco(page)
		.getByRole('button', { name: `Azioni su «${titolo}»` })
		.click();
	await page
		.getByRole('dialog', { name: 'Azioni sulla chat' })
		.getByRole('button', { name: new RegExp(`^${cosa}`) })
		.click();
}

/** «Nuova chat» in «Progetti e chat» («Ctrl N» accanto). */
export const nuovaChat = (page: Page) => elenco(page).getByRole('link', { name: /^Nuova chat/ });

/** Le Impostazioni, dalla barra della finestra, sulla sezione chiesta. */
export async function impostazioni(page: Page, sezione?: string): Promise<void> {
	await page.getByRole('banner').getByRole('button', { name: 'Impostazioni' }).click();
	const finestra = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(finestra).toBeVisible();
	if (sezione)
		await finestra
			.getByRole('navigation', { name: 'Sezioni' })
			.getByRole('button', { name: sezione })
			.click();
}

export async function chiudiImpostazioni(page: Page): Promise<void> {
	await page.getByRole('button', { name: 'Chiudi le impostazioni' }).click();
	await expect(page.getByRole('dialog', { name: 'Impostazioni' })).toBeHidden();
}

/** Il turno di una risposta (l'ultimo, di serie): la domanda, la risposta, l'esito e i comandi. */
export const turno = (page: Page, quale: 'last' | 'first' | number = 'last') => {
	const t = page.locator('#turni > li.turno');
	return quale === 'last' ? t.last() : quale === 'first' ? t.first() : t.nth(quale);
};

/** Il benvenuto del primo avvio già visto: nell'app vera (Tauri finto) si entra senza fermarsi. */
export const benvenutoVisto = () => localStorage.setItem('reasonance.benvenuto', 'si');

/**
 * Un tempo del disegno in millisecondi, comunque sia scritto: la build minifica i token (`500ms` → `.5s`, `200ms` → `.2s`),
 * il server di sviluppo li lascia come sono. Le prove confrontano il valore, non la scrittura (17/12/2026).
 */
export const inMs = (v: string): number => {
	const t = v.trim();
	return t.endsWith('ms') ? parseFloat(t) : parseFloat(t) * 1000;
};

/** Una curva comunque sia scritta: senza spazi e coi numeri interi (`cubic-bezier(.22, 1,.36,1)` = `cubic-bezier(0.22,1,0.36,1)`). */
export const curvaNorma = (c: string): string =>
	c.replace(/\s+/g, '').replace(/-?\d*\.?\d+/g, (n) => String(parseFloat(n)));

/**
 * Un'ora del giorno fissa per le prove che dicono un'ora («ferma fino alle 10:42», «domani alle 8»): a una certa ora della notte il rinnovo cade «domani»
 * e le parole cambiano, e la prova dava rosso solo se la macchina la faceva a quell'ora. La `Date` della pagina parte da qui (10:00 di un giorno feriale, ora
 * locale) e poi scorre come sempre, spostata di una differenza fissa. **Non si usa `page.clock.install`**: sostituisce anche i timer, `requestAnimationFrame` e
 * `performance`, e le prove di movimento che campionano a ogni fotogramma misuravano tempi diversi dai veri (una cadeva una volta su due). Va chiamata prima di `goto`.
 */
export const ORA_FISSA = new Date(2026, 11, 24, 10, 0, 0);
export const fissaLOra = (page: Page) =>
	page.addInitScript((scarto) => {
		const Vera = Date;
		const adesso = () => Vera.now() + scarto;
		class DataSpostata extends Vera {
			constructor(...a: unknown[]) {
				if (a.length === 0) super(adesso());
				else super(...(a as [number]));
			}
			static override now(): number {
				return adesso();
			}
		}
		(window as unknown as { Date: DateConstructor }).Date = DataSpostata as DateConstructor;
	}, ORA_FISSA.getTime() - Date.now());
