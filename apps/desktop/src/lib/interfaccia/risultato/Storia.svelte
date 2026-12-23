<!--
	La storia, la terza vista del risultato (design system, componenti/elenco.css, `.storia`; luogo 13; #381): il registro
	della chat diviso per giorno, con le ore del dispositivo (mai del modello: `chat/ore.ts`). Ogni richiesta con le sue
	azioni (il momento dall'inizio della risposta e il nome vero dello strumento), com'è finita e «Torna a prima di questa
	richiesta»; i ritorni e i loro annullamenti all'ora in cui sono successi, con «Annulla il ritorno» che resta dopo che
	l'avviso è sparito. Non si apre da sola: ci si arriva dalla vista o da «Tutte le azioni nella storia», che porta al
	turno.

	È anche il posto di chi vuole saperne di più (#377; percorso-v1.4, P10): «Dettagli» in fondo alla riga di ogni azione apre
	sotto la riga il ragionamento che l'AI ha mandato prima di lei (detto che spesso è solo un riassunto), che cosa ha usato con
	i dati esatti e che cosa è tornato, con «Copia». Il ragionamento dopo l'ultima azione ha la sua riga.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import Icona from '../../aspetto/Icona.svelte';
	import ConfermaAnnullo from '../conversazione/ConfermaAnnullo.svelte';
	import { ui } from '../../lavoro/stato.svelte';
	import { annuncia } from '../../annunci.svelte';
	import { costoDellaRisposta, importo } from '../../chat/quotaInParole';
	import { evidenzia, pezzi, SEGNI } from '../Frase.svelte';
	import {
		costoTotale,
		durataInParole,
		fileToccati,
		minutiESecondi,
		riepilogoAzioni,
		secondi,
		storia
	} from '../../chat/lavoro';
	import { ora, oraEsatta, quandoPreciso } from '../../chat/ore';
	import { nomeDelModello } from '../../transport/ai';
	import { fraseDelCambio, legaIPunti } from '../../chat/cambioAi';
	import { m } from '../../paraglide/messages.js';
	import { getLocale } from '../../paraglide/runtime.js';

	const giorni = $derived(storia(ui.messaggi, { lavora: ui.agenteLavora, cambio: ui.cambio }));
	/** Quanto è costata la chat con la chiave diretta (#354): «Con la tua chiave questa chat è costata finora circa 0,17 $.» Niente per un abbonamento. */
	const costo = $derived(costoTotale(ui.messaggi));
	/** L'azione in corso: l'ultima del turno che l'AI sta facendo. */
	const ultimoTurno = $derived(giorni.at(-1)?.voci.findLast((v) => v.tipo === 'turno'));
	const inCorso = $derived(
		ui.agenteLavora && ultimoTurno?.tipo === 'turno'
			? ultimoTurno.voci.findLast((v) => v.tipo === 'passo')?.id
			: undefined
	);
	/** Si torna, o si annulla, solo a lavoro fermo e con la conversazione che sa farlo. */
	const puo = $derived(!!ui.ritorno && !ui.agenteLavora);
	const grezzo = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));
	/** L'inizio del ragionamento, su una riga, per riconoscerlo prima di aprirlo. */
	const inizio = (t: string) => {
		const r = t.replace(/\s+/g, ' ').trim();
		return r.length > 90 ? `${r.slice(0, 89)}…` : r;
	};
	const iso = (ms: number) => new Date(ms).toISOString();
	/** «Oggi, sabato 28 novembre»: oggi e ieri dicono anche la data, come nel disegno. */
	const testata = (g: (typeof giorni)[number]) => {
		const at = g.voci[0]?.at;
		if (!at || g.quando === 'altro') return g.giorno;
		const data = new Date(at)
			.toLocaleDateString(getLocale(), { weekday: 'long', day: 'numeric', month: 'long' })
			.replace(/(\d) (\p{L})/u, '$1 $2');
		return m.risultato_storia_giorno_data({ giorno: g.giorno, data });
	};
	/** La fine del turno, in parole: «Fatto · in 12,3 s · con Opus 5.5 · 2 file cambiati». */
	const fineInParole = (v: {
		errore: boolean;
		durata?: number | undefined;
		modello?: string | undefined;
		cambiati: number;
	}) =>
		[
			v.errore ? m.risultato_storia_fermato() : m.risultato_storia_fatto(),
			v.durata ? m.risultato_storia_in_durata({ durata: durataInParole(v.durata) }) : '',
			v.modello ? m.risultato_storia_con_modello({ modello: nomeDelModello(v.modello) }) : '',
			v.cambiati
				? v.cambiati === 1
					? m.risultato_storia_cambiato_uno({ n: v.cambiati })
					: m.risultato_storia_cambiati_molti({ n: v.cambiati })
				: ''
		]
			.filter(Boolean)
			.join(' · ');
	/** La riga di un'azione dopo il nome dello strumento: il file o che cosa fa, e com'è andata. */
	const testoAzione = (
		p: {
			strumento?: string | undefined;
			file?: string | undefined;
			cosa: string;
			errore?: boolean | undefined;
			durata?: number | undefined;
			piu?: number | undefined;
		},
		id: string
	) =>
		(p.strumento ? ' ' : '') +
		(p.file || p.cosa) +
		(id === inCorso
			? ` · ${m.risultato_storia_in_corso_azione()}`
			: p.errore
				? ` · ${m.risultato_storia_non_riuscita()}`
				: p.durata && p.durata >= 100
					? ` · ${secondi(p.durata)}`
					: '') +
		(p.piu ? ` · +${p.piu}` : '');
	/** Il momento di un'azione dall'inizio della risposta, «0:41». */
	const momento = (ms: number | undefined, da: number | undefined) => {
		if (!ms || !da) return '';
		const s = Math.max(0, Math.round((ms - da) / 1000));
		return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
	};

	/** I passi di un turno, senza i ragionamenti: la riga di chiusura li conta. */
	const passiDel = (voci: readonly { tipo: string }[]) =>
		(voci as VoceTurno[]).flatMap((x) => (x.tipo === 'passo' ? [x.passo] : []));

	type Voce = (typeof giorni)[number]['voci'][number];
	type VoceTurno = Extract<Voce, { tipo: 'turno' }>['voci'][number];
	/** Le azioni del turno, ciascuna con il ragionamento mandato prima di lei; quello dopo l'ultima azione resta da solo. */
	function azioni(voci: VoceTurno[]) {
		const out: {
			id: string;
			passo?: Extract<VoceTurno, { tipo: 'passo' }>['passo'];
			ragionamento: string;
		}[] = [];
		let pensiero: string[] = [];
		for (const v of voci) {
			if (v.tipo === 'ragionamento') pensiero.push(v.testo);
			else {
				out.push({ id: v.id, passo: v.passo, ragionamento: pensiero.join('\n\n') });
				pensiero = [];
			}
		}
		if (pensiero.length)
			out.push({
				id: `${voci.at(-1)?.id ?? 'r'}-ragionamento`,
				ragionamento: pensiero.join('\n\n')
			});
		return out;
	}
	/** I dettagli aperti, e quelli appena copiati. */
	let aperti = $state<Record<string, boolean>>({});
	let copiato = $state('');
	async function copia(id: string, testo: string): Promise<void> {
		try {
			await navigator.clipboard.writeText(testo);
			copiato = id;
			annuncia(m.risultato_storia_copiati());
		} catch {
			annuncia(m.risultato_storia_non_copio());
		}
	}

	// «Tutte le azioni nella storia» sotto una risposta: si arriva al suo turno, non in cima (#381)
	let radice = $state<HTMLElement>();
	$effect(() => {
		const id = ui.attivitaVerso;
		if (!id || !radice) return;
		void tick().then(() => {
			const turno = radice?.querySelector<HTMLElement>(`[data-turno="${CSS.escape(id)}"]`);
			if (turno) {
				turno.scrollIntoView({ block: 'start' });
				turno.focus({ preventScroll: true });
			}
			ui.attivitaVerso = null;
		});
	});
</script>

<!-- la storia scorre: con il fuoco si scorre da tastiera (il disegno) -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	class="storia"
	id="vista-storia"
	tabindex="0"
	role="region"
	aria-label={m.risultato_storia_titolo()}
	bind:this={radice}
>
	<div class="storia__testo">
		{#if costo !== undefined}
			{@const parametri = {
				evidenza: SEGNI[0],
				fine_evidenza: SEGNI[1],
				fornitore: ui.ai?.nome ?? ''
			}}
			{@const [prima, tratto, dopo] = evidenzia(
				costo < 0.005
					? m.costo_chat_chiave_sotto_centesimo(parametri)
					: m.costo_chat_chiave({ ...parametri, importo: importo(costo) })
			)}
			<p class="storia__costo">{prima}<b>{tratto}</b>{dopo}</p>
		{/if}
		{#each giorni as g (g.chiave || 'senza-ore')}
			{#if g.giorno}<h3 class="storia__giorno">{testata(g)}</h3>{/if}
			{#each g.voci as v (v.id)}
				{#if v.tipo === 'turno'}
					{@const da = v.voci.find((a) => a.tipo === 'passo' && a.passo.inizio)}
					{@const partenza = da?.tipo === 'passo' ? da.passo.inizio : v.at}
					<article
						class="storia__turno"
						data-turno={v.msgId ?? v.id}
						tabindex="-1"
						aria-labelledby="storia-{v.id}"
					>
						{#if v.at}<time datetime={iso(v.at)} title={quandoPreciso(v.at)}>{ora(v.at)}</time
							>{:else}<span></span>{/if}
						<div>
							<p class="storia__domanda" id="storia-{v.id}">
								{v.domanda || m.risultato_storia_senza_domanda()}
							</p>
							{#if v.voci.length}
								<ol class="storia__azioni" aria-label={m.risultato_storia_azioni()}>
									{#each azioni(v.voci) as a (a.id)}
										{@const p = a.passo}
										{@const aperto = !!aperti[a.id]}
										<li data-errore={p?.errore || undefined}>
											<span
												title={p?.inizio
													? m.risultato_storia_iniziata({ ora: oraEsatta(p.inizio) })
													: undefined}>{p ? momento(p.inizio, partenza) : ''}</span
											>
											<span
												>{#if p}{#if p.strumento}<code>{p.strumento}</code>{/if}{testoAzione(
														p,
														a.id
													)}{:else}{m.risultato_storia_ragionamento_dopo()}{/if}
												<button
													type="button"
													class="azione__apri"
													aria-expanded={aperto}
													aria-controls="azione-{a.id}"
													onclick={() => (aperti[a.id] = !aperto)}
													>{aperto
														? m.risultato_storia_nascondi()
														: m.risultato_storia_dettagli()}</button
												></span
											>
											<div
												class="azione__dettaglio"
												id="azione-{a.id}"
												data-aperto={aperto || undefined}
											>
												<div class="azione__dentro">
													{#if a.ragionamento}
														<p class="azione__etichetta">
															{m.risultato_storia_ragionamento()}
															<span>{m.risultato_storia_riassunto()}</span>
														</p>
														<p class="azione__ragionamento">{a.ragionamento}</p>
													{/if}
													{#if p}
														{@const dati = grezzo(p.ingresso)}
														{@const tornato =
															p.uscita !== undefined && p.uscita !== '' ? grezzo(p.uscita) : ''}
														<p class="azione__etichetta">
															{m.risultato_storia_usato()}{#if p.strumento}
																<span>· <code>{p.strumento}</code></span>{/if}
														</p>
														<!-- oltre dieci righe scorre: con il fuoco si scorre da tastiera -->
														<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
														<pre class="azione__dati" tabindex="0">{dati}</pre>
														{#if tornato}
															<p class="azione__etichetta">{m.risultato_storia_tornato()}</p>
															<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
															<pre class="azione__dati" tabindex="0">{tornato}</pre>
														{/if}
														<button
															type="button"
															class="comando comando--discreto azione__copia"
															onclick={() => copia(a.id, tornato ? `${dati}\n\n${tornato}` : dati)}
															><Icona nome="copia" />{copiato === a.id
																? m.risultato_storia_copiato()
																: m.risultato_storia_copia()}</button
														>
													{/if}
												</div>
											</div>
										</li>
									{/each}
									<!-- la riga che chiude le azioni (il disegno: «14 azioni, 6 file, 2 min 10 s»), a turno finito -->
									{#if v.finita && v.durata && passiDel(v.voci).length}
										{@const fatti = passiDel(v.voci)}
										{@const riga = riepilogoAzioni(
											fatti.length,
											Math.max(fileToccati(fatti).length, v.cambiati),
											v.durata
										)}
										<li>
											<span>{minutiESecondi(v.durata)}</span>
											<!-- con la chiave diretta la riga dice anche quanto è costata la risposta (#354, come sotto «Che cosa ha fatto») -->
											<span
												>{v.costo !== undefined ? `${riga} ` : riga}{#if v.costo !== undefined}<span
														class="costo">{costoDellaRisposta(v.costo)}</span
													>{/if}</span
											>
										</li>
									{/if}
								</ol>
							{/if}
							<p class="storia__esito">
								{v.finita ? fineInParole(v) : m.risultato_storia_in_corso()}
							</p>
							{#if v.finita && v.puoTornare && v.msgId && puo}
								{@const id = v.msgId}
								<button
									type="button"
									class="comando comando--ritorno"
									aria-describedby="storia-{v.id}"
									onclick={() => ui.ritorno?.torna(id)}
									><Icona nome="indietro" />{m.risultato_storia_torna()}</button
								>
							{/if}
						</div>
					</article>
				{:else if v.tipo === 'ritorno'}
					<div class="storia__evento" data-ritorno-di={v.msgId} data-k={v.k}>
						<time datetime={iso(v.at)} title={quandoPreciso(v.at)}>{ora(v.at)}</time>
						<span id="evento-{v.id}"
							>{v.domanda
								? v.esito
									? m.risultato_storia_ritorno_domanda_esito({
											domanda: inizio(v.domanda),
											esito: v.esito
										})
									: m.risultato_storia_ritorno_domanda({ domanda: inizio(v.domanda) })
								: v.esito
									? m.risultato_storia_ritorno_risposta_esito({ esito: v.esito })
									: m.risultato_storia_ritorno_risposta()}</span
						>
						{#if v.annullabile && puo}
							{@const id = v.msgId}
							{@const k = v.k}
							{@const chiede = ui.annulloAperto?.id === id && ui.annulloAperto.k === k}
							<span></span>
							{#if !chiede}
								<button
									type="button"
									class="comando"
									aria-describedby="evento-{v.id}"
									onclick={() => ui.ritorno?.annulla(id, k, 'storia')}
									>{m.risultato_storia_annulla_ritorno()}</button
								>
							{/if}
							<!-- se annullare butta via altro lavoro, la domanda sta qui, sotto la frase del ritorno (#392) -->
							<ConfermaAnnullo
								{id}
								{k}
								qui="storia"
								tornaA={() =>
									document.querySelector<HTMLElement>(
										`.storia__evento[data-ritorno-di="${CSS.escape(id)}"][data-k="${k}"] button.comando`
									)}
							/>
						{/if}
					</div>
				{:else if v.tipo === 'cambio'}
					<!-- chi risponde da qui (#345): nel grigio della riga della chat, e per un'altra AI che cosa ha ricevuto in piccolo -->
					<div class="storia__evento storia__evento--cambio" data-voce-cambio>
						<time datetime={iso(v.at)} title={quandoPreciso(v.at)}>{ora(v.at)}</time>
						<span
							>{#if v.cambio.ai}{#each pezzi(fraseDelCambio( v.cambio.ai, { chi: SEGNI[0], account: SEGNI[1], modello: SEGNI[2] } )) as p, k (k)}{#if p.segno === 0}<b
											>{v.cambio.ai.chi}</b
										>{:else if p.segno === 1}{v.cambio.ai.account}{:else if p.segno === 2}{v.cambio
											.ai.modello}{:else}{legaIPunti(p.testo ?? '')}{/if}{/each}<small
									>{v.cambio.ricevuto}</small
								>{:else}{v.cambio.frase} <b>{v.cambio.chi}</b>{/if}</span
						>
					</div>
				{:else}
					<div class="storia__evento">
						<time datetime={iso(v.at)} title={quandoPreciso(v.at)}>{ora(v.at)}</time>
						<span>{m.risultato_storia_ritorno_annullato({ ora: ora(v.tornatoAt) })}</span>
					</div>
				{/if}
			{/each}
		{:else}
			<p>
				{m.risultato_storia_vuota()}
			</p>
		{/each}
	</div>
</div>

<style>
	/* «Annulla il ritorno» sotto la frase del ritorno, nella colonna del testo: il comando non prende la larghezza della riga */
	.storia__evento > button {
		justify-self: start;
	}
</style>
