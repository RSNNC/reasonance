import { test, expect, beforeEach, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { expectNoA11yViolations } from '@reasonance/a11y';
import Impostazioni from '../src/lib/interfaccia/Impostazioni.svelte';
import { ui } from '../src/lib/lavoro/stato.svelte';
import {
	REGISTRO_MAX,
	TOLTO,
	collegaRegistroAlDisco,
	dalGiorno,
	giorno,
	registra,
	registraErrore,
	registro,
	svuotaRegistro,
	scriviCoda,
	testoRegistro,
	togliSegreti,
	type DiscoRegistro,
	type VoceSuDisco
} from '../src/lib/registro.svelte';

/**
 * Il registro (D23, D25, #384; design system `percorso-v1.5.2`, #registro): la sesta sezione delle Impostazioni. Il disegno
 * promette «Chiavi e token non ci sono: Reasonance li toglie prima di scrivere ogni riga»: la prima prova qui sotto
 * tiene quella promessa, sulle forme che arrivano davvero dalle CLI e dai fornitori.
 */
beforeEach(async () => {
	await page.viewport(1280, 800);
	document.documentElement.dataset.movimento = 'ridotto';
	svuotaRegistro();
	ui.impostazioni = { aperta: false, sezione: 'ai' };
	ui.registroVerso = null;
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.spyOn(console, 'info').mockImplementation(() => {});
	return () => {
		ui.impostazioni = { aperta: false, sezione: 'ai' };
		delete document.documentElement.dataset.movimento;
		vi.restoreAllMocks();
	};
});

test('chiavi e token sono tolti prima di scrivere la riga (frase, dettaglio, console), e dove c’erano si legge ‹tolto›', () => {
	const segreti = {
		anthropic: 'sk-ant-api03-AbCdEf0123456789_xyzXYZ-0987654321',
		openai: 'sk-proj-Q1w2E3r4T5y6U7i8O9p0',
		google: 'AIzaSyD-1234567890abcdefghijklmnopqrstu',
		jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
		github: 'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
		bearer: 'abc.def-ghi_jklmnopqrstuvwxyz',
		oauth: '4/0AeanS0bXk2QzzYYxxWWvv',
		incollata: 'qualcosa-di-strano-senza-forma-42'
	};
	const dettaglio = [
		`401 Unauthorized {"error":{"message":"Incorrect API key provided: ${segreti.openai}"}}`,
		`x-api-key: ${segreti.anthropic}`,
		`Authorization: Bearer ${segreti.bearer}`,
		`POST https://generativelanguage.googleapis.com/v1beta/models?key=${segreti.google}`,
		`api_key=${segreti.anthropic}&mode=x`,
		`"access_token": "${segreti.jwt}"`,
		`GITHUB_TOKEN=${segreti.github}`,
		`callback http://localhost:54545/cb?code=${segreti.oauth}&state=xyz`,
		`la chiave incollata: ${segreti.incollata}`
	].join('\n');
	const id = registraErrore(
		'Chiavi',
		`La chiave ${segreti.openai} non è stata accettata.`,
		dettaglio,
		[segreti.incollata]
	);
	const v = registro.find((x) => x.id === id)!;
	const tutto = `${v.testo}\n${v.dettaglio}`;
	for (const [nome, s] of Object.entries(segreti)) expect(tutto, nome).not.toContain(s);
	expect(tutto).toContain(TOLTO);
	// ciò che annuncia il segreto resta, così si capisce che cosa c'era
	expect(v.dettaglio).toContain('x-api-key: ‹tolto›');
	expect(v.dettaglio).toContain('Authorization: Bearer ‹tolto›');
	expect(v.dettaglio).toContain('&state=xyz');
	// anche la console (dove lo vede chi sviluppa)
	const console = vi.mocked(globalThis.console.warn).mock.calls.flat().join('\n');
	for (const s of Object.values(segreti)) expect(console).not.toContain(s);
	// il testo copiato e salvato
	const copiato = testoRegistro({ versione: '2.0.0', sistema: 'linux x86_64' });
	for (const s of Object.values(segreti)) expect(copiato).not.toContain(s);
	// e niente di innocuo viene tolto
	expect(togliSegreti('claude auth login · PID 52310 · ~/Reasonance/Ciclofficina Rossi')).toBe(
		'claude auth login · PID 52310 · ~/Reasonance/Ciclofficina Rossi'
	);
});

test('in memoria restano le ultime REGISTRO_MAX righe; il testo copiato ha l’intestazione e le righe in ordine di tempo', () => {
	for (let i = 0; i < REGISTRO_MAX + 20; i++) registra('Reasonance', `riga ${i}`);
	expect(registro).toHaveLength(REGISTRO_MAX);
	expect(registro[0]!.testo).toBe('riga 20');
	expect(REGISTRO_MAX).toBeGreaterThanOrEqual(1000);
	svuotaRegistro();
	registra('Claude Code', 'Claude Code avviato.', 'cartella: ~/x');
	registraErrore('Anteprima', 'L’anteprima non è partita.', 'Port 5173 is already in use');
	const t = testoRegistro({ versione: '2.0.0', sistema: 'linux x86_64', adesso: Date.now() });
	expect(t).toMatch(
		/^Registro di Reasonance 2\.0\.0 · linux x86_64 · copiato il \d{4}-\d\d-\d\d alle \d\d:\d\d\n/
	);
	expect(t).toContain(`Le ultime 2 voci degli ultimi 7 giorni (al massimo ${REGISTRO_MAX}).`);
	expect(t).toMatch(
		/\[Claude Code\] Claude Code avviato\.\n {4}cartella: ~\/x\n.*\[Anteprima · errore\] L’anteprima non è partita\./
	);
});

test('la sesta sezione: il più recente in alto, «Solo gli errori» col numero, la riga si apre; senza dettaglio non si apre; a11y', async () => {
	registra('Reasonance', 'Reasonance è partita.');
	registra('Claude Code', 'Claude Code avviato.', 'cartella: ~/Ciclofficina');
	registraErrore('Suoni', 'I suoni non partono.', 'Failed to start the audio device');
	const screen = await render(Impostazioni);
	ui.apriImpostazioni('registro');
	const p = screen.getByRole('region', { name: 'Registro' });
	await expect.element(p).toBeVisible();
	await expect
		.poll(() => document.querySelector('.registro__garanzia')?.textContent)
		.toContain('Chiavi e token non ci sono');
	const frasi = () => [...document.querySelectorAll('.registro__frase')].map((x) => x.textContent);
	expect(frasi()).toEqual([
		'I suoni non partono.',
		'Claude Code avviato.',
		'Reasonance è partita.'
	]);
	// la riga senza dettaglio non è un comando
	expect(document.querySelectorAll('.registro__riga button.registro__apri')).toHaveLength(2);
	const solo = p.getByRole('radio', { name: /Solo gli errori/ });
	await expect.element(solo).toHaveTextContent('Solo gli errori 1');
	await solo.click();
	expect(frasi()).toEqual(['I suoni non partono.']);
	const riga = p.getByRole('button', { name: /I suoni non partono/ });
	await expect.element(riga).toHaveAttribute('aria-expanded', 'false');
	await riga.click();
	await expect.element(riga).toHaveAttribute('aria-expanded', 'true');
	await expect
		.element(p.getByText('Failed to start the audio device', { exact: false }))
		.toBeVisible();
	await expect.element(p.getByRole('button', { name: 'Copia questa riga' })).toBeVisible();
	// aprire una riga è un movimento (altezza e colore): se la macchina è lenta l'assistente legge i colori a metà strada
	// (4,34:1 invece di 4,5:1, visto una volta su tre anche sull'albero di main). Si guarda a movimento finito.
	await expect
		.poll(
			() =>
				document
					.getAnimations()
					.filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity)
					.length
		)
		.toBe(0);
	await expectNoA11yViolations(document.querySelector('.impostazioni')!);
	// Tutto, con le frecce
	(solo.element() as HTMLElement).focus();
	await userEvent.keyboard('{ArrowLeft}');
	expect(frasi()).toHaveLength(3);
});

test('vuoto: la frase del disegno, copia spenta; solo errori senza errori: «Nessun errore nel registro.»', async () => {
	const screen = await render(Impostazioni);
	ui.apriImpostazioni('registro');
	const p = screen.getByRole('region', { name: 'Registro' });
	await expect.element(p.getByText(/Il registro è vuoto/)).toBeVisible();
	await expect
		.element(p.getByRole('button', { name: 'Copia il registro' }))
		.toHaveAttribute('aria-disabled', 'true');
	registra('Reasonance', 'Reasonance è partita.');
	await p.getByRole('radio', { name: /Solo gli errori/ }).click();
	await expect.element(p.getByText('Nessun errore nel registro.')).toBeVisible();
});

test('«Vedi i dettagli»: la riga giusta aperta, indicata, col fuoco sopra; anche se il filtro mostrava solo gli errori', async () => {
	for (let i = 0; i < 30; i++) registra('Reasonance', `prima ${i}`, 'x');
	const id = registraErrore(
		'Collega',
		'Collega Claude Code: Il codice non è stato accettato.',
		'invalid_grant'
	);
	for (let i = 0; i < 5; i++) registra('Reasonance', `dopo ${i}`);
	await render(Impostazioni);
	ui.apriRegistro(id);
	await expect
		.poll(() => document.activeElement?.closest<HTMLElement>('[data-registro]')?.dataset.registro)
		.toBe(String(id));
	const riga = document.querySelector<HTMLElement>(`[data-registro="${id}"]`);
	expect(riga?.hasAttribute('data-indicata')).toBe(true);
	expect(riga?.querySelector('.registro__apri')?.getAttribute('aria-expanded')).toBe('true');
	expect(riga?.textContent).toContain('invalid_grant');
});

// ── Il disco (D25): gli ultimi 7 giorni ─────────────────────────────────────────────────────────────────────────

const GIORNO = 24 * 60 * 60 * 1000;
/** Un disco finto, come `registro.rs`: le righe per giorno; `carica` pota prima di `dal`. */
function discoFinto(righe: VoceSuDisco[] = []) {
	const file = new Map<string, VoceSuDisco[]>();
	for (const r of righe) file.set(r.giorno, [...(file.get(r.giorno) ?? []), r]);
	const scritture: { voci: VoceSuDisco[]; dal: string }[] = [];
	const caricate: string[] = [];
	const d: DiscoRegistro = {
		async carica(dal, max) {
			caricate.push(dal);
			for (const g of [...file.keys()]) if (g < dal) file.delete(g);
			const voci = [...file.values()].flat().sort((a, b) => a.quando - b.quando);
			return { voci: voci.slice(-max).map(({ giorno: _g, ...v }) => v) };
		},
		async aggiungi(voci, dal) {
			scritture.push({ voci, dal });
			for (const v of voci) file.set(v.giorno, [...(file.get(v.giorno) ?? []), v]);
		}
	};
	return { d, file, scritture, caricate };
}
const passata = (
	giorniFa: number,
	testo: string,
	extra: Partial<VoceSuDisco> = {}
): VoceSuDisco => {
	const quando = Date.now() - giorniFa * GIORNO;
	return {
		id: quando * 1000,
		quando,
		area: 'Claude Code',
		livello: 'info',
		testo,
		giorno: giorno(quando),
		...extra
	};
};

test('all’avvio le righe dei giorni prima tornano, prima di quelle di adesso; quelle oltre i 7 giorni no', async () => {
	const { d, caricate } = discoFinto([
		passata(9, 'di nove giorni fa'),
		passata(6, 'di sei giorni fa'),
		passata(1, 'di ieri', { livello: 'errore', dettaglio: 'Port 5173 is already in use' }),
		// un file toccato a mano: la riga senza forma si salta
		{ giorno: giorno(Date.now() - GIORNO), rotta: true } as unknown as VoceSuDisco
	]);
	registra('Reasonance', 'Reasonance è partita.');
	await collegaRegistroAlDisco(d);
	expect(caricate).toEqual([dalGiorno()]);
	expect(registro.map((v) => v.testo)).toEqual([
		'di sei giorni fa',
		'di ieri',
		'Reasonance è partita.'
	]);
	expect(registro[1]!.livello).toBe('errore');
	expect(registro[1]!.dettaglio).toBe('Port 5173 is already in use');
	// «Solo gli errori» conta anche quelli di ieri, e il testo copiato li ha
	expect(testoRegistro({ versione: '2.0.0', sistema: 'linux' })).toContain(
		'[Claude Code · errore] di ieri'
	);
});

test('dalGiorno: oggi e i 6 giorni prima', () => {
	const primo = new Date(2026, 11, 1, 10, 0).getTime();
	expect(dalGiorno(primo)).toBe('2026-11-25');
	expect(dalGiorno(new Date(2026, 2, 3, 0, 30).getTime())).toBe('2026-02-25');
});

test('le righe nuove vanno sul disco a gruppi, senza chiavi né token, con il loro giorno', async () => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
	try {
		const { d, scritture } = discoFinto();
		registra('Reasonance', 'Reasonance è partita.');
		await collegaRegistroAlDisco(d);
		await scriviCoda();
		expect(scritture).toHaveLength(1);
		for (let i = 0; i < 10; i++) registra('Claude Code', `riga ${i}`);
		registraErrore('Chiavi', 'La chiave non va.', 'x-api-key: sk-ant-api03-AbCdEf0123456789_xyz');
		// niente scrittura per ogni riga: tutte insieme, dopo un momento
		expect(scritture).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1000);
		await scriviCoda();
		expect(scritture).toHaveLength(2);
		const gruppo = scritture[1]!;
		expect(gruppo.voci).toHaveLength(11);
		expect(gruppo.dal).toBe(dalGiorno());
		expect(gruppo.voci.every((v) => v.giorno === giorno(Date.now()))).toBe(true);
		expect(JSON.stringify(gruppo.voci)).not.toContain('sk-ant-api03');
		expect(gruppo.voci.at(-1)!.dettaglio).toBe('x-api-key: ‹tolto›');
		// una volta l'ora si scrive anche senza righe: il giorno più vecchio esce anche se l'app resta aperta
		await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
		expect(scritture.at(-1)!.voci).toEqual([]);
	} finally {
		vi.useRealTimers();
	}
});

test('se il disco non scrive, il registro lo dice una volta e resta in memoria', async () => {
	const d: DiscoRegistro = {
		carica: async () => ({ voci: [] }),
		aggiungi: async () => {
			throw new Error('No space left on device');
		}
	};
	await collegaRegistroAlDisco(d);
	registra('Reasonance', 'uno');
	await scriviCoda();
	registra('Reasonance', 'due');
	await scriviCoda();
	const errori = registro.filter((v) => v.livello === 'errore');
	expect(errori).toHaveLength(1);
	expect(errori[0]!.testo).toContain('non si salva sul disco');
	expect(errori[0]!.dettaglio).toContain('No space left on device');
	expect(registro.map((v) => v.testo)).toContain('due');
});

test('la sezione divide per giorno: «Oggi», «Ieri» e il giorno della settimana; la frase in testa dice 7 giorni', async () => {
	const { d } = discoFinto([
		passata(3, 'di tre giorni fa'),
		passata(1, 'di ieri', { livello: 'errore', dettaglio: 'invalid_grant' })
	]);
	registra('Reasonance', 'Reasonance è partita.');
	await collegaRegistroAlDisco(d);
	const screen = await render(Impostazioni);
	ui.apriImpostazioni('registro');
	const p = screen.getByRole('region', { name: 'Registro' });
	await expect.element(p).toBeVisible();
	await expect
		.element(screen.getByText(/Gli errori degli ultimi 7 giorni con i loro dettagli/))
		.toBeVisible();
	const date = () =>
		[...document.querySelectorAll('.registro__data')].map((x) => x.textContent?.trim());
	const fmt = (t: number, o: Intl.DateTimeFormatOptions) =>
		new Intl.DateTimeFormat('it-IT', o).format(new Date(t));
	const tre = fmt(Date.now() - 3 * GIORNO, { weekday: 'long', day: 'numeric', month: 'long' });
	expect(date()).toEqual([
		`Oggi · ${fmt(Date.now(), { day: 'numeric', month: 'long' })}`,
		`Ieri · ${fmt(Date.now() - GIORNO, { day: 'numeric', month: 'long' })}`,
		tre.charAt(0).toUpperCase() + tre.slice(1)
	]);
	// ogni giorno è una regione con il suo nome, per chi legge con il lettore
	await expect.element(p.getByRole('region', { name: /^Ieri · / })).toBeVisible();
	expect(
		document.querySelector(`.registro__giorno[data-giorno="${giorno(Date.now() - GIORNO)}"]`)
			?.textContent
	).toContain('di ieri');
	// «Solo gli errori»: resta solo ieri
	await p.getByRole('radio', { name: /Solo gli errori/ }).click();
	expect(date()).toHaveLength(1);
	expect(date()[0]).toMatch(/^Ieri · /);
	// l'apertura delle Impostazioni (la dissolvenza) finita: a metà i colori sono sbiaditi
	await Promise.all(document.getAnimations().map((a) => a.finished));
	await expectNoA11yViolations(document.querySelector('.impostazioni')!);
});
