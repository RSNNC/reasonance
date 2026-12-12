import { test, expect, beforeEach, afterEach } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { sbloccaAudio } from '../src/lib/earcons';
import ImpVoce from '../src/lib/interfaccia/impostazioni/ImpVoce.svelte';
import { preferences } from '../src/lib/preferences.svelte';

/**
 * «I suoni non sono disponibili: il sistema ha rifiutato di avviare l'audio (InvalidStateError:
 * Failed to start the audio device)» — così diceva l'app su EndeavourOS il 31/10/2026, e la causa
 * era un pacchetto mancante (`gst-plugins-good`). Qui il motore rifiuta sempre l'audio come lo
 * rifiuta WebKitGTK, e il lato Rust risponde quello che risponderebbe sui vari sistemi.
 */
const RIFIUTO = 'InvalidStateError: Failed to start the audio device';

class ContestoRifiutato {
	state = 'suspended';
	resume() {
		return Promise.reject(new Error(RIFIUTO));
	}
}

type Risposta = { pacchetti: string[]; comando: string | null } | null | Error;
const w = window as unknown as {
	AudioContext: unknown;
	__TAURI_INTERNALS__?: { invoke: (cmd: string) => Promise<unknown> };
};
const audioVero = w.AudioContext;
let chieste: string[] = [];

function rustRisponde(r: Risposta) {
	w.__TAURI_INTERNALS__ = {
		invoke: (cmd: string) => {
			chieste.push(cmd);
			// Il pacchetto voce, nella stessa pagina delle Impostazioni, chiede i suoi modelli.
			if (cmd === 'voice_model_list') return Promise.resolve([]);
			if (cmd === 'voice_system_capability') return Promise.resolve({ recommended_base: 'base' });
			if (cmd !== 'suoni_cosa_manca') return Promise.resolve(null);
			return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
		}
	};
}

beforeEach(() => {
	chieste = [];
	w.AudioContext = ContestoRifiutato;
});

afterEach(() => {
	delete w.__TAURI_INTERNALS__;
	w.AudioContext = audioVero;
});

test('EndeavourOS senza gst-plugins-good: il pacchetto e il comando di pacman, non la frase del motore', async () => {
	rustRisponde({
		pacchetti: ['gst-plugins-good'],
		comando: 'sudo pacman -S --needed gst-plugins-good'
	});
	const guaio = await sbloccaAudio();
	expect(guaio?.comando).toBe('sudo pacman -S --needed gst-plugins-good');
	expect(guaio?.perche).toContain('il pacchetto gst-plugins-good');
	expect(guaio?.perche).toContain('riavvia Reasonance');
	expect(guaio?.perche).not.toContain('InvalidStateError');
});

test('se non manca niente che Rust sappia vedere, resta la frase del motore (nessuna causa inventata)', async () => {
	rustRisponde(null);
	const guaio = await sbloccaAudio();
	expect(chieste).toContain('suoni_cosa_manca');
	expect(guaio).toEqual({
		// D23: la frase è breve e senza il nome dell'errore inglese; il dettaglio sta nel registro
		perche: `il sistema ha rifiutato di avviare l'audio`,
		comando: null
	});
});

test('distribuzione sconosciuta: i nomi dei pacchetti, senza un comando inventato', async () => {
	rustRisponde({ pacchetti: ['gst-plugins-good', 'gst-plugins-base'], comando: null });
	const guaio = await sbloccaAudio();
	expect(guaio?.comando).toBeNull();
	expect(guaio?.perche).toContain('i pacchetti gst-plugins-good e gst-plugins-base');
	expect(guaio?.perche).toContain('gestore dei pacchetti');
});

test('un binario che non conosce il comando (o fuori da Tauri): la frase breve, senza il nome inglese dell’errore (D23)', async () => {
	// la frase della finestra è breve: «InvalidStateError: Failed to start the audio device» è il dettaglio, e sta nel registro
	const BREVE = "il sistema ha rifiutato di avviare l'audio";
	rustRisponde(new Error('Command suoni_cosa_manca not found'));
	const prima = await sbloccaAudio();
	expect(prima?.perche).toBe(BREVE);
	expect(prima?.perche).not.toContain('InvalidStateError');
	delete w.__TAURI_INTERNALS__;
	chieste = [];
	expect((await sbloccaAudio())?.perche).toBe(BREVE);
	expect(chieste).toEqual([]);
});

test('nelle Impostazioni (Voce e lettura) si legge il perché e il comando da copiare', async () => {
	const precedente = preferences.sound;
	preferences.setSound(false);
	rustRisponde({
		pacchetti: ['gstreamer1.0-plugins-good'],
		comando: 'sudo apt install gstreamer1.0-plugins-good'
	});
	try {
		const screen = await render(ImpVoce);
		await screen.getByRole('switch', { name: "Suoni quando l'AI finisce o si ferma" }).click();
		const stato = screen
			.getByRole('status')
			.filter({ hasText: 'Il sistema non lascia suonare Reasonance' });
		await expect.element(stato).toMatchTextContent('(il pacchetto gstreamer1.0-plugins-good)');
		await expect
			.element(stato.getByText('sudo apt install gstreamer1.0-plugins-good', { exact: true }))
			.toBeVisible();
		await expect
			.element(stato.getByRole('button', { name: 'Copia il comando che lo sistema' }))
			.toBeVisible();
	} finally {
		preferences.setSound(precedente);
	}
});
