import { test, expect, beforeEach, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { expectNoA11yViolations } from '@reasonance/a11y';
import AvvisoAggiornamento from '../src/lib/interfaccia/AvvisoAggiornamento.svelte';
import Avvisi from '../src/lib/interfaccia/avvisi/Avvisi.svelte';
import { avvisi, avvisiSopra } from '../src/lib/avvisi.svelte';
import { svuotaRegistro } from '../src/lib/registro.svelte';
import { ui } from '../src/lib/lavoro/stato.svelte';
import { aggiornamenti } from '../src/lib/shell/aggiornamenti.svelte';

/**
 * L'avviso dell'aggiornamento (#331; `interfaccia/AvvisoAggiornamento.svelte`; design system `percorso-v1.5.1`,
 * #aggiornamento): un avviso **fermo** nella pila degli avvisi (`Avvisi.svelte`), che parla solo quando c'è qualcosa da
 * fare — disponibile («Aggiorna», «Più tardi»), in arrivo se l'ha chiesto la persona (senza comandi: non si
 * interrompe), pronto («Riavvia adesso», primario, e «Alla chiusura»), fallito durante il download («Riprova», «Vedi i
 * dettagli») —; non ha la ×, Esc non lo chiude, non va via da solo. La logica è in tests/aggiornamenti.test.ts; qui ciò
 * che si vede.
 */
/** L'avviso con la pila che lo disegna. */
async function mostra() {
	await render(Avvisi);
	await render(AvvisoAggiornamento);
	return page;
}
const fermo = () => document.querySelector<HTMLElement>('.avviso[data-fermo]');
// La finestra di Tauri, finta: su Windows l'aggiornamento pronto si installa quando la si chiude.
// ⚠️ Fedele a Tauri, e il punto è questo (#409): `onCloseRequested` aggiunge UN gestore e dà indietro la funzione che toglie
// SOLO quello (l'`unlisten`), non «il gestore». Prima la finta teneva un gestore solo e la sua rimozione lo azzerava: se
// il gestore della prova di prima arrivava dopo la fine di quella (l'`import()` della finestra e la registrazione sono
// asincroni, e sotto carico durano abbastanza da scavalcare due prove) e veniva tolto quando quello della prova di adesso
// c'era già, spariva anche il suo: `waitFor` aspettava cinque secondi un gestore che non sarebbe mai tornato.
const finestra = vi.hoisted(() => {
	type Chiusura = (e: { preventDefault: () => void }) => Promise<void>;
	const f = {
		/** I gestori che ci sono adesso. */
		vivi: new Set<Chiusura>(),
		/** Quante registrazioni sono partite. */
		chiamate: 0,
		/** Se c'è, la registrazione finisce solo quando la prova la lascia finire: un'IPC lenta, come sotto carico. */
		trattenuta: null as null | Promise<void>,
		distrutta: 0,
		/** L'ultimo gestore registrato e ancora vivo. */
		get chiusura(): Chiusura | null {
			return [...f.vivi].at(-1) ?? null;
		}
	};
	return f;
});
vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({
		onCloseRequested: async (
			f: (e: { preventDefault: () => void }) => Promise<void>
		): Promise<() => void> => {
			finestra.chiamate++;
			await finestra.trattenuta;
			finestra.vivi.add(f);
			return () => void finestra.vivi.delete(f);
		},
		destroy: async () => {
			finestra.distrutta++;
		}
	})
}));

const agg = aggiornamenti(() => false);
const novita = { versione: '2.1.0', attuale: '2.0.0', note: 'Il campo che cresce' };

beforeEach(() => {
	avvisi.splice(0, avvisi.length);
	svuotaRegistro();
	agg.fase = 'fermo';
	agg.novita = null;
	agg.errore = '';
	agg.erroreInScarico = false;
	agg.scaricoChiesto = false;
	agg.avvisoChiuso = false;
	agg.siApplicaAllaChiusura = false;
	finestra.vivi.clear();
	finestra.chiamate = 0;
	finestra.trattenuta = null;
	finestra.distrutta = 0;
	document.documentElement.dataset.movimento = 'ridotto';
	return () => {
		delete document.documentElement.dataset.movimento;
	};
});

test('niente da dire: nessun avviso (anche a controllo fatto e «aggiornato»)', async () => {
	await mostra();
	expect(fermo()).toBeNull();
	agg.fase = 'aggiornato';
	await new Promise((r) => setTimeout(r, 20));
	expect(fermo()).toBeNull();
});

test('disponibile: la versione nuova e quella di adesso, con le note; «Aggiorna» scarica su richiesta', async () => {
	const scarica = vi.spyOn(agg, 'scarica').mockResolvedValue();
	const screen = await mostra();
	agg.novita = novita;
	agg.fase = 'disponibile';
	await expect.element(screen.getByText("C'è Reasonance 2.1.0")).toBeVisible();
	await expect.element(screen.getByText('Hai la 2.0.0 · Il campo che cresce')).toBeVisible();
	// fermo: un alert, senza ×, che non va via da solo
	expect(fermo()?.getAttribute('role')).toBe('alert');
	expect(fermo()?.querySelector('.avviso__chiudi')).toBeNull();
	await expect.element(screen.getByRole('button', { name: 'Più tardi' })).toBeVisible();
	await expectNoA11yViolations(document.body);
	await screen.getByRole('button', { name: 'Aggiorna' }).click();
	expect(scarica).toHaveBeenCalledWith(true);
	scarica.mockRestore();
});

test('in arrivo chiesto dalla persona: dice che controlla la firma, e non si chiude a metà', async () => {
	const screen = await mostra();
	agg.novita = novita;
	agg.fase = 'scarico';
	await new Promise((r) => setTimeout(r, 20));
	// scaricato da solo (automatici): resta muto finché non è pronto
	expect(screen.getByText(/Scarico Reasonance/).query()).toBeNull();
	agg.scaricoChiesto = true;
	await expect.element(screen.getByText('Scarico Reasonance 2.1.0…')).toBeVisible();
	await expect.element(screen.getByText('Controllo la firma prima di installarla.')).toBeVisible();
	expect(screen.getByRole('button', { name: 'Più tardi' }).query()).toBeNull();
});

test('pronto: «Riavvia adesso»; su Windows dice che si installa alla chiusura', async () => {
	const riavvia = vi.spyOn(agg, 'riavvia').mockResolvedValue();
	const screen = await mostra();
	agg.novita = novita;
	agg.fase = 'pronto';
	await expect.element(screen.getByText('Aggiornamento pronto')).toBeVisible();
	await expect.element(screen.getByText(/Le bozze si salvano prima di riavviare/)).toBeVisible();
	agg.siApplicaAllaChiusura = true;
	await expect.element(screen.getByText(/Si installa quando chiudi l'app/)).toBeVisible();
	await expect.element(screen.getByRole('button', { name: 'Alla chiusura' })).toBeVisible();
	expect(screen.getByRole('button', { name: 'Riavvia adesso' }).element().className).toContain(
		'comando--primario'
	);
	await screen.getByRole('button', { name: 'Riavvia adesso' }).click();
	expect(riavvia).toHaveBeenCalled();
	riavvia.mockRestore();
});

test('Windows: con una versione pronta, chiudere l’app la installa e poi chiude davvero', async () => {
	const applica = vi.spyOn(agg, 'applicaAllaChiusura').mockResolvedValue();
	await mostra();
	agg.novita = novita;
	agg.siApplicaAllaChiusura = true;
	agg.fase = 'pronto';
	// sotto carico (collaudo intero) l'`import()` della finestra e la registrazione arrivano dopo più di un secondo, il
	// tempo d'attesa normale di waitFor: l'attesa lunga è per questo; la corsa fra due prove è la prova che segue
	await vi.waitFor(() => expect(finestra.chiusura).not.toBeNull(), { timeout: 5000 });
	let fermata = false;
	await finestra.chiusura!({ preventDefault: () => (fermata = true) });
	expect(fermata).toBe(true);
	expect(applica).toHaveBeenCalled();
	expect(finestra.distrutta).toBe(1);
	// senza versione pronta il gestore se ne va: ogni chiusura non deve passare da qui
	agg.fase = 'aggiornato';
	await vi.waitFor(() => expect(finestra.chiusura).toBeNull(), { timeout: 5000 });
	applica.mockRestore();
});

// #409: sotto carico la registrazione del gestore (un `import()` e un'IPC) finisce dopo la prova che l'ha chiesta. Qui la
// si trattiene apposta, così la corsa c'è sempre e non solo a macchina carica: il componente è tolto mentre la sua
// registrazione è ancora in volo, e un altro la chiede; quando finiscono, il vecchio non deve restare (chiuderebbe
// l'app come se ci fosse una versione pronta) e non deve portarsi via il nuovo.
test('Windows: un gestore che arriva tardi da un componente già tolto non resta e non cancella quello di adesso', async () => {
	const applica = vi.spyOn(agg, 'applicaAllaChiusura').mockResolvedValue();
	let rilascia!: () => void;
	finestra.trattenuta = new Promise<void>((r) => (rilascia = r));
	await mostra();
	agg.novita = novita;
	agg.siApplicaAllaChiusura = true;
	agg.fase = 'pronto';
	await vi.waitFor(() => expect(finestra.chiamate).toBe(1), { timeout: 5000 });
	agg.fase = 'aggiornato'; // il primo è tolto con la registrazione ancora in volo
	await new Promise((r) => setTimeout(r, 20));
	agg.fase = 'pronto'; // …e ne parte un altro
	await vi.waitFor(() => expect(finestra.chiamate).toBe(2), { timeout: 5000 });
	rilascia(); // adesso arrivano tutti e due, il vecchio per primo
	await vi.waitFor(() => expect(finestra.vivi.size).toBe(1), { timeout: 5000 });
	await new Promise((r) => setTimeout(r, 50));
	expect(finestra.vivi.size, 'resta solo il gestore di adesso').toBe(1);
	await finestra.chiusura!({ preventDefault() {} });
	expect(applica).toHaveBeenCalledTimes(1);
	agg.fase = 'aggiornato';
	await vi.waitFor(() => expect(finestra.vivi.size).toBe(0), { timeout: 5000 });
	applica.mockRestore();
});

test('fallito durante il download: la frase breve, «Riprova» e «Vedi i dettagli» (il registro); un controllo fallito resta muto', async () => {
	const scarica = vi.spyOn(agg, 'scarica').mockResolvedValue();
	const screen = await mostra();
	agg.novita = novita;
	agg.errore = 'firma non valida';
	agg.fase = 'errore';
	await new Promise((r) => setTimeout(r, 20));
	expect(screen.getByText(/non è riuscito/).query(), 'errore del controllo: silenzio').toBeNull();
	agg.erroreInScarico = true;
	await expect.element(screen.getByText("L'aggiornamento a 2.1.0 non è riuscito")).toBeVisible();
	// D23: il motivo vero non sta sull'avviso
	expect(fermo()?.textContent).not.toContain('firma non valida');
	expect(fermo()?.hasAttribute('data-errore')).toBe(true);
	await screen.getByRole('button', { name: 'Riprova' }).click();
	expect(scarica).toHaveBeenCalledWith(true);
	scarica.mockRestore();
	agg.erroreRegistro = 42;
	await screen.getByRole('button', { name: 'Vedi i dettagli' }).click();
	expect(ui.impostazioni).toMatchObject({ aperta: true, sezione: 'registro' });
	expect(ui.registroVerso).toBe(42);
	ui.impostazioni = { aperta: false, sezione: 'ai' };
	ui.registroVerso = null;
});

test('«Più tardi» lo chiude', async () => {
	const screen = await mostra();
	agg.novita = novita;
	agg.fase = 'disponibile';
	await screen.getByRole('button', { name: 'Più tardi' }).click();
	expect(agg.avvisoChiuso).toBe(true);
	await expect.element(screen.getByText("C'è Reasonance 2.1.0")).not.toBeInTheDocument();
});

// #376: l'avviso dell'aggiornamento resta finché la persona non sceglie, e copriva il campo della domanda con Invia.
// Regola del sistema: ciò che è segnato con `use:avvisiSopra` non si copre; gli sta sopra.
test('non copre il campo della domanda: gli sta sopra', async () => {
	const campo = document.createElement('form');
	campo.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;height:110px';
	document.body.append(campo);
	const segno = avvisiSopra(campo);
	try {
		const screen = await mostra();
		agg.novita = novita;
		agg.fase = 'disponibile';
		await expect.element(screen.getByText("C'è Reasonance 2.1.0")).toBeVisible();
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		// la pila sta in alto (design system, .avviso): il campo resta libero
		const a = fermo()!.getBoundingClientRect();
		expect(a.bottom).toBeLessThanOrEqual(campo.getBoundingClientRect().top);
	} finally {
		segno.destroy();
		campo.remove();
	}
});
