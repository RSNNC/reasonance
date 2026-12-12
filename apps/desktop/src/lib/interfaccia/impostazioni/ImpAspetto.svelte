<script lang="ts">
	/**
	 * Impostazioni → L'aspetto: la lingua, il tema (Notte, Carta o come il sistema), la misura del testo, il contrasto, il
	 * movimento, la modalità tranquilla e l'accelerazione grafica (solo dove esiste: Linux). I dettagli tecnici delle azioni
	 * non sono più un interruttore: stanno sempre nell'Attività (#377). Ogni scelta vale subito, tranne la lingua (l'app si riapre) e l'accelerazione (vale dal
	 * prossimo avvio: lo si dice e si offre di riavviare).
	 */
	import { onMount } from 'svelte';
	import {
		getStoredCalm,
		getStoredContrast,
		getStoredMotion,
		getStoredPreference,
		setCalm,
		setContrast,
		setMotion,
		setPreference,
		type ContrastPreference,
		type MotionPreference,
		type ThemePreference
	} from '../../aspetto/preferenze';
	import Comando from '../../aspetto/Comando.svelte';
	import Interruttore from '../../aspetto/Interruttore.svelte';
	import Segmenti from '../../aspetto/Segmenti.svelte';
	import {
		preferences,
		FONT_SCALE,
		fontSizeAccanto,
		type FontSize
	} from '../../preferences.svelte';
	import Icona from '../../aspetto/Icona.svelte';
	import { annuncia } from '../../annunci.svelte';
	import { getLocale, setLocale, locales } from '../../paraglide/runtime.js';
	import { leggiGrafica, riavviaPerGrafica, scegliAccelerazione } from '../../shell/grafica';
	import ImpRiga from './ImpRiga.svelte';
	import { m } from '../../paraglide/messages.js';

	const LINGUE: Record<string, string> = { it: 'Italiano', en: 'English' };

	let tema = $state<ThemePreference>('system');
	let movimento = $state<MotionPreference>('system');
	let contrasto = $state<ContrastPreference>('system');
	let calma = $state(false);

	// L'accelerazione: lo stato vero letto dal Rust; l'interruttore c'è solo dove la leva esiste.
	let graficaSupportata = $state(false);
	let accelerazione = $state(true);
	let daRiavviare = $state(false);
	let erroreGrafica = $state('');

	onMount(() => {
		tema = getStoredPreference();
		movimento = getStoredMotion();
		contrasto = getStoredContrast();
		calma = getStoredCalm() === 'on';
		void leggiGrafica().then((s) => {
			graficaSupportata = !!s?.supportata;
			if (s) accelerazione = s.accelerazione;
		});
	});

	function scegliTema(v: string) {
		tema = v as ThemePreference;
		setPreference(tema);
	}
	async function cambiaAccelerazione(accesa: boolean) {
		erroreGrafica = '';
		accelerazione = accesa;
		try {
			await scegliAccelerazione(accesa);
			daRiavviare = true;
		} catch (e) {
			accelerazione = !accesa;
			erroreGrafica = e instanceof Error ? e.message : String(e);
		}
	}

	/** La misura in sette passi, da 87,5% a 200% (design system, `.passi-misura`). */
	const etichettaMisura = (s: FontSize) => FONT_SCALE[s].replace('.', ',');
	function passoMisura(verso: 1 | -1) {
		const prossima = fontSizeAccanto(preferences.fontSize, verso);
		if (prossima === preferences.fontSize) return;
		preferences.setFontSize(prossima);
		annuncia(m.impostazioni_aspetto_testo_al({ misura: etichettaMisura(prossima) }));
	}
	const piccola = $derived(fontSizeAccanto(preferences.fontSize, -1) === preferences.fontSize);
	const grande = $derived(fontSizeAccanto(preferences.fontSize, 1) === preferences.fontSize);
</script>

<ImpRiga titolo={m.impostazioni_aspetto_lingua()} idTitolo="lingua-nome">
	{#snippet spiegazione()}{m.impostazioni_aspetto_lingua_nota()}{/snippet}
	{#snippet controllo()}
		<Segmenti
			etichetta={m.impostazioni_aspetto_lingua()}
			scelto={getLocale()}
			opzioni={locales.map((l) => ({ valore: l, nome: LINGUE[l] ?? l }))}
			onScegli={(v) => {
				if (v !== getLocale()) setLocale(v as 'it' | 'en');
			}}
		/>
	{/snippet}
</ImpRiga>
<ImpRiga titolo={m.impostazioni_aspetto_tema()}>
	{#snippet controllo()}
		<Segmenti
			etichetta={m.impostazioni_aspetto_tema()}
			scelto={tema}
			opzioni={[
				{ valore: 'system', nome: m.impostazioni_aspetto_come_il_computer() },
				{ valore: 'light', nome: m.impostazioni_aspetto_giorno() },
				{ valore: 'dark', nome: m.impostazioni_aspetto_notte() }
			]}
			onScegli={scegliTema}
		/>
	{/snippet}
</ImpRiga>
<ImpRiga titolo={m.impostazioni_aspetto_misura()} idTitolo="misura-titolo">
	{#snippet spiegazione()}<span id="misura-nota">{m.impostazioni_aspetto_misura_nota()}</span
		>{/snippet}
	{#snippet controllo()}
		<span
			class="passi-misura"
			role="group"
			aria-labelledby="misura-titolo"
			aria-describedby="misura-nota"
		>
			<button
				type="button"
				class="comando comando--icona"
				aria-label={m.impostazioni_aspetto_piu_piccolo()}
				aria-disabled={piccola}
				onclick={() => passoMisura(-1)}><Icona nome="meno" /></button
			>
			<output class="numeri" aria-live="polite">{etichettaMisura(preferences.fontSize)}</output>
			<button
				type="button"
				class="comando comando--icona"
				aria-label={m.impostazioni_aspetto_piu_grande()}
				aria-disabled={grande}
				onclick={() => passoMisura(1)}><Icona nome="piu" /></button
			>
		</span>
	{/snippet}
</ImpRiga>
<ImpRiga titolo={m.impostazioni_aspetto_contrasto()}>
	{#snippet spiegazione()}{m.impostazioni_aspetto_contrasto_nota()}{/snippet}
	{#snippet controllo()}
		<Segmenti
			etichetta={m.impostazioni_aspetto_contrasto()}
			scelto={contrasto}
			opzioni={[
				{ valore: 'system', nome: m.impostazioni_aspetto_come_il_computer() },
				{ valore: 'normale', nome: m.impostazioni_aspetto_normale() },
				{ valore: 'more', nome: m.impostazioni_aspetto_piu_contrasto() }
			]}
			onScegli={(v) => {
				contrasto = v as ContrastPreference;
				setContrast(contrasto);
			}}
		/>
	{/snippet}
</ImpRiga>
<ImpRiga titolo={m.impostazioni_aspetto_movimento()}>
	{#snippet spiegazione()}{m.impostazioni_aspetto_movimento_nota()}{/snippet}
	{#snippet controllo()}
		<Segmenti
			etichetta={m.impostazioni_aspetto_movimento()}
			scelto={movimento}
			opzioni={[
				{ valore: 'system', nome: m.impostazioni_aspetto_come_il_computer() },
				{ valore: 'reduce', nome: m.impostazioni_aspetto_meno_movimento() }
			]}
			onScegli={(v) => {
				movimento = v as MotionPreference;
				setMotion(movimento);
			}}
		/>
	{/snippet}
</ImpRiga>
<ImpRiga titolo={m.impostazioni_aspetto_tranquilla()} idTitolo="tranquilla-titolo">
	{#snippet spiegazione()}<span id="tranquilla-nota"
			>{m.impostazioni_aspetto_tranquilla_nota()}</span
		>{/snippet}
	{#snippet controllo()}
		<Interruttore
			etichettatoDa="tranquilla-titolo"
			descrittoDa="tranquilla-nota"
			acceso={calma}
			onCambia={(v) => {
				calma = v;
				setCalm(v ? 'on' : 'off');
			}}
		/>
	{/snippet}
</ImpRiga>
{#if graficaSupportata}
	<ImpRiga titolo={m.impostazioni_aspetto_grafica()} idTitolo="grafica-titolo">
		{#snippet spiegazione()}<span id="grafica-nota">{m.impostazioni_aspetto_grafica_nota()}</span
			>{/snippet}
		{#snippet controllo()}
			<Interruttore
				etichettatoDa="grafica-titolo"
				descrittoDa="grafica-nota"
				acceso={accelerazione}
				onCambia={cambiaAccelerazione}
			/>
		{/snippet}
		{#snippet dopo()}
			{#if daRiavviare}
				<p class="imp-riga__dopo" role="status">
					<span>{m.impostazioni_aspetto_grafica_riavvio()}</span>
					<Comando onclick={riavviaPerGrafica}>{m.impostazioni_aspetto_riavvia()}</Comando>
				</p>
			{/if}
			{#if erroreGrafica}<p class="imp-riga__dopo imp-riga__dopo--errore" role="alert">
					<span>{m.impostazioni_aspetto_grafica_errore({ errore: erroreGrafica })}</span>
				</p>{/if}
		{/snippet}
	</ImpRiga>
{/if}
