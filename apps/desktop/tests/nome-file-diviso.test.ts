import { describe, expect, test } from 'vitest';
import { CODA_NOME, dividiNome } from '../src/lib/file/percorsi';

/**
 * Il nome di un file nella testata del lettore (c P10, `percorso-v1.8.11`): si taglia a metà, con l'estensione sempre
 * intera. Qui la regola con cui lo si divide (il disegno la fa in `cartella.js`: ultimi 4 caratteri prima dell'ultimo
 * punto, e il punto con ciò che segue); com'è reso lo guarda `e2e/aspetto/nome-file.spec.ts`.
 */

describe('dividiNome', () => {
	test('un nome lungo: la fine sono gli ultimi 4 caratteri prima dell’estensione e l’estensione', () => {
		expect(dividiNome('2026-08-11 Sardegna 04.jpg')).toEqual({
			inizio: '2026-08-11 Sardegn',
			fine: 'a 04.jpg'
		});
		expect(CODA_NOME).toBe(4);
	});

	test('inizio + fine è sempre il nome intero', () => {
		for (const nome of [
			'cane.png',
			'a.b',
			'index.html',
			'curriculum-2019.pdf',
			'archivio.tar.gz',
			'Preventivo-ciclofficina-rossi-versione-finale-rivista.docx',
			'senza-estensione',
			'.gitignore',
			'finisce-col-punto.',
			'x',
			''
		]) {
			const { inizio, fine } = dividiNome(nome);
			expect(inizio + fine, nome).toBe(nome);
		}
	});

	test('un nome corto sta tutto nella fine: niente da tagliare a sinistra', () => {
		expect(dividiNome('cane.png')).toEqual({ inizio: '', fine: 'cane.png' });
		expect(dividiNome('a.b')).toEqual({ inizio: '', fine: 'a.b' });
	});

	test('con più punti l’estensione è dopo l’ultimo, come nel disegno', () => {
		expect(dividiNome('archivio-storico.tar.gz')).toEqual({
			inizio: 'archivio-storico',
			fine: '.tar.gz'
		});
	});

	test('senza estensione, o col solo punto davanti: la fine sono gli ultimi 4 caratteri', () => {
		expect(dividiNome('Makefile-vecchio-di-prova')).toEqual({
			inizio: 'Makefile-vecchio-di-p',
			fine: 'rova'
		});
		expect(dividiNome('.gitignore')).toEqual({ inizio: '.gitig', fine: 'nore' });
	});

	test('un’emoji o una lettera con l’accento scritto a parte non si spezzano a metà', () => {
		const emoji = dividiNome('foto-del-mare-🌊🌊🌊🌊🌊.jpg');
		expect(emoji).toEqual({ inizio: 'foto-del-mare-🌊', fine: '🌊🌊🌊🌊.jpg' });
		// «e» + accento combinante: il segno resta con la sua lettera
		const accento = dividiNome('caffé-con-latte-é.txt');
		expect(accento.fine).toBe('te-é.txt');
		expect(accento.inizio).toBe('caffé-con-lat');
		expect(accento.fine.startsWith('́')).toBe(false);
	});
});
