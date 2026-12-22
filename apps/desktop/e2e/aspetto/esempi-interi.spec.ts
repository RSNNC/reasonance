import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer, type Computer } from '../personas/computer';
import { campo } from '../personas/percorsi';

// Gli esempi che stanno interi sopra il campo (#434, `percorso-v1.8.33`, `aspetto/esempi.ts`): la casa non mostra mai un esempio tagliato dal
// campo, né il saluto (giudizio #432/#434: B1 al telefono col testo al 175%, M4 al 200%, N2 a 800×600). Si guarda ciò che si vede: per ogni
// esempio e per il saluto, rispetto alla cima del campo, a corpo fermo in cima, «intero» (sta sopra il campo), «sotto» (sta sotto la cima del campo,
// si raggiunge scorrendo), «tagliato» (il campo lo taglia) o «nascosto» (non c'è). La casa senza cartella al telefono col testo grande (M3) e a
// 800×600 al 175% e al 200% resta com'è nel disegno (la colonna scorre già, «I tuoi progetti» stanno sotto): lì un esempio può restare tagliato, è
// uno dei limiti dichiarati, e la prova non lo pretende. La tabella di ogni giro si scrive in `screenshot-app-test/ritocchi-432-434/esempi/<sigla>/`.

const CARTELLA = '/home/persona/progetti/ciclofficina';
type Scena = 'casa' | 'sito' | 'vuota' | 'documenti';
const SCENE: Record<Scena, Partial<Computer>> = {
	casa: {},
	sito: { progettoAvviabile: 'npm run dev', apertaDa: { cartella: CARTELLA } },
	vuota: { apertaDa: { cartella: CARTELLA } },
	// una cartella di documenti (#436, punto 13): gli esempi sono quelli dei documenti, e stanno interi come gli altri
	documenti: {
		apertaDa: {
			cartella: CARTELLA,
			file: { 'lettera.docx': '', 'preventivo.pdf': '', 'verbale.pdf': '' }
		}
	}
};
const FORMATI = [
	{ nome: '1440x900', w: 1440, h: 900, tocco: false },
	{ nome: '800x600', w: 800, h: 600, tocco: false },
	{ nome: '390x844-tocco', w: 390, h: 844, tocco: true },
	{ nome: '360x640-tocco', w: 360, h: 640, tocco: true }
] as const;
const MISURE: Record<string, string> = {
	'100': '',
	'150': 'xlarge',
	'175': 'xxlarge',
	'200': 'double'
};
const TABELLA = resolve(
	import.meta.dirname,
	'../../../../screenshot-app-test/ritocchi-432-434/esempi'
);

/**
 * Dove un esempio resta tagliato anche nel disegno. In `v1.8.33` c'erano 1440×900 al 175% con la cartella e la casa senza cartella a 800×600 al 175-200%; dal
 * `v1.8.35` (#436, punto 10: «nessun esempio tagliato dal campo») non ce n'è più nessuno di questi. I difetti vecchi della casa senza cartella sul telefono piccolo
 * (360×640: `casa__inizio` scorreva da sola) e a 520×740 sono curati da #441 (`percorso-v1.8.37`, punti 2 e 3): la colonna non scorre mai da sé, e se non ci sta la
 * finestra scorre tutta. Nessun limite dichiarato.
 */
const LIMITI = new Set<string>();

type Posto = 'intero' | 'sotto' | 'tagliato' | 'nascosto';
interface Conto {
	esempi: Posto[];
	saluto: Posto;
	campo: number;
}

async function apri(page: Page, scena: Scena, misura: string): Promise<void> {
	await page.addInitScript((m) => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		if (m) localStorage.setItem('reasonance-font-size', m);
	}, MISURE[misura]!);
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 150,
		radiceProgetti: { scelta: CARTELLA },
		...SCENE[scena]
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
	await expect(page.locator('[data-esempi]')).not.toHaveAttribute('data-esempi', 'attesa');
	// il tempo che le cose arrivino e si mettano a posto (reducedMotion: nessun arrivo che sposta)
	await page.evaluate(async () => {
		for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(() => r(null)));
	});
}

/** Dove sta ogni esempio e il saluto, rispetto alla cima del campo, con la pagina ferma in cima. */
function conta(page: Page): Promise<Conto> {
	return page.evaluate(() => {
		document.querySelector('.app__corpo')?.scrollTo(0, 0);
		const cima = document.querySelector('.conversazione__campo')!.getBoundingClientRect().top;
		const posto = (el: Element | null): Posto => {
			// chi sta uscendo sfumando (#436, I2: `data-esce`) è già uno di quelli che non stanno: il suo posto è stato deciso, resta solo da sfumare
			if (!el || (el as HTMLElement).hidden || !(el as HTMLElement).offsetParent) return 'nascosto';
			if (el.hasAttribute('data-esce')) return 'nascosto';
			const r = el.getBoundingClientRect();
			if (r.bottom <= cima + 0.5) return 'intero';
			if (r.top >= cima - 0.5) return 'sotto';
			return 'tagliato';
		};
		return {
			esempi: [...document.querySelectorAll('.casa__esempi li')].map(posto),
			saluto: posto(document.querySelector('.casa__saluto')),
			campo: Math.round(cima)
		};
	});
}

/** Un file per prova (le prove girano in più processi): `esempi/<sigla>/<scena>-<formato>-<misura>.json`. */
function scrivi(chiave: string, c: Conto): void {
	const cartella = resolve(TABELLA, process.env.E2E_ESEMPI_SIGLA ?? 'dopo');
	mkdirSync(cartella, { recursive: true });
	writeFileSync(resolve(cartella, `${chiave}.json`), JSON.stringify(c));
}

for (const f of FORMATI)
	test.describe(`esempi interi, ${f.nome}`, () => {
		test.use({
			viewport: { width: f.w, height: f.h },
			hasTouch: f.tocco,
			isMobile: f.tocco,
			deviceScaleFactor: f.tocco ? 3 : 1,
			reducedMotion: 'reduce'
		});
		for (const scena of Object.keys(SCENE) as Scena[])
			for (const misura of Object.keys(MISURE))
				test(`${scena} al ${misura}%`, async ({ page }) => {
					await apri(page, scena, misura);
					const c = await conta(page);
					scrivi(`${scena}-${f.nome}-${misura}`, c);
					// mai un esempio tagliato dal campo, mai il saluto tagliato: dove il disegno lo garantisce (con la cartella sempre; senza
					// cartella solo col testo normale: la sua colonna scorre già, M3). Un limite del disegno, uguale nell'app, che il giudizio non ha
					// guardato: a 1440×900 al 175% nessun esempio ci sta e il primo resta tagliato dal fondo della colonna che scorre
					const limite = LIMITI.has(`${scena}-${f.nome}-${misura}`);
					if (limite) {
						test
							.info()
							.annotations.push({ type: 'limite del disegno', description: 'un esempio tagliato' });
						// la foto del limite, per chi lo guarda
						const cartella = resolve(TABELLA, 'limiti');
						mkdirSync(cartella, { recursive: true });
						await page.screenshot({
							path: resolve(cartella, `${scena}-${f.nome}-${misura}.png`)
						});
					}
					const garantito = !limite;
					if (garantito) {
						expect(c.esempi, 'esempi').not.toContain('tagliato');
						expect(c.saluto, 'saluto').not.toBe('tagliato');
					}
					// e se ce ne sono di interi, sono i primi (si tolgono dal fondo), senza buchi
					const interi = c.esempi.filter((p) => p === 'intero').length;
					if (interi) expect(c.esempi.slice(0, interi)).toEqual(Array(interi).fill('intero'));
				});
	});

// I conti del disegno (`percorso-v1.8.33`, diario della direzione, §4), nell'app, dove la geometria è la stessa
test.describe('esempi interi: i conti del disegno, 1440×900', () => {
	test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
	for (const scena of ['casa', 'sito', 'vuota'] as Scena[])
		test(`${scena} al 100%: ci stanno tutti e tre`, async ({ page }) => {
			await apri(page, scena, '100');
			expect((await conta(page)).esempi).toEqual(['intero', 'intero', 'intero']);
		});
});
test.describe('esempi interi: 800×600', () => {
	test.use({ viewport: { width: 800, height: 600 }, reducedMotion: 'reduce' });
	for (const scena of ['casa', 'sito', 'vuota'] as Scena[])
		test(`${scena}: due interi e il terzo nascosto (prima era tagliato dal campo, giudizio #426 N2)`, async ({
			page
		}) => {
			await apri(page, scena, '100');
			expect((await conta(page)).esempi).toEqual(['intero', 'intero', 'nascosto']);
		});
});
