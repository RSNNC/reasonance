import { test, expect, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type {
	Adapter,
	AgentEvent,
	AgentEventListener,
	MidTurnMessage,
	MidTurnMode,
	MidTurnOutcome,
	SendOptions,
	WithdrawOutcome
} from '@reasonance/transport-contract';
import Conversazione from '../src/lib/interfaccia/conversazione/Conversazione.svelte';
import { animazioniFinite, fotogramma, invia, campo } from './aiuti/chat';

// #396, settimo giro: la presa (il messaggio scritto mentre l'AI lavora, che l'AI ha letto) ha UN SOLO orologio. Prima la riga «in attesa» chiudeva il suo posto con un'animazione
// di Svelte (che parte un fotogramma dopo, dopo la sua animazione «di ritardo» vuota) e il messaggio saliva con due animazioni sue (una per il posto, una per lo spostamento, e
// quella dello spostamento sulla scheda video, che parte quando la scheda è pronta): tre orologi che partivano in fotogrammi diversi. Quando il messaggio partiva uno o due
// fotogrammi dopo il suo posto restava una dozzina di pixel fuori dal percorso per tutta la salita, e poi scattava: 4 volte su 12 sul computer finto (Playwright, 24/12/2026).
// Qui, senza aspettare i fotogrammi, si guarda come è fatto il gesto: dentro lo stesso aggiornamento la riga se ne va (niente uscita che tiene il posto), il messaggio ha
// un'animazione sola, e fermandola a ogni dodicesimo del suo tempo il messaggio e la chat sopra stanno sul loro percorso, da dove era la riga a dove arriva.

beforeEach(async () => {
	await page.viewport(1280, 800);
	document.documentElement.removeAttribute('data-movimento');
});
afterEach(() => {
	document.documentElement.setAttribute('data-movimento', 'ridotto');
});

class Claude implements Adapter {
	steers: MidTurnMessage[] = [];
	#ascolto: AgentEventListener | undefined;
	async send(o: SendOptions): Promise<string> {
		return o.sessionId ?? 'claude-1';
	}
	async stop(): Promise<void> {}
	async interrupt(): Promise<void> {}
	midTurn(): MidTurnMode {
		return 'next-step';
	}
	async steer(m: MidTurnMessage): Promise<MidTurnOutcome> {
		this.steers.push(m);
		return 'queued';
	}
	async withdraw(): Promise<WithdrawOutcome> {
		return 'removed';
	}
	onEvent(l: AgentEventListener) {
		this.#ascolto = l;
		return () => (this.#ascolto = undefined);
	}
	manda(e: Record<string, unknown>): void {
		this.#ascolto?.({ id: `e${++this.n}`, sessionId: 'claude-1', ...e } as unknown as AgentEvent);
	}
	n = 0;
}

const cima = (el: Element) => el.getBoundingClientRect().top;

test('la presa ha un solo orologio: la riga se ne va nello stesso aggiornamento, il messaggio ha un’animazione sola, e ogni dodicesimo sta sul suo percorso', async () => {
	const adapter = new Claude();
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'Fammi una pagina per la ciclofficina');
	adapter.manda({ type: 'model', model: 'claude-haiku-5' });
	adapter.manda({
		type: 'tool_use',
		toolUseId: 't1',
		toolName: 'Write',
		input: { file_path: '/progetti/officina/index.html', content: 'x' }
	});
	adapter.manda({ type: 'tool_result', toolUseId: 't1', output: 'ok', isError: false });
	flushSync();
	await fotogramma();
	// la persona scrive mentre l'AI lavora
	await campo(screen).fill('Già che ci sei, metti anche il numero di telefono in alto.');
	await campo(screen).click();
	await userEvent.keyboard('{Enter}');
	await expect.poll(() => document.querySelectorAll('[data-attesa]').length).toBe(1);
	await animazioniFinite();
	await fotogramma();

	// com'è la chat un istante prima della presa
	const riga = document.querySelector<HTMLElement>('[data-attesa]')!;
	const daCima = cima(riga);
	const primoPrima = cima(document.querySelector('#turni > li')!);

	// si guarda ogni animazione che nasce da qui in avanti, e si ferma: così si legge il gesto fotogramma per fotogramma, senza orologio
	const animate = Element.prototype.animate;
	const nate: Array<{ el: Element; an: Animation; rigaPresente: boolean }> = [];
	Element.prototype.animate = function (this: Element, ...args: Parameters<typeof animate>) {
		const an = animate.apply(this, args);
		if (this.matches('[data-preso]')) {
			an.pause();
			nate.push({ el: this, an, rigaPresente: !!document.querySelector('[data-attesa]') });
		}
		return an;
	};
	try {
		// l'AI legge il messaggio: la riga sfuma, e quando ha finito il messaggio sale
		adapter.manda({ type: 'message', messageId: adapter.steers[0]!.messageId, state: 'started' });
		await expect.poll(() => nate.length, { timeout: 5000 }).toBeGreaterThan(0);
		const preso = nate[0]!.el as HTMLElement;
		const sue = nate.filter((x) => x.el === preso);
		expect(sue, 'il messaggio che sale ha un’animazione sola').toHaveLength(1);
		expect(
			nate.every((x) => !x.rigaPresente),
			'quando il messaggio si muove la riga non è più nella lista: non tiene il posto con un’uscita sua'
		).toBe(true);
		const { an } = sue[0]!;
		const proprieta = new Set(
			(an.effect as KeyframeEffect).getKeyframes().flatMap((k) => Object.keys(k))
		);
		expect(proprieta.has('marginBottom') && proprieta.has('transform')).toBe(true);
		const t = Number((an.effect as KeyframeEffect).getTiming().duration);
		expect(t).toBeGreaterThan(0);

		const primo = document.querySelector('#turni > li')!;
		const presoA: number[] = [];
		const primoA: number[] = [];
		for (let k = 0; k <= 12; k++) {
			an.currentTime = (t * k) / 12;
			presoA.push(cima(preso));
			primoA.push(cima(primo));
		}
		// parte da dove era la riga, e la chat sopra non salta di quanto era alta la riga
		expect(presoA[0]!, 'parte da dov’era la riga').toBeCloseTo(daCima, 0);
		expect(primoA[0]!, 'la chat sopra non salta quando la riga se ne va').toBeCloseTo(
			primoPrima,
			0
		);
		// e va al suo posto senza uscire dal percorso (mai oltre le due estremità), come la chat sopra
		for (const [nome, serie] of [
			['il messaggio', presoA],
			['la chat sopra', primoA]
		] as const) {
			const da = Math.min(serie[0]!, serie[12]!) - 0.6;
			const a = Math.max(serie[0]!, serie[12]!) + 0.6;
			serie.forEach((v, k) =>
				expect(
					v,
					`${nome} al ${k}/12: ${serie.map((x) => x.toFixed(1)).join(' ')}`
				).toBeGreaterThanOrEqual(da)
			);
			serie.forEach((v, k) =>
				expect(
					v,
					`${nome} al ${k}/12: ${serie.map((x) => x.toFixed(1)).join(' ')}`
				).toBeLessThanOrEqual(a)
			);
		}
	} finally {
		Element.prototype.animate = animate;
		for (const x of nate) x.an.finish();
	}
});

test('due messaggi letti insieme: ognuno parte da dov’era la sua riga, e la chat sopra non salta', async () => {
	const adapter = new Claude();
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'Fammi una pagina per la ciclofficina');
	adapter.manda({ type: 'model', model: 'claude-haiku-5' });
	adapter.manda({
		type: 'tool_use',
		toolUseId: 't1',
		toolName: 'Write',
		input: { file_path: '/progetti/officina/index.html', content: 'x' }
	});
	adapter.manda({ type: 'tool_result', toolUseId: 't1', output: 'ok', isError: false });
	flushSync();
	await fotogramma();
	for (const [i, testo] of [
		'Metti anche il numero di telefono in alto.',
		'E gli orari.'
	].entries()) {
		await campo(screen).fill(testo);
		await campo(screen).click();
		await userEvent.keyboard('{Enter}');
		await expect.poll(() => document.querySelectorAll('[data-attesa]').length).toBe(i + 1);
	}
	await animazioniFinite();
	await fotogramma();
	const righe = [...document.querySelectorAll<HTMLElement>('[data-attesa]')];
	const daCima = righe.map(cima);
	const primoPrima = cima(document.querySelector('#turni > li')!);

	const animate = Element.prototype.animate;
	const nate: Array<{ el: Element; an: Animation }> = [];
	Element.prototype.animate = function (this: Element, ...args: Parameters<typeof animate>) {
		const an = animate.apply(this, args);
		if (this.matches('[data-preso]')) {
			an.pause();
			nate.push({ el: this, an });
		}
		return an;
	};
	try {
		for (const s of adapter.steers)
			adapter.manda({ type: 'message', messageId: s.messageId, state: 'started' });
		await expect.poll(() => nate.length, { timeout: 5000 }).toBe(2);
		const t = Number((nate[0]!.an.effect as KeyframeEffect).getTiming().duration);
		const primo = document.querySelector('#turni > li')!;
		const presiA: number[][] = [[], []];
		const primoA: number[] = [];
		for (let k = 0; k <= 12; k++) {
			for (const { an } of nate) an.currentTime = (t * k) / 12;
			nate.forEach(({ el }, i) => presiA[i]!.push(cima(el)));
			primoA.push(cima(primo));
		}
		presiA.forEach((serie, i) =>
			expect(
				serie[0]!,
				`il messaggio ${i + 1} parte da dov’era la sua riga: ${serie.map((x) => x.toFixed(1)).join(' ')}`
			).toBeCloseTo(daCima[i]!, 0)
		);
		expect(primoA[0]!, 'la chat sopra non salta quando le righe se ne vanno').toBeCloseTo(
			primoPrima,
			0
		);
	} finally {
		Element.prototype.animate = animate;
		for (const x of nate) x.an.finish();
	}
});
