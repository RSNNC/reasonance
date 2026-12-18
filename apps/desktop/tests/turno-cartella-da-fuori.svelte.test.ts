import { test, expect } from 'vitest';
import { flushSync } from 'svelte';
import type { Adapter, AgentEventListener, SendOptions } from '@reasonance/transport-contract';
import { Turno } from '../src/lib/chat/turno.svelte';
import { inUnaRadice } from './radice-effetti.svelte';

/**
 * La giornata tipo (#426) l'ha trovato il 17/12/2026 sulla 2.2.0: aperta con `reasonance .` dentro il progetto, la testata diceva
 * «Lavoriamo nella cartella sito-statico», ma il primo invio chiedeva «Come chiamo la cartella?» e il lavoro sarebbe finito in una
 * cartella nuova. La cartella arriva da fuori quando la conversazione della chat vuota è già nata (`Finestra.apriDaFuori` la scrive
 * nella chat, la conversazione non rinasce): il turno deve seguirla finché la chat non ha messaggi.
 */
class Trasporto implements Adapter {
	inviati: SendOptions[] = [];
	async send(o: SendOptions): Promise<string> {
		this.inviati.push(o);
		return 'sess-1';
	}
	async interrupt(): Promise<void> {}
	async stop(): Promise<void> {}
	onEvent(_l: AgentEventListener) {
		return () => {};
	}
}

function conLaCartellaDopo() {
	const props = $state<{ projectDir: string | undefined }>({ projectDir: undefined });
	const trasporto = new Trasporto();
	const nomi: string[] = [];
	const nuove: string[] = [];
	const { valore: turno, ferma } = inUnaRadice(() => {
		const t = new Turno(
			{
				adapter: trasporto,
				get projectDir() {
					return props.projectDir;
				},
				onEnsureProject: async (n) => {
					nuove.push(n);
					return `/progetti/${n}`;
				}
			},
			{
				chiediNome: async (p) => {
					nomi.push(p);
					return p;
				}
			}
		);
		t.collega();
		return t;
	});
	return { props, turno, trasporto, nomi, nuove, ferma };
}

test('la cartella data da fuori dopo la nascita della conversazione è quella del primo invio', async () => {
	const { props, turno, trasporto, nomi, nuove, ferma } = conLaCartellaDopo();
	try {
		props.projectDir = '/home/marta/sito-statico';
		flushSync();
		expect(turno.boundFolder).toBe('/home/marta/sito-statico');
		const stacca = turno.ascolta();
		await turno.invia('Che cosa c’è in questa cartella?');
		stacca();
		expect(nomi, 'non chiede il nome di una cartella nuova').toEqual([]);
		expect(nuove, 'non crea una cartella nuova').toEqual([]);
		expect(trasporto.inviati[0]?.cwd).toBe('/home/marta/sito-statico');
	} finally {
		ferma();
	}
});

test('una chat che ha già i suoi messaggi non cambia cartella', () => {
	const { props, turno, ferma } = conLaCartellaDopo();
	try {
		turno.messages = [{ id: 'a', role: 'user', blocks: [] }];
		props.projectDir = '/altrove';
		flushSync();
		expect(turno.boundFolder).toBeUndefined();
	} finally {
		ferma();
	}
});

test('#426 la cartella tolta alla chat vuota («I tuoi progetti» dal menu): la chat la lascia, e il primo invio chiede il nome di una cartella nuova', async () => {
	const { props, turno, trasporto, nomi, ferma } = conLaCartellaDopo();
	try {
		props.projectDir = '/home/marta/sito-statico';
		flushSync();
		expect(turno.cartellaChat).toBe('/home/marta/sito-statico');
		props.projectDir = undefined;
		flushSync();
		expect(turno.boundFolder).toBeUndefined();
		expect(turno.cartellaChat, 'la casa non ha più il progetto').toBeUndefined();
		const stacca = turno.ascolta();
		await turno.invia('Fammi una pagina');
		stacca();
		expect(nomi, 'torna la domanda del nome: è una cartella nuova').toEqual(['Fammi una pagina']);
		expect(trasporto.inviati[0]?.cwd).not.toBe('/home/marta/sito-statico');
	} finally {
		ferma();
	}
});
