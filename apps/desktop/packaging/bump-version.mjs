// Allinea la versione del pacchetto al tag di release, cross-platform (evita le differenze
// sed BSD/GNU tra Linux/macOS e PowerShell su Windows). Uso: node bump-version.mjs <versione>
// Va eseguito dalla ROOT del repo.
import { readFileSync, writeFileSync } from 'node:fs';

const v = process.argv[2];
if (!v || !/^\d+\.\d+\.\d+/.test(v)) {
	console.error('bump-version: serve una versione semver, ricevuto:', JSON.stringify(v));
	process.exit(1);
}

// Cargo.toml: la sola riga che inizia con `version = ` è quella del pacchetto (le dipendenze
// sono `nome = { version = ... }`, non a inizio riga).
const cargo = 'apps/desktop/src-tauri/Cargo.toml';
writeFileSync(cargo, readFileSync(cargo, 'utf8').replace(/^version = ".*"/m, `version = "${v}"`));

// JSON: la PRIMA occorrenza di "version": è il campo top-level.
for (const p of [
	'apps/desktop/src-tauri/tauri.conf.json',
	'package.json',
	'apps/desktop/package.json'
]) {
	writeFileSync(p, readFileSync(p, 'utf8').replace(/"version": ".*"/, `"version": "${v}"`));
}

console.log('versione allineata →', v);
