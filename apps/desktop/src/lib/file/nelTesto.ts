/**
 * I file nominati dentro un testo reso (le risposte, un README nel Codice), #376. Un'azione Svelte che guarda il testo
 * mentre arriva e:
 * - trasforma in link i percorsi scritti in codice inline (`src/app.ts:42`) o nel testo (index.html), **solo se il file
 *   esiste davvero** nella cartella del progetto (lo dice `files_trova`): niente link a file inventati;
 * - mostra le immagini del progetto scritte in markdown (`![…](grafico.png)`), lette dal lato Rust; quelle da internet
 *   restano bloccate dalla CSP, apposta (un'immagine remota è un modo noto di far uscire dati).
 *
 * Il clic sui link lo gestisce `linkFuori` (`file/link.ts`): uno solo, per i link web e per i file.
 */
import { doveSiApreNelDisegno, immagine, trova, type Natura } from './apri';
import { percorsiInUnTesto, percorsoDaLink, percorsoDaTesto, type Percorso } from './percorsi';

export interface OpzioniFile {
	/** La cartella del progetto (assoluta). Senza, l'azione non fa niente. */
	base: string | undefined;
	/** La cartella del testo, relativa al progetto (il README di `docs/`): i percorsi relativi partono da lì. */
	relativoA?: string | undefined;
	/** I link raggiungibili da tastiera (dove il testo è il contenuto vero, non uno strato nascosto). */
	linkFocusable?: boolean;
}

/** Un percorso relativo al testo, portato alla cartella del progetto. */
export function dalTesto(percorso: string, relativoA: string | undefined): string {
	const assoluto = /^([A-Za-z]:)?[\\/]/.test(percorso);
	if (assoluto || !relativoA) return percorso;
	return `${relativoA.replace(/[\\/]+$/, '')}/${percorso}`;
}

/**
 * Il link a un file del progetto: `data-rel` (relativo alla cartella) e la riga; l'`href` serve solo all'aspetto. Ha
 * l'aspetto dei nomi di file della riga sotto la risposta (percorso-v1.3, `.file-nome--testo`): il nome nel carattere dei
 * file con il filetto puntinato, e dove si apre nel suggerimento.
 */
function link(
	rel: string,
	riga: number | undefined,
	focusable: boolean,
	testo: string,
	natura: Natura
): HTMLAnchorElement {
	const a = document.createElement('a');
	a.href = `#${encodeURIComponent(rel)}`;
	a.className = 'file file-nome file-nome--testo';
	a.dataset.rel = rel;
	if (riga) a.dataset.riga = String(riga);
	if (!focusable) a.tabIndex = -1;
	// nel Codice (testo e immagini) si apre «qui», dentro l'app; per il resto il suggerimento dice dove
	a.title = doveSiApreNelDisegno(natura);
	const b = document.createElement('b');
	b.textContent = testo;
	a.append(b);
	return a;
}

export function fileNelTesto(nodo: HTMLElement, opzioni: OpzioniFile | undefined) {
	let o = opzioni;
	let fotogramma = 0;
	const visti = new WeakSet<Node>();
	const immagini = new Map<string, Promise<string | null>>();

	const dentroDi = async (p: Percorso) => {
		if (!o?.base) return null;
		const t = await trova(o.base, dalTesto(p.percorso, o.relativoA));
		return t.stato === 'dentro' ? t : null;
	};

	async function codici(): Promise<void> {
		for (const c of nodo.querySelectorAll('code')) {
			if (visti.has(c) || c.closest('pre, a')) continue;
			visti.add(c);
			const p = percorsoDaTesto(c.textContent ?? '');
			if (!p) continue;
			const t = await dentroDi(p);
			if (!t || !c.isConnected || c.closest('a')) continue;
			c.replaceWith(link(t.rel, p.riga, !!o?.linkFocusable, c.textContent ?? '', t.natura));
		}
	}

	async function parole(): Promise<void> {
		const giro = document.createTreeWalker(nodo, NodeFilter.SHOW_TEXT, {
			acceptNode: (n) =>
				visti.has(n) || (n.parentElement?.closest('code, pre, a, script, style') ?? null)
					? NodeFilter.FILTER_REJECT
					: NodeFilter.FILTER_ACCEPT
		});
		const testi: Text[] = [];
		for (let n = giro.nextNode(); n; n = giro.nextNode()) testi.push(n as Text);
		for (const testo of testi) {
			visti.add(testo);
			const valore = testo.data;
			const trovati = percorsiInUnTesto(valore);
			if (!trovati.length) continue;
			const esiti = await Promise.all(trovati.map((x) => dentroDi(x.percorso)));
			if (!testo.isConnected || testo.data !== valore || !esiti.some(Boolean)) continue;
			const pezzi = document.createDocumentFragment();
			let da = 0;
			trovati.forEach((x, i) => {
				const t = esiti[i];
				if (!t) return;
				pezzi.append(valore.slice(da, x.inizio));
				pezzi.append(
					link(t.rel, x.percorso.riga, !!o?.linkFocusable, valore.slice(x.inizio, x.fine), t.natura)
				);
				da = x.fine;
			});
			pezzi.append(valore.slice(da));
			for (const n of pezzi.childNodes) if (n.nodeType === Node.TEXT_NODE) visti.add(n);
			testo.replaceWith(pezzi);
		}
	}

	async function figure(): Promise<void> {
		for (const img of nodo.querySelectorAll<HTMLImageElement>('img[data-file-src]')) {
			if (visti.has(img)) continue;
			visti.add(img);
			const p = percorsoDaLink(img.dataset.fileSrc ?? '');
			if (!p || !o?.base) continue;
			const base = o.base;
			const chiave = dalTesto(p.percorso, o.relativoA);
			let url = immagini.get(chiave);
			if (!url) {
				url = trova(base, chiave).then((t) =>
					t.stato === 'dentro' && t.natura === 'immagine'
						? immagine(base, t.rel).then(
								(i) => i.url,
								() => null
							)
						: null
				);
				immagini.set(chiave, url);
			}
			const u = await url;
			if (u && img.isConnected) img.src = u;
		}
	}

	async function sistema(): Promise<void> {
		fotogramma = 0;
		if (!o?.base) return;
		await Promise.all([codici(), parole(), figure()]);
	}
	const prossimo = () => {
		if (!fotogramma) fotogramma = requestAnimationFrame(() => void sistema());
	};
	const osserva = new MutationObserver(prossimo);
	osserva.observe(nodo, { childList: true, subtree: true, characterData: true });
	prossimo();

	return {
		update(nuove: OpzioniFile | undefined) {
			o = nuove;
			prossimo();
		},
		destroy() {
			osserva.disconnect();
			cancelAnimationFrame(fotogramma);
			for (const u of immagini.values()) void u.then((x) => x && URL.revokeObjectURL(x));
		}
	};
}
