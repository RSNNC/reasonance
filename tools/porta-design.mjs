#!/usr/bin/env node
/**
 * `node tools/porta-design.mjs <versione> [--da <cartella del design system>]` — porta nell'app il design system.
 *
 * Il design system ha una fonte sola, la sua repo (`RSNNC/reasonance-design-system`): nell'app ce n'è una copia di sola
 * lettura in `apps/desktop/src/lib/aspetto/` (porting, PIANO §2.1). Questo script è l'unico modo di aggiornarla: copia
 * dalla cartella `percorso/` della repo i token, i fogli dei pezzi e i caratteri con le loro licenze, e riscrive
 * `ORIGINE.json` con la versione, il commit della repo e l'impronta (sha256) di ogni file. La prova
 * `apps/desktop/tests/aspetto-origine.test.ts` fallisce se un file copiato è stato toccato a mano: un pezzo che manca si
 * aggiunge prima nella repo del design system, poi si riporta (D15: «si aggiunge, non si riscrive»).
 *
 * `<versione>`: l'etichetta della repo (per esempio `percorso-v1`) o un commit. I file si leggono **da git, a quella
 * versione**, non dalla cartella di lavoro: le modifiche in corso nella repo non entrano nell'app. Solo se la versione
 * non è un riferimento di git (`--lavoro`, o un nome che git non conosce) si copia la cartella di lavoro così com'è, e
 * `ORIGINE.json` dice quali file sono diversi dall'ultimo commit.
 *
 * Le icone sono i `<symbol>` di `percorso/index.html`, copiati così come sono in `icone.svg` (anche lui con la sua
 * impronta).
 *
 * I fogli che non si portano: `sito.css` (il sito d'esempio, con i selettori della ricostruzione), `arrivo.css`
 * (nell'app l'arrivo lo fanno le transizioni), `senza-script.css` (in Tauri lo script c'è sempre).
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RADICE = join(dirname(fileURLToPath(import.meta.url)), '..');
const ASPETTO = join(RADICE, 'apps/desktop/src/lib/aspetto');
const NON_SI_PORTANO = new Set(['sito.css', 'arrivo.css', 'senza-script.css']);

/** Quali file si portano, dati i nomi dei file di `componenti/` e di `caratteri/` (relativi a `percorso/`). */
export function scegli(componenti, caratteri) {
	return [
		'token.css',
		...componenti
			.filter((f) => f.endsWith('.css') && !NON_SI_PORTANO.has(f))
			.sort()
			.map((f) => `componenti/${f}`),
		...caratteri
			.filter((f) => /\.(ttf|woff2?|txt)$/i.test(f))
			.sort()
			.map((f) => `caratteri/${f}`)
	];
}

export const impronta = (contenuto) => createHash('sha256').update(contenuto).digest('hex');

/** I `<symbol>` delle icone di `index.html`, così come sono scritti, nell'ordine. */
export function estraiSimboli(html) {
	return [...html.matchAll(/<symbol\b[\s\S]*?<\/symbol>/g)].map((m) => m[0]);
}

function git(cartella, args, binario = false) {
	const r = spawnSync('git', ['-C', cartella, ...args], {
		maxBuffer: 64 * 1024 * 1024,
		...(binario ? {} : { encoding: 'utf8' })
	});
	if (r.status !== 0) return null;
	return binario ? r.stdout : r.stdout.trim();
}

function principale() {
	const args = process.argv.slice(2);
	const i = args.indexOf('--da');
	const ds = i >= 0 ? args[i + 1] : join(RADICE, '../reasonance-design-system');
	const lavoro = args.includes('--lavoro');
	const versione = args.find((a, k) => !a.startsWith('--') && args[k - 1] !== '--da');
	if (!versione || !ds) {
		console.error(
			'uso: node tools/porta-design.mjs <versione> [--da <cartella del design system>] [--lavoro]'
		);
		process.exit(2);
	}
	const percorso = join(ds, 'percorso');
	if (!existsSync(join(percorso, 'token.css'))) {
		console.error(`non trovo ${join(percorso, 'token.css')}`);
		process.exit(2);
	}

	// la versione da git (un'etichetta o un commit), oppure la cartella di lavoro
	const daGit = lavoro
		? null
		: git(ds, ['rev-parse', '--verify', '--quiet', `${versione}^{commit}`]);
	const commit = daGit ?? git(ds, ['rev-parse', 'HEAD']);
	const etichetta = git(ds, ['describe', '--tags', '--exact-match', commit]);
	const elenco = (sotto) =>
		daGit
			? (git(ds, ['ls-tree', '--name-only', `${daGit}:percorso/${sotto}`]) ?? '')
					.split('\n')
					.filter(Boolean)
			: readdirSync(join(percorso, sotto));
	const leggi = (f) =>
		daGit ? git(ds, ['show', `${daGit}:percorso/${f}`], true) : readFileSync(join(percorso, f));
	const file = scegli(elenco('componenti'), elenco('caratteri'));

	// la copia si rifà da capo: un foglio tolto dalla repo non deve restare nell'app
	for (const sotto of ['componenti', 'caratteri'])
		rmSync(join(ASPETTO, sotto), { recursive: true, force: true });
	const impronte = {};
	const diversiDalCommit = [];
	for (const f of file) {
		const contenuto = leggi(f);
		if (!contenuto) {
			console.error(`non riesco a leggere ${f}`);
			process.exit(1);
		}
		const a = join(ASPETTO, f);
		mkdirSync(dirname(a), { recursive: true });
		writeFileSync(a, contenuto);
		impronte[f] = impronta(contenuto);
		if (!daGit) {
			const salvato = commit ? git(ds, ['show', `${commit}:percorso/${f}`], true) : null;
			if (!salvato || impronta(salvato) !== impronte[f]) diversiDalCommit.push(f);
		}
	}
	// le icone: i <symbol> di index.html, così come sono, in un foglio di simboli (PIANO §2.2: copia esatta)
	const indice = leggi('index.html')?.toString('utf8') ?? '';
	const simboli = estraiSimboli(indice);
	if (!simboli.length) {
		console.error('non trovo le icone (<symbol>) in index.html');
		process.exit(1);
	}
	const icone = `<svg xmlns="http://www.w3.org/2000/svg">\n${simboli.join('\n')}\n</svg>\n`;
	writeFileSync(join(ASPETTO, 'icone.svg'), icone);
	impronte['icone.svg'] = impronta(Buffer.from(icone));

	const origine = {
		$commento:
			'Scritto da tools/porta-design.mjs: non si tocca a mano. La copia di sola lettura del design system ' +
			'(RSNNC/reasonance-design-system, cartella percorso/); aspetto-origine.test.ts controlla le impronte.',
		versione,
		etichetta: etichetta ?? null,
		commit,
		da: daGit ? 'git' : 'cartella di lavoro',
		portato: new Date().toISOString(),
		nonSalvatiNellaRepo: diversiDalCommit,
		file: impronte
	};
	writeFileSync(join(ASPETTO, 'ORIGINE.json'), JSON.stringify(origine, null, '\t') + '\n');
	console.log(
		`portati ${file.length} file (${daGit ? `da git, ${versione}` : 'dalla cartella di lavoro'}; commit ${commit?.slice(0, 7)}${
			etichetta ? `, etichetta ${etichetta}` : ''
		}); diversi dal commit: ${diversiDalCommit.length}`
	);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) principale();
