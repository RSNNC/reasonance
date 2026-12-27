<!--
	La chiave che l'AI chiede (#398, `percorso-v1.8.49`, `chiavi.js` e `componenti/chiave.css` del disegno): una carta della famiglia della domanda dell'agente (#356)
	nel turno, dove l'AI è arrivata, al posto del passo in corso. Sopra parla l'AI (chi chiede, il nome della variabile in carattere di codice, a che cosa serve,
	dove si trova); sotto, in un pozzetto col fondo del piano, c'è ciò che resta della persona: il lucchetto e dove va la chiave, il campo nascosto con l'occhio, «Salva»
	e «Non ora». Dopo «Salva», «Non ora», «Ferma» o i minuti la carta si chiude in una riga che dice dove sta la chiave (mai il valore) e l'AI riprende.

	**Il valore sta nel campo e basta.** Non è in un'altra variabile, non passa per uno stato, per il file della chat, per il registro o per gli annunci: `onSalva` lo
	riceve una volta, nel gesto, e il campo si svuota quando la carta se ne va.

	Il blocco (`ChiaveUiBlock`) dice come va: `aperta` è la carta, ogni altro stato è la riga. La carta si chiude in un movimento solo (I2 del disegno): un contenitore alto
	quanto lei si stringe fino alla riga mentre lei sfuma dentro; la riga e il passo che riprende compaiono alla fine. Con meno movimento è un cambio solo.
-->
<script lang="ts">
	import { onMount, tick, flushSync, untrack } from 'svelte';
	import type { Snippet } from 'svelte';
	import Icona from '../../aspetto/Icona.svelte';
	import { arriva } from '../../aspetto/arrivo';
	import { durata, ridotto, token } from '../../aspetto/movimento';
	import {
		chiudiLaCarta,
		portaInVista,
		ridaiLaLineaEIComandi,
		ripassa
	} from '../../aspetto/chiave';
	import { indirizzoInParole, tipoDiErrore } from '../../chat/chiave';
	import { apriNelBrowser } from '../../chat/markdown';
	import type { ChiaveUiBlock } from '../../chat/types';
	import { SEGNI, pezzi } from '../Frase.svelte';
	import { m } from '../../paraglide/messages.js';

	let {
		blocco,
		nomeAi,
		ora,
		onSalva,
		onNonOra,
		onAnnuncia
	}: {
		blocco: ChiaveUiBlock;
		nomeAi: string;
		/** L'ora del turno, in fondo alla nota «Claude aspetta.» (come in fondo alla carta della domanda). */
		ora?: Snippet | undefined;
		/** «Salva»: il valore va al lato Rust e da lì nel `.env`. Se non riesce, lancia: la carta lo dice e la richiesta resta aperta. */
		onSalva?: ((id: string, valore: string) => Promise<void>) | undefined;
		onNonOra?: ((id: string) => Promise<void>) | undefined;
		onAnnuncia?: ((testo: string) => void) | undefined;
	} = $props();

	const id = $props.id();
	/** Il nome della variabile, il file e il .gitignore dentro le frasi: segni nel messaggio, pezzi di codice qui (`Frase.svelte`). */
	const NOME = SEGNI[0];
	const ENV = SEGNI[1];
	const GITIGNORE = SEGNI[2];
	/** Dove comincia la parte in rosso di una riga (l'avvertimento): un segno invisibile in più, che nel messaggio sta dove la lingua mette l'inizio dell'avviso. */
	const ATT = '\u2061';

	/** La carta si vede (`aperta`), si sta chiudendo (`chiudendo`), o c'è la riga e basta (`chiusa`: anche una chat riaperta). */
	let fase = $state<'aperta' | 'chiudendo' | 'chiusa'>(
		untrack(() => blocco.stato === 'aperta') ? 'aperta' : 'chiusa'
	);
	let posto = $state<HTMLElement>();
	let carta = $state<HTMLElement>();
	let campo = $state<HTMLInputElement>();
	let riga = $state<HTMLElement>();
	let vuoto = $state(true);
	let visto = $state(false);
	let salvando = $state(false);
	let errore = $state(false);
	/** Quale frase dice l'errore: ognuno dei casi ha la sua (la scrittura che non riesce, il valore che un `.env` non può tenere, il `.env` con un apice aperto). */
	let tipoErrore = $state<'valore' | 'apice' | 'scrittura'>('scrittura');
	let erroreEl = $state<HTMLElement>();
	/** Dopo un errore di scrittura «Salva» diventa «Riprova»: ritentare può riuscire (la cartella si è sbloccata). Con gli altri due errori resta «Salva». */
	let riprova = $state(false);
	/** Con un valore che il `.env` non può tenere, lo stesso valore fallisce ogni volta: «Salva» aspetta che il campo cambi. Con l'apice aperto no: chi sistema il file può salvare di nuovo. */
	let aspettaCheCambi = $state(false);
	/** Il fuoco era nella carta quando la persona ha risposto (col mouse: sul comando premuto, che poi si spegne e lo perde): a carta chiusa va al campo della chat. */
	let fuocoDaRidare = false;

	const tracciato = $derived(blocco.tracciato);
	const descrive = $derived(
		[
			errore ? `${id}-errore` : '',
			tracciato ? `${id}-tracciato` : '',
			blocco.esiste ? `${id}-gia` : '',
			`${id}-privata`
		]
			.filter(Boolean)
			.join(' ')
	);

	// ---------- L'arrivo: la carta in vista, poi sale; il fuoco va nel campo (decisione 8) ----------
	onMount(() => {
		if (fase !== 'aperta' || !carta || !campo) return;
		const lista = document.getElementById('turni');
		const { seguiIlFondo } = lista ? portaInVista(lista, carta) : { seguiIlFondo: true };
		// la lista (Conversazione) sa che la carta è appena arrivata e dove sta: non la riporta in fondo per conto suo mentre entra
		carta.dispatchEvent(
			new CustomEvent('chiave-arrivata', {
				bubbles: true,
				detail: { seguiIlFondo, ms: durata('--t-entrata', carta) }
			})
		);
		arriva(carta, { quando: true, rivela: false });
		campo.focus({ preventScroll: true });
		// il fuoco non sempre resta: la pagina se lo riprende mentre il turno nasce (il campo della chat dopo l'invio, la finestra che lo ridà al corpo), e dove la carta
		// nasce mentre ciò che la contiene non è ancora focalizzabile `focus()` non fa niente. Per un secondo e mezzo, se non è nella carta e non è andato altrove per volontà di
		// chi scrive (è sul corpo della pagina o sul campo della chat), torna dove si risponde
		let prove = 0;
		const riprendi = setInterval(() => {
			const a = document.activeElement;
			if (fase !== 'aperta' || (a && carta?.contains(a))) return clearInterval(riprendi);
			if (a === document.body || a?.id === 'domanda') campo?.focus({ preventScroll: true });
			if (++prove > 25) clearInterval(riprendi);
		}, 60);
		return () => {
			clearInterval(riprendi);
			ridaiLaLineaEIComandi();
		};
	});

	// ---------- Il campo ----------
	function mostra(): void {
		if (!campo) return;
		visto = !visto;
		campo.type = visto ? 'text' : 'password';
	}
	function tasti(e: KeyboardEvent): void {
		if (e.key !== 'Enter' || e.isComposing) return;
		e.preventDefault();
		// con `.env` già in Git «Non ora» è il comando principale e Invio non salva (salvare resta «Salva lo stesso», col suo gesto): chi preme Invio lo sente dire (n5)
		if (tracciato) onAnnuncia?.(m.chiave_tracciato({ nome: nomeAi, env: '.env' }));
		else void invia();
	}
	function scrive(): void {
		vuoto = !campo?.value.trim();
		aspettaCheCambi = false;
		if (errore) errore = false;
	}
	async function invia(e?: Event): Promise<void> {
		e?.preventDefault();
		if (!campo || !campo.value.trim() || salvando || aspettaCheCambi || fase !== 'aperta') return;
		salvando = true;
		errore = false;
		fuocoDaRidare = !!carta?.contains(document.activeElement);
		try {
			await onSalva?.(blocco.id, campo.value);
			// il blocco è chiuso: `$effect` qui sotto chiude la carta
		} catch (e) {
			tipoErrore = tipoDiErrore(e);
			// la cartella non si lascia scrivere: la chiave resta nel campo, «Salva» diventa «Riprova» (la richiesta resta aperta nel lato Rust)
			errore = true;
			riprova = tipoErrore === 'scrittura';
			aspettaCheCambi = tipoErrore === 'valore';
			fuocoDaRidare = false;
			campo.focus({ preventScroll: true });
		} finally {
			salvando = false;
		}
	}
	async function nonOra(): Promise<void> {
		if (salvando || fase !== 'aperta') return;
		fuocoDaRidare = !!carta?.contains(document.activeElement);
		await onNonOra?.(blocco.id);
	}
	// l'errore di scrittura apre il suo posto mentre sfuma: la carta cresce senza scatto
	// e il campo della chiave resta in vista: la carta cresce di una riga d'errore, e la lista che segue il fondo non deve portarlo fuori dalla cima
	$effect(() => {
		if (!errore) return;
		const t = setTimeout(
			() => {
				const lista = document.getElementById('turni');
				if (lista && carta && fase === 'aperta') ripassa(lista, carta);
			},
			durata('--t-medio') + 150
		);
		return () => clearTimeout(t);
	});
	$effect(() => {
		const el = erroreEl;
		if (!errore || !el || ridotto()) return;
		const h = el.offsetHeight;
		el.animate(
			[
				{ height: '0px', opacity: 0 },
				{ height: `${h}px`, opacity: 1 }
			],
			{
				duration: durata('--t-medio', el),
				easing: token('--curva-standard', el) || 'ease'
			}
		);
	});

	// ---------- La carta si chiude (I2) ----------
	let chiudeOra = false;
	$effect(() => {
		if (blocco.stato !== 'aperta' && fase === 'aperta' && !chiudeOra) {
			chiudeOra = true;
			// fuori dall'effetto: serve `flushSync` per misurare la carta e la riga insieme, prima del primo fotogramma
			void tick().then(chiudi);
		}
	});
	function chiudi(): void {
		if (!posto || !carta || !campo) {
			fase = 'chiusa';
			return;
		}
		// m7: la chiave torna in punti e senza selezione prima del primo fotogramma dell'uscita
		campo.type = 'password';
		visto = false;
		try {
			campo.setSelectionRange(0, 0);
		} catch {
			/* niente selezione */
		}
		const aveva = fuocoDaRidare || carta.contains(document.activeElement);
		// lo spazio dato sotto la carta quando non c'era posto (`portaInVista`) si chiude con lei
		const h1 = carta.offsetHeight + (parseFloat(carta.style.marginBlockEnd) || 0);
		carta.style.marginBlockEnd = '';
		posto.style.height = `${h1}px`; // alto quanto la carta dal primo istante: più basso, la lista si riposizionerebbe di colpo
		fase = 'chiudendo';
		flushSync();
		const cartaEl = carta;
		const rigaEl = riga;
		const postoEl = posto;
		if (!cartaEl || !rigaEl || !postoEl) return;
		// ciò che segue nel turno e compare alla fine, con la riga: il passo che riprende
		const seguito = [...(postoEl.parentElement?.children ?? [])].filter(
			(el): el is HTMLElement =>
				el instanceof HTMLElement && el !== postoEl && el.classList.contains('passo')
		);
		// il fuoco, se era nella carta: al telefono sulla riga, con la tastiera e il puntatore nel campo della chat
		if (aveva) {
			const tocco = matchMedia('(pointer: coarse)').matches;
			if (tocco) rigaEl.focus({ preventScroll: true });
			else document.getElementById('domanda')?.focus({ preventScroll: true });
		}
		carta.dispatchEvent(new CustomEvent('chiave-in-chiusura', { bubbles: true }));
		const fine = () => {
			if (campo) campo.value = ''; // il valore se ne va dal campo insieme alla carta
			postoEl.style.height = '';
			ridaiLaLineaEIComandi();
			fase = 'chiusa';
		};
		chiudiLaCarta({
			posto: postoEl,
			carta: cartaEl,
			riga: rigaEl,
			seguito,
			altezzaCarta: h1,
			fatto: fine
		});
	}
</script>

{#snippet nomeVariabile(chip: boolean)}<code class={chip ? 'chiave__nome' : undefined}
		>{#each blocco.nome.split('_') as parte, k (k)}{parte}{#if k < blocco.nome.split('_').length - 1}_<wbr
				/>{/if}{/each}</code
	>{/snippet}
{#snippet nomeDelFile(nome: string)}<code class="nome-file"
		>{#if nome.startsWith('.')}<span class="nome-file__punto">.</span>{nome.slice(
				1
			)}{:else}{nome}{/if}</code
	>{/snippet}
<!-- una frase del messaggio, con il nome della variabile e i nomi dei file al posto dei loro segni -->
{#snippet frase(
	testo: string,
	chip = false
)}{#each pezzi(testo) as p, k (k)}{#if p.segno === undefined}{p.testo}{:else if p.segno === 0}{@render nomeVariabile(
				chip
			)}{:else if p.segno === 1}{@render nomeDelFile('.env')}{:else}{@render nomeDelFile(
				'.gitignore'
			)}{/if}{/each}{/snippet}

<!-- una frase con la sua parte in rosso (l'avvertimento), dal segno `ATT` in poi -->
{#snippet conAvviso(testo: string)}{@const [prima, coda] = testo.split(ATT)}{@render frase(
		prima ?? ''
	)}<span class="chiave-riga__attenzione">{@render frase(coda ?? '')}</span>{/snippet}

{#snippet rigaDiEsito()}
	{@const stato = blocco.stato}
	{@const salvata = stato === 'salvata' || stato === 'sostituita'}
	<p
		class={['chiave-riga', !salvata && 'chiave-riga--no']}
		tabindex="-1"
		bind:this={riga}
		data-chiave-riga={stato}
	>
		{#if salvata}<Icona nome="lucchetto" />{/if}<span
			>{#if stato === 'salvata' && tracciato}{@const [prima, coda] = m
					.chiave_salvata_tracciato({ nome_chiave: NOME, env: ENV, attenzione: SEGNI[2] })
					.split(SEGNI[2])}{@render frase(prima ?? '')}<span class="chiave-riga__attenzione"
					>{coda}</span
				>{:else if stato === 'salvata' && blocco.nonIgnorato}{@render conAvviso(
					m.chiave_salvata_non_ignorato({
						nome_chiave: NOME,
						env: ENV,
						gitignore: GITIGNORE,
						attenzione: ATT
					})
				)}{:else if stato === 'salvata' && blocco.ignorato}{@render frase(
					m.chiave_salvata_gitignore({ nome_chiave: NOME, env: ENV, gitignore: GITIGNORE })
				)}{:else if stato === 'salvata'}{@render frase(
					m.chiave_salvata({ nome_chiave: NOME, env: ENV })
				)}{:else if stato === 'sostituita' && blocco.nonIgnorato}{@render conAvviso(
					m.chiave_sostituita_non_ignorato({
						nome_chiave: NOME,
						env: ENV,
						gitignore: GITIGNORE,
						attenzione: ATT
					})
				)}{:else if stato === 'sostituita'}{@render frase(
					m.chiave_sostituita({ nome_chiave: NOME, env: ENV })
				)}{:else if stato === 'no'}{@render frase(
					m.chiave_non_data({ nome: nomeAi, nome_chiave: NOME })
				)}{:else if stato === 'scaduta'}{@render frase(
					m.chiave_scaduta({ nome: nomeAi, nome_chiave: NOME, minuti: blocco.minuti })
				)}{:else}{@render frase(m.chiave_non_salvata({ nome_chiave: NOME }))}{/if}</span
		>
	</p>
{/snippet}

<div
	class={fase === 'chiudendo' ? 'chiave-chiude' : 'chiave-posto'}
	bind:this={posto}
	data-chiave-posto={fase}
>
	{#if fase !== 'aperta'}{@render rigaDiEsito()}{/if}
	{#if fase !== 'chiusa'}
		<div
			class={['chiave', fase === 'chiudendo' && 'chiave--via']}
			role="group"
			aria-labelledby="{id}-chi"
			data-chiave={blocco.nome}
			bind:this={carta}
		>
			<p class="chiave__chi" id="{id}-chi">
				{@render frase(m.chiave_chi({ nome: nomeAi, nome_chiave: NOME }), true)}
			</p>
			<p class="chiave__perche">{blocco.scopo}</p>
			{#if blocco.dove}
				<p class="chiave__dove">
					<!-- eslint-disable svelte/no-navigation-without-resolve -- un indirizzo del web: si apre nel browser del computer, mai in questa pagina -->
					<a
						class="collegamento"
						href={blocco.dove}
						onclick={(e) => {
							e.preventDefault();
							void apriNelBrowser(blocco.dove ?? '');
						}}>{indirizzoInParole(blocco.dove)}</a
					>
					<!-- eslint-enable svelte/no-navigation-without-resolve -->
				</p>
			{/if}
			<form class="chiave__pozzo" novalidate onsubmit={invia}>
				<p class="chiave__privata" id="{id}-privata">
					<Icona nome="lucchetto" /><span>{@render frase(m.chiave_privata({ env: ENV }))}</span>
				</p>
				<label class="solo-lettore" for={id}
					>{m.chiave_etichetta_campo({ nome_chiave: blocco.nome })}</label
				>
				<div class="chiave__campo">
					<input
						class="conferma__campo"
						{id}
						type="password"
						autocomplete="off"
						autocapitalize="off"
						spellcheck="false"
						placeholder={m.chiave_invito()}
						aria-describedby={descrive}
						aria-invalid={errore || undefined}
						bind:this={campo}
						oninput={scrive}
						onkeydown={tasti}
					/>
					<button
						type="button"
						class="comando comando--discreto comando--icona chiave__mostra"
						aria-pressed={visto}
						aria-label={m.chiave_mostra()}
						title={m.chiave_mostra()}
						aria-controls={id}
						onclick={mostra}><Icona nome="occhio" /></button
					>
				</div>
				{#if blocco.esiste}
					<p class="chiave__gia" id="{id}-gia">
						{@render frase(m.chiave_gia({ env: ENV, nome_chiave: NOME }))}
					</p>
				{/if}
				{#if tracciato}
					<p class="chiave__attenzione" id="{id}-tracciato">
						{@render frase(m.chiave_tracciato({ nome: nomeAi, env: ENV }))}
					</p>
				{/if}
				<div
					class="chiave__errore"
					id="{id}-errore"
					role="alert"
					hidden={!errore}
					bind:this={erroreEl}
				>
					{#if errore}<p>
							{@render frase(
								tipoErrore === 'valore'
									? m.chiave_errore_valore({ env: ENV })
									: tipoErrore === 'apice'
										? m.chiave_errore_apice({ env: ENV })
										: m.chiave_errore({ env: ENV })
							)}
						</p>{/if}
				</div>
				<div class="chiave__comandi">
					{#snippet salva()}
						<button
							type="submit"
							class={['comando', tracciato ? 'comando--discreto' : 'comando--primario']}
							disabled={vuoto || salvando || aspettaCheCambi}
							data-chiave-salva
							>{riprova
								? m.chiave_riprova()
								: tracciato
									? m.chiave_salva_lo_stesso()
									: m.chiave_salva()}</button
						>
					{/snippet}
					{#snippet noOra()}
						<button
							type="button"
							class={['comando', tracciato ? 'comando--primario' : 'comando--discreto']}
							disabled={salvando}
							data-chiave-no
							onclick={nonOra}>{m.chiave_non_ora()}</button
						>
					{/snippet}
					{#if tracciato}{@render noOra()}{@render salva()}{:else}{@render salva()}{@render noOra()}{/if}
				</div>
			</form>
			<small class="chiave__nota">{m.chiave_aspetta({ nome: nomeAi })}{@render ora?.()}</small>
		</div>
	{/if}
</div>

<style>
	/* la carta sta nel suo posto come se non ci fosse: il contenitore che si stringe (`.chiave-chiude`, chiave.css) esiste solo mentre si chiude */
	.chiave-posto {
		display: contents;
	}
</style>
