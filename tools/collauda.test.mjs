import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	fallitiDaJunit,
	fallitiDaCargo,
	decodeXml,
	titoloIssue,
	nomePiattaforma,
	corpoIssue,
	scegliIssue,
	decidiAzione,
	esitoUscita,
	precondizioneAppDaTempi
} from './collauda-lib.mjs';

/**
 * I test dello strumento di collaudo. Girano col runner di Node (`node --test tools/`): zero
 * dipendenze, e girano anche se il resto del progetto è rotto — che è precisamente quando servono.
 *
 * Perché esistono: la prima versione del parser JUnit segnalava rosso un test VERDE e si perdeva
 * quello davvero fallito. Era stata provata solo su suite verdi, dove non c'è nessun `<failure>` da
 * sbagliare — cioè non era mai stata provata sul caso che dà senso allo strumento.
 */

test('JUnit: un testcase VERDE è auto-chiuso e non va segnalato', () => {
	// ⚠️ Il caso che ha rotto la prima versione: dopo un `<testcase … />` la regex andava a cercare
	// il `</testcase>` successivo — che è del test DOPO — e importava il suo fallimento.
	const xml = `<testsuites><testsuite name="a">
<testcase name="questo passa" classname="a" time="1"/>
<testcase name="questo fallisce" classname="a" time="1"><failure message="boom">stack</failure></testcase>
</testsuite></testsuites>`;
	assert.deepEqual(fallitiDaJunit(xml), ['questo fallisce']);
});

test('JUnit: <error> conta come fallimento quanto <failure>', () => {
	const xml = `<testsuites><testsuite name="a">
<testcase name="esplode" time="1"><error message="crash"/></testcase>
</testsuite></testsuites>`;
	assert.deepEqual(fallitiDaJunit(xml), ['esplode']);
});

test('JUnit: uno skipped NON è un fallimento', () => {
	const xml = `<testsuites><testsuite name="a">
<testcase name="saltato" time="0"><skipped/></testcase>
<testcase name="verde" time="1"/>
</testsuite></testsuites>`;
	assert.deepEqual(fallitiDaJunit(xml), []);
});

test('JUnit: i nomi con entità XML tornano leggibili', () => {
	const xml = `<testsuites><testsuite name="a">
<testcase name="dice &quot;ciao&quot; &amp; va a capo &lt;br&gt;" time="1"><failure/></testcase>
</testsuite></testsuites>`;
	assert.deepEqual(fallitiDaJunit(xml), ['dice "ciao" & va a capo <br>']);
});

test('JUnit: verdi e rossi mescolati, nell’ordine giusto', () => {
	const xml = `<testsuites><testsuite name="a">
<testcase name="v1" time="1"/>
<testcase name="r1" time="1"><failure message="x"/></testcase>
<testcase name="v2" time="1"/>
<testcase name="v3" time="1"/>
<testcase name="r2" time="1"><failure message="y">dettagli</failure></testcase>
<testcase name="v4" time="1"/>
</testsuite></testsuites>`;
	assert.deepEqual(fallitiDaJunit(xml), ['r1', 'r2']);
});

test('JUnit: una suite tutta verde non segnala niente', () => {
	const xml = `<testsuites><testsuite name="a">
<testcase name="v1" time="1"/><testcase name="v2" time="1"/>
</testsuite></testsuites>`;
	assert.deepEqual(fallitiDaJunit(xml), []);
});

test('JUnit: input vuoto o assente non esplode', () => {
	assert.deepEqual(fallitiDaJunit(''), []);
	assert.deepEqual(fallitiDaJunit(undefined), []);
	assert.deepEqual(fallitiDaJunit('<testsuites></testsuites>'), []);
});

test('JUnit: un XML troncato a metà non fa perdere il fallimento', () => {
	// Un processo ucciso può lasciare l'XML a metà: meglio segnalare che ingoiare.
	const xml = `<testsuites><testsuite name="a">
<testcase name="r1" time="1"><failure message="x">`;
	assert.deepEqual(fallitiDaJunit(xml), ['r1']);
});

test('cargo: prende solo i FAILED, non i passati né il riepilogo', () => {
	const out = `
running 3 tests
test processi::tests::ogni_figlio_nasce_senza_finestra ... ok
test dev_server::tests::trova_il_server ... FAILED
test agent::tests::build_args ... ok
test claude::tests::windows_preferisce_exe ... FAILED

failures:
    dev_server::tests::trova_il_server
    claude::tests::windows_preferisce_exe

test result: FAILED. 2 passed; 2 failed; 0 ignored
`;
	assert.deepEqual(fallitiDaCargo(out), [
		'dev_server::tests::trova_il_server',
		'claude::tests::windows_preferisce_exe'
	]);
});

test('cargo: una suite verde non segnala niente', () => {
	const out = 'test a::b ... ok\ntest result: ok. 175 passed; 0 failed;';
	assert.deepEqual(fallitiDaCargo(out), []);
});

test('il titolo della issue è STABILE: nessuna data, nessun numero di run', () => {
	// Se cambiasse a ogni giro, la deduplicazione (che cerca il titolo esatto) aprirebbe una issue
	// nuova ogni volta: esattamente il rumore che lo strumento esiste per evitare.
	const a = titoloIssue('Windows');
	const b = titoloIssue('Windows');
	assert.equal(a, b);
	assert.match(a, /Windows/);
	assert.doesNotMatch(a, /\d{4}|#\d+/);
});

test('il titolo distingue le piattaforme (o Windows chiuderebbe la issue di Linux)', () => {
	assert.notEqual(titoloIssue(nomePiattaforma('win32')), titoloIssue(nomePiattaforma('linux')));
	assert.equal(nomePiattaforma('win32'), 'Windows');
	assert.equal(nomePiattaforma('freebsd'), 'freebsd'); // sconosciuta: si tiene il nome grezzo
});

test('il corpo della issue elenca i rossi, i saltati, e dice che NON è una diagnosi', () => {
	const corpo = corpoIssue({
		piattaforma: 'Windows',
		rossi: [{ id: 'cargo', titolo: 'Rust', falliti: ['a::b', 'c::d'] }],
		saltati: [{ titolo: 'App reale', motivo: 'binario assente' }],
		platform: 'win32',
		node: 'v24.0.0'
	});
	assert.match(corpo, /`a::b`/);
	assert.match(corpo, /`c::d`/);
	assert.match(corpo, /App reale/);
	assert.match(corpo, /binario assente/);
	assert.match(corpo, /NON è una diagnosi|non è una diagnosi/i);
	assert.match(corpo, /collaudo\/cargo\.log/);
});

test('il corpo tronca gli elenchi lunghi invece di scrivere un muro', () => {
	const falliti = Array.from({ length: 42 }, (_, i) => `test_${i}`);
	const corpo = corpoIssue({
		piattaforma: 'Linux',
		rossi: [{ id: 'vitest', titolo: 'Unit', falliti }],
		saltati: [],
		platform: 'linux',
		node: 'v24.0.0'
	});
	assert.match(corpo, /`test_0`/);
	assert.match(corpo, /`test_29`/);
	assert.doesNotMatch(corpo, /`test_30`/);
	assert.match(corpo, /altri 12/);
});

test('un passo rosso senza test nominati lo dice, invece di sembrare vuoto', () => {
	// Es. lint/typecheck: falliscono senza un JUnit da cui pescare nomi.
	const corpo = corpoIssue({
		piattaforma: 'Windows',
		rossi: [{ id: 'lint', titolo: 'Lint', falliti: [] }],
		saltati: [],
		platform: 'win32',
		node: 'v24.0.0'
	});
	assert.match(corpo, /Nessun test nominato/);
	assert.match(corpo, /collaudo\/lint\.log/);
});

test('decodeXml: &amp; si scioglie per ultimo (o &amp;lt; diventerebbe <)', () => {
	assert.equal(decodeXml('&amp;lt;'), '&lt;');
	assert.equal(decodeXml('a &amp; b'), 'a & b');
});

// ── le DECISIONI ───────────────────────────────────────────────────────────────────────────────
// Il parsing sbagliato nomina il test sbagliato; una decisione sbagliata tocca la ISSUE sbagliata.

test('scegliIssue: la ricerca di gh è fuzzy — si prende SOLO il titolo esatto', () => {
	// Il guasto peggiore possibile: Windows che aggiorna (o chiude) la issue di Linux.
	const titolo = titoloIssue('Windows');
	const risposta = JSON.stringify([
		{ number: 10, title: titoloIssue('Linux') },
		{ number: 11, title: 'Collaudo Windows: qualcosa di simile ma non è lui' },
		{ number: 12, title: titolo },
		{ number: 13, title: `${titolo} (vecchia)` }
	]);
	assert.equal(scegliIssue(risposta, titolo), 12);
});

test('scegliIssue: nessuna corrispondenza esatta → nessuna issue (mai «la più simile»)', () => {
	const risposta = JSON.stringify([{ number: 10, title: titoloIssue('Linux') }]);
	assert.equal(scegliIssue(risposta, titoloIssue('Windows')), null);
});

test('scegliIssue: se gh non risponde JSON non si tocca niente', () => {
	// Meglio nessuna issue che quella sbagliata: `gh` può stampare un errore al posto del JSON.
	assert.equal(scegliIssue('gh: could not find any commits', titoloIssue('Windows')), null);
	assert.equal(scegliIssue('', titoloIssue('Windows')), null);
	assert.equal(scegliIssue('{}', titoloIssue('Windows')), null);
	assert.equal(scegliIssue([], titoloIssue('Windows')), null);
	assert.equal(scegliIssue([{ title: titoloIssue('Windows') }], titoloIssue('Windows')), null); // senza number
});

test('decidiAzione: rosso senza issue aperta → si apre; con issue aperta → si aggiorna', () => {
	const rossi = [{ id: 'cargo', titolo: 'Rust', falliti: ['a'] }];
	assert.equal(decidiAzione({ rossi, numeroIssue: null }), 'apri');
	assert.equal(decidiAzione({ rossi, numeroIssue: 42 }), 'aggiorna');
});

test('decidiAzione: verde con issue aperta → si chiude; verde senza issue → niente', () => {
	assert.equal(decidiAzione({ rossi: [], saltati: [], numeroIssue: 42 }), 'chiudi');
	assert.equal(decidiAzione({ rossi: [], saltati: [], numeroIssue: null }), 'niente');
});

test('decidiAzione: un passo SALTATO non fa chiudere la issue', () => {
	// «Non è rosso» non vuol dire «va tutto bene»: se l'app vera non è stata collaudata, chiudere
	// direbbe una bugia.
	const saltati = [{ titolo: 'App reale', motivo: 'binario assente' }];
	assert.equal(decidiAzione({ rossi: [], saltati, numeroIssue: 42 }), 'aggiorna');
	// …ma non si APRE una issue solo perché un passo non ha girato: non è un difetto del prodotto.
	assert.equal(decidiAzione({ rossi: [], saltati, numeroIssue: null }), 'niente');
});

test('esitoUscita: verde solo se nulla è rosso E nulla è saltato', () => {
	assert.equal(esitoUscita({ rossi: [], saltati: [] }), 0);
	assert.equal(esitoUscita({ rossi: [{}], saltati: [] }), 1);
	// Il caso che conta: saltato ≠ verde, o «uscita 0» diventa una bugia.
	assert.equal(esitoUscita({ rossi: [], saltati: [{}] }), 1);
	assert.equal(esitoUscita({ rossi: [{}], saltati: [{}] }), 1);
});

test('precondizioneApp: binario assente → si salta dicendo di compilare', () => {
	const m = precondizioneAppDaTempi({ mtimeBinario: null, mtimeDist: 1000 });
	assert.match(m, /build:debug/);
});

test('precondizioneApp: binario più VECCHIO della dist → si salta (era una issue falsa)', () => {
	// Il caso vero, preso alla prima esecuzione: Tauri incorpora il frontend a compile-time, quindi
	// un binario stantio collauda una UI che non esiste più, e 4 spec falliscono per niente.
	const m = precondizioneAppDaTempi({ mtimeBinario: 1000, mtimeDist: 2000 });
	assert.match(m, /più VECCHIO/);
	assert.match(m, /ricompila/);
});

test('precondizioneApp: binario aggiornato → il passo gira', () => {
	assert.equal(precondizioneAppDaTempi({ mtimeBinario: 2000, mtimeDist: 1000 }), null);
	// Stesso istante: non è stantio (build e dist della stessa passata).
	assert.equal(precondizioneAppDaTempi({ mtimeBinario: 1000, mtimeDist: 1000 }), null);
	// Nessuna dist con cui confrontarsi: non si inventa un motivo per saltare.
	assert.equal(precondizioneAppDaTempi({ mtimeBinario: 1000, mtimeDist: null }), null);
});
