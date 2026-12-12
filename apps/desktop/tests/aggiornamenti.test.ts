/**
 * Lo store degli aggiornamenti automatici (#331), con un motore finto: che cosa scarica da solo,
 * che cosa aspetta l'utente, e che non faccia mai due cose insieme.
 */
import { test, expect, vi } from 'vitest';
import { Aggiornamenti, type Motore, type Novita } from '../src/lib/shell/aggiornamenti.svelte';

const NUOVA: Novita = { versione: '0.0.44', attuale: '0.0.43', note: '' };

function motoreFinto(novita: Novita | null = NUOVA) {
	const m = {
		novita,
		controlla: vi.fn(async () => m.novita),
		scarica: vi.fn(async () => {}),
		applica: vi.fn(async () => {})
	};
	return m;
}

function store(m: Motore, automatici = true) {
	return new Aggiornamenti(
		async () => m,
		() => automatici
	);
}

const attesa = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('con gli automatici accesi scarica da sola e si ferma a «pronto», senza riavviare', async () => {
	const m = motoreFinto();
	const a = store(m);
	await a.controlla();
	expect(a.fase).toBe('pronto');
	expect(m.scarica).toHaveBeenCalledTimes(1);
	expect(m.applica).not.toHaveBeenCalled();
	expect(a.scaricoChiesto).toBe(false);
});

test('con gli automatici spenti avvisa e aspetta: scarica solo se l’utente lo chiede', async () => {
	const m = motoreFinto();
	const a = store(m, false);
	await a.controlla();
	expect(a.fase).toBe('disponibile');
	expect(m.scarica).not.toHaveBeenCalled();
	await a.scarica(true);
	expect(a.fase).toBe('pronto');
	expect(a.scaricoChiesto).toBe(true);
});

test('«Riavvia adesso» applica solo ciò che è pronto', async () => {
	const m = motoreFinto();
	const a = store(m, false);
	await a.controlla();
	await a.riavvia();
	expect(m.applica).not.toHaveBeenCalled();
	await a.scarica(true);
	await a.riavvia();
	expect(m.applica).toHaveBeenCalledTimes(1);
});

test('mai due controlli insieme, e niente controlli quando la versione nuova è già pronta', async () => {
	const m = motoreFinto();
	const a = store(m);
	await Promise.all([a.controlla(), a.controlla(), a.controlla()]);
	expect(m.controlla).toHaveBeenCalledTimes(1);
	await a.controlla();
	expect(m.controlla).toHaveBeenCalledTimes(1);
	expect(m.scarica).toHaveBeenCalledTimes(1);
});

test('già aggiornato: nessun download', async () => {
	const m = motoreFinto(null);
	const a = store(m);
	await a.controlla();
	expect(a.fase).toBe('aggiornato');
	expect(a.ultimoControllo).toBeTypeOf('number');
	expect(m.scarica).not.toHaveBeenCalled();
});

test('un controllo fallito è silenzioso; un download fallito si dice', async () => {
	const m = motoreFinto();
	m.controlla.mockRejectedValueOnce(new Error('rete assente'));
	const a = store(m);
	await a.controlla();
	expect(a.fase).toBe('errore');
	expect(a.erroreInScarico).toBe(false);

	m.scarica.mockRejectedValueOnce(new Error('firma NON verificata'));
	await a.controlla();
	expect(a.fase).toBe('errore');
	expect(a.erroreInScarico).toBe(true);
	expect(a.errore).toContain('firma');
});

test('l’avviso chiuso resta chiuso per la stessa versione e si riapre per una nuova', async () => {
	const m = motoreFinto();
	const a = store(m, false);
	await a.controlla();
	a.avvisoChiuso = true;
	await a.controlla();
	expect(a.avvisoChiuso).toBe(true);
	m.novita = { ...NUOVA, versione: '0.0.45' };
	await a.controlla();
	expect(a.avvisoChiuso).toBe(false);
});

test('ricontrolla da sola a intervalli finché l’app resta aperta', async () => {
	const m = motoreFinto(null);
	const a = store(m);
	a.avvia(40);
	a.avvia(40); // idempotente: un timer solo
	await attesa(130);
	a.ferma();
	const fatti = m.controlla.mock.calls.length;
	expect(fatti).toBeGreaterThanOrEqual(3);
	expect(fatti).toBeLessThanOrEqual(5);
	await attesa(100);
	expect(m.controlla.mock.calls.length).toBe(fatti);
});

test('prima di riavviare salva (le bozze), e solo dopo applica', async () => {
	const m = motoreFinto();
	const a = store(m);
	const ordine: string[] = [];
	a.primaDiRiavviare = async () => {
		ordine.push('salva');
		return true;
	};
	m.applica.mockImplementation(async () => {
		ordine.push('applica');
	});
	await a.controlla();
	await a.riavvia();
	expect(ordine).toEqual(['salva', 'applica']);
});

test('se le bozze non si salvano non riavvia, e «Riavvia adesso» resta pronto (#391)', async () => {
	const m = motoreFinto();
	const a = store(m);
	let salvate = false;
	a.primaDiRiavviare = async () => salvate;
	await a.controlla();
	await a.riavvia();
	expect(m.applica).not.toHaveBeenCalled();
	expect(a.fase).toBe('pronto');
	salvate = true;
	await a.riavvia();
	expect(m.applica).toHaveBeenCalledTimes(1);
});

test('alla chiusura installa anche se le bozze non si salvano: l’app si chiude comunque', async () => {
	const m = { ...motoreFinto(), applicaAllaChiusura: vi.fn(async () => {}) };
	const a = store(m);
	a.primaDiRiavviare = async () => false;
	await a.controlla();
	await a.applicaAllaChiusura();
	expect(m.applicaAllaChiusura).toHaveBeenCalledTimes(1);
});

test('alla chiusura (Windows): installa solo ciò che è pronto, dopo aver salvato', async () => {
	const ordine: string[] = [];
	const m = {
		...motoreFinto(),
		applicaAllaChiusura: vi.fn(async () => {
			ordine.push('installa');
		})
	};
	const a = store(m, false);
	a.primaDiRiavviare = async () => {
		ordine.push('salva');
		return true;
	};
	await a.controlla();
	expect(a.siApplicaAllaChiusura).toBe(true);
	await a.applicaAllaChiusura(); // disponibile, non scaricato: niente
	expect(m.applicaAllaChiusura).not.toHaveBeenCalled();
	await a.scarica(true);
	await a.applicaAllaChiusura();
	expect(ordine).toEqual(['salva', 'installa']);
});

test('un motore che non installa alla chiusura (Linux) non lo dichiara', async () => {
	const a = store(motoreFinto());
	await a.controlla();
	expect(a.siApplicaAllaChiusura).toBe(false);
});

test('installata dal gestore dei pacchetti (AUR): non controlla, non scarica, si ferma', async () => {
	const m = { ...motoreFinto(), gestitoDalSistema: true };
	const a = store(m);
	a.avvia(20);
	await attesa(80);
	expect(a.fase).toBe('gestito');
	expect(m.controlla).not.toHaveBeenCalled();
	expect(m.scarica).not.toHaveBeenCalled();
	await a.controlla();
	expect(m.controlla).not.toHaveBeenCalled();
});
