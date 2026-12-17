import { test, expect, beforeEach } from 'vitest';
import { ui } from '../src/lib/lavoro/stato.svelte';
import { preferences } from '../src/lib/preferences.svelte';

/**
 * #418: il risultato nascosto (Ctrl B, «Mostra solo la chat») e la larghezza della chat si ricordano; un contenuto nuovo
 * non riapre il risultato nascosto ma accende il segno su «La pagina»; chiedere di vedere (un file, la pagina) lo riapre; il
 * telefono non cambia. Le chiavi sono quelle che `app.html` legge prima del primo disegno.
 */

beforeEach(() => {
	localStorage.clear();
	preferences.setRisultatoNascosto(false);
	preferences.setColonnaChat(null);
	ui.stretta = false;
	ui.novitaRisultato = false;
	ui.richiestaRisultato = 0;
});

test("il risultato nascosto si ricorda fra un avvio e l'altro, con la chiave che legge app.html", () => {
	preferences.setRisultatoNascosto(true);
	expect(localStorage.getItem('reasonance-risultato')).toBe('nascosto');
	preferences.risultatoNascosto = false; // un altro avvio: si rilegge
	preferences.init();
	expect(preferences.risultatoNascosto).toBe(true);
	preferences.setRisultatoNascosto(false);
	expect(localStorage.getItem('reasonance-risultato')).toBeNull();
});

test('la larghezza della chat si ricorda in rem, e la misura di serie cancella il ricordo', () => {
	preferences.setColonnaChat(33.5);
	expect(localStorage.getItem('reasonance-colonna')).toBe('33.500');
	preferences.colonnaChat = null;
	preferences.init();
	expect(preferences.colonnaChat).toBe(33.5);
	preferences.setColonnaChat(null);
	expect(localStorage.getItem('reasonance-colonna')).toBeNull();
	expect(preferences.colonnaChat).toBeNull();
});

test("un ricordo sporco non rompe l'avvio: la misura di serie", () => {
	localStorage.setItem('reasonance-colonna', 'molto larga');
	localStorage.setItem('reasonance-risultato', 'forse');
	preferences.init();
	expect(preferences.colonnaChat).toBeNull();
	expect(preferences.risultatoNascosto).toBe(false);
});

test('col risultato visibile un contenuto nuovo si apre come sempre e non accende niente', () => {
	expect(ui.contenutoNuovoPerIlRisultato()).toBe('apri');
	expect(ui.novitaRisultato).toBe(false);
});

test('col risultato nascosto un contenuto nuovo accende il segno e NON riapre', () => {
	preferences.setRisultatoNascosto(true);
	const richieste = ui.richiestaRisultato;
	expect(ui.contenutoNuovoPerIlRisultato()).toBe('novita');
	expect(ui.novitaRisultato).toBe(true);
	expect(ui.richiestaRisultato).toBe(richieste); // nessuna richiesta di riaprire
	expect(preferences.risultatoNascosto).toBe(true); // e resta nascosto
});

test('chi chiede di vedere (un file, la pagina) riapre il risultato nascosto', () => {
	preferences.setRisultatoNascosto(true);
	ui.chiediRisultato();
	expect(ui.richiestaRisultato).toBe(1);
	ui.chiediRisultato();
	expect(ui.richiestaRisultato).toBe(2);
});

test('col risultato visibile chiedere di vedere non chiede niente: è già lì', () => {
	ui.chiediRisultato();
	expect(ui.richiestaRisultato).toBe(0);
});

test('il telefono non cambia: niente segno, niente richiesta, la scelta resta ricordata', () => {
	preferences.setRisultatoNascosto(true);
	ui.stretta = true;
	expect(ui.contenutoNuovoPerIlRisultato()).toBe('niente');
	expect(ui.novitaRisultato).toBe(false);
	ui.chiediRisultato();
	expect(ui.richiestaRisultato).toBe(0);
	expect(preferences.risultatoNascosto).toBe(true);
});
