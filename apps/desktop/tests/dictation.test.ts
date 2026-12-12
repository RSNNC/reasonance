import { test, expect, beforeEach } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
	LINGUE_PARAKEET,
	PARAKEET_ID,
	QWEN3_ID,
	WHISPER_DI_PRIMA,
	dictationModelForLanguage,
	pickDictationModel
} from '../src/lib/chat/dictation';
import tabella from './fixtures/modello-dettatura.json';
import { pickConfirmPhrase, CONFIRM_PHRASES } from '../src/lib/chat/confirmPhrases';
import { preferences } from '../src/lib/preferences.svelte';
import Domanda from '../src/lib/interfaccia/campo/Campo.svelte';
import ImpVoce from '../src/lib/interfaccia/impostazioni/ImpVoce.svelte';
import { propDomanda } from './aiuti/chat';

// Dettatura (voce #5, Fetta 1) — la parte verificabile SENZA microfono: la scelta del modello e lo stato del tasto.
// Il giro voce→testo si collauda sull'app vera.

beforeEach(async () => {
	await page.viewport(1280, 800);
});

// La scelta del modello in base alla lingua è una funzione pura, uguale a quella di Rust (`src-tauri/src/stt.rs`): le due
// prove leggono la STESSA tabella (`fixtures/modello-dettatura.json`), così non possono dire cose diverse.

test('le lingue di Parakeet sono le 25 della tabella condivisa con Rust', () => {
	expect([...LINGUE_PARAKEET]).toEqual(tabella.lingueParakeet);
	expect(new Set(LINGUE_PARAKEET).size).toBe(25);
	expect(PARAKEET_ID).toBe(tabella.parakeet);
	expect(QWEN3_ID).toBe(tabella.qwen3);
	expect([...WHISPER_DI_PRIMA]).toEqual(tabella.whisperDiPrima);
});

test('dictationModelForLanguage: Parakeet per le 25 lingue europee, Qwen3 per tutte le altre (la tabella condivisa)', () => {
	for (const [lingua, atteso] of tabella.perLingua) {
		expect(dictationModelForLanguage(lingua!), `lingua «${lingua}»`).toBe(atteso);
	}
	for (const l of LINGUE_PARAKEET) {
		expect(dictationModelForLanguage(l)).toBe(PARAKEET_ID);
		expect(dictationModelForLanguage(`${l.toUpperCase()}-XX`)).toBe(PARAKEET_ID);
	}
	for (const l of ['zh', 'ja', 'ko', 'vi', 'ar', 'hi', 'tr', 'th', 'he', 'id', 'fa', 'bn']) {
		expect(dictationModelForLanguage(l), l).toBe(QWEN3_ID);
	}
});

test('pickDictationModel: il modello della lingua se c’è, se no un Whisper di prima, se no niente (la tabella condivisa)', () => {
	for (const caso of tabella.scelta) {
		const elenco = caso.installati.map((id) => ({ id, installed: true }));
		expect(
			pickDictationModel(elenco, caso.lingua),
			`lingua «${caso.lingua}», installati ${caso.installati.join(', ') || '(nessuno)'}`
		).toBe(caso.atteso ?? undefined);
	}
});

test('pickDictationModel: un modello nell’elenco ma non installato non conta; senza lingua vale quella dell’app', () => {
	const parakeet = { id: PARAKEET_ID, installed: true };
	const small = { id: 'whisper-small-int8', installed: true };
	expect(pickDictationModel([{ ...parakeet, installed: false }, small], 'it')).toBe(
		'whisper-small-int8'
	);
	expect(pickDictationModel([{ ...parakeet, installed: false }], 'it')).toBeUndefined();
	expect(pickDictationModel([])).toBeUndefined();
	// la lingua dell'app, qui l'italiano (la lingua di base): Parakeet
	expect(pickDictationModel([parakeet])).toBe(PARAKEET_ID);
	// Un modello ignoto installato non abilita la dettatura; e nemmeno la voce di lettura.
	expect(pickDictationModel([{ id: 'kokoro-tts', installed: true }], 'it')).toBeUndefined();
	expect(pickDictationModel([{ id: 'supertonic-3-int8', installed: true }], 'it')).toBeUndefined();
});

test('la domanda: senza la voce il microfono NON è morto — al tocco spiega dove scaricarla, in vista e annunciato', async () => {
	// Nel browser delle prove non c'è Tauri → nessun modello. Il tasto resta toccabile e GUIDA.
	const screen = await render(Domanda, propDomanda());
	const mic = screen.getByRole('button', { name: 'Detta a voce (serve il pacchetto voce)' });
	await expect.element(mic).toBeVisible();
	await expect.element(mic).toBeEnabled();

	await mic.click();
	const guida = 'Per dettare scarica il pacchetto voce: Impostazioni → Voce e lettura.';
	const stato = screen.getByRole('status');
	await expect.element(stato).toHaveTextContent(guida);
	// in vista per chi vede: lo stesso nodo, non un gemello nascosto
	expect(getComputedStyle(stato.element()).display).not.toBe('none');
	expect(stato.element().classList.contains('sr-only')).toBe(false);
});

test('pacchetto voce: UN pacchetto, il modello della lingua più la voce di lettura (peso, mancanti, elimina)', async () => {
	const { packageState, installedVoiceModels, voicePackageModels } =
		await import('../src/lib/chat/voicePackages');
	// Il pacchetto di una lingua: la sua dettatura, poi la lettura. Niente più «Base» e «Accurata».
	expect(voicePackageModels('it')).toEqual(['parakeet-tdt-v3-int8', 'supertonic-3-int8']);
	expect(voicePackageModels('en-GB')).toEqual(['parakeet-tdt-v3-int8', 'supertonic-3-int8']);
	expect(voicePackageModels('zh')).toEqual(['qwen3-asr-0.6b-int8', 'supertonic-3-int8']);
	const models = [
		{ id: 'parakeet-tdt-v3-int8', label: '', size: 480, installed: false },
		{ id: 'qwen3-asr-0.6b-int8', label: '', size: 880, installed: false },
		{ id: 'supertonic-3-int8', label: '', size: 140, installed: false },
		{ id: 'whisper-tiny-int8', label: '', size: 100, installed: true },
		{ id: 'whisper-small-int8', label: '', size: 300, installed: true }
	];
	// Si scarica solo ciò che serve alla lingua: in italiano Parakeet e la voce, non Qwen3. I Whisper già installati non
	// contano per il pacchetto (restano un ripiego): il pacchetto nuovo è ancora da scaricare.
	const it = packageState(models, 'it');
	expect(it.installed).toBe(false);
	expect(it.missing).toEqual(['parakeet-tdt-v3-int8', 'supertonic-3-int8']);
	expect(it.totalSize).toBe(620);
	expect(it.missingSize).toBe(620);
	// In cinese: Qwen3 e la voce.
	const zh = packageState(models, 'zh');
	expect(zh.missing).toEqual(['qwen3-asr-0.6b-int8', 'supertonic-3-int8']);
	expect(zh.missingSize).toBe(1020);
	// La voce c'è già (chi aveva il pacchetto di prima): manca solo la dettatura nuova.
	const conVoce = models.map((m) => (m.id === 'supertonic-3-int8' ? { ...m, installed: true } : m));
	expect(packageState(conVoce, 'it')).toMatchObject({
		installed: false,
		missing: ['parakeet-tdt-v3-int8'],
		missingSize: 480
	});
	// Tutto installato → installed true, nulla da scaricare.
	const all = models.map((m) => ({ ...m, installed: true }));
	expect(packageState(all, 'it')).toMatchObject({ installed: true, missing: [] });
	// Un modello che questa build non ha non si può scaricare, e senza nessuno il pacchetto non è «installato».
	expect(packageState([], 'it')).toMatchObject({ installed: false, missing: [], totalSize: 0 });
	// «Elimina» toglie solo il pacchetto in uso (il modello della lingua e la voce): non il modello di un'altra lingua, e non i
	// Whisper di prima, che si tolgono da soli quando il modello della lingua è scaricato (`models.rs`, `dopo_lo_scaricamento`).
	expect(installedVoiceModels(all, 'it').sort()).toEqual([
		'parakeet-tdt-v3-int8',
		'supertonic-3-int8'
	]);
	expect(installedVoiceModels(all, 'zh').sort()).toEqual([
		'qwen3-asr-0.6b-int8',
		'supertonic-3-int8'
	]);
	expect(installedVoiceModels(all).sort()).toEqual(['parakeet-tdt-v3-int8', 'supertonic-3-int8']); // la lingua dell'app
	expect(installedVoiceModels(models, 'it')).toEqual([]); // ci sono solo i Whisper: nessun pacchetto da eliminare
	expect(installedVoiceModels([{ id: 'altro', label: '', size: 1, installed: true }])).toEqual([]);
});

test('la voce NON legge emoji né marcatori: speechText pulisce tutto («asterisco asterisco» mai più)', async () => {
	const { stripEmoji, speechText } = await import('../src/lib/chat/tts');
	expect(stripEmoji('Perfetto! 🎉 Tutti i test passano! ✅')).toBe(
		'Perfetto! Tutti i test passano! '
	);
	expect(stripEmoji('nessuna emoji.')).toBe('nessuna emoji.');
	// Sequenze composte (ZWJ, toni pelle, keycap) spariscono senza lasciare residui.
	expect(stripEmoji('ok 👨‍👩‍👧 1️⃣')).not.toMatch(/[\u{1F000}-\u{1FAFF}]|\u{200D}|\u{20E3}/u);
	// Il bug del collaudo: grassetto SPEZZATO tra due frasi → coppie ** orfane che lo strip
	// a coppie non prende. speechText toglie SEMPRE i simboli tipografici dal parlato.
	expect(speechText('**Fatto.** Ora il **resto')).not.toContain('*');
	expect(speechText('`codice` e snake_case')).toBe('codice e snake case');
	expect(speechText('# Titolo\ntesto')).toBe('Titolo\ntesto');
});

test('dettatura accesa: il campo diventa le onde della voce («Ti ascolto…»), il microfono è premuto', async () => {
	// Tauri FINTO: inTauri()=true e i comandi della voce rispondono → il tocco sul microfono avvia davvero il flusso.
	(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
		invoke: async (cmd: string) => {
			if (cmd === 'voice_model_list')
				return [{ id: 'parakeet-tdt-v3-int8', label: '', size: 1, installed: true }];
			if (cmd === 'voice_system_capability')
				return { cores: 8, ram_gb: 16, simd: true, recommended_base: 'base' };
			if (cmd === 'voice_dictation_stop') return '';
			return null;
		},
		transformCallback: () => 0
	};
	try {
		const screen = await render(Domanda, propDomanda());
		const mic = screen.getByRole('button', { name: 'Detta a voce', exact: true });
		await expect.element(mic).toBeEnabled();
		await mic.click();
		// il campo lo dice: «Ti ascolto…» al posto dell'invito (design system, il campo della domanda)
		await expect
			.element(screen.getByRole('textbox', { name: 'La tua domanda' }))
			.toHaveAttribute('placeholder', 'Ti ascolto…');
		const ferma = screen.getByRole('button', { name: 'Ferma la dettatura' });
		await expect.element(ferma).toHaveAttribute('aria-pressed', 'true');

		// si chiude la dettatura prima di smontare (niente cancellazione orfana) e tutto torna com'era
		await ferma.click();
		await expect
			.element(screen.getByRole('textbox', { name: 'La tua domanda' }))
			.not.toHaveAttribute('placeholder', 'Ti ascolto…');
		await expect.element(screen.getByRole('status')).toHaveTextContent('Non ho sentito nulla.');
	} finally {
		delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
	}
});

test('conferma parlata: frasi brevi, mai la stessa due volte di fila', () => {
	let prev = pickConfirmPhrase();
	for (let i = 0; i < 20; i++) {
		const p = pickConfirmPhrase();
		expect(CONFIRM_PHRASES).toContain(p);
		expect(p).not.toBe(prev);
		prev = p;
	}
});

test('Impostazioni → Voce e lettura: «Quando detti» offre «Scrivo e rivedo» / «Parliamo» e si ricorda', async () => {
	localStorage.clear();
	preferences.init();
	const screen = await render(ImpVoce);
	// Le due opzioni esistono; il default è la trascrizione («Scrivo e rivedo»).
	await expect.element(screen.getByRole('radio', { name: 'Scrivo e rivedo' })).toBeChecked();
	const conv = screen.getByRole('radio', { name: 'Parliamo' });
	await expect.element(conv).toBeVisible();
	expect(preferences.dictationMode).toBe('transcribe');
	// Selezione → preferenza + persistenza.
	await conv.click();
	expect(preferences.dictationMode).toBe('conversation');
	expect(localStorage.getItem('reasonance-dictation-mode')).toBe('conversation');
	preferences.setDictationMode('transcribe'); // ripristino per gli altri test
});
