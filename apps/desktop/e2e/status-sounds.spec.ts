import { test, expect } from '@playwright/test';
import { chiudiImpostazioni, impostazioni, invia } from './aiuti';

// I suoni di stato (#81): l'interruttore «Suoni quando l'AI finisce o si ferma» (Impostazioni → Voce e lettura) resta dopo un reload, e
// con i suoni accesi un suono (Web Audio) parte a fine risposta; spenti, non nasce nessun AudioContext.
//
// ⚠️ #277 — lo stub qui sotto SIMULA la regola dell'autoplay, non la aggira: il contesto nasce sospeso fuori da un
// gesto e `resume()` viene rifiutato, come fanno WebKitGTK e Chromium. Con un contesto sempre `running` il difetto
// («i suoni sono attivi e non si sentono») sarebbe irraggiungibile per costruzione.

const AUDIO_STUB = () => {
	const w = window as unknown as {
		__osc: number;
		__picco: number;
		__audio: boolean;
		__stato: () => string | null;
	};
	w.__osc = 0;
	// il livello più alto a cui un inviluppo di guadagno sale: un suono che parte con guadagno zero «suona» e non si sente (#277)
	w.__picco = 0;
	w.__audio = false;
	// Lo stato si specchia qui invece di tenersi un riferimento all'istanza (eslint vieta di
	// aliasare `this`, e a noi basta sapere com'è finito il contesto).
	let stato: string | null = null;
	w.__stato = () => stato;

	// Il gesto utente è reale: Chromium espone `navigator.userActivation`. `__gestoScaduto` finge un turno più lungo dei
	// 5 s in cui Chromium considera ancora valido l'ultimo gesto.
	const dentroUnGesto = () =>
		!(window as unknown as { __gestoScaduto?: boolean }).__gestoScaduto &&
		Boolean(
			(navigator as unknown as { userActivation?: { isActive: boolean } }).userActivation?.isActive
		);

	class FakeParam {
		value = 0;
		setValueAtTime() {}
		exponentialRampToValueAtTime(livello: number) {
			w.__picco = Math.max(w.__picco, livello);
		}
	}
	class FakeNode {
		frequency = new FakeParam();
		gain = new FakeParam();
		type = 'sine';
		connect(n: unknown) {
			return n;
		}
		start() {
			w.__osc++;
		}
		stop() {}
	}
	class FakeCtx {
		state: string;
		currentTime = 0;
		destination = {};
		constructor() {
			w.__audio = true;
			// Fuori da un gesto il contesto nasce SOSPESO: è la policy vera.
			this.state = dentroUnGesto() ? 'running' : 'suspended';
			stato = this.state;
		}
		resume() {
			if (!dentroUnGesto()) {
				return Promise.reject(new Error('autoplay: serve un gesto utente'));
			}
			this.state = 'running';
			stato = 'running';
			return Promise.resolve();
		}
		// il riposo: addormentato, si risveglia con le stesse regole di sopra
		suspend() {
			this.state = 'suspended';
			stato = 'suspended';
			return Promise.resolve();
		}
		createOscillator() {
			return new FakeNode();
		}
		createGain() {
			return new FakeNode();
		}
	}
	(window as unknown as { AudioContext: unknown }).AudioContext = FakeCtx;
};

const suoni = (page: import('@playwright/test').Page) =>
	page
		.getByRole('dialog', { name: 'Impostazioni' })
		.getByRole('switch', { name: "Suoni quando l'AI finisce o si ferma" });

test("«Suoni quando l'AI finisce o si ferma»: l'interruttore c'è e resta dopo un reload", async ({
	page
}) => {
	await page.goto('/');
	await impostazioni(page, 'Voce e lettura');
	await expect(suoni(page)).not.toBeChecked(); // di serie spenti
	await suoni(page).check();
	await expect(page.evaluate(() => localStorage.getItem('reasonance-sound'))).resolves.toBe('true');
	await page.reload();
	await impostazioni(page, 'Voce e lettura');
	await expect(suoni(page)).toBeChecked();
});

test('suoni accesi: un suono parte a fine risposta', async ({ page }) => {
	await page.addInitScript(AUDIO_STUB);
	await page.addInitScript(() => localStorage.setItem('reasonance-sound', 'true'));
	await page.goto('/');
	await invia(page, 'Ciao, crea qualcosa.');
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { __osc: number }).__osc))
		.toBeGreaterThan(0);
});

test('suoni spenti (di serie): nessun AudioContext creato', async ({ page }) => {
	await page.addInitScript(AUDIO_STUB);
	await page.goto('/');
	await invia(page, 'Ciao, crea qualcosa.');
	expect(await page.evaluate(() => (window as unknown as { __audio: boolean }).__audio)).toBe(
		false
	);
});

test('#277 il gesto che ACCENDE i suoni è quello che li sblocca', async ({ page }) => {
	// il difetto: il `pointerdown` del clic sull'interruttore arrivava quando la preferenza era ancora spenta e lo
	// sblocco slittava a un gesto successivo che poteva non arrivare mai
	await page.addInitScript(AUDIO_STUB);
	await page.goto('/');
	await impostazioni(page, 'Voce e lettura');
	await suoni(page).check();
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { __audio: boolean }).__audio))
		.toBe(true);
	const stato = await page.evaluate(() =>
		(window as unknown as { __stato: () => string }).__stato()
	);
	expect(stato, "l'audio non è stato sbloccato dal gesto che ha acceso i suoni (#277)").toBe(
		'running'
	);
});

test('#277 accesi i suoni, quello di fine turno si sente davvero', async ({ page }) => {
	await page.addInitScript(AUDIO_STUB);
	await page.goto('/');
	await impostazioni(page, 'Voce e lettura');
	await suoni(page).check();
	await chiudiImpostazioni(page);
	await invia(page, 'Ciao, crea qualcosa.');
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { __osc: number }).__osc), {
			message: 'nessun oscillatore avviato: il turno è finito in silenzio (#277)'
		})
		.toBeGreaterThan(0);
	// non solo «un oscillatore è partito»: il suono ha un volume che si sente (il difetto era «suona ma non si sente»)
	expect(
		await page.evaluate(() => (window as unknown as { __picco: number }).__picco),
		'il suono parte con guadagno zero: partirebbe nel vuoto (#277)'
	).toBeGreaterThan(0.01);
});

test('a riposo il motore audio dorme, e il turno dopo suona lo stesso (§15, regola 12)', async ({
	page
}) => {
	// con la regola dell'autoplay più severa: risvegliarlo fuori da un gesto è rifiutato, quindi lo sveglia l'invio
	await page.addInitScript(AUDIO_STUB);
	await page.goto('/');
	await impostazioni(page, 'Voce e lettura');
	await suoni(page).check();
	await chiudiImpostazioni(page);
	const osc = () => page.evaluate(() => (window as unknown as { __osc: number }).__osc);
	const stato = () =>
		page.evaluate(() => (window as unknown as { __stato: () => string }).__stato());
	await invia(page, 'Ciao, crea qualcosa.');
	await expect.poll(osc).toBeGreaterThan(0);
	await expect
		.poll(stato, { timeout: 5000, message: 'finito il turno, il contesto audio resta acceso' })
		.toBe('suspended');
	const prima = await osc();
	await invia(page, 'Ancora una cosa.', { aspetta: false });
	// i turni veri durano più dei 5 s in cui il gesto dell'invio vale ancora: lo si fa scadere subito, così il suono di
	// fine trova il motore sveglio solo se è stato l'invio a svegliarlo
	await page.evaluate(
		() => ((window as unknown as { __gestoScaduto: boolean }).__gestoScaduto = true)
	);
	await expect
		.poll(osc, { message: 'addormentato, il suono del turno dopo non parte' })
		.toBeGreaterThan(prima);
});
