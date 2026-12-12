import { test, expect, type Page } from '@playwright/test';
import { pilotSource } from '../src/lib/preview/pilot';

/**
 * L'agente pilota l'anteprima (#249, chiude il buco di #205).
 *
 * ⚠️ REGOLA DI QUESTO FILE: si guida la pagina **solo** attraverso il pilota, cioè con JavaScript
 * dentro la pagina — MAI con `page.click()`/`page.fill()` di Playwright. Quelli generano eventi
 * *trusted* via protocollo e misurerebbero Playwright, non il nostro bridge: un verde che non
 * dimostra niente. Qui l'unica cosa che tocca la pagina è ciò che toccherà anche l'agente.
 *
 * Le pagine sono servite da `page.route`, che le inietta come fa il nostro proxy (`static-server`
 * inietta il bridge in OGNI html servito): così la navigazione multi-pagina è vera.
 */

const PAGINE: Record<string, string> = {
	'/': `<!doctype html><meta charset="utf-8"><title>Accesso</title>
    <h1>Accedi</h1>
    <form action="/app-di-prova/profilo" method="GET">
      <label for="u">Nome utente</label><input id="u" name="u" />
      <label for="p">Password</label><input id="p" type="password" />
      <button type="submit">Entra</button>
    </form>
    <button id="spento" disabled>Non disponibile</button>
    <button id="tardi" onclick="setTimeout(()=>{const d=document.createElement('div');d.setAttribute('role','alert');d.textContent='Salvato!';document.body.appendChild(d)},400)">Salva</button>
    <input type="file" id="file" aria-label="Allega" />
    <div id="upesito"></div>
    <script>
      document.getElementById('file').addEventListener('change', (e) => {
        const f = e.target.files[0];
        if (!f) return;
        const r = new FileReader();
        r.onload = () => { document.getElementById('upesito').textContent = f.name + ':' + r.result; };
        r.readAsText(f);
      });
    </script>
    <div aria-hidden="true"><button>Fantasma</button></div>
    <div style="display:none"><button>Invisibile</button></div>`,
	'/profilo': `<!doctype html><meta charset="utf-8"><title>Profilo</title>
    <h1>Il tuo profilo</h1><p id="ciao">Bentornato</p>
    <a href="/app-di-prova/fine">Continua</a>`,
	'/fine': `<!doctype html><meta charset="utf-8"><title>Fine</title>
    <h1>Completato</h1><p>Il flusso è finito.</p>`
};

/** Riproduce il proxy: serve le pagine e inietta il pilota in ognuna. */
async function apriApp(page: Page): Promise<void> {
	await page.route('**/app-di-prova/**', async (route) => {
		const url = new URL(route.request().url());
		const path = url.pathname.replace('/app-di-prova', '') || '/';
		const corpo = PAGINE[path];
		if (!corpo) return route.fulfill({ status: 404, body: 'non trovata' });
		await route.fulfill({ status: 200, contentType: 'text/html', body: corpo });
	});

	// Come il proxy: lo script entra in OGNI pagina, anche in quelle raggiunte navigando.
	// (Il pilota risponde su `window.parent`; senza iframe, `parent === window` → arriva a noi.)
	await page.addInitScript(
		pilotSource +
			`;window.__pilota = (azione) => new Promise((res) => {
        const id = 'x' + Math.random();
        const on = (e) => {
          if (e.data && e.data.source === 'reasonance-pilot-evt' && e.data.id === id) {
            window.removeEventListener('message', on); res(e.data);
          }
        };
        window.addEventListener('message', on);
        window.postMessage({ source: 'reasonance-pilot-cmd', id, azione }, '*');
      });`
	);
	await page.goto(`http://localhost:${process.env.E2E_PORTA || '1420'}/app-di-prova/`);
}

type Esito = { ok: boolean; dati?: string; errore?: string };
const pilota = (page: Page, azione: unknown): Promise<Esito> =>
	page.evaluate(
		(a) => (window as never as { __pilota: (a: unknown) => Promise<Esito> }).__pilota(a),
		azione
	);

test('«guarda»: la pagina arriva al modello come ruolo + nome, non come DOM', async ({ page }) => {
	await apriApp(page);
	const r = await pilota(page, { tipo: 'guarda' });
	expect(r.ok).toBe(true);
	const albero = r.dati!;

	// Ciò che un utente vede e può azionare, con un riferimento stabile.
	expect(albero).toContain('page "Accesso"');
	expect(albero).toMatch(/@e\d+ heading "Accedi"/);
	expect(albero).toMatch(/@e\d+ textbox "Nome utente"/); // nome preso dalla <label for>
	expect(albero).toMatch(/@e\d+ button "Entra"/);
	expect(albero).toContain('(disabled)'); // lo stato è informazione per il modello, in inglese (#264)

	// Ciò che un utente NON vede non deve esistere per l'agente.
	expect(albero).not.toContain('Fantasma'); // aria-hidden
	expect(albero).not.toContain('Invisibile'); // display:none

	// Economia: l'albero è una manciata di righe, non il DOM.
	expect(albero.split('\n').length).toBeLessThan(15);
});

test('«scrivi» e «clicca»: gli eventi sintetici bastano — il campo si compila davvero', async ({
	page
}) => {
	await apriApp(page);
	const albero = (await pilota(page, { tipo: 'guarda' })).dati!;
	const refUtente = albero.match(/@(e\d+) textbox "Nome utente"/)![1];

	const scritto = await pilota(page, { tipo: 'scrivi', ref: refUtente, testo: 'marta' });
	expect(scritto.ok).toBe(true);

	// Il valore è DAVVERO nel campo (non solo "dichiarato" dal nostro esito).
	expect(await page.locator('#u').inputValue()).toBe('marta');

	// E si rivede nell'albero: il modello può verificare da sé ciò che ha fatto.
	expect((await pilota(page, { tipo: 'guarda' })).dati).toContain('[value: "marta"]');
});

test('workflow su TRE pagine: il pilota sopravvive alle navigazioni', async ({ page }) => {
	await apriApp(page);

	// 1) compila e invia il form → la pagina NAVIGA per davvero
	const a1 = (await pilota(page, { tipo: 'guarda' })).dati!;
	await pilota(page, {
		tipo: 'scrivi',
		ref: a1.match(/@(e\d+) textbox "Nome utente"/)![1],
		testo: 'gi'
	});
	await pilota(page, { tipo: 'clicca', ref: a1.match(/@(e\d+) button "Entra"/)![1] });
	await page.waitForURL('**/profilo**');

	// 2) il pilota è vivo nella pagina nuova (il proxy l'ha re-iniettato)
	const a2 = (await pilota(page, { tipo: 'guarda' })).dati!;
	expect(a2).toContain('page "Profilo"');
	expect(a2).toMatch(/@e\d+ link "Continua"/);

	// 3) avanti fino in fondo
	await pilota(page, { tipo: 'clicca', ref: a2.match(/@(e\d+) link "Continua"/)![1] });
	await page.waitForURL('**/fine');
	expect((await pilota(page, { tipo: 'leggi' })).dati).toContain('Il flusso è finito');
});

test('«carica»: inietta un file in un input file (il muro isTrusted si aggira)', async ({
	page
}) => {
	await apriApp(page);
	const albero = (await pilota(page, { tipo: 'guarda' })).dati!;
	const ref = albero.match(/@(e\d+) file "Allega"/)![1];

	const esito = await pilota(page, {
		tipo: 'carica',
		ref,
		nome: 'nota.txt',
		contenuto: 'ciao upload'
	});
	expect(esito.ok).toBe(true);

	// Il file è arrivato DAVVERO all'app: nome + contenuto riletti dal suo handler `change`.
	await expect(page.locator('#upesito')).toHaveText('nota.txt:ciao upload');
});

test('«aspetta» rete-quieta: attende che la pagina smetta di parlare col server', async ({
	page
}) => {
	// Endpoint che risponde DOPO 400ms: mentre la richiesta è in volo, la rete non è quieta.
	await page.route('**/lento-net', async (route) => {
		await new Promise((r) => setTimeout(r, 400));
		await route.fulfill({ status: 200, body: 'ok' });
	});
	await apriApp(page);

	const t0 = Date.now();
	// Parte una fetch lenta, POI si aspetta la rete quieta.
	await page.evaluate(() => {
		void fetch('/lento-net').catch(() => {});
	});
	const esito = await pilota(page, { tipo: 'aspetta', rete: true, msMax: 5000 });
	const dt = Date.now() - t0;
	expect(esito.ok).toBe(true);
	expect(esito.dati).toContain('network idle');
	// Ha aspettato la richiesta in volo (400ms) PIÙ la finestra di quiete (500ms): non ha risolto
	// subito, e non prima che la fetch tornasse.
	expect(dt).toBeGreaterThanOrEqual(850);
});

test('«aspetta»: sta dietro a ciò che compare dopo, invece di sperare', async ({ page }) => {
	await apriApp(page);
	const albero = (await pilota(page, { tipo: 'guarda' })).dati!;
	await pilota(page, { tipo: 'clicca', ref: albero.match(/@(e\d+) button "Salva"/)![1] });

	// L'avviso arriva dopo 400ms: senza attesa, il modello leggerebbe la pagina troppo presto.
	const atteso = await pilota(page, { tipo: 'aspetta', testo: 'Salvato!', msMax: 3000 });
	expect(atteso.ok).toBe(true);
	expect(atteso.dati).toContain('Salvato!');
});

test('quando NON può, lo dice: niente successi inventati', async ({ page }) => {
	await apriApp(page);
	const albero = (await pilota(page, { tipo: 'guarda' })).dati!;

	// Elemento disabilitato: un utente non potrebbe cliccarlo, e nemmeno l'agente.
	const spento = albero.match(/@(e\d+) button "Non disponibile"/)![1];
	const rifiutato = await pilota(page, { tipo: 'clicca', ref: spento });
	expect(rifiutato.ok).toBe(false);
	expect(rifiutato.errore).toContain('is disabled');

	// Riferimento inventato → errore che dice cosa fare, non un crash muto.
	const inesistente = await pilota(page, { tipo: 'clicca', ref: 'e999' });
	expect(inesistente.ok).toBe(false);
	expect(inesistente.errore).toContain('browser_snapshot'); // il modello conosce gli strumenti, non le azioni interne

	// Attesa scaduta: DEVE fallire. Se qui uscisse ok, l'agente racconterebbe test mai riusciti.
	const scaduta = await pilota(page, { tipo: 'aspetta', testo: 'mai visto', msMax: 400 });
	expect(scaduta.ok).toBe(false);
	expect(scaduta.errore).toContain('Do NOT assume the action succeeded');
});
