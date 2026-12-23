import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { Adapter, AgentEvent, RateLimitsEvent } from '@reasonance/transport-contract';
import ChiLavora from '../src/lib/interfaccia/menu/ChiLavora.svelte';
import ImpConti from '../src/lib/interfaccia/impostazioni/ImpConti.svelte';
import Conversazione from '../src/lib/interfaccia/conversazione/Conversazione.svelte';
import Storia from '../src/lib/interfaccia/risultato/Storia.svelte';
import { buildModelOptions, type ModelOption } from '../src/lib/chat/modelSelection';
import { baseLocale, overwriteGetLocale } from '../src/lib/paraglide/runtime.js';
import { ui } from '../src/lib/lavoro/stato.svelte';
import { profili } from '../src/lib/transport/profili.svelte';
import { quota } from '../src/lib/transport/quota.svelte';
import { startupState } from '../src/lib/transport/startupState.svelte';
import { animazioniFinite, campo, invia } from './aiuti/chat';

// #354 (`percorso-v1.8.39`): quanto resta dell'abbonamento, nel menu «Chi lavora con te», nelle Impostazioni e nella chat, e quanto costa
// una risposta con la chiave. La logica (che cosa dice ogni CLI, come si uniscono le misure, le parole) è in `quota.test.ts`; qui si prova ciò
// che si vede e si tocca. Le righe del `rate_limit_event` e di `account/rateLimits/*` hanno la forma vera (23/12/2026), i valori sono finti.

const NBSP = '\u00a0';
const ORA = 3_600_000;

const OPZIONI: ModelOption[] = [
	{
		id: 'sub:default',
		label: 'Claude (abbonamento) — Automatico',
		selection: { channel: 'subscription', model: 'default' }
	},
	{
		id: 'sub:opus',
		label: 'Claude (abbonamento) — Opus',
		selection: { channel: 'subscription', model: 'opus' }
	},
	{
		id: 'cli:codex:default',
		label: 'Codex (account ChatGPT) — Automatico',
		selection: { channel: 'cli', cli: 'codex', model: 'default' }
	}
];

const A = 'p-2f9a1c00';
const B = 'p-8d03be00';

const claudeFin = (
	usata: number,
	tornaTra: number,
	kind: 'five_hour' | 'seven_day' = 'five_hour',
	status?: string
) => ({
	kind,
	usedPercent: usata,
	resetsAt: Math.round((Date.now() + tornaTra) / 1000),
	...(status ? { status } : {})
});
const limiti = (windows: RateLimitsEvent['windows'], complete = false): RateLimitsEvent => ({
	type: 'rate_limits',
	id: 'l1',
	sessionId: 'cap-1',
	windows,
	complete
});

let ancora: HTMLButtonElement;
beforeEach(async () => {
	await page.viewport(1280, 800);
	quota.azzera();
	// gli account delle prove di prima non restano: con un account solo la chat non nomina nessun account
	profili.elenchi = {};
	profili.info = {};
	profili.accesso = {};
	ancora = document.createElement('button');
	ancora.textContent = 'apri';
	document.body.appendChild(ancora);
	return () => ancora.remove();
});
afterEach(() => {
	overwriteGetLocale(() => baseLocale);
	quota.azzera();
});

const menu = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('dialog', { name: 'Chi lavora con te' });
// (non `\s`: lo spazio che non va a capo è parte di ciò che si prova)
const testo = (e: Element | null | undefined) =>
	(e?.textContent ?? '').replace(/[ \t\n\r]+/g, ' ').trim();

test('il menu: la misura sta sotto la riga dell’AI in uso; l’altra AI non dice niente; senza misura il menu è com’era', async () => {
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: OPZIONI,
		scelto: 'sub:default',
		onScegli: () => {},
		onCollega: () => {}
	});
	await expect.element(menu(screen)).toBeVisible();
	// prima della prima risposta: niente segnaposto, niente «—», la riga di sempre
	expect(document.querySelector('#menu-ai [data-quota]')).toBeNull();
	expect(testo(document.querySelector('#menu-ai .menu__stato'))).toBe(
		'pronta · il tuo abbonamento'
	);

	quota.applica('claude', null, limiti([claudeFin(48, 80 * ORA, 'seven_day')]));
	quota.applica(
		'codex',
		null,
		limiti(
			[
				{
					kind: 'primary',
					usedPercent: 9,
					windowMinutes: 300,
					resetsAt: Math.round((Date.now() + 2 * ORA) / 1000)
				}
			],
			true
		),
		'lettura'
	);
	await expect.poll(() => document.querySelectorAll('#menu-ai [data-quota]').length).toBe(1);
	const pezzo = document.querySelector('#menu-ai [data-quota]')!;
	// sotto «pronta · …» della riga di Claude, nella stessa cella della riga
	expect(pezzo.previousElementSibling?.classList.contains('menu__stato')).toBe(true);
	expect(testo(pezzo.querySelector('.quota__quando'))).toMatch(
		/^Settimana, fino a .+ (alle|all’).+$|^Settimana, fino al /
	);
	expect(testo(pezzo.querySelector('.quota__resta'))).toBe('resta il 52%');
	// Codex non è l'AI in uso: la sua riga non dice la misura (la dice quando ci lavori)
	const codex = [...document.querySelectorAll('#menu-ai .menu__voce')].find((r) =>
		/^Codex/.test(testo(r))
	)!;
	expect(codex.querySelector('[data-quota]')).toBeNull();
});

test('il menu: al limite la riga non dice «pronta», dice quando torna; passata l’ora tornano le parole di sempre', async () => {
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: OPZIONI,
		scelto: 'sub:default',
		onScegli: () => {},
		onCollega: () => {}
	});
	await expect.element(menu(screen)).toBeVisible();
	// la finestra finita si rinnova fra un secondo e mezzo: come l'ora che passa mentre il menu è aperto
	quota.applica(
		'claude',
		null,
		limiti([claudeFin(100, 1500, 'five_hour', 'rejected'), claudeFin(40, 80 * ORA, 'seven_day')])
	);
	await expect
		.poll(() => testo(document.querySelector('#menu-ai .menu__stato')))
		.toMatch(/^ferma fino (alle\s|all’).+ · il tuo abbonamento$/);
	const prima = document.querySelectorAll('#menu-ai .quota__finestra');
	expect(prima).toHaveLength(2);
	expect(prima[0]!.hasAttribute('data-finita')).toBe(true);
	expect(testo(prima[0]!.querySelector('.quota__resta'))).toBe('non resta nulla');
	expect(testo(prima[0]!.querySelector('.quota__quando'))).toMatch(/^5 ore, puoi riprovare /);
	// il filo è vuoto
	expect(prima[0]!.getAttribute('data-resta')).toBe('0');
	// passata l'ora: la finestra non c'è più, e la riga torna «pronta»
	await expect
		.poll(() => testo(document.querySelector('#menu-ai .menu__stato')), { timeout: 5000 })
		.toBe('pronta · il tuo abbonamento');
	expect(document.querySelectorAll('#menu-ai .quota__finestra')).toHaveLength(1);
});

test('il menu con più account: ogni riga d’account mostra la sua misura quando è nota, e quando non è nota niente', async () => {
	startupState.setCliProbe({
		cli: 'claude',
		detect: { installed: true, path: null, version: '1' },
		ready: true
	});
	profili.elenchi = {
		claude: {
			base: null,
			profili: [
				{ id: A, nome: null, numero: 2 },
				{ id: B, nome: null, numero: 3 }
			]
		}
	};
	profili.info = {
		'claude|': { email: 'marta@casa.it', plan: 'pro', organization: null },
		[`claude|${A}`]: { email: 'lavoro@studio.it', plan: 'max', organization: null }
	};
	profili.accesso = { [`claude|${A}`]: 'si', [`claude|${B}`]: 'si' };
	const opzioni = buildModelOptions({
		subscription: true,
		enabledModels: {},
		modelInfo: {},
		conti: {
			claude: profili
				.conti('claude')
				.map((c) => ({ id: c.id, nome: c.nome, presenza: true as const }))
		}
	});
	quota.applica(
		'claude',
		A,
		limiti([claudeFin(23, 3 * ORA), claudeFin(40, 80 * ORA, 'seven_day')])
	);
	quota.applica('claude', null, limiti([claudeFin(100, 2 * ORA, 'five_hour', 'rejected')]));
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni,
		scelto: `sub@${A}:default`,
		aiDellaChat: `sub@${A}`,
		onScegli: () => {},
		onCollega: () => {}
	});
	await expect.element(menu(screen)).toBeVisible();
	const righe = [...document.querySelectorAll('#menu-ai .menu__voce')];
	// l'account della chat (in cima, con i modelli) e quello di sempre, ferma; il terzo non ha detto niente
	expect(testo(righe[0]!.querySelector('.menu__stato'))).toMatch(/^pronta · lavoro@studio\.it/);
	expect(righe[0]!.querySelectorAll('.quota__finestra')).toHaveLength(2);
	expect(testo(righe[1]!.querySelector('.menu__stato'))).toMatch(
		/^ferma fino (alle\s|all’).+ · marta@casa\.it$/
	);
	expect(righe[1]!.tagName).toBe('BUTTON');
	// sotto tutta la riga, larga quanto lei: è un figlio diretto del pulsante, dopo «apre una chat nuova»
	const q = righe[1]!.querySelector(':scope > .quota');
	expect(q).not.toBeNull();
	expect(q!.previousElementSibling?.classList.contains('menu__nota')).toBe(true);
	expect(testo(q!.querySelector('.quota__resta'))).toBe('non resta nulla');
	expect(righe[2]!.querySelector('.quota')).toBeNull();
	expect(testo(righe[2]!)).toMatch(/Account 3/);
	// la riga d'account con la misura non è più alta del dovuto: la misura va sotto, non accanto
	const r = righe[1]!.getBoundingClientRect();
	const mq = q!.getBoundingClientRect();
	expect(mq.left).toBeGreaterThanOrEqual(r.left);
	expect(mq.right).toBeLessThanOrEqual(r.right + 1);
});

test('il menu: una misura nuova a menu aperto sfuma solo ciò che cambia, e il filo scorre (movimento pieno)', async () => {
	document.documentElement.removeAttribute('data-movimento');
	quota.applica(
		'claude',
		null,
		limiti([claudeFin(76, 3 * ORA, 'five_hour'), claudeFin(40, 80 * ORA, 'seven_day')])
	);
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: OPZIONI,
		scelto: 'sub:default',
		onScegli: () => {},
		onCollega: () => {}
	});
	await expect.element(menu(screen)).toBeVisible();
	await animazioniFinite();
	const cinque = document.querySelector(
		'#menu-ai .quota__finestra[data-tipo="five_hour"]'
	) as HTMLElement;
	const sett = document.querySelector(
		'#menu-ai .quota__finestra[data-tipo="seven_day"]'
	) as HTMLElement;
	expect(testo(cinque.querySelector('.quota__resta'))).toBe('resta il 24%');
	// la finestra di 5 ore passa da 24% a 17%: cambia solo il numero
	quota.applica('claude', null, limiti([claudeFin(83, 3 * ORA, 'five_hour')]));
	await Promise.resolve();
	const animazioni = (el: Element) =>
		el.getAnimations({ subtree: true }).map((a) => ({
			su: (a.effect as KeyframeEffect).target as HTMLElement,
			tipo: Object.keys((a.effect as KeyframeEffect).getKeyframes()[0] ?? {}).filter(
				(k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k)
			)
		}));
	const su = (el: Element) =>
		animazioni(el).map((x) => `${x.su.className || x.su.tagName}:${x.tipo.join(',')}`);
	// le parole del numero escono, il filo si muove; la riga della settimana e «5 ore, fino a …» restano ferme
	await expect.poll(() => su(cinque).some((s) => s.startsWith('quota__resta:opacity'))).toBe(true);
	expect(su(cinque).some((s) => s.startsWith('quota__quando'))).toBe(false);
	expect(su(cinque).some((s) => s.endsWith(':width'))).toBe(true);
	expect(animazioni(sett)).toEqual([]);
	// finite le animazioni, il numero nuovo c'è e il filo è lungo quanto resta
	await expect
		.poll(() => testo(cinque.querySelector('.quota__resta')), { timeout: 3000 })
		.toBe('resta il 17%');
	await animazioniFinite();
	expect(cinque.getAttribute('data-resta')).toBe('17');
	expect(cinque.hasAttribute('data-poco')).toBe(true);
	expect(sett.hasAttribute('data-poco')).toBe(false);
	document.documentElement.setAttribute('data-movimento', 'ridotto');
});

test('il menu: con meno movimento le parole sfumano (due volte il tempo medio) e il filo salta al posto nuovo', async () => {
	document.documentElement.setAttribute('data-movimento', 'ridotto');
	quota.applica('claude', null, limiti([claudeFin(76, 3 * ORA, 'five_hour')]));
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: OPZIONI,
		scelto: 'sub:default',
		onScegli: () => {},
		onCollega: () => {}
	});
	await expect.element(menu(screen)).toBeVisible();
	await animazioniFinite();
	const f = document.querySelector('#menu-ai .quota__finestra') as HTMLElement;
	quota.applica('claude', null, limiti([claudeFin(10, 3 * ORA, 'five_hour')]));
	await Promise.resolve();
	const tutte = f.getAnimations({ subtree: true });
	// nessuna animazione sul filo: salta
	expect(tutte.some((a) => 'width' in ((a.effect as KeyframeEffect).getKeyframes()[0] ?? {}))).toBe(
		false
	);
	// le parole del numero sfumano 1 → 0 → 1 in un tempo solo
	const parole = tutte.find(
		(a) => ((a.effect as KeyframeEffect).target as HTMLElement).className === 'quota__resta'
	);
	expect(parole).toBeDefined();
	expect((parole!.effect as KeyframeEffect).getKeyframes().map((k) => k.opacity)).toEqual([
		'1',
		'0',
		'1'
	]);
	await expect
		.poll(() => testo(f.querySelector('.quota__resta')), { timeout: 3000 })
		.toBe('resta il 90%');
	expect(f.getAttribute('data-resta')).toBe('90');
});

test('le Impostazioni: la misura sotto la nota di ogni account che ne ha una, e di quando è; l’account che non ha detto niente non ha niente', async () => {
	startupState.setCliProbe({
		cli: 'claude',
		detect: { installed: true, path: null, version: '1' },
		ready: true
	});
	profili.elenchi = { claude: { base: null, profili: [{ id: A, nome: null, numero: 2 }] } };
	profili.info = {
		'claude|': { email: 'marta@casa.it', plan: 'pro', organization: null },
		[`claude|${A}`]: { email: 'lavoro@studio.it', plan: 'max', organization: null }
	};
	profili.accesso = { [`claude|${A}`]: 'si' };
	// quella di sempre: misurata ieri alle 18:40 (la risposta di allora); quella di lavoro: non ha mai risposto
	const ieri = new Date();
	ieri.setDate(ieri.getDate() - 1);
	ieri.setHours(18, 40, 0, 0);
	quota.applica(
		'claude',
		null,
		limiti([claudeFin(60, 2 * 24 * ORA, 'seven_day')]),
		'risposta',
		ieri.getTime()
	);
	const screen = await render(ImpConti, { cli: 'claude' });
	await expect.element(screen.getByRole('group', { name: 'Account di Claude' })).toBeVisible();
	const base = document.querySelector('.imp-riga[data-conto="base"]')!;
	expect(base.querySelectorAll('.quota__finestra')).toHaveLength(1);
	expect(testo(base.querySelector('.quota-nota'))).toBe(
		`Aggiornato all’ultima risposta, ieri alle${NBSP}18:40.`
	);
	// la misura è figlia del nome e sta sotto la nota dell'account (non spinge i comandi)
	expect(base.querySelector('.imp-riga__nome > .quota')).not.toBeNull();
	const lavoro = document.querySelector(`.imp-riga[data-conto="${A}"]`)!;
	expect(lavoro.querySelector('.quota')).toBeNull();
	expect(lavoro.querySelector('.quota-nota')).toBeNull();
	// una misura di adesso dice «adesso»
	quota.applica('claude', A, limiti([claudeFin(10, 3 * ORA)]));
	await expect.poll(() => testo(lavoro.querySelector('.quota-nota'))).toBe('Aggiornato adesso.');
});

test('le Impostazioni in inglese', async () => {
	overwriteGetLocale(() => 'en');
	startupState.setCliProbe({
		cli: 'claude',
		detect: { installed: true, path: null, version: '1' },
		ready: true
	});
	profili.elenchi = { claude: { base: null, profili: [] } };
	quota.applica('claude', null, limiti([claudeFin(10, 3 * ORA)]));
	await render(ImpConti, { cli: 'claude' });
	await expect.poll(() => testo(document.querySelector('.quota-nota'))).toBe('Updated just now.');
	expect(testo(document.querySelector('.quota__resta'))).toBe('90% left');
});

// ── la chat ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Un adapter che a ogni invio dice gli eventi che si danno, poi chiude il turno (come una CLI che risponde). */
function cheDice(eventi: (turno: number, sessionId: string) => AgentEvent[]) {
	let ascolta: ((e: AgentEvent) => void) | undefined;
	let n = 0;
	const adapter: Adapter = {
		onEvent(l) {
			ascolta = l;
			return () => {
				ascolta = undefined;
			};
		},
		async send(o) {
			const sessionId = o.sessionId ?? 'cap-1';
			n += 1;
			const giro = n;
			queueMicrotask(() => {
				for (const e of eventi(giro, sessionId)) ascolta?.(e);
				ascolta?.({ type: 'done', id: `${sessionId}-done-${giro}`, sessionId, status: 'ok' });
			});
			return sessionId;
		},
		async stop() {},
		async interrupt() {}
	};
	return adapter;
}
const testoDellAI = (sessionId: string, giro: number): AgentEvent => ({
	type: 'text',
	id: `${sessionId}-t${giro}`,
	sessionId,
	blockId: `b${giro}`,
	role: 'assistant',
	text: 'Fatto.',
	done: true
});

test('la chat: «Resta poco con Claude» una volta per finestra e per rinnovo, calma, con «Apri una chat nuova»', async () => {
	const rinnovo = Date.now() + 3 * ORA;
	const adapter = cheDice((giro, s) => [
		{
			type: 'rate_limits',
			id: `l${giro}`,
			sessionId: s,
			complete: false,
			windows: [
				{
					kind: 'five_hour',
					usedPercent: 82,
					resetsAt: Math.round(rinnovo / 1000),
					status: 'allowed_warning'
				}
			]
		},
		testoDellAI(s, giro)
	]);
	const onNuovaChat = vi.fn();
	const screen = await render(Conversazione, { adapter, onNuovaChat });
	await expect.element(screen.getByText('Resta poco con Claude')).not.toBeInTheDocument();
	await invia(screen, 'ciao');
	const carta = screen.getByRole('status').filter({ hasText: 'Resta poco con Claude' });
	await expect.element(carta).toBeVisible();
	const t = testo(document.querySelector('[data-avviso-quota] .avviso-chat__testo'));
	expect(t).toMatch(
		/^Per queste 5 ore resta il 18%\. Il prossimo periodo inizia .+\. Se raggiungi il limite, puoi continuare questa chat con un’altra AI\.$/
	);
	expect(t).not.toMatch(/abbonamento/);
	// «Continua con un’altra AI» è il comando normale (apre «Chi lavora con te» sul gruppo delle AI, #345); la chat nuova resta discreta
	expect(
		screen
			.getByRole('button', { name: 'Continua con un’altra AI' })
			.element()
			.classList.contains('comando--discreto')
	).toBe(false);
	const comando = screen.getByRole('button', { name: 'Apri una chat nuova' });
	expect(comando.element().classList.contains('comando--discreto')).toBe(true);
	// chi non vede la carta la sente: il titolo e il testo, a risposta finita (come `avvisoChat` del disegno)
	await expect
		.poll(() => testo(document.querySelector('.annunci')))
		.toMatch(/Resta poco con Claude\. Per queste 5 ore resta il 18%\./);
	// una seconda risposta con la stessa finestra e lo stesso rinnovo non la ripete
	await campo(screen).fill('ancora');
	await screen.getByRole('button', { name: 'Invia' }).click();
	await expect
		.poll(() => document.querySelectorAll('#turni > li.turno[data-risposta]').length)
		.toBe(2);
	expect(document.querySelectorAll('[data-avviso-quota]')).toHaveLength(1);
	await comando.click();
	expect(onNuovaChat).toHaveBeenCalledTimes(1);
	// e l'avviso non esce dagli standard: contrasto e ruoli
	await animazioniFinite();
});

test('la chat: oltre l’80% senza un numero (la CLI dice solo «vicino al limite») l’avviso dice «resta poco», e con più account nomina quale', async () => {
	const rinnovo = Math.round((Date.now() + 5 * ORA) / 1000);
	const adapter = cheDice((giro, s) => [
		{
			type: 'rate_limits',
			id: `l${giro}`,
			sessionId: s,
			complete: false,
			windows: [{ kind: 'seven_day', resetsAt: rinnovo, status: 'allowed_warning' }]
		},
		testoDellAI(s, giro)
	]);
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	await expect.element(screen.getByText('Resta poco con Claude')).toBeVisible();
	expect(testo(document.querySelector('[data-avviso-quota] .avviso-chat__testo'))).toMatch(
		/^Per questa settimana resta poco\. Il prossimo periodo inizia /
	);
});

test('la chat: un limite già al 100% non ha l’avviso: ha l’errore del limite, con l’ora della misura anche se la CLI non la dice', async () => {
	const rinnovo = Date.now() + 90 * 60_000;
	const adapter = cheDice((giro, s) => [
		{
			type: 'rate_limits',
			id: `l${giro}`,
			sessionId: s,
			complete: false,
			windows: [
				{
					kind: 'five_hour',
					usedPercent: 100,
					resetsAt: Math.round(rinnovo / 1000),
					status: 'rejected'
				}
			]
		},
		{
			type: 'error',
			id: `e${giro}`,
			sessionId: s,
			message: 'API Error: 429 rate_limit_error',
			code: '429'
		}
	]);
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	await expect
		.element(screen.getByText(/Hai raggiunto il limite del tuo abbonamento con Claude\./))
		.toBeVisible();
	expect(document.querySelectorAll('[data-avviso-quota]')).toHaveLength(0);
	// la stessa ora di «ferma fino alle …» nel menu: un formato solo (se il rinnovo cade oggi; se no la frase non dice un'ora che inganna)
	const frase = testo(document.querySelector('#turni')!);
	const oggi = new Date(rinnovo).toDateString() === new Date().toDateString();
	if (oggi) expect(frase).toMatch(/Torna disponibile (alle\s|all’)\d{1,2}(:\d{2})?\./);
	else expect(frase).not.toMatch(/Torna disponibile/);
});

test('con la chiave diretta ogni risposta dice quanto è costata e la storia il totale; per un abbonamento niente costo', async () => {
	const costi = [0.123, 0.05];
	const adapter = cheDice((giro, s) => [
		testoDellAI(s, giro),
		{
			type: 'usage',
			id: `u${giro}`,
			sessionId: s,
			inputTokens: 100,
			outputTokens: 20,
			costUsd: costi[giro - 1] ?? 0.01
		}
	]);
	const screen = await render(Conversazione, {
		adapter,
		modelSel: { channel: 'api', provider: 'openrouter', modelId: 'anthropic/claude-sonnet-5' }
	});
	await invia(screen, 'ciao');
	await expect
		.poll(() => document.querySelectorAll('#turni > li.turno[data-risposta]').length)
		.toBe(1);
	await campo(screen).fill('ancora');
	await screen.getByRole('button', { name: 'Invia' }).click();
	await expect
		.poll(() => document.querySelectorAll('#turni > li.turno[data-risposta] .costo').length)
		.toBe(2);
	const righe = [
		...document.querySelectorAll(
			'#turni .dettaglio ol > li:last-of-type, #turni .dettaglio ol > li'
		)
	]
		.map((li) => testo(li))
		.filter((t) => /circa/.test(t));
	expect(righe[0]).toMatch(/ · circa 0,12 \$$/);
	expect(righe[1]).toMatch(/ · circa 0,05 \$$/);
	// il costo non si spezza: il simbolo e la cifra stanno insieme
	expect(getComputedStyle(document.querySelector('.costo')!).whiteSpace).toBe('nowrap');
	// la storia, in cima: il totale (0,123 + 0,05 = 0,173) e da dove viene la stima
	const storia = await render(Storia, {});
	await expect
		.poll(() => testo(document.querySelector('.storia__costo')))
		.toBe(
			'Con la tua chiave questa chat è costata finora circa 0,17 $. La stima si basa sui prezzi di OpenRouter.'
		);
	expect(
		document.querySelector('.storia__testo')!.firstElementChild!.classList.contains('storia__costo')
	).toBe(true);
	// il grassetto è sul totale intero, come nel disegno: «circa 0,17 $», non solo il numero
	expect(testo(document.querySelector('.storia__costo b'))).toBe('circa 0,17 $');
	storia.unmount();
	overwriteGetLocale(() => 'en');
	await render(Storia, {});
	await expect
		.poll(() => testo(document.querySelector('.storia__costo')))
		.toBe(
			'With your key, this chat has cost about $0.17 so far. The estimate is based on OpenRouter’s prices.'
		);
	expect(testo(document.querySelector('.storia__costo b'))).toBe('about $0.17');
	ui.messaggi = [];
});

test('se le risposte costano meno di mezzo centesimo il totale lo dice con la sua frase: «meno di 0,01 $», mai «circa 0,00 $»', async () => {
	const costi = [0.002, 0.001];
	const adapter = cheDice((giro, s) => [
		testoDellAI(s, giro),
		{
			type: 'usage',
			id: `u${giro}`,
			sessionId: s,
			inputTokens: 100,
			outputTokens: 20,
			costUsd: costi[giro - 1] ?? 0.001
		}
	]);
	const screen = await render(Conversazione, {
		adapter,
		modelSel: { channel: 'api', provider: 'openrouter', modelId: 'anthropic/claude-sonnet-5' }
	});
	await invia(screen, 'ciao');
	await expect
		.poll(() => document.querySelectorAll('#turni > li.turno[data-risposta] .costo').length)
		.toBe(1);
	const storia = await render(Storia, {});
	await expect
		.poll(() => testo(document.querySelector('.storia__costo')))
		.toBe(
			'Con la tua chiave questa chat è costata finora meno di 0,01 $. La stima si basa sui prezzi di OpenRouter.'
		);
	expect(testo(document.querySelector('.storia__costo b'))).toBe('meno di 0,01 $');
	storia.unmount();
	overwriteGetLocale(() => 'en');
	await render(Storia, {});
	await expect
		.poll(() => testo(document.querySelector('.storia__costo')))
		.toBe(
			'With your key, this chat has cost less than $0.01 so far. The estimate is based on OpenRouter’s prices.'
		);
	expect(testo(document.querySelector('.storia__costo b'))).toBe('less than $0.01');
	ui.messaggi = [];
});

test('con un abbonamento nessun costo: né nella riga che chiude la risposta né nella storia, anche se la CLI manda un’altra stima', async () => {
	const adapter = cheDice((giro, s) => [
		testoDellAI(s, giro),
		{ type: 'usage', id: `u${giro}`, sessionId: s, inputTokens: 100, outputTokens: 20 }
	]);
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	await expect
		.poll(() => document.querySelectorAll('#turni > li.turno[data-risposta]').length)
		.toBe(1);
	expect(document.querySelector('.costo')).toBeNull();
	await render(Storia, {});
	expect(document.querySelector('.storia__costo')).toBeNull();
	ui.messaggi = [];
});

// ── Le correzioni dalla revisione del codice (quarta parte, 23/12/2026) ──

/** Una chat con la sua prima risposta che dice «resta poco» (five_hour all'82%, rinnovo fra 3 ore). */
const chatConAvviso = (rinnovo: number) =>
	cheDice((giro, s) => [
		{
			type: 'rate_limits',
			id: `l${giro}`,
			sessionId: s,
			complete: false,
			windows: [
				{
					kind: 'five_hour',
					usedPercent: 82,
					resetsAt: Math.round(rinnovo / 1000),
					status: 'allowed_warning'
				}
			]
		},
		testoDellAI(s, giro)
	]);

test('la chat: l’avviso «resta poco» non resta per sempre: sparisce quando una misura dopo dice che la finestra non è più «poco»', async () => {
	const adapter = chatConAvviso(Date.now() + 3 * ORA);
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	await expect.element(screen.getByText('Resta poco con Claude')).toBeVisible();
	// la misura dopo (una risposta di un'altra chat, una lettura): resta il 70%
	quota.applica('claude', null, limiti([claudeFin(30, 3 * ORA)]));
	await expect.element(screen.getByText('Resta poco con Claude')).not.toBeInTheDocument();
	expect(document.querySelectorAll('[data-avviso-quota]')).toHaveLength(0);
	// e finita (al 100%) non è più l'avviso: c'è l'errore del limite
	quota.applica('claude', null, limiti([claudeFin(100, 3 * ORA, 'five_hour', 'rejected')]));
	expect(document.querySelectorAll('[data-avviso-quota]')).toHaveLength(0);
});

test('la chat: l’avviso sparisce quando la finestra si rinnova, e non torna con la misura nuova', async () => {
	const rinnovo = Date.now() + 3 * ORA;
	const adapter = chatConAvviso(rinnovo);
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	await expect.element(screen.getByText('Resta poco con Claude')).toBeVisible();
	// passate le 3 ore: la finestra si è rinnovata (la prima risposta dopo porta un'altra finestra, nuova e quasi vuota)
	quota.applica(
		'claude',
		null,
		limiti([claudeFin(2, 5 * ORA, 'five_hour')]),
		'risposta',
		Date.now() + 4 * ORA
	);
	await expect.element(screen.getByText('Resta poco con Claude')).not.toBeInTheDocument();
});

test('la chat: l’avviso dice l’AI e l’account di quando è nato, anche se l’account si chiama in un altro modo dopo', async () => {
	startupState.setCliProbe({
		cli: 'claude',
		detect: { installed: true, path: null, version: '1' },
		ready: true
	});
	profili.elenchi = {
		claude: {
			base: null,
			profili: [
				{ id: A, nome: null, numero: 2 },
				{ id: B, nome: null, numero: 3 }
			]
		}
	};
	profili.info = {
		'claude|': { email: 'marta@casa.it', plan: 'pro', organization: null },
		[`claude|${A}`]: { email: 'lavoro@studio.it', plan: 'max', organization: null }
	};
	profili.accesso = { [`claude|${A}`]: 'si', [`claude|${B}`]: 'si' };
	const adapter = cheDice((giro, s) => [
		{
			type: 'rate_limits',
			id: `l${giro}`,
			sessionId: s,
			complete: false,
			windows: [
				{
					kind: 'five_hour',
					usedPercent: 82,
					resetsAt: Math.round((Date.now() + 3 * ORA) / 1000),
					status: 'allowed_warning'
				}
			]
		},
		testoDellAI(s, giro)
	]);
	const screen = await render(Conversazione, {
		adapter,
		modelSel: { channel: 'subscription', model: 'default', profile: A }
	});
	await invia(screen, 'ciao');
	await expect.element(screen.getByText('Resta poco con Claude')).toBeVisible();
	const frase = () => testo(document.querySelector('[data-avviso-quota] .avviso-chat__testo'));
	expect(frase()).toContain('lavoro@studio.it');
	// l'account cambia nome (o la chat passa a un altro): la carta resta di chi l'ha detta, non della chat di adesso
	profili.info = {
		...profili.info,
		[`claude|${A}`]: { email: 'altro@studio.it', plan: 'max', organization: null }
	};
	await new Promise((r) => setTimeout(r, 50));
	expect(frase()).toContain('lavoro@studio.it');
	expect(frase()).not.toContain('altro@studio.it');
});

test('la chat: la scheda del limite di un turno vecchio non dice l’ora di rinnovo di oggi; quella dell’ultimo sì', async () => {
	// un orario fisso (le 12:00): il rinnovo cade oggi, e la prova non dipende dall'ora in cui gira
	vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 23, 12, 0, 0) });
	try {
		const rinnovo = Date.now() + 90 * 60_000;
		const adapter = cheDice((giro, s) =>
			giro === 1
				? [
						{
							type: 'rate_limits',
							id: `l${giro}`,
							sessionId: s,
							complete: false,
							windows: [
								{
									kind: 'five_hour',
									usedPercent: 100,
									resetsAt: Math.round(rinnovo / 1000),
									status: 'rejected'
								}
							]
						},
						{
							type: 'error',
							id: `e${giro}`,
							sessionId: s,
							message: 'API Error: 429 rate_limit_error',
							code: '429'
						}
					]
				: [testoDellAI(s, giro)]
		);
		const screen = await render(Conversazione, { adapter });
		await invia(screen, 'ciao');
		await expect
			.element(screen.getByText(/Hai raggiunto il limite del tuo abbonamento con Claude\./))
			.toBeVisible();
		// la scheda dell'ultima (e per ora sola) risposta dice l'ora
		expect(testo(document.querySelector('#turni .errore-scheda'))).toMatch(
			/Torna disponibile (alle\s|all’)13:30\./
		);
		// un turno dopo: la misura resta quella (la finestra è ancora finita), ma la scheda del primo turno non è più dell'ultima risposta
		await campo(screen).fill('ancora');
		await screen.getByRole('button', { name: 'Invia' }).click();
		await expect
			.poll(() => document.querySelectorAll('#turni > li.turno[data-risposta]').length)
			.toBe(2);
		expect(testo(document.querySelector('#turni .errore-scheda'))).not.toMatch(/Torna disponibile/);
	} finally {
		vi.useRealTimers();
	}
});

test('nei dettagli della risposta il nome del modello non si spezza al trattino, a nessuna larghezza, anche col costo in coda', async () => {
	const NOME = 'anthropic/claude-sonnet-5';
	const adapter = cheDice((giro, s) => [
		// il fornitore dice quale modello ha risposto: nei dettagli sta il suo nome intero
		{ type: 'model', id: `mo${giro}`, sessionId: s, model: NOME },
		testoDellAI(s, giro),
		{
			type: 'usage',
			id: `u${giro}`,
			sessionId: s,
			inputTokens: 100,
			outputTokens: 20,
			costUsd: 0.05
		}
	]);
	const screen = await render(Conversazione, {
		adapter,
		modelSel: { channel: 'api', provider: 'openrouter', modelId: NOME }
	});
	await invia(screen, 'ciao');
	await expect.poll(() => document.querySelectorAll('#turni .costo').length).toBe(1);
	await screen.getByRole('button', { name: 'Che cosa ha fatto' }).click();
	// le righe su cui sta il nome: la stessa, sempre (un nome spezzato ha il suo inizio e la sua fine su righe diverse)
	const righeDelNome = (): number => {
		const radice = document.querySelector('#turni .dettaglio')!;
		const giro = document.createTreeWalker(radice, NodeFilter.SHOW_TEXT);
		for (let n = giro.nextNode(); n; n = giro.nextNode()) {
			const i = (n.nodeValue ?? '').indexOf(NOME);
			if (i < 0) continue;
			const r = document.createRange();
			r.setStart(n, i);
			r.setEnd(n, i + NOME.length);
			return new Set([...r.getClientRects()].map((q) => Math.round(q.top))).size;
		}
		throw new Error('il nome del modello non è nei dettagli');
	};
	await expect.poll(() => testo(document.querySelector('#turni .dettaglio'))).toContain(NOME);
	for (const larghezza of [300, 320, 340, 360, 380, 400, 420, 440, 480, 520]) {
		await page.viewport(larghezza, 800);
		await new Promise((r) => setTimeout(r, 60));
		expect(righeDelNome(), `a ${larghezza} px il nome sta su una riga sola`).toBe(1);
	}
});
