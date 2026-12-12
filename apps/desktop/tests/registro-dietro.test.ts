import { test, expect, beforeEach } from 'vitest';
import { ui } from '../src/lib/lavoro/stato.svelte';

// #392 (`percorso-v1.8.17`): il registro sale sopra Collega con le Impostazioni già aperte sotto; `ui.impostazioni.dietro` ricorda dov'erano,
// così chiudendo il registro `Impostazioni.svelte` le rimette sotto Collega invece di chiuderle. Senza Impostazioni sotto non c'è niente da ricordare.

beforeEach(() => {
	ui.collega = null;
	ui.impostazioni = { aperta: false, sezione: 'ai' };
});

test('Impostazioni sotto Collega: aprire il registro ricorda la sezione di prima', () => {
	ui.impostazioni = { aperta: true, sezione: 'ai' };
	ui.collega = 'claude';
	ui.apriRegistro(7, { sopra: true });
	expect(ui.impostazioni).toMatchObject({
		aperta: true,
		sezione: 'registro',
		sopra: 1,
		dietro: { sezione: 'ai' }
	});
	expect(ui.registroVerso).toBe(7);
});

test('la sezione e la chiave di prima restano quelle (la pagina di una chiave sotto Collega)', () => {
	ui.impostazioni = { aperta: true, sezione: 'chiave', chiave: 'anthropic' };
	ui.collega = 'claude';
	ui.apriRegistro(null, { sopra: true });
	expect(ui.impostazioni.dietro).toEqual({ sezione: 'chiave', chiave: 'anthropic' });
});

test('se il registro è già salito sopra, riaprirlo non cancella ciò che si ricordava', () => {
	ui.impostazioni = { aperta: true, sezione: 'voce' };
	ui.collega = 'codex';
	ui.apriRegistro(1, { sopra: true });
	ui.apriRegistro(2, { sopra: true });
	expect(ui.impostazioni.dietro).toEqual({ sezione: 'voce' });
	expect(ui.impostazioni.sopra).toBe(2);
});

test('senza le Impostazioni sotto (Collega dal primo avvio o da una scheda d’errore) non c’è niente da ricordare', () => {
	ui.collega = 'claude';
	ui.apriRegistro(3, { sopra: true });
	expect(ui.impostazioni.aperta).toBe(true);
	expect(ui.impostazioni.dietro).toBeUndefined();
});

test('senza Collega («Vedi i dettagli» dalle Impostazioni stesse) il registro è una sezione e chiudere chiude', () => {
	ui.impostazioni = { aperta: true, sezione: 'voce' };
	ui.apriRegistro(5);
	expect(ui.impostazioni).toMatchObject({
		sezione: 'registro',
		sopra: undefined,
		dietro: undefined
	});
});
