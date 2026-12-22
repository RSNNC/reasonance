/**
 * I passaggi della casa col progetto (#426; percorso `percorso-v1.8.29`, `app.js`, blocco «La casa col progetto»): come la finestra
 * passa dalla casa alla casa col progetto, da questa alla casa, e da questa alla prima domanda. Nessun tempo né curva nuovi: tutto
 * viene dai token, e con meno movimento (dal sistema, dalle Impostazioni, la modalità tranquilla) restano le dissolvenze.
 *
 * Ogni passaggio fa uscire ciò che se ne va, **poi** chiama `cambia` (chi lo chiama cambia ciò che si disegna: la scena, gli
 * attributi della radice, i pezzi) e fa arrivare ciò che prende il suo posto. Mentre la scena cambia, la colonna di sinistra
 * (saluto, esempi, campo, la frase della linea) scivola dal posto di prima al nuovo invece di saltare (`scivolaDa`, giudizio #426 M1):
 * la fascia in basso è più alta accanto al risultato, e la scatola della casa si accorcia dal basso, quindi si misura il saluto, non
 * la scatola. Alla prima domanda il risultato a destra non si muove.
 */
import { stretta as formaStretta } from './radice';
import { risultatoCheArriva } from './arrivo';
import { durata, ridotto, spostamento, token } from './movimento';

const q = <T extends Element = HTMLElement>(s: string): T | null => document.querySelector<T>(s);
const qa = <T extends Element = HTMLElement>(s: string): T[] => [
	...document.querySelectorAll<T>(s)
];

/** Quanto si aspetta un'animazione oltre la sua fine prevista, se non dice di aver finito (#438). */
export const MARGINE_DEL_TETTO = 500;

/**
 * Quando un'animazione è finita (o interrotta): non resta in attesa per sempre se il pezzo sparisce. E non oltre la sua fine prevista più
 * `MARGINE_DEL_TETTO` (#438): un'animazione ferma (messa in pausa, una linea del tempo che non avanza) lasciava il passaggio aperto, e con
 * lui la scena di prima: dopo la prima domanda il risultato restava sulla casa col progetto, e «La storia» scelta dalla persona non si vedeva.
 */
const fine = (a: Animation | undefined): Promise<void> => {
	if (!a) return Promise.resolve();
	const finita = a.finished.then(() => undefined).catch(() => undefined);
	const termine = Number(a.effect?.getComputedTiming().endTime);
	if (!Number.isFinite(termine)) return finita;
	return Promise.race([
		finita,
		new Promise<void>((r) => setTimeout(r, Math.max(0, termine) + MARGINE_DEL_TETTO))
	]);
};

/**
 * Ciò che resta a sinistra quando la scena cambia, pezzo per pezzo: le parti della casa (il saluto, la frase, l'etichetta degli esempi e ognuno dei tre
 * riquadri), il campo e la frase della linea. Percorso `v1.8.31` (giudizio dell'app M1): ognuno con il suo posto, perché con gli esempi che cambiano parole
 * la lista può andare a capo altrove e cambiare altezza, e uno scostamento solo per tutti li faceva saltare.
 */
export function postiCheRestano(): Map<Element, number> {
	const posti = new Map<Element, number>();
	const casa = q('#casa-inizio');
	const pezzi: Element[] = [];
	for (const figlio of casa?.children ?? []) {
		if (figlio.matches('[data-tessera-progetto]') || (figlio as HTMLElement).offsetParent === null)
			continue;
		if (figlio.classList.contains('casa__esempi'))
			pezzi.push(
				...[figlio.querySelector('.casa__etichetta'), ...figlio.querySelectorAll('li')].filter(
					(x): x is Element => !!x
				)
			);
		else pezzi.push(figlio);
	}
	for (const el of [...pezzi, q('.conversazione__campo'), q('.linea__vuota')])
		if (el && (el as HTMLElement).offsetParent !== null)
			posti.set(el, el.getBoundingClientRect().top);
	return posti;
}

/**
 * Ogni pezzo scivola dal posto di prima al nuovo (`--t-colonne`, `--curva-entrata`), ognuno del suo scostamento; chi non si è mosso sta fermo. Con
 * meno movimento si dissolvono.
 */
export function scivolaDa(prima: Map<Element, number>): void {
	for (const [el, y] of prima) {
		if ((el as HTMLElement).offsetParent === null) continue;
		const dy = y - el.getBoundingClientRect().top;
		if (Math.abs(dy) < 0.5) continue;
		if (ridotto())
			el.animate([{ opacity: 0 }, { opacity: 1 }], {
				duration: durata('--t-medio'),
				easing: token('--curva-dissolvenza') || 'ease'
			});
		else
			el.animate([{ translate: `0 ${dy}px` }, { translate: '0 0' }], {
				duration: durata('--t-colonne'),
				easing: token('--curva-entrata') || 'ease'
			});
	}
}

/** «I tuoi progetti» e gli esempi come sono prima che la colonna cambi (la riga di un avviso che entra o esce): vedi `progettiDopo`. */
export interface ProgettiPrima {
	/** «I tuoi progetti», se si vedevano (null: la casa col progetto non li ha, o sono nascosti). */
	progetti: HTMLElement | null;
	cima: number;
	/** La finestra scorreva tutta (`data-casa-scorre`): i progetti stavano dopo il campo. */
	scorreva: boolean;
	esempi: HTMLElement[];
	cerano: boolean[];
}

export function progettiPrima(): ProgettiPrima {
	const casa = q('#casa-inizio');
	const pr = q('.casa__progetti');
	const progetti = pr && pr.getClientRects().length ? pr : null;
	const esempi = casa
		? [
				casa.querySelector<HTMLElement>('.casa__etichetta'),
				...casa.querySelectorAll<HTMLElement>('.casa__esempi li')
			].filter((x): x is HTMLElement => !!x)
		: [];
	return {
		progetti,
		cima: progetti?.getBoundingClientRect().top ?? 0,
		scorreva: document.documentElement.hasAttribute('data-casa-scorre'),
		esempi,
		cerano: esempi.map((el) => !el.hidden)
	};
}

/**
 * #441 (giudizio B1, B2; percorso `v1.8.37`, `cartella.js`: `scivolaCasa`): quando la colonna non ci sta più e la finestra comincia a scorrere
 * (`data-casa-scorre`), «I tuoi progetti» vanno sotto il campo: scivolano giù dietro il campo sfumando, e tornano allo stesso modo quando c'è di nuovo
 * posto (mai un blocco di 230 px che sparisce di colpo). Andando via sfumano subito (il primo 15%), prima che gli esempi che ora ci stanno arrivino al
 * loro posto; tornando restano invisibili finché non hanno passato il campo (per un fotogramma si leggevano sopra «Che cosa facciamo?»). Gli esempi
 * che ora ci stanno (l'etichetta, il secondo) entrano dopo che i progetti hanno lasciato il loro posto: mai sopra di loro. Con meno movimento solo
 * la dissolvenza.
 */
export function progettiDopo(prima: ProgettiPrima): void {
	const scorre = document.documentElement.hasAttribute('data-casa-scorre');
	const pr = prima.progetti;
	if (!pr || prima.scorreva === scorre || typeof pr.animate !== 'function') return;
	const colonne = durata('--t-colonne');
	prima.esempi.forEach((el, i) => {
		if (!prima.cerano[i] && !el.hidden)
			el.animate([{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], {
				duration: colonne,
				easing: token('--curva-dissolvenza') || 'ease'
			});
	});
	const va = !prima.scorreva;
	const d = prima.cima - pr.getBoundingClientRect().top;
	// partono dall'opacità che hanno adesso, non dall'opacità piena: se la casa sta ancora arrivando (la riga dell'avviso fermo c'era già all'apertura) i
	// progetti sono ancora trasparenti, e un'animazione che comincia a 1 li faceva comparire da soli per un fotogramma, prima di tutto il resto (#441, I-app1)
	const ora = parseFloat(getComputedStyle(pr).opacity);
	const da = Number.isFinite(ora) ? ora : 1;
	if (ridotto())
		pr.animate([{ opacity: va ? da : 0 }, { opacity: va ? 0 : 1 }], {
			duration: durata('--t-medio'),
			easing: token(va ? '--curva-sfuma-via' : '--curva-dissolvenza') || 'ease'
		});
	else
		pr.animate(
			va
				? [
						{ translate: `0 ${d}px`, opacity: da },
						{ opacity: 0, offset: 0.15 },
						{ translate: '0 0', opacity: 0 }
					]
				: [
						{ translate: `0 ${d}px`, opacity: 0 },
						{ opacity: 0, offset: 0.6 },
						{ translate: '0 0', opacity: 1 }
					],
			{ duration: colonne, easing: token('--curva-entrata') || 'ease' }
		);
}

/**
 * Mentre i pezzi della casa scivolano o arrivano, la colonna non mostra la sua barra di scorrimento: un pezzo spostato in giù, per un attimo, allunga ciò che
 * c'è da scorrere, e dove le barre prendono posto (Windows, Linux) la barra compariva, stringeva la colonna di un fotogramma e il testo andava a capo
 * altrove (giudizio dell'app M1: «la colonna si stringe e poi torna»). Se la colonna scorre già (800×600) non si tocca: toglierle la barra la
 * allargherebbe. Si rimette com'era dopo `ms`.
 */
export function senzaBarraPerUnPo(ms: number): void {
	const casa = q('#casa-inizio');
	if (!casa || casa.scrollHeight > casa.clientHeight + 1) return;
	casa.style.overflowY = 'hidden';
	setTimeout(() => {
		casa.style.overflowY = '';
	}, ms);
}

/** Le parole che cambiano nei passaggi: i tre esempi e, dove cambia con la cartella, la frase della linea vuota (giudizio dell'app #426, N1). */
const paroleCheCambiano = (): HTMLElement[] =>
	qa('.casa__esempi .esempio__nome, .linea__vuota-testo[data-varia]');

/**
 * Le parole di prima sfumano via (nei riquadri e nella frase della linea, che restano dove sono): chi cambia scena le fa uscire insieme a ciò che
 * esce (`durataMs`: `--t-uscita` con i progetti, `--t-breve` col risultato). Percorso `esempiVia`.
 */
export function esempiVia(durataMs: number): Animation[] {
	return paroleCheCambiano().map((n) =>
		n.animate([{ opacity: 1 }, { opacity: 0 }], {
			duration: durataMs,
			easing: token('--curva-sfuma-via') || 'ease',
			fill: 'forwards'
		})
	);
}

/**
 * Le parole nuove arrivano una dopo l'altra, gli esempi e poi la frase della linea (`--t-entrata`, `--curva-entrata`, `--spostamento-entrata`;
 * sfalsate di `--t-scatto`, la prima dopo `ritardo`). Con meno movimento solo la dissolvenza. Percorso `esempiArrivano`.
 */
export function esempiArrivano(vecchi: Animation[], ritardo: number): void {
	for (const a of vecchi) a.cancel();
	const E = durata('--t-entrata');
	const S = durata('--t-scatto');
	const su = spostamento('--spostamento-entrata');
	paroleCheCambiano().forEach((n, i) => {
		n.animate(
			ridotto()
				? [{ opacity: 0 }, { opacity: 1 }]
				: [
						{ opacity: 0, translate: `0 ${su}px` },
						{ opacity: 1, translate: '0 0' }
					],
			{
				duration: ridotto() ? durata('--t-medio') : E,
				delay: ritardo + i * S,
				easing: token('--curva-entrata') || 'ease',
				fill: 'backwards'
			}
		);
	});
}

/**
 * Dalla casa alla casa col progetto («Apri una cartella», una cartella scelta in «Dove lavoriamo», la cartella che arriva dal
 * terminale a finestra aperta): «I tuoi progetti» sfumano via (`--t-uscita`, `--curva-sfuma-via`), poi `cambia` e il risultato arriva
 * come all'apertura. Dà il tempo all'uscita; chi chiama aspetta questa promessa.
 */
export async function passaggioVersoIlProgetto(cambia: () => Promise<void>): Promise<void> {
	const progetti = q('.casa__progetti');
	const via = progetti?.animate?.([{ opacity: 1 }, { opacity: 0 }], {
		duration: durata('--t-uscita'),
		easing: token('--curva-sfuma-via') || 'ease',
		fill: 'forwards'
	});
	senzaBarraPerUnPo(durata('--t-uscita') + durata('--t-lungo') + durata('--t-entrata') * 2);
	const vecchi = esempiVia(durata('--t-uscita')); // gli esempi di sempre sfumano via coi progetti
	// si aspetta che TUTTO ciò che esce sia sparito: a macchina carica le animazioni create insieme partono a fotogrammi diversi, e le parole
	// cambiavano ancora a vista (la frase della linea al 33-38%, giornata tipo dal menu nel giro intero)
	await Promise.all([via, ...vecchi].map(fine));
	const prima = postiCheRestano();
	await cambia();
	via?.cancel();
	scivolaDa(prima);
	esempiArrivano(vecchi, durata('--t-scatto')); // e le parole nuove arrivano nei riquadri, uno dopo l'altro
	risultatoCheArriva(document, { telefono: formaStretta() });
}

/**
 * Dalla casa col progetto alla casa («I tuoi progetti» del menu, «Una cartella nuova» in «Dove lavoriamo»): il risultato si fa da parte
 * come quando si nasconde (`--t-breve`, `--spostamento-ritorno`), poi `cambia` e i progetti entrano (`--t-entrata`, `--spostamento-entrata`).
 */
export async function passaggioVersoLaCasa(cambia: () => Promise<void>): Promise<void> {
	const telefono = formaStretta();
	const escono = (
		telefono
			? [q('.conversazione__testa [data-apri-anteprima]'), q('[data-tessera-progetto]')]
			: [q('#palco'), q('.confine-comando')]
	).filter((x): x is HTMLElement => !!x);
	const t1 = {
		duration: durata('--t-breve'),
		easing: token('--curva-sfuma-via') || 'ease',
		fill: 'forwards' as const
	};
	const vie = escono.map((el) =>
		el.id === 'palco' && !ridotto()
			? el.animate(
					[
						{ opacity: 1, translate: '0 0' },
						{ opacity: 0, translate: `${spostamento('--spostamento-ritorno')}px 0` }
					],
					t1
				)
			: el.animate([{ opacity: 1 }, { opacity: 0 }], t1)
	);
	senzaBarraPerUnPo(durata('--t-breve') + durata('--t-entrata') * 3);
	const vecchi = esempiVia(durata('--t-breve')); // gli esempi sul progetto sfumano via col risultato
	await Promise.all([...vie, ...vecchi].map(fine)); // tutto ciò che esce, non il primo (vedi sopra)
	const prima = postiCheRestano();
	await cambia();
	for (const v of vie) v.cancel();
	scivolaDa(prima);
	esempiArrivano(vecchi, durata('--t-scatto'));
	const progetti = q('.casa__progetti');
	if (ridotto())
		progetti?.animate([{ opacity: 0 }, { opacity: 1 }], {
			duration: durata('--t-medio'),
			easing: token('--curva-dissolvenza') || 'ease',
			fill: 'backwards'
		});
	else
		progetti?.animate(
			[
				{ opacity: 0, transform: `translateY(${spostamento('--spostamento-entrata')}px)` },
				{ opacity: 1, transform: 'none' }
			],
			{
				duration: durata('--t-entrata'),
				easing: token('--curva-entrata') || 'ease',
				fill: 'backwards'
			}
		);
}

/**
 * La casa e la frase della linea restano dove sono (`posti`: dove stavano prima dell'invio) finché non si smette: il campo che si svuota e la
 * fascia in basso che cambia altezza spostano la colonna a un istante che non è quello in cui parte il passaggio, e uno scostamento misurato
 * una volta sola lasciava la casa salire di 19 px per un paio di fotogrammi. Si comincia nel momento dell'invio e si tiene fotogramma per
 * fotogramma: la richiesta di un fotogramma parte prima del disegno, quindi il pezzo non si vede mai fuori posto. Si ferma da sola dopo un po',
 * se l'invio non porta a nessun passaggio.
 */
export function tieniFermaLaCasa(posti: Map<Element, number>): { smetti: () => void } {
	const pezzi = [q('#casa-inizio'), q('.linea__vuota')];
	const fermi = pezzi.map((el, i) => {
		const riferimento = i === 0 ? q('#casa-saluto') : el;
		const partenza = riferimento ? posti.get(riferimento) : undefined;
		if (!el || !riferimento || partenza === undefined) return () => {};
		let dato = 0;
		return () => {
			const naturale = riferimento.getBoundingClientRect().top - dato;
			dato = partenza - naturale;
			el.style.translate = dato ? `0 ${dato}px` : '';
		};
	});
	let finito = false;
	const tieni = () => {
		if (finito) return;
		for (const f of fermi) f();
		requestAnimationFrame(tieni);
	};
	tieni();
	const smetti = () => {
		if (finito) return;
		finito = true;
		for (const el of pezzi) if (el) el.style.translate = '';
	};
	setTimeout(smetti, durata('--t-uscita') * 3 + 500);
	return { smetti };
}

/**
 * La prima domanda: la casa e la frase della linea escono da ferme (`--t-uscita`; `tenuta` le tiene dove stavano all'invio), poi `cambia`, il
 * turno sale (lo fa il turno, con `dopo: 'uscita'`) e la linea si disegna come all'arrivo. A destra niente si muove.
 */
export async function passaggioPrimaDomanda(
	cambia: () => Promise<void>,
	tenuta: { smetti: () => void } | null
): Promise<void> {
	const escono = [q('#casa-inizio'), q('.linea__vuota')];
	const vie = escono.map((el) =>
		el?.animate([{ opacity: 1 }, { opacity: 0 }], {
			duration: durata('--t-uscita'),
			easing: token('--curva-sfuma-via') || 'ease',
			fill: 'forwards'
		})
	);
	await Promise.all(vie.map(fine)); // la casa e la frase della linea: tutte e due sparite (vedi `passaggioVersoIlProgetto`)
	await cambia();
	for (const v of vie) v?.cancel();
	tenuta?.smetti();
	lineaCheSiDisegna();
}

/** La linea si disegna alla prima richiesta (percorso `primaDomanda`): la testa appare, l'asse si disegna, il punto sale. */
function lineaCheSiDisegna(): void {
	const S = durata('--t-scatto');
	const E = durata('--t-entrata');
	const L = durata('--t-lungo');
	const M = durata('--t-medio');
	const D = durata('--t-dissolvenza');
	const cd = token('--curva-dissolvenza') || 'ease';
	const ce = token('--curva-entrata') || 'ease';
	const appare = (el: Element | null | undefined, durataMs: number, delay: number) =>
		el?.animate?.([{ opacity: 0 }, { opacity: 1 }], {
			fill: 'backwards',
			easing: cd,
			duration: Math.max(durataMs, D),
			delay
		});
	appare(q('.linea__testa'), M, S);
	if (ridotto()) {
		appare(q('.linea__pista'), M, 0);
		return;
	}
	q('.linea__asse')?.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], {
		duration: L,
		delay: S * 2,
		easing: token('--curva-arrivo') || 'ease',
		fill: 'backwards'
	});
	const su = spostamento('--spostamento-ritorno');
	for (const segno of qa('.linea .segno')) {
		segno.animate?.(
			[
				{ opacity: 0, transform: `translateY(${su}px)` },
				{ opacity: 1, transform: 'none' }
			],
			{ duration: E, delay: S * 2 + L * 0.55, easing: ce, fill: 'backwards' }
		);
	}
	for (const tratto of qa('.linea .tratto'))
		tratto.animate?.([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], {
			duration: E,
			delay: S * 3 + L * 0.55,
			easing: ce,
			fill: 'backwards'
		});
	appare(q('.linea .segno__etichetta'), E, S * 4 + L * 0.55);
	appare(q('.linea .testina'), M, S * 2 + L * 0.6);
}
