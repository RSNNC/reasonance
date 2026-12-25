/**
 * Il campo della domanda, senza il disegno (porting del design system, passo 0: uscito da `Domanda.svelte`). Il testo e
 * la sua bozza, gli allegati (#58: immagini e documenti, dalla graffetta, da incolla, trascinati), la dettatura e i
 * comandi a voce (voice-spec §6, #278), l'invio.
 *
 * Non sa come si disegna (`tests/logica-senza-interfaccia.test.ts`): dove sta il campo, come cresce, l'esempio che si
 * scrive da solo e il fuoco restano nella schermata, che dà gli agganci per rimettere il fuoco nel campo.
 *
 * Si crea mentre la schermata nasce, poi `collega()` durante l'inizializzazione e `ascolta()` al montaggio.
 */
import { untrack } from 'svelte';
import { invoke } from '@tauri-apps/api/core';
import type { ImageAttachment } from '@reasonance/transport-contract';
import { composerDraft } from './composerDraft.svelte';
import { dictationModelReady, startDictation, stopDictation, cancelDictation } from './dictation';
import { preferences } from '../preferences.svelte';
import { speak } from './tts';
import { pickConfirmPhrase } from './confirmPhrases';
import { parseVoiceCommand } from './voiceCommands';
import { inTauri } from '../transport/cli';
import {
	fileToImageAttachment,
	isAcceptedImage,
	MAX_ATTACHMENTS,
	MAX_ATTACHMENT_BYTES,
	classifyFile,
	fileToDocAttachment,
	MAX_DOCS,
	MAX_TEXT_BYTES,
	type DocAttachment
} from './attachments';
import { chiLeggeLeImmagini } from './modelSelection';
import { ui } from '../lavoro/stato.svelte';
import { m } from '../paraglide/messages.js';

/** Ciò che il campo riceve dalla conversazione. Si leggono sempre da qui: con i getter restano vivi. */
export interface PropsCampo {
	/** La sonda dell'AI scelta non ha ancora risposto (#351): Invia aspetta. */
	attesa?: string | undefined;
	/** L'AI sta lavorando (#396): il campo resta aperto, e ciò che si manda aspetta o entra nel lavoro. Qui non cambia ciò che si può mandare. */
	lavora?: boolean | undefined;
	canAttach?: boolean | undefined;
	canAttachPdf?: boolean | undefined;
	valoreIniziale?: string | undefined;
	/**
	 * La frase che sta sotto il campo dalla nascita, finché la persona non scrive o manda (#396: «Il messaggio in attesa è tornato nel campo.», chat riaperta dopo che era stata
	 * lasciata o l'app chiusa). Non passa dalla bozza condivisa: una schermata che sta uscendo, o la casa che arriva, potrebbe prenderla prima.
	 */
	avvisoIniziale?: string | undefined;
	/** `opts.dettato`: il turno nasce dalla voce (#278). */
	onInvia: (
		testo: string,
		immagini: ImageAttachment[],
		documenti: DocAttachment[],
		opts?: { dettato?: boolean }
	) => void;
	onBozza?: ((testo: string) => void) | undefined;
}

/** Ciò che tocca lo schermo, e quindi fa la schermata. */
export interface AgganciCampo {
	/** Il fuoco nel campo. */
	fuoco?: () => void;
	/** Il fuoco nel campo con il cursore in fondo (dopo che la bozza si è riempita da fuori). `sfuma`: il testo arriva sfumando (i messaggi in attesa che tornano, #396). */
	fuocoInFondo?: (opzioni?: { sfuma?: boolean }) => void;
	/**
	 * I messaggi in attesa che tornano nel campo (#396) arrivano dopo che il messaggio ha cominciato ad andarsene (`--t-rapido`): per un attimo non ci sono due copie
	 * piene, una nella chat e una nel campo. Senza questo aggancio (o con meno movimento) arrivano subito.
	 */
	dopoIlMessaggio?: () => Promise<void>;
	/** Quanto sta sotto il campo una frase che non porta niente da rimettere nel campo (`--t-avviso`, #396: «{nome} ha già letto il tuo messaggio.»), in millisecondi. */
	durataDellAvviso?: () => number;
}

/** Ciò che il lato Rust legge da un percorso (`read_attachment_path`). */
type Letto = {
	kind: 'image' | 'pdf' | 'text';
	mediaType: string;
	name: string;
	size: number;
	data?: string;
	text?: string;
};

export class Campo {
	#p: PropsCampo;
	#agganci: AgganciCampo;

	valore = $state('');
	immagini = $state<ImageAttachment[]>([]);
	documenti = $state<DocAttachment[]>([]);
	statoAllegati = $state('');
	/** Un file trascinato sopra la finestra. */
	sopra = $state(false);
	statoVoce = $state('');
	modelloDettatura = $state<string | undefined>(undefined);
	dettando = $state(false);
	trascrivo = $state(false);

	/** C'è qualcosa da mandare. */
	pieno = $derived(
		this.valore.trim() !== '' || this.immagini.length > 0 || this.documenti.length > 0
	);
	/** Ciò che si dice a chi non vede: la voce prima, poi gli allegati. */
	stato = $derived(this.statoVoce || this.statoAllegati);
	/**
	 * Perché ciò che c'è nel campo è tornato lì (#396: «Hai fermato Claude. I 2 messaggi in attesa sono tornati nel campo.»). Sta sotto il campo finché la
	 * persona non scrive o manda; **non** è una regione viva: lo dicono, una volta, gli annunci della conversazione (`Turno.annuncia`).
	 */
	avvisoRitorno = $state('');

	/** Il blocco dei messaggi tornati nel campo un momento fa (#396): i prossimi dello stesso gruppo vanno dopo di lui, finché è ancora in testa al testo. */
	#tornati: { gruppo: string; blocco: string; n: number } | undefined;
	#timerAllegati: ReturnType<typeof setTimeout> | undefined;
	#timerAvviso: ReturnType<typeof setTimeout> | undefined;
	#timerVoce: ReturnType<typeof setTimeout> | undefined;
	#togliTrascina: (() => void) | undefined;
	#togliSilenzio: (() => void) | undefined;
	#trascinati = 0;

	constructor(p: PropsCampo, agganci: AgganciCampo = {}) {
		this.#p = p;
		this.#agganci = agganci;
		this.valore = p.valoreIniziale ?? '';
		this.avvisoRitorno = p.avvisoIniziale ?? '';
	}

	/** Da chiamare mentre la schermata nasce: la bozza, ciò che arriva da fuori, la voce scaricata nelle Impostazioni. */
	collega(): void {
		$effect(() => {
			const t = this.valore;
			untrack(() => this.#p.onBozza?.(t));
		});
		// L'anteprima («modifica questo») e gli esempi della home riempiono la bozza.
		$effect(() => {
			const testo = composerDraft.text;
			const img = composerDraft.images;
			const docs = composerDraft.documenti;
			const soloAvviso = composerDraft.soloAvviso;
			if (!testo && img.length === 0 && docs.length === 0 && !(soloAvviso && composerDraft.avviso))
				return;
			const prima = composerDraft.prima;
			let avviso = composerDraft.avviso;
			const senzaFuoco = composerDraft.senzaFuoco;
			const gruppo = composerDraft.gruppo;
			const n = composerDraft.n;
			const avvisoDi = composerDraft.avvisoDi;
			const tornato = prima;
			composerDraft.set('', []);
			if (soloAvviso) {
				// solo una frase sotto il campo: sta lì qualche secondo e se ne va (o quando la persona scrive)
				untrack(() => {
					this.avvisoRitorno = avviso;
					clearTimeout(this.#timerAvviso);
					this.#timerAvviso = setTimeout(() => {
						if (this.avvisoRitorno === avviso) this.avvisoRitorno = '';
					}, this.#agganci.durataDellAvviso?.() ?? 5000);
				});
				return;
			}
			// Il testo, gli allegati e la frase entrano nel campo **subito** (#396, terzo giro): chi li ha rimessi li ha già messi anche nella bozza della chat, e lo stesso passo li porta qui.
			// Il movimento (il fuoco che torna nel campo dopo che la riga se n'è andata) viene dopo e non porta dati
			untrack(() => {
				// i messaggi in attesa che tornano (#396) stanno prima di ciò che la persona ha già cominciato a scrivere; il resto si accoda. Quelli dello stesso gruppo («Ferma», un
				// errore) che tornano un momento dopo quelli di prima, finché questi sono ancora in testa al campo, si mettono dopo di loro: nell'ordine in cui erano stati scritti, e la
				// frase li conta tutti (quarto giro)
				if (testo && prima && gruppo) {
					const t = this.#tornati;
					const intatto =
						t !== undefined && t.gruppo === gruppo && this.valore.startsWith(t.blocco);
					const blocco = intatto ? `${t.blocco}\n\n${testo}` : testo;
					const resto = intatto
						? this.valore.slice(t.blocco.length).replace(/^\n\n/, '')
						: this.valore;
					const totale = (intatto ? t.n : 0) + n;
					this.valore = [blocco, resto].filter(Boolean).join('\n\n');
					this.#tornati = { gruppo, blocco, n: totale };
					if (avvisoDi) avviso = avvisoDi(totale);
				} else if (testo)
					this.valore = !this.valore
						? testo
						: prima
							? testo + '\n\n' + this.valore
							: this.valore + '\n\n' + testo;
				if (avviso) this.avvisoRitorno = avviso;
				if (img.length > 0 && !this.#p.canAttach)
					this.#avvisoAllegati(
						m.chat_campo_modello_non_legge_immagini({ elenco: chiLeggeLeImmagini() })
					);
				else for (const i of img) this.#aggiungiImmagine(i);
				// i documenti di una richiesta che non è partita (#345) tornano allegati
				for (const d of docs) this.#aggiungiDocumento(d);
			});
			if (!senzaFuoco) {
				const fuoco = () =>
					untrack(() => this.#agganci.fuocoInFondo?.(tornato ? { sfuma: true } : undefined));
				if (tornato && this.#agganci.dopoIlMessaggio)
					void this.#agganci.dopoIlMessaggio().then(fuoco);
				else fuoco();
			}
		});
		// Le Impostazioni sono una finestra sopra la domanda, che non rinasce: chiudendole si rilegge se il pacchetto voce
		// c'è (scaricato o eliminato lì), o il microfono continuerebbe a dire «serve la voce».
		$effect(() => {
			if (ui.impostazioni.aperta) return;
			void dictationModelReady().then((id) => (this.modelloDettatura = id));
		});
	}

	/** Da chiamare al montaggio: il trascinamento nativo; il valore restituito lo stacca e spegne il microfono. */
	ascolta(): () => void {
		if (inTauri()) void this.#armaTrascina();
		return () => {
			this.#disarmaSilenzio();
			if (this.dettando) void cancelDictation();
			this.#togliTrascina?.();
		};
	}

	// ---------- Gli allegati (#58): immagini e documenti, da graffetta, incolla, trascina ----------
	#avvisoAllegati(msg: string): void {
		this.statoAllegati = msg;
		clearTimeout(this.#timerAllegati);
		if (msg) this.#timerAllegati = setTimeout(() => (this.statoAllegati = ''), 6000);
	}
	#aggiungiImmagine(a: ImageAttachment): void {
		if (this.immagini.length >= MAX_ATTACHMENTS) {
			this.#avvisoAllegati(m.chat_campo_massimo_immagini({ n: MAX_ATTACHMENTS }));
			return;
		}
		this.immagini.push(a);
	}
	#aggiungiDocumento(d: DocAttachment): void {
		if (this.documenti.length >= MAX_DOCS) {
			this.#avvisoAllegati(m.chat_campo_massimo_file({ n: MAX_DOCS }));
			return;
		}
		this.documenti.push(d);
	}
	async #immagineDaFile(file: File): Promise<void> {
		if (!isAcceptedImage(file)) {
			this.#avvisoAllegati(m.chat_campo_formato_immagine());
			return;
		}
		if (file.size > MAX_ATTACHMENT_BYTES) {
			this.#avvisoAllegati(m.chat_campo_immagine_grande());
			return;
		}
		try {
			this.#aggiungiImmagine(await fileToImageAttachment(file));
		} catch {
			this.#avvisoAllegati(m.chat_campo_immagine_illeggibile());
		}
	}
	async #documentoDaFile(file: File, tipo: 'pdf' | 'text'): Promise<void> {
		const limite = tipo === 'text' ? MAX_TEXT_BYTES : MAX_ATTACHMENT_BYTES;
		if (file.size > limite) {
			this.#avvisoAllegati(
				tipo === 'text' ? m.chat_campo_testo_grande() : m.chat_campo_pdf_grande()
			);
			return;
		}
		try {
			this.#aggiungiDocumento(await fileToDocAttachment(file));
		} catch {
			this.#avvisoAllegati(m.chat_campo_file_illeggibile());
		}
	}
	/** Un file da allegare, qualunque sia: immagine, PDF o testo; ciò che il modello non legge lo si dice. */
	aggiungiFile = async (file: File): Promise<void> => {
		const tipo = classifyFile(file);
		if (tipo === 'image') {
			if (!this.#p.canAttach)
				return this.#avvisoAllegati(m.chat_campo_modello_non_accetta_immagini());
			await this.#immagineDaFile(file);
		} else if (tipo === 'pdf') {
			if (!this.#p.canAttachPdf)
				return this.#avvisoAllegati(m.chat_campo_modello_non_accetta_pdf());
			await this.#documentoDaFile(file, 'pdf');
		} else if (tipo === 'text') {
			await this.#documentoDaFile(file, 'text');
		} else {
			this.#avvisoAllegati(m.chat_campo_tipo_non_supportato());
		}
	};
	togliImmagine = (i: number): void => {
		this.immagini.splice(i, 1);
		this.#agganci.fuoco?.();
	};
	togliDocumento = (i: number): void => {
		this.documenti.splice(i, 1);
		this.#agganci.fuoco?.();
	};
	/** I file scelti con la graffetta. */
	sceltaFile = async (e: Event): Promise<void> => {
		const input = e.currentTarget as HTMLInputElement;
		for (const f of Array.from(input.files ?? [])) await this.aggiungiFile(f);
		input.value = '';
	};

	// Linux/WebKitGTK < 2.52: l'incolla di un'immagine arriva vuoto al DOM → la si legge dagli appunti di sistema.
	async #immagineDagliAppunti(): Promise<ImageAttachment | null> {
		if (!inTauri() || !navigator.userAgent.includes('Linux')) return null;
		try {
			const { readImage } = await import('@tauri-apps/plugin-clipboard-manager');
			const img = await readImage();
			try {
				const { width, height } = await img.size();
				const rgba = await img.rgba();
				if (!width || !height || rgba.byteLength !== width * height * 4) return null;
				const tela = document.createElement('canvas');
				tela.width = width;
				tela.height = height;
				const ctx = tela.getContext('2d');
				if (!ctx) return null;
				ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
				const url = tela.toDataURL('image/png');
				const virgola = url.indexOf(',');
				return { mediaType: 'image/png', data: virgola >= 0 ? url.slice(virgola + 1) : '' };
			} finally {
				await img.close();
			}
		} catch {
			return null;
		}
	}
	/** Copiando un file dal gestore file negli appunti arriva un URI `file://…`, non i pixel. */
	#percorsiDagliAppunti(e: ClipboardEvent): string[] {
		const grezzo =
			e.clipboardData?.getData('text/uri-list') || e.clipboardData?.getData('text') || '';
		return grezzo
			.split(/\r?\n/)
			.map((r) => r.trim())
			.filter((r) => r.startsWith('file://'))
			.map((uri) => {
				try {
					// eslint-disable-next-line svelte/prefer-svelte-reactivity -- solo per leggere il percorso, non è stato
					return decodeURIComponent(new URL(uri).pathname);
				} catch {
					return '';
				}
			})
			.filter((p) => p !== '' && p !== '/');
	}
	incolla = async (e: ClipboardEvent): Promise<void> => {
		const file = Array.from(e.clipboardData?.items ?? []).filter((it) => it.kind === 'file');
		if (file.length > 0) {
			e.preventDefault();
			for (const it of file) {
				const f = it.getAsFile();
				if (f) await this.aggiungiFile(f);
			}
			return;
		}
		const percorsi = this.#percorsiDagliAppunti(e);
		if (percorsi.length > 0 && inTauri()) {
			e.preventDefault();
			for (const p of percorsi) await this.#allegaDaPercorso(p);
			return;
		}
		if ((e.clipboardData?.getData('text') ?? '') !== '' || !this.#p.canAttach) return;
		const img = await this.#immagineDagliAppunti();
		if (!img) return;
		if (Math.floor((img.data.length * 3) / 4) > MAX_ATTACHMENT_BYTES) {
			this.#avvisoAllegati(m.chat_campo_immagine_grande());
			return;
		}
		this.#aggiungiImmagine(img);
	};
	async #allegaDaPercorso(percorso: string): Promise<void> {
		try {
			const a = (await invoke('read_attachment_path', { path: percorso })) as Letto;
			if (a.kind === 'image') {
				if (!this.#p.canAttach)
					return this.#avvisoAllegati(m.chat_campo_modello_non_accetta_immagini());
				this.#aggiungiImmagine({ mediaType: a.mediaType, data: a.data ?? '' });
			} else if (a.kind === 'pdf') {
				if (!this.#p.canAttachPdf)
					return this.#avvisoAllegati(m.chat_campo_modello_non_accetta_pdf());
				this.#aggiungiDocumento({
					kind: 'pdf',
					name: a.name,
					mediaType: a.mediaType,
					size: a.size,
					data: a.data ?? ''
				});
			} else {
				this.#aggiungiDocumento({
					kind: 'text',
					name: a.name,
					mediaType: a.mediaType,
					size: a.size,
					text: a.text ?? ''
				});
			}
		} catch (e) {
			// il lato Rust dice il motivo vero (non si trova, troppo grande, tipo non supportato…): lo si mostra
			this.#avvisoAllegati(m.chat_campo_allegare_fallito({ motivo: String(e) }));
		}
	}
	// In Tauri il rilascio DOM non scatta: il livello nativo dà i percorsi veri.
	async #armaTrascina(): Promise<void> {
		try {
			const { getCurrentWebview } = await import('@tauri-apps/api/webview');
			this.#togliTrascina = await getCurrentWebview().onDragDropEvent(async (e) => {
				const p = e.payload;
				if (p.type === 'enter' || p.type === 'over') this.sopra = true;
				else if (p.type === 'leave') this.sopra = false;
				else if (p.type === 'drop') {
					this.sopra = false;
					for (const percorso of p.paths) await this.#allegaDaPercorso(percorso);
				}
			});
		} catch {
			/* niente trascinamento nativo */
		}
	}
	// Nel browser (e nelle prove) il trascinamento è quello del DOM.
	entra = (e: DragEvent): void => {
		if (inTauri() || !e.dataTransfer?.types.includes('Files')) return;
		e.preventDefault();
		this.#trascinati++;
		this.sopra = true;
	};
	esce = (): void => {
		if (inTauri()) return;
		if (--this.#trascinati <= 0) this.sopra = false;
	};
	lascia = async (e: DragEvent): Promise<void> => {
		if (inTauri() || !e.dataTransfer?.files.length) return;
		e.preventDefault();
		this.#trascinati = 0;
		this.sopra = false;
		for (const f of Array.from(e.dataTransfer.files)) await this.aggiungiFile(f);
	};

	// ---------- La dettatura (voice-spec §6) ----------
	#avvisoVoce(msg: string): void {
		this.statoVoce = msg;
		clearTimeout(this.#timerVoce);
		if (msg) this.#timerVoce = setTimeout(() => (this.statoVoce = ''), 8000);
	}
	async #armaSilenzio(): Promise<void> {
		if (!inTauri()) return;
		const { listen } = await import('@tauri-apps/api/event');
		this.#togliSilenzio = await listen('dictation-silence', () => {
			if (this.dettando) void this.#fineDettatura(true);
		});
	}
	#disarmaSilenzio(): void {
		this.#togliSilenzio?.();
		this.#togliSilenzio = undefined;
	}
	async #fineDettatura(auto: boolean): Promise<void> {
		if (!this.dettando || !this.modelloDettatura) return;
		this.dettando = false;
		this.#disarmaSilenzio();
		this.trascrivo = true;
		this.#avvisoVoce(m.chat_campo_trascrivo());
		try {
			const testo = (await stopDictation(this.modelloDettatura)).trim();
			const comando = testo ? parseVoiceCommand(testo) : null;
			if (comando === 'send') {
				this.#avvisoVoce(m.chat_campo_comando_invio());
				this.invia(true);
				if (auto || preferences.readAloud) void speak(pickConfirmPhrase());
			} else if (comando === 'discard') {
				this.#avvisoVoce(m.chat_campo_annullato());
			} else if (comando === 'clear') {
				this.valore = '';
				this.#avvisoVoce(m.chat_campo_messaggio_svuotato());
			} else if (testo) {
				this.valore = this.valore ? `${this.valore} ${testo}` : testo;
				if (auto) {
					this.#avvisoVoce(m.chat_campo_invio());
					this.invia(true);
					void speak(pickConfirmPhrase());
				} else this.#avvisoVoce(m.chat_campo_testo_inserito());
			} else this.#avvisoVoce(m.chat_campo_non_ho_sentito());
		} catch (e) {
			this.#avvisoVoce(
				m.chat_campo_trascrizione_fallita({ motivo: e instanceof Error ? e.message : String(e) })
			);
		} finally {
			this.trascrivo = false;
			if (!auto) this.#agganci.fuoco?.();
		}
	}
	/** Il microfono: comincia a dettare, o finisce e trascrive. */
	dettatura = async (): Promise<void> => {
		if (this.trascrivo) return;
		if (!this.modelloDettatura) {
			this.modelloDettatura = await dictationModelReady();
			if (!this.modelloDettatura) {
				this.#avvisoVoce(m.chat_campo_scarica_la_voce());
				return;
			}
		}
		if (!this.dettando) {
			const conversazione = preferences.dictationMode === 'conversation';
			try {
				if (conversazione) await this.#armaSilenzio();
				await startDictation(conversazione);
				this.dettando = true;
				this.#avvisoVoce(
					conversazione ? m.chat_campo_ti_ascolto_conversazione() : m.chat_campo_ti_ascolto()
				);
			} catch (e) {
				this.#disarmaSilenzio();
				this.#avvisoVoce(
					m.chat_campo_microfono_non_disponibile({
						motivo: e instanceof Error ? e.message : String(e)
					})
				);
			}
			return;
		}
		await this.#fineDettatura(preferences.dictationMode === 'conversation');
	};

	// ---------- Invio ----------
	invia = (dettato = false): void => {
		const testo = this.valore.trim();
		// mentre l'AI lavora si scrive e si manda lo stesso (#396): il messaggio aspetta o entra nel lavoro, secondo la CLI (`Turno.invia`)
		if ((!testo && this.immagini.length === 0 && this.documenti.length === 0) || this.#p.attesa)
			return;
		this.#p.onInvia(testo, this.immagini.slice(), this.documenti.slice(), { dettato });
		this.valore = '';
		this.immagini = [];
		this.documenti = [];
		// ciò che il campo diceva (la voce da scaricare, un allegato rifiutato) valeva prima di mandare: se ne va con lei
		// (fedeltà del passo 2, m6: la frase restava in vista per otto secondi anche dopo un invio)
		if (!dettato) {
			clearTimeout(this.#timerVoce);
			this.statoVoce = '';
		}
		clearTimeout(this.#timerAllegati);
		this.statoAllegati = '';
		this.avvisoRitorno = '';
	};
	/** La persona ha scritto qualcosa: ciò che il campo diceva sul ritorno dei messaggi in attesa ha fatto il suo (#396). */
	togliAvvisoRitorno = (): void => {
		this.avvisoRitorno = '';
	};
}
