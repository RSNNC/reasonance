import { test, expect } from 'vitest';
import { CARTELLA_DI_SERIE } from '../src/lib/project/project-client';

// «Rimetti quella predefinita» si offre solo se la cartella dei progetti non è già quella di serie (#392). La regola di
// quale sia la cartella di serie vive nel lato Rust (`project.rs`, `resolve_root`); la finestra la ricostruisce dalla
// cartella dati dell'app. Questa guardia fallisce se la regola cambia in un posto solo: la finestra offrirebbe il comando
// quando non serve, o lo nasconderebbe quando serve.

const sorgenti = import.meta.glob('../src-tauri/src/project.rs', {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;

test('la cartella di serie della finestra è quella del lato Rust: «projects» dentro la cartella dati dell’app', () => {
	const rust = sorgenti['../src-tauri/src/project.rs'];
	expect(rust, 'il sorgente del lato Rust si legge').toBeTruthy();
	const resolve = rust!.slice(rust!.indexOf('fn resolve_root'));
	expect(resolve).toContain('app_data_dir()');
	expect(resolve).toContain(`data.join("${CARTELLA_DI_SERIE}")`);
});
