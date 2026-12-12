import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nomeCollegamento, proteggi } from './proteggi-browser-playwright.mjs';

test('il collegamento punta a una cartella stabile con una copia di browsers.json', () => {
	const base = mkdtempSync(join(tmpdir(), 'proteggi-'));
	const sorgente = join(base, 'browsers.json');
	writeFileSync(sorgente, '{"browsers":[{"name":"chromium","revision":"1248"}]}');
	writeFileSync(join(base, 'package.json'), '{"name":"playwright-core","version":"1.64.1"}');
	const cache = join(base, 'cache');
	const stabile = join(base, 'stabile');
	const { collegamento } = proteggi({ browsersJson: sorgente, cache, stabile });
	// Playwright legge il collegamento, ne prende il percorso e vi cerca `browsers.json`.
	assert.equal(readFileSync(collegamento, 'utf8'), stabile);
	assert.ok(existsSync(join(readFileSync(collegamento, 'utf8'), 'browsers.json')));
	assert.equal(collegamento, join(cache, '.links', nomeCollegamento(stabile)));
	assert.match(readFileSync(join(stabile, 'browsers.json'), 'utf8'), /1248/);
	assert.ok(existsSync(join(stabile, 'package.json')));
});

test('senza browsers.json si ferma e lo dice', () => {
	const base = mkdtempSync(join(tmpdir(), 'proteggi-'));
	assert.throws(
		() =>
			proteggi({ browsersJson: join(base, 'non-c-e.json'), cache: base, stabile: join(base, 's') }),
		/manca/
	);
});
