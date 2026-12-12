// Le parti pure di porta-design.mjs: quali file del design system entrano nell'app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scegli, impronta, estraiSimboli } from './porta-design.mjs';

test('si portano i token, i fogli dei pezzi e i caratteri con le licenze; non i fogli della ricostruzione', () => {
	assert.deepEqual(
		scegli(
			['turno.css', 'sito.css', 'base.css', 'arrivo.css', 'senza-script.css', 'LEGGIMI.md'],
			['DMSans-VF.ttf', 'OFL-DMSans.txt', 'anteprima.png']
		),
		[
			'token.css',
			'componenti/base.css',
			'componenti/turno.css',
			'caratteri/DMSans-VF.ttf',
			'caratteri/OFL-DMSans.txt'
		]
	);
});

test("l'impronta è lo sha256 del contenuto", () => {
	assert.equal(
		impronta(Buffer.from('abc')),
		'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
	);
});

test('le icone: i <symbol> di index.html così come sono, nell’ordine', () => {
	const html =
		'<svg hidden><symbol id="i-piu" viewBox="0 0 16 16"><path d="M8 3v10"/></symbol>\n<symbol id="i-meno"><path d="M3 8h10"/></symbol></svg><symbolo>';
	assert.deepEqual(estraiSimboli(html), [
		'<symbol id="i-piu" viewBox="0 0 16 16"><path d="M8 3v10"/></symbol>',
		'<symbol id="i-meno"><path d="M3 8h10"/></symbol>'
	]);
});
