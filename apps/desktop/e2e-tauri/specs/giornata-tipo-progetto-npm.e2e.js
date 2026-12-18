import { $, $$, browser, expect } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, readlinkSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { campo, conClaude, log, perTesto } from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// La giornata tipo con un progetto npm (#426, regola 9 di CLAUDE.md): `cd bottega && reasonance .` in un progetto con
// `package.json` e lo script `dev` (come uno fatto con Vite). Il sito non è acceso: l'anteprima propone «Avvia il progetto»,
// la persona lo preme (due volte, perché non succede niente subito), il sito si vede; chiudendo l'app il server si spegne
// («lo spengo quando chiudi», lo promette il pannello); riaprendola, il pannello torna.
//
// Gruppo «la giornata tipo con un progetto npm» di `senza-account.mjs`; il progetto è `progetti/bottega-npm` (il suo `dev` è
// `python3 -u -m http.server 18794`, così non servono pacchetti). Claude vera col finto modello per la prima domanda: prima della
// prima domanda a destra c'è la casa, e il risultato con «La pagina» arriva con la chat (18/12/2026).

const PROGETTO = process.env.REASONANCE_E2E_GIORNATA;
const PORTA = 18794;
const SPIA = 'GIORNATA-TIPO-NPM';
const FOTO = resolve(
	import.meta.dirname,
	'../../../../screenshot-app-test/giornata-tipo-progetto-npm'
);

const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());

let n = 0;
async function foto(nome) {
	await pausa(400);
	n++;
	await browser.saveScreenshot(resolve(FOTO, `${String(n).padStart(2, '0')}-${nome}.png`));
}

/** I server del progetto accesi (il `dev` del progetto). */
function serverAccesi() {
	try {
		return execFileSync('pgrep', ['-f', `http.server ${PORTA}`], { encoding: 'utf8' })
			.trim()
			.split('\n')
			.filter(Boolean);
	} catch {
		return [];
	}
}

function pidApp() {
	return Number(
		execFileSync('pgrep', ['-n', '-f', 'target/debug/reasonance'], { encoding: 'utf8' }).trim()
	);
}

/** I processi nati dall'app (figli, nipoti…): la CLI della chat, il server del progetto. */
function discendenti(radice) {
	const padri = new Map();
	for (const d of readdirSync('/proc')) {
		if (!/^\d+$/.test(d)) continue;
		try {
			const stat = readFileSync(`/proc/${d}/stat`, 'utf8');
			padri.set(Number(d), Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]));
		} catch {
			/* finito nel frattempo */
		}
	}
	const out = [];
	const giro = [radice];
	while (giro.length) {
		const p = giro.pop();
		for (const [figlio, padre] of padri)
			if (padre === p) {
				out.push(figlio);
				giro.push(figlio);
			}
	}
	return out;
}
const vivo = (pid) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

async function testoNellAnteprima() {
	const cornice = await $('#palco iframe');
	if (!(await cornice.isExisting())) return '';
	try {
		await browser.switchFrame(cornice);
		return String(await browser.execute(() => document.body?.innerText ?? ''));
	} catch {
		return '';
	} finally {
		await browser.switchFrame(null);
	}
}
const cosaSiVede = async () => `${await testo(await $('#palco'))}\n${await testoNellAnteprima()}`;

async function laPagina() {
	await (await perTesto('#palco [role="tab"]', 'La pagina', { timeout: 15_000 })).click();
}

/** Il comando del pannello col sito spento che avvia il progetto (il nome; il bottone ha anche la frase sotto). */
const avvia = () => perTesto('#palco .spento__scelta b', 'Avvia il progetto', { timeout: 20_000 });

describe('La giornata tipo con un progetto npm (#426)', () => {
	let finto;
	before(async function () {
		if (!PROGETTO) this.skip();
		rmSync(FOTO, { recursive: true, force: true });
		finto = await avviaFinto('modello');
	});

	after(async () => {
		await finto?.ferma();
		try {
			execFileSync('pkill', ['-f', `http.server ${PORTA}`]);
		} catch {
			/* già spento */
		}
	});

	it('aperta nel progetto, prima della prima domanda a destra c’è «Avvia il progetto», col comando del progetto (#426, decisione del 18/12)', async () => {
		expect(readlinkSync(`/proc/${pidApp()}/cwd`)).toBe(PROGETTO);
		await campo();
		await foto('apertura');
		// la destra è il progetto, non «I tuoi progetti»: il sito è spento e si accende da qui, senza chiedere a Claude
		await (
			await avvia()
		).waitForDisplayed({
			timeoutMsg:
				'aperta in un progetto npm la destra non propone «Avvia il progetto» prima della prima domanda'
		});
		await expect($('#progetti-titolo')).not.toBeDisplayed();
		const prima = await testo(await $('#palco'));
		expect(prima).toContain('Puoi avviarlo tu, senza chiedere a Claude.');
		expect(
			await browser.execute(() => document.querySelector('#palco .spento__comando')?.value ?? '')
		).toBe('npm run dev');
		expect(serverAccesi()).toEqual([]);
		// con un progetto che si avvia gli esempi parlano del progetto
		expect(await testo(await $('.casa__esempi ul'))).toContain('Spiegami il progetto');
		await foto('casa-col-progetto-avvia');
	});

	it('la prima domanda non muove la destra: «Avvia il progetto» resta dov’è, col comando del progetto', async () => {
		// la prima domanda: la chat nasce nel progetto, e a destra il risultato resta com'era
		await conClaude();
		await (await campo()).setValue('Che cosa c’è in questa cartella?');
		await (await $('button[aria-label="Invia"]')).click();
		// a destra, mentre Claude lavora, non cambia niente: «Avvia il progetto» è ancora lì e nessuna frase d'attesa prende il suo posto (#426, B1)
		await browser.waitUntil(async () => (await $$('#turni > li.turno')).length === 1, {
			timeout: 15_000
		});
		const durante = await testo(await $('#palco'));
		expect(durante).toContain('Avvia il progetto');
		expect(durante).not.toContain('La pagina arriva appena il sito è pronto.');
		await browser.waitUntil(
			async () =>
				(await $$('#turni > li.turno[data-risposta]')).length === 1 &&
				(await (await log()).getAttribute('aria-busy')) === 'false',
			{ timeout: 120_000, timeoutMsg: 'la prima risposta non è arrivata' }
		);
		await laPagina();
		await pausa(2000);
		await foto('la-pagina-dopo-la-prima-domanda');
		await (await avvia()).waitForDisplayed();
		// il comando sta nel suo campo, sotto «Il comando»
		const comando = await browser.execute(
			() => document.querySelector('#palco .spento__comando')?.value ?? ''
		);
		expect(comando).toBe('npm run dev');
		expect(serverAccesi()).toEqual([]);
		await foto('propone-di-avviarlo');
	});

	it('il doppio clic su «Avvia il progetto» accende un server solo, e il sito si vede', async () => {
		await (await avvia()).doubleClick();
		await browser
			.waitUntil(async () => (await cosaSiVede()).includes(SPIA), {
				timeout: 45_000,
				interval: 1000
			})
			.catch(async () => {
				await foto('il-sito-non-si-vede');
				throw new Error(
					`il progetto avviato non si vede; si vede: «${(await cosaSiVede()).slice(0, 300)}»`
				);
			});
		await pausa(2000);
		expect(serverAccesi().length).toBe(1);
		// il fuoco è andato alla pagina, non è rimasto sul corpo (#426, M3)
		expect(await browser.execute(() => document.activeElement?.tagName)).toBe('IFRAME');
		await foto('il-sito-avviato');
	});

	it('chiusa l’app, il server del progetto si spegne («lo spengo quando chiudi»)', async () => {
		// chiusa come la chiude una persona: la × della barra (non la sessione delle prove, che uccide il processo)
		const app = pidApp();
		// i server accesi e la CLI della chat ci sono, prima di chiudere
		const nati = discendenti(app);
		expect(serverAccesi().length).toBe(1);
		await (await $('.barra-titolo button[data-chiudi]')).click().catch(() => {});
		await browser
			.waitUntil(
				() => {
					try {
						process.kill(app, 0);
						return false;
					} catch {
						return true;
					}
				},
				{ timeout: 15_000, interval: 300 }
			)
			.catch(() => {
				throw new Error('la × della barra non ha chiuso l’app');
			});
		// nessun processo nato dall'app resta vivo: il server del progetto e la CLI della chat (che a finestra chiusa spenderebbe)
		await browser
			.waitUntil(() => serverAccesi().length === 0 && nati.every((p) => !vivo(p)), {
				timeout: 15_000,
				interval: 500
			})
			.catch(() => {
				const restano = nati.filter(vivo).map((p) => {
					try {
						return `${p} ${readFileSync(`/proc/${p}/cmdline`, 'utf8').replace(/\0/g, ' ').slice(0, 80)}`;
					} catch {
						return String(p);
					}
				});
				throw new Error(`chiusa l’app, restano accesi: ${restano.join('; ')}`);
			});
		await browser.reloadSession().catch(() => {});
		await browser
			.waitUntil(async () => serverAccesi().length === 0, { timeout: 15_000, interval: 500 })
			.catch(() => {
				throw new Error(`chiusa l’app, il server del progetto è ancora acceso: ${serverAccesi()}`);
			});
		await campo();
		await foto('riaperta');
	});

	it('riaperta nel progetto, la destra propone di nuovo di avviarlo (non una pagina morta)', async () => {
		// riaperta con `reasonance .` nel progetto (come la apre una persona): la casa col progetto, prima di ogni domanda
		await (await avvia()).waitForDisplayed({ timeout: 20_000 });
		await expect($('#progetti-titolo')).not.toBeDisplayed();
		const visto = await cosaSiVede();
		expect(visto).not.toMatch(/connessione rifiutata|Connection refused|os error/);
		await foto('riaperta-propone-di-nuovo');
	});
});
