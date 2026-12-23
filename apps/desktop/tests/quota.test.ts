import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { RateLimitsEvent } from '@reasonance/transport-contract';
import { baseLocale, overwriteGetLocale } from '../src/lib/paraglide/runtime.js';

// Quanto resta dell'abbonamento (#354, `percorso-v1.8.39`): ciò che le CLI dicono dei loro limiti, per AI e per account, e come si dice.
// La forma dei dati è quella vera (Claude `rate_limit_event`, Codex `account/rateLimits/*`, verificate il 23/12/2026); i valori sono finti.

(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
const invoke = vi.fn<(cmd: string, args?: Record<string, unknown>) => Promise<unknown>>();
vi.mock('@tauri-apps/api/core', () => ({
	invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args),
	Channel: class {}
}));

const {
	quota,
	finestraDa,
	unisci,
	vive,
	leggiRicordate,
	leggiDetti,
	poco,
	finita,
	ETA_MASSIMA_SENZA_RINNOVO,
	MASSIMO_DETTI,
	aggiungiDetto,
	giaDetto
} = await import('../src/lib/transport/quota.svelte');
const {
	alle,
	percentuale,
	quandoFino,
	quandoTorna,
	rinnovoNudo,
	statoFerma,
	quandoMisurata,
	costoDellaRisposta,
	testoDellAvviso,
	nomeFinestra,
	restaDellaFinestra,
	annuncioDellaFinestra,
	creditiInParole,
	importo
} = await import('../src/lib/chat/quotaInParole');
const { costoTotale, oraDelLimite, spiegaErrore } = await import('../src/lib/chat/lavoro');

const NBSP = '\u00a0';
const al = (g: number, h = 12, min = 0, mese = 11, anno = 2026) =>
	new Date(anno, mese, g, h, min).getTime();
/** Le 15:00 di mercoledì 23 dicembre 2026. */
const ADESSO = al(23, 15);
const secondi = (ms: number) => Math.round(ms / 1000);

const evento = (
	windows: RateLimitsEvent['windows'],
	complete: boolean,
	extra: Partial<RateLimitsEvent> = {}
): RateLimitsEvent => ({
	type: 'rate_limits',
	id: 'e1',
	sessionId: 's',
	windows,
	complete,
	...extra
});

beforeEach(() => {
	invoke.mockReset();
	quota.azzera();
});
afterEach(() => overwriteGetLocale(() => baseLocale));

describe('le finestre: il nome viene dal tipo (Claude) o dalla durata (Codex)', () => {
	test('Claude: cinque ore e settimana; una settimana di un modello porta il modello', () => {
		expect(finestraDa({ kind: 'five_hour', usedPercent: 40, resetsAt: 1798081200 })).toMatchObject({
			tipo: 'cinque-ore',
			resta: 60,
			rinnovo: 1798081200_000
		});
		expect(finestraDa({ kind: 'seven_day', usedPercent: 3 })).toMatchObject({
			tipo: 'settimana',
			resta: 97
		});
		expect(finestraDa({ kind: 'seven_day_opus', usedPercent: 10 })).toMatchObject({
			tipo: 'settimana-modello',
			modello: 'opus'
		});
	});
	test('Codex: la durata dice che finestra è, qualunque sia il posto (primary o secondary)', () => {
		expect(finestraDa({ kind: 'primary', usedPercent: 23, windowMinutes: 10080 })).toMatchObject({
			tipo: 'settimana',
			resta: 77
		});
		expect(finestraDa({ kind: 'primary', usedPercent: 9, windowMinutes: 300 })).toMatchObject({
			tipo: 'cinque-ore',
			resta: 91
		});
		expect(finestraDa({ kind: 'secondary', windowMinutes: 4320 })).toMatchObject({
			tipo: 'giorni',
			durata: 3
		});
		expect(finestraDa({ kind: 'secondary', windowMinutes: 180 })).toMatchObject({
			tipo: 'ore',
			durata: 3
		});
	});
	test('una finestra di cui non si sa il nome non si mostra: niente «Periodo» inventato', () => {
		expect(finestraDa({ kind: 'qualcosa_di_nuovo', usedPercent: 50 })).toBeNull();
		expect(finestraDa({ kind: 'primary', usedPercent: 50 })).toBeNull();
	});
	test('quanto resta è quanto resta: mai negativo, mai oltre il 100', () => {
		expect(finestraDa({ kind: 'five_hour', usedPercent: 100 })?.resta).toBe(0);
		expect(finestraDa({ kind: 'five_hour', usedPercent: 0 })?.resta).toBe(100);
		expect(finestraDa({ kind: 'five_hour', usedPercent: 82 })?.resta).toBe(18);
	});
	test('poco: resta il 20% o meno, o la CLI dice che si è vicini; finita: non resta niente, o il limite è raggiunto', () => {
		const f = (resta?: number, stato?: 'allowed' | 'allowed_warning' | 'rejected') => ({
			id: 'x',
			tipo: 'settimana' as const,
			...(resta !== undefined ? { resta } : {}),
			...(stato ? { stato } : {})
		});
		expect(poco(f(20))).toBe(true);
		expect(poco(f(21))).toBe(false);
		expect(poco(f(undefined, 'allowed_warning'))).toBe(true);
		expect(poco(f(77, 'allowed_warning'))).toBe(true);
		expect(finita(f(0))).toBe(true);
		expect(finita(f(5, 'rejected'))).toBe(true);
		expect(finita(f(undefined))).toBe(false);
	});
});

describe('unire ciò che le CLI dicono', () => {
	const sett = {
		kind: 'seven_day',
		usedPercent: 48,
		resetsAt: secondi(al(26, 4)),
		status: 'allowed'
	};
	const cinque = {
		kind: 'five_hour',
		usedPercent: 82,
		resetsAt: secondi(al(23, 17)),
		status: 'allowed_warning'
	};

	test('Claude: ogni risposta porta le finestre che sa; quelle di prima, non ancora rinnovate, restano', () => {
		const a = unisci(undefined, evento([sett, cinque], false), 'risposta', ADESSO)!;
		expect(a.finestre.map((f) => f.id)).toEqual(['five_hour', 'seven_day']); // prima quella che si rinnova prima
		// la risposta dopo non ha più la finestra di 5 ore (non la dice): resta, il suo rinnovo non è passato
		const b = unisci(
			a,
			evento([{ ...sett, usedPercent: 49 }], false),
			'risposta',
			ADESSO + 60_000
		)!;
		expect(b.finestre.map((f) => [f.id, f.resta])).toEqual([
			['five_hour', 18],
			['seven_day', 51]
		]);
	});
	test('una finestra il cui rinnovo è passato non c’è più, finché la CLI non la dice di nuovo', () => {
		const a = unisci(undefined, evento([sett, cinque], false), 'risposta', ADESSO)!;
		expect(vive(a, al(23, 18))!.finestre.map((f) => f.id)).toEqual(['seven_day']);
		expect(vive(a, al(27, 5))).toBeUndefined();
		// e una notizia dopo il rinnovo non si porta dietro la finestra rinnovata
		const b = unisci(a, evento([{ ...sett, usedPercent: 50 }], false), 'risposta', al(23, 18))!;
		expect(b.finestre.map((f) => f.id)).toEqual(['seven_day']);
	});
	test('Codex: la lettura intera sostituisce, la notizia (`updated`) si unisce; una notizia vuota non cambia niente', () => {
		const lettura = unisci(
			undefined,
			evento(
				[
					{ kind: 'primary', usedPercent: 9, windowMinutes: 300, resetsAt: secondi(al(23, 17)) },
					{
						kind: 'secondary',
						usedPercent: 23,
						windowMinutes: 10080,
						resetsAt: secondi(al(27, 5, 58))
					}
				],
				true,
				{ credits: { hasCredits: true, unlimited: false, balance: '120' } }
			),
			'lettura',
			ADESSO
		)!;
		expect(lettura.finestre.map((f) => [f.tipo, f.resta])).toEqual([
			['cinque-ore', 91],
			['settimana', 77]
		]);
		expect(lettura.crediti).toEqual({ illimitati: false, saldo: '120' });
		// una notizia con la sola finestra breve: la lunga e i crediti restano
		const nuova = unisci(
			lettura,
			evento(
				[{ kind: 'primary', usedPercent: 12, windowMinutes: 300, resetsAt: secondi(al(23, 17)) }],
				false
			),
			'risposta',
			ADESSO + 1000
		)!;
		expect(nuova.finestre.map((f) => [f.tipo, f.resta])).toEqual([
			['cinque-ore', 88],
			['settimana', 77]
		]);
		expect(nuova.crediti).toEqual({ illimitati: false, saldo: '120' });
		// una notizia senza niente di nuovo: il valore di prima, lo stesso oggetto
		expect(unisci(nuova, evento([], false), 'risposta', ADESSO + 2000)).toBe(nuova);
		// una lettura intera che non ha più la finestra breve (un altro piano) la toglie: è la risposta intera
		const altra = unisci(
			nuova,
			evento(
				[
					{
						kind: 'primary',
						usedPercent: 30,
						windowMinutes: 10080,
						resetsAt: secondi(al(27, 5, 58))
					}
				],
				true
			),
			'lettura',
			ADESSO + 3000
		)!;
		expect(altra.finestre.map((f) => f.tipo)).toEqual(['settimana']);
		expect(altra.crediti).toBeUndefined();
	});
	test('i crediti: senza crediti (`hasCredits: false`) non c’è niente da dire; illimitati dicono «senza limite»', () => {
		const e = (credits: NonNullable<RateLimitsEvent['credits']>) =>
			unisci(
				undefined,
				evento(
					[{ kind: 'primary', usedPercent: 5, windowMinutes: 10080, resetsAt: secondi(al(27, 5)) }],
					true,
					{ credits }
				),
				'lettura',
				ADESSO
			)!;
		expect(e({ hasCredits: false, unlimited: false }).crediti).toBeUndefined();
		expect(e({ hasCredits: true, unlimited: true }).crediti).toEqual({ illimitati: true });
	});
});

describe('la memoria', () => {
	test('l’ultima misura resta fra un avvio e l’altro, ma non quella di una finestra già rinnovata', () => {
		const m = unisci(
			undefined,
			evento(
				[
					{ kind: 'seven_day', usedPercent: 48, resetsAt: secondi(al(26, 4)) },
					{ kind: 'five_hour', usedPercent: 50, resetsAt: secondi(al(23, 17)) }
				],
				false
			),
			'risposta',
			ADESSO
		)!;
		const grezzo = JSON.stringify({ 'claude|base': m });
		expect(Object.keys(leggiRicordate(grezzo, ADESSO))).toEqual(['claude|base']);
		expect(leggiRicordate(grezzo, al(23, 18))['claude|base']!.finestre.map((f) => f.id)).toEqual([
			'seven_day'
		]);
		expect(leggiRicordate(grezzo, al(27, 5))).toEqual({});
	});
	test('un valore rovinato non entra: la memoria illeggibile è come nessuna', () => {
		expect(leggiRicordate('{non json', ADESSO)).toEqual({});
		expect(leggiRicordate('[1,2]', ADESSO)).toEqual({});
		expect(
			leggiRicordate(JSON.stringify({ 'claude|base': { finestre: 'no' }, 'x|base': 3 }), ADESSO)
		).toEqual({});
		expect(leggiDetti('{non json', ADESSO)).toEqual({});
	});
});

describe('lo store, per AI e per account', () => {
	const ev = (usata: number, reset = secondi(Date.now() + 3 * 3600_000), status = 'allowed') =>
		evento([{ kind: 'five_hour', usedPercent: usata, resetsAt: reset, status }], false);

	test('ogni AI e ogni account ha la sua misura; chi non ne ha una non ha niente', () => {
		quota.applica('claude', null, ev(40));
		quota.applica('claude', 'p-2f9a1c00', ev(70));
		expect(quota.finestre('claude', null)[0]!.resta).toBe(60);
		expect(quota.finestre('claude', 'p-2f9a1c00')[0]!.resta).toBe(30);
		expect(quota.di('codex', null)).toBeUndefined();
		expect(quota.finestre('opencode')).toEqual([]);
	});
	test('si ricorda in `localStorage` e si legge al prossimo avvio', () => {
		quota.applica('claude', null, ev(40));
		expect(
			JSON.parse(localStorage.getItem('reasonance-quota')!)['claude|base'].finestre
		).toHaveLength(1);
	});
	test('l’avviso «resta poco» si dice una volta per finestra e per rinnovo, in tutte le chat', () => {
		const reset = secondi(Date.now() + 3 * 3600_000);
		quota.applica('claude', null, ev(60, reset));
		expect(quota.daAvvisare('claude', null)).toBeUndefined(); // resta il 40%: niente
		quota.applica('claude', null, ev(82, reset, 'allowed_warning'));
		expect(quota.daAvvisare('claude', null)).toMatchObject({ id: 'five_hour', resta: 18 });
		expect(quota.daAvvisare('claude', null)).toBeUndefined(); // già detto
		quota.applica('claude', null, ev(90, reset, 'allowed_warning'));
		expect(quota.daAvvisare('claude', null)).toBeUndefined(); // stessa finestra, stesso rinnovo
		// un altro account è un'altra finestra
		quota.applica('claude', 'p-2f9a1c00', ev(85, reset, 'allowed_warning'));
		expect(quota.daAvvisare('claude', 'p-2f9a1c00')).toBeDefined();
		// dopo il rinnovo ricomincia: la finestra nuova ha un altro rinnovo
		quota.applica('claude', null, ev(81, secondi(Date.now() + 8 * 3600_000), 'allowed_warning'));
		expect(quota.daAvvisare('claude', null)).toBeDefined();
	});
	test('al limite non c’è l’avviso (c’è l’errore del limite) e si sa quando torna', () => {
		const reset = secondi(Date.now() + 2 * 3600_000);
		quota.applica(
			'claude',
			null,
			evento(
				[
					{ kind: 'five_hour', usedPercent: 100, resetsAt: reset, status: 'rejected' },
					{ kind: 'seven_day', usedPercent: 40, resetsAt: reset + 86400 }
				],
				false
			)
		);
		expect(quota.daAvvisare('claude', null)).toBeUndefined();
		expect(quota.rinnovoDelLimite('claude', null)).toBe(reset * 1000);
		expect(quota.rinnovoDelLimite('claude', 'p-altro')).toBeUndefined();
	});
	test('se ne sono finite due torna con l’ultima', () => {
		const r1 = secondi(Date.now() + 2 * 3600_000);
		const r2 = secondi(Date.now() + 90 * 3600_000);
		quota.applica(
			'claude',
			null,
			evento(
				[
					{ kind: 'five_hour', usedPercent: 100, resetsAt: r1 },
					{ kind: 'seven_day', usedPercent: 100, resetsAt: r2 }
				],
				false
			)
		);
		expect(quota.rinnovoDelLimite('claude', null)).toBe(r2 * 1000);
	});
	test('un account tolto dalle Impostazioni non lascia la sua misura', () => {
		quota.applica('claude', 'p-2f9a1c00', ev(40));
		quota.dimentica('claude', 'p-2f9a1c00');
		expect(quota.di('claude', 'p-2f9a1c00')).toBeUndefined();
	});
	test('la lettura di Codex prima di scrivere: una sola alla volta, non più di una ogni 30 secondi, mai per chi non dice i limiti', async () => {
		invoke.mockResolvedValue({
			rateLimits: {
				limitId: 'codex',
				primary: {
					usedPercent: 23,
					windowDurationMins: 10080,
					resetsAt: secondi(Date.now() + 4 * 86400_000)
				},
				secondary: null,
				credits: { hasCredits: false, unlimited: false, balance: null },
				planType: 'plus',
				rateLimitReachedType: null
			}
		});
		await quota.leggi('claude'); // Claude non dice i limiti prima di una risposta
		await quota.leggi('opencode');
		expect(invoke).not.toHaveBeenCalled();
		await Promise.all([quota.leggi('codex'), quota.leggi('codex')]);
		expect(invoke).toHaveBeenCalledTimes(1);
		expect(invoke).toHaveBeenCalledWith('cli_limiti', { cli: 'codex' });
		expect(quota.finestre('codex')[0]).toMatchObject({ tipo: 'settimana', resta: 77 });
		expect(quota.di('codex')!.fonte).toBe('lettura');
		await quota.leggi('codex'); // troppo presto
		expect(invoke).toHaveBeenCalledTimes(1);
		await quota.leggi('codex', null, true); // chiesta di nuovo, apposta
		expect(invoke).toHaveBeenCalledTimes(2);
		// un account aggiunto si legge nella sua cartella
		await quota.leggi('codex', 'p-2f9a1c00');
		expect(invoke).toHaveBeenLastCalledWith('cli_limiti', { cli: 'codex', profile: 'p-2f9a1c00' });
	});
	test('se la CLI non risponde o non dà i limiti, la misura di prima resta com’era', async () => {
		quota.applica(
			'codex',
			null,
			evento(
				[
					{
						kind: 'primary',
						usedPercent: 23,
						windowMinutes: 10080,
						resetsAt: secondi(Date.now() + 4 * 86400_000)
					}
				],
				true
			),
			'lettura'
		);
		invoke.mockRejectedValueOnce(new Error('timeout'));
		await quota.leggi('codex', null, true);
		invoke.mockResolvedValueOnce(null);
		await quota.leggi('codex', null, true);
		expect(quota.finestre('codex')[0]!.resta).toBe(77);
	});
});

describe('le parole: l’ora, il rinnovo, quanto resta', () => {
	test('l’ora è piena senza i minuti, con i minuti solo se ci sono; l’una e la mezzanotte in parole', () => {
		expect(alle(al(23, 9))).toBe(`alle${NBSP}9`);
		expect(alle(al(23, 14))).toBe(`alle${NBSP}14`);
		expect(alle(al(23, 5, 58))).toBe(`alle${NBSP}5:58`);
		expect(alle(al(23, 9, 5))).toBe(`alle${NBSP}9:05`);
		expect(alle(al(23, 1))).toBe('all’una');
		expect(alle(al(23, 1, 5))).toBe('all’1:05');
		expect(alle(al(23, 0))).toBe(`a${NBSP}mezzanotte`);
		expect(alle(al(23, 0, 5))).toBe(`alle${NBSP}0:05`);
	});
	test('in inglese: «9 AM», «5:58 AM», «midnight»', () => {
		overwriteGetLocale(() => 'en');
		expect(alle(al(23, 9))).toBe(`9${NBSP}AM`);
		expect(alle(al(23, 21, 5))).toBe(`9:05${NBSP}PM`);
		expect(alle(al(23, 0))).toBe('midnight');
		expect(alle(al(23, 1))).toBe(`1${NBSP}AM`);
	});
	test('«fino a»: oggi l’ora, domani, il giorno della settimana nei sei giorni dopo, poi la data (con l’articolo giusto)', () => {
		expect(quandoFino('5 ore', al(23, 17), ADESSO)).toBe(`5 ore, fino alle${NBSP}17`);
		expect(quandoFino('5 ore', al(24, 9), ADESSO)).toBe(`5 ore, fino a domani alle${NBSP}9`);
		expect(quandoFino('Settimana', al(26, 4), ADESSO)).toBe(
			`Settimana, fino a sabato alle${NBSP}4`
		);
		expect(quandoFino('Settimana', al(29, 4), ADESSO)).toBe(
			`Settimana, fino a martedì alle${NBSP}4`
		);
		expect(quandoFino('Settimana', al(30, 4), ADESSO)).toBe('Settimana, fino al 30 dicembre');
		expect(quandoFino('Settimana', al(8, 4, 0, 0, 2027), ADESSO)).toBe(
			'Settimana, fino all’8 gennaio'
		);
		expect(quandoFino('Settimana', al(3, 4, 0, 0, 2027), ADESSO)).toBe(
			'Settimana, fino al 3 gennaio'
		);
	});
	test('a finestra finita: «puoi riprovare»', () => {
		expect(quandoTorna('5 ore', al(23, 17), ADESSO)).toBe(`5 ore, puoi riprovare alle${NBSP}17`);
		expect(quandoTorna('5 ore', al(24, 9), ADESSO)).toBe(
			`5 ore, puoi riprovare domani alle${NBSP}9`
		);
		expect(quandoTorna('Settimana', al(26, 4), ADESSO)).toBe(
			`Settimana, puoi riprovare sabato alle${NBSP}4`
		);
		expect(quandoTorna('Settimana', al(3, 4, 0, 0, 2027), ADESSO)).toBe(
			'Settimana, puoi riprovare il 3 gennaio'
		);
	});
	test('lo stato della riga ferma e il rinnovo nudo dell’avviso dicono lo stesso orario', () => {
		expect(statoFerma(al(23, 17), ADESSO)).toBe(`ferma fino alle${NBSP}17`);
		expect(statoFerma(al(26, 4), ADESSO)).toBe(`ferma fino a sabato alle${NBSP}4`);
		expect(statoFerma(al(8, 4, 0, 0, 2027), ADESSO)).toBe('ferma fino all’8 gennaio');
		expect(rinnovoNudo(al(23, 17), ADESSO)).toBe(`alle${NBSP}17`);
		expect(rinnovoNudo(al(24, 9), ADESSO)).toBe(`domani alle${NBSP}9`);
		expect(rinnovoNudo(al(26, 4), ADESSO)).toBe(`sabato alle${NBSP}4`);
		expect(rinnovoNudo(al(3, 4, 0, 0, 2027), ADESSO)).toBe('il 3 gennaio');
		expect(rinnovoNudo(al(8, 4, 0, 0, 2027), ADESSO)).toBe('l’8 gennaio');
	});
	test('in inglese le stesse cose, con le preposizioni della lingua', () => {
		overwriteGetLocale(() => 'en');
		expect(quandoFino('5 hours', al(23, 17), ADESSO)).toBe(`5 hours, until 5${NBSP}PM`);
		expect(quandoFino('Week', al(26, 4), ADESSO)).toBe(`Week, until Saturday at 4${NBSP}AM`);
		expect(quandoFino('Week', al(3, 4, 0, 0, 2027), ADESSO)).toBe('Week, until January 3');
		expect(quandoTorna('Week', al(26, 4), ADESSO)).toBe(
			`Week, try again on Saturday at 4${NBSP}AM`
		);
		expect(statoFerma(al(23, 17), ADESSO)).toBe(`unavailable until 5${NBSP}PM`);
		expect(rinnovoNudo(al(23, 17), ADESSO)).toBe(`at 5${NBSP}PM`);
		expect(rinnovoNudo(al(24, 9), ADESSO)).toBe(`tomorrow at 9${NBSP}AM`);
		expect(rinnovoNudo(al(26, 4), ADESSO)).toBe(`on Saturday at 4${NBSP}AM`);
		expect(rinnovoNudo(al(3, 4, 0, 0, 2027), ADESSO)).toBe('on January 3');
	});
	test('quando è stata fatta la misura (le Impostazioni)', () => {
		expect(quandoMisurata(al(23, 14, 42), ADESSO)).toBe(`oggi alle${NBSP}14:42`);
		expect(quandoMisurata(al(22, 18, 40), ADESSO)).toBe(`ieri alle${NBSP}18:40`);
		expect(quandoMisurata(al(19, 18), ADESSO)).toBe(`il 19 dicembre alle${NBSP}18`);
		overwriteGetLocale(() => 'en');
		expect(quandoMisurata(al(22, 18, 40), ADESSO)).toBe(`yesterday at 6:40${NBSP}PM`);
	});
	test('quanto resta: l’articolo italiano si elide dove si dice «otto», «undici», «ottanta», «uno»; sotto l’1% «meno dell’1%»', () => {
		expect(percentuale(52)).toBe('il 52%');
		expect(percentuale(8)).toBe('l’8%');
		expect(percentuale(11)).toBe('l’11%');
		expect(percentuale(80)).toBe('l’80%');
		expect(percentuale(83.4)).toBe('l’83%');
		expect(percentuale(1)).toBe('l’1%');
		expect(percentuale(18)).toBe('il 18%');
		expect(percentuale(100)).toBe('il 100%');
		expect(percentuale(0.4)).toBe('meno dell’1%');
		overwriteGetLocale(() => 'en');
		expect(percentuale(52)).toBe('52%');
		expect(percentuale(8)).toBe('8%');
		expect(percentuale(0.4)).toBe('less than 1%');
	});
	test('la riga di una finestra, a destra: quanto resta, mai quanto è usato', () => {
		const f = { id: 'seven_day', tipo: 'settimana' as const, resta: 52, rinnovo: al(26, 4) };
		expect(restaDellaFinestra(f, false)).toBe('resta il 52%');
		expect(restaDellaFinestra({ ...f, resta: undefined }, false)).toBe('resta poco');
		expect(restaDellaFinestra({ ...f, resta: 0 }, true)).toBe('non resta nulla');
		expect(nomeFinestra(f)).toBe('Settimana');
		expect(nomeFinestra({ id: 'five_hour', tipo: 'cinque-ore' })).toBe('5 ore');
		expect(nomeFinestra({ id: 'seven_day_opus', tipo: 'settimana-modello', modello: 'opus' })).toBe(
			'Settimana di Opus'
		);
		expect(nomeFinestra({ id: 'x', tipo: 'giorni', durata: 1 })).toBe('1 giorno');
		expect(nomeFinestra({ id: 'x', tipo: 'giorni', durata: 3 })).toBe('3 giorni');
		expect(nomeFinestra({ id: 'x', tipo: 'ore', durata: 1 })).toBe('1 ora');
		expect(annuncioDellaFinestra({ id: 'five_hour', tipo: 'cinque-ore', resta: 17 }, false)).toBe(
			'5 ore. Resta il 17%.'
		);
		expect(annuncioDellaFinestra({ id: 'five_hour', tipo: 'cinque-ore' }, false)).toBe(
			'5 ore. Resta poco.'
		);
		expect(annuncioDellaFinestra({ id: 'five_hour', tipo: 'cinque-ore', resta: 0 }, true)).toBe(
			'5 ore. Non resta nulla.'
		);
		overwriteGetLocale(() => 'en');
		expect(restaDellaFinestra(f, false)).toBe('52% left');
		expect(nomeFinestra(f)).toBe('Week');
		expect(annuncioDellaFinestra({ id: 'five_hour', tipo: 'cinque-ore', resta: 17 }, false)).toBe(
			'5 hours. 17% left.'
		);
	});
	test('i crediti', () => {
		expect(creditiInParole({ saldo: '120', illimitati: false })).toBe('120 crediti');
		expect(creditiInParole({ saldo: '1', illimitati: false })).toBe('1 credito');
		expect(creditiInParole({ illimitati: true })).toBe('senza limite');
		overwriteGetLocale(() => 'en');
		expect(creditiInParole({ saldo: '1', illimitati: false })).toBe('1 credit');
	});
	test('l’avviso parla della finestra, non dell’abbonamento, e dice come continuare', () => {
		const f = { id: 'five_hour', tipo: 'cinque-ore' as const, resta: 18, rinnovo: al(23, 17) };
		expect(testoDellAvviso(f, undefined, ADESSO)).toBe(
			`Per queste 5 ore resta il 18%. Il prossimo periodo inizia alle${NBSP}17. Se raggiungi il limite, puoi aprire una chat nuova con un’altra AI.`
		);
		expect(testoDellAvviso(f, 'marta@casa.it', ADESSO)).toContain(
			'resta il 18% sull’account marta@casa.it.'
		);
		expect(testoDellAvviso(f, 'marta@casa.it', ADESSO)).toContain(
			'con un altro account o con un’altra AI.'
		);
		expect(testoDellAvviso({ ...f, resta: undefined }, undefined, ADESSO)).toContain(
			'Per queste 5 ore resta poco. Il prossimo'
		);
		expect(testoDellAvviso({ ...f, resta: undefined }, 'marta@casa.it', ADESSO)).toContain(
			'resta poco sull’account marta@casa.it.'
		);
		const sett = { id: 'seven_day', tipo: 'settimana' as const, resta: 8, rinnovo: al(26, 4) };
		expect(testoDellAvviso(sett, undefined, ADESSO)).toContain(
			`Per questa settimana resta l’8%. Il prossimo periodo inizia sabato alle${NBSP}4.`
		);
		// nessuna parola sull'abbonamento (il 18% è delle 5 ore)
		expect(testoDellAvviso(f, undefined, ADESSO)).not.toMatch(/abbonamento/);
		overwriteGetLocale(() => 'en');
		expect(testoDellAvviso(f, undefined, ADESSO)).toBe(
			`You have 18% left for this 5-hour period. The next period starts at 5${NBSP}PM. If you reach the limit, you can open a new chat with another AI.`
		);
	});
});

describe('il limite raggiunto dice la stessa ora della misura', () => {
	const adesso = al(23, 15);
	test('l’ora della CLI vince; se la CLI non la dice si prende quella della misura; mai un’ora che inganna', () => {
		const riga = `Claude AI usage limit reached|${secondi(al(23, 17))}`;
		expect(oraDelLimite(riga, adesso)).toBe(`alle${NBSP}17`);
		expect(oraDelLimite('429 Too Many Requests', adesso)).toBeNull();
		expect(oraDelLimite('429 Too Many Requests', adesso, al(23, 17))).toBe(`alle${NBSP}17`);
		// la CLI dice un'ora, la misura un'altra: vale la CLI (è l'errore di questa risposta)
		expect(oraDelLimite(riga, adesso, al(23, 18))).toBe(`alle${NBSP}17`);
		// non oggi, o già passata: niente
		expect(oraDelLimite('429', adesso, al(24, 9))).toBeNull();
		expect(oraDelLimite('429', adesso, al(23, 9))).toBeNull();
	});
	test('la frase dell’errore, in italiano e in inglese', () => {
		const riga = `Claude AI usage limit reached|${secondi(al(23, 17))}`;
		expect(spiegaErrore(riga, 'Claude', undefined, adesso)).toBe(
			`Hai raggiunto il limite del tuo abbonamento con Claude. Torna disponibile alle${NBSP}17. Intanto puoi continuare con un'altra AI, in una chat nuova.`
		);
		expect(spiegaErrore('429', 'Claude', 'marta@casa.it', adesso, al(23, 17))).toBe(
			`Hai raggiunto il limite dell'account marta@casa.it con Claude. Torna disponibile alle${NBSP}17. Intanto puoi continuare con un altro account, o con un'altra AI, in una chat nuova.`
		);
		overwriteGetLocale(() => 'en');
		expect(spiegaErrore(riga, 'Claude', undefined, adesso)).toBe(
			`You’ve reached the limit of your Claude subscription. You can use it again at 5${NBSP}PM. In the meantime, you can open a new chat with another AI.`
		);
	});
});

describe('il costo, solo dove il fornitore lo dice', () => {
	test('«circa 0,05 $» alla risposta; sotto il centesimo «meno di 0,01 $»', () => {
		expect(costoDellaRisposta(0.05)).toBe('· circa 0,05 $');
		expect(costoDellaRisposta(0.1234)).toBe('· circa 0,12 $');
		expect(costoDellaRisposta(0.004)).toBe('· meno di 0,01 $');
		expect(importo(0.17)).toBe('0,17');
		overwriteGetLocale(() => 'en');
		expect(costoDellaRisposta(0.05)).toBe('· about $0.05');
		expect(costoDellaRisposta(0.004)).toBe('· less than $0.01');
	});
	test('il totale della chat è la somma delle risposte che hanno un costo; senza nessuna, niente (mai per un abbonamento)', () => {
		const r = (costo?: number) => ({
			id: 'r',
			role: 'assistant' as const,
			blocks: [],
			...(costo !== undefined ? { costo } : {})
		});
		expect(costoTotale([r(0.12), r(0.05), r(0.03)])).toBeCloseTo(0.2, 10);
		expect(costoTotale([r(0.12), r()])).toBeCloseTo(0.12, 10);
		expect(costoTotale([r(), r()])).toBeUndefined();
		expect(costoTotale([])).toBeUndefined();
		// sotto mezzo centesimo il totale c'è: la storia lo dice con la sua frase («meno di 0,01 $»), non con «circa 0,00 $»
		expect(costoTotale([r(0.001), r(0.002)])).toBeCloseTo(0.003, 10);
	});
});

// ── Le correzioni dalla revisione del codice (quarta parte, 23/12/2026) ──

describe('una finestra «allowed» senza cifre toglie quella di prima (CLI senza `unifiedWindows`)', () => {
	const una = (status: string, resets?: number) =>
		evento(
			[{ kind: 'five_hour', status, ...(resets !== undefined ? { resetsAt: resets } : {}) }],
			false
		);
	test('«vicino» e poi `allowed`: la finestra sparisce, e senza un rinnovo non resta per sempre', () => {
		const vicino = unisci(undefined, una('allowed_warning'), 'risposta', ADESSO)!;
		expect(vicino.finestre.map((f) => [f.id, poco(f)])).toEqual([['five_hour', true]]);
		// la risposta dopo dice `allowed`: la finestra «poco» non c'è più, e `allowed` non aggiunge una riga vuota
		expect(unisci(vicino, una('allowed'), 'risposta', ADESSO + 60_000)).toBeUndefined();
		// con un'ora di rinnovo e un'altra finestra viva, resta quella sola
		const due = unisci(
			undefined,
			evento(
				[
					{ kind: 'seven_day', usedPercent: 48, resetsAt: secondi(al(26, 4)) },
					{ kind: 'five_hour', status: 'rejected', resetsAt: secondi(al(23, 17)) }
				],
				false
			),
			'risposta',
			ADESSO
		)!;
		const dopo = unisci(due, una('allowed', secondi(al(23, 17))), 'risposta', ADESSO + 60_000)!;
		expect(dopo.finestre.map((f) => f.id)).toEqual(['seven_day']);
		expect(quota.finestre('claude')).toEqual([]);
	});
	test('una finestra senza rinnovo vale 5 ore dall’ultima volta che la CLI l’ha detta, anche fra un avvio e l’altro', () => {
		const m = unisci(undefined, una('allowed_warning'), 'risposta', ADESSO)!;
		expect(m.finestre[0]!.visto).toBe(ADESSO);
		expect(vive(m, ADESSO + ETA_MASSIMA_SENZA_RINNOVO - 1)).toBe(m);
		expect(vive(m, ADESSO + ETA_MASSIMA_SENZA_RINNOVO + 1)).toBeUndefined();
		const grezzo = JSON.stringify({ 'claude|base': m });
		expect(Object.keys(leggiRicordate(grezzo, ADESSO + 3_600_000))).toEqual(['claude|base']);
		expect(leggiRicordate(grezzo, ADESSO + ETA_MASSIMA_SENZA_RINNOVO + 1)).toEqual({});
		// l'età è della finestra, non della misura intera: una misura nuova di un'altra finestra non ringiovanisce la vecchia
		const dopo = unisci(
			m,
			evento([{ kind: 'seven_day', usedPercent: 10, resetsAt: secondi(al(26, 4)) }], false),
			'risposta',
			ADESSO + 4 * 3_600_000
		)!;
		expect(vive(dopo, ADESSO + 6 * 3_600_000)!.finestre.map((f) => f.id)).toEqual(['seven_day']);
	});
});

describe('l’avviso «resta poco» già detto: tolleranza sul rinnovo, e la memoria non cresce', () => {
	const poco82 = (reset: number) =>
		evento(
			[{ kind: 'five_hour', usedPercent: 82, resetsAt: reset, status: 'allowed_warning' }],
			false
		);
	test('un rinnovo che varia di qualche secondo non ripete l’avviso a ogni risposta', () => {
		const base = Math.floor((Date.now() + 3 * 3600_000) / 60_000) * 60_000 + 59_500; // a un soffio dal minuto dopo
		quota.applica('claude', null, poco82(secondi(base)));
		expect(quota.daAvvisare('claude', null)).toBeDefined();
		// la risposta dopo: il rinnovo è 1, 2, 40 secondi più in là (cambia anche il minuto): è lo stesso periodo
		for (const spostamento of [1_000, 2_000, 40_000, -30_000]) {
			quota.applica('claude', null, poco82(secondi(base + spostamento)));
			expect(
				quota.daAvvisare('claude', null),
				`rinnovo spostato di ${spostamento} ms`
			).toBeUndefined();
		}
		// un periodo davvero nuovo (5 ore dopo) ricomincia
		quota.applica('claude', null, poco82(secondi(base + 5 * 3600_000)));
		expect(quota.daAvvisare('claude', null)).toBeDefined();
	});
	test('i già detti: la stessa finestra non si accumula, quelli scaduti si tolgono e al più ne restano 100', () => {
		const adesso = Date.now();
		let detti: Record<string, number> = {};
		// la stessa finestra detta 20 volte con rinnovi che variano di pochi secondi: una chiave sola
		for (let i = 0; i < 20; i++)
			detti = aggiungiDetto(
				detti,
				'claude|base',
				'five_hour',
				adesso + 3 * 3600_000 + i * 1000,
				adesso
			);
		expect(Object.keys(detti)).toHaveLength(1);
		expect(giaDetto(detti, 'claude|base', 'five_hour', adesso + 3 * 3600_000 + 90_000)).toBe(true);
		expect(giaDetto(detti, 'claude|base', 'five_hour', adesso + 8 * 3600_000)).toBe(false);
		expect(giaDetto(detti, 'claude|p-2f9a1c00', 'five_hour', adesso + 3 * 3600_000)).toBe(false);
		// uno scaduto si toglie quando se ne aggiunge un altro
		const conScaduto = { ...detti, 'claude|base|seven_day|1': adesso - 1000 };
		expect(
			Object.keys(aggiungiDetto(conScaduto, 'claude|base', 'seven_day', adesso + 86400_000, adesso))
		).not.toContain('claude|base|seven_day|1');
		// molte finestre diverse: il tetto
		let tanti: Record<string, number> = {};
		for (let i = 0; i < MASSIMO_DETTI + 40; i++)
			tanti = aggiungiDetto(tanti, `codex|p-${i}`, 'primary', adesso + (i + 1) * 3600_000, adesso);
		expect(Object.keys(tanti)).toHaveLength(MASSIMO_DETTI);
		// restano i più lontani nel tempo (gli ultimi): il primo, che scade prima, se n'è andato
		expect(giaDetto(tanti, 'codex|p-0', 'primary', adesso + 3600_000)).toBe(false);
		expect(
			giaDetto(
				tanti,
				`codex|p-${MASSIMO_DETTI + 39}`,
				'primary',
				adesso + (MASSIMO_DETTI + 40) * 3600_000
			)
		).toBe(true);
		// e al caricamento la memoria troppo lunga si accorcia
		expect(Object.keys(leggiDetti(JSON.stringify(tanti), adesso))).toHaveLength(MASSIMO_DETTI);
	});
});

describe('le letture dei limiti non tengono ferma la coda dei modelli (startupState)', () => {
	test('la lettura di Codex è lenta: i modelli della CLI dopo di lei arrivano lo stesso, subito', async () => {
		const { startupState } = await import('../src/lib/transport/startupState.svelte');
		for (const cli of ['codex', 'claude'] as const)
			startupState.setCliProbe({
				cli,
				detect: { installed: true, path: null, version: '1' },
				ready: true
			});
		let finisceLaLettura: (v: unknown) => void = () => {};
		const chiamate: string[] = [];
		invoke.mockImplementation((cmd, args) => {
			chiamate.push(`${cmd}:${String(args?.cli)}`);
			if (cmd === 'cli_models')
				return Promise.resolve([
					{ id: `m-${String(args?.cli)}`, nome: String(args?.cli), descrizione: null }
				]);
			// `cli_limiti` si fa aspettare (l'app-server di Codex risponde fino a 12 s dopo)
			if (cmd === 'cli_limiti') return new Promise((r) => (finisceLaLettura = r));
			return Promise.resolve(null);
		});
		startupState.chiediModelli(['codex', 'claude']);
		await vi.waitFor(() => expect(startupState.modelli['claude']?.[0]?.id).toBe('m-claude'), {
			timeout: 1500
		});
		expect(chiamate).toContain('cli_limiti:codex'); // la lettura è partita…
		expect(chiamate.indexOf('cli_models:claude')).toBeGreaterThan(-1); // …e Claude ha avuto i suoi modelli senza aspettarla
		finisceLaLettura(null);
	});
});
