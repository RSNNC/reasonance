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

/** Quando un'animazione è finita (o interrotta): non resta in attesa per sempre se il pezzo sparisce. */
const fine = (a: Animation | undefined): Promise<void> =>
	a ? a.finished.then(() => undefined).catch(() => undefined) : Promise.resolve();

/** Dove stanno il saluto, il campo e la frase della linea: ciò che resta a sinistra quando la scena cambia. */
export function postiCheRestano(): (number | null)[] {
	return ['#casa-saluto', '.conversazione__campo', '.linea__vuota'].map((s) => {
		const el = q(s);
		return el && el.offsetParent !== null ? el.getBoundingClientRect().top : null;
	});
}

/**
 * La colonna che resta scivola dal posto di prima al nuovo, tutta insieme (`--t-colonne`, `--curva-entrata`): il contenuto della casa
 * (il saluto, la frase, gli esempi) si muove con lo stesso scostamento del saluto, e il campo e la frase della linea con il loro.
 * Con meno movimento si dissolvono.
 */
export function scivolaDa(prima: (number | null)[]): void {
	const saluto = q('#casa-saluto');
	const gruppi: [Element[], number | null][] = [
		[
			[...(q('#casa-inizio')?.children ?? [])].filter(
				(x) => (x as HTMLElement).offsetParent !== null && !x.matches('[data-tessera-progetto]')
			),
			prima[0] ?? null
		],
		[[q('.conversazione__campo')].filter((x): x is HTMLElement => !!x), prima[1] ?? null],
		[[q('.linea__vuota')].filter((x): x is HTMLElement => !!x), prima[2] ?? null]
	];
	const riferimenti = [saluto, q('.conversazione__campo'), q('.linea__vuota')];
	gruppi.forEach(([figli, partenza], i) => {
		const riferimento = riferimenti[i];
		if (partenza === null || !riferimento || riferimento.offsetParent === null) return;
		const dy = partenza - riferimento.getBoundingClientRect().top;
		if (!dy) return;
		for (const el of figli) {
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
	await fine(via);
	const prima = postiCheRestano();
	await cambia();
	via?.cancel();
	scivolaDa(prima);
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
	await fine(vie[0]);
	const prima = postiCheRestano();
	await cambia();
	for (const v of vie) v.cancel();
	scivolaDa(prima);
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
export function tieniFermaLaCasa(posti: (number | null)[]): { smetti: () => void } {
	const pezzi = [q('#casa-inizio'), q('.linea__vuota')];
	const fermi = pezzi.map((el, i) => {
		const riferimento = i === 0 ? q('#casa-saluto') : el;
		const partenza = posti[i === 0 ? 0 : 2];
		if (!el || !riferimento || partenza === null || partenza === undefined) return () => {};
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
	await fine(vie[0]);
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
