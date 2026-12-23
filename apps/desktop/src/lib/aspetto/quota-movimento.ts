/**
 * Il movimento di «quanto resta» (#354, `percorso-v1.8.39`, `aggiorna` di `quota.js`): una misura nuova mentre il menu o le
 * Impostazioni sono aperti. Le parole che cambiano sfumano (escono in `--t-breve`, il testo nuovo entra in `--t-breve`), il resto
 * della riga sta fermo; il filo si allunga o si accorcia piano, col tempo e la curva del volo della pagina nella linea
 * (`--t-lungo`, `--curva-standard`: con la curva d'entrata il filo che torna pieno faceva il 70% della strada in 150 ms e si
 * vedeva come un salto). Con meno movimento le parole sfumano dentro `--t-medio` e il filo va al posto nuovo di colpo.
 * Tempi e curve si leggono dai token al momento in cui servono (`movimento.ts`).
 */
import { durata, ridotto, token } from './movimento';

/**
 * Cambia ciò che dicono gli elementi sfumando soltanto loro: `cambia()` mette il testo nuovo (e lo stato che lo accompagna) nel
 * momento in cui sono scomparsi. Senza elementi da far sfumare, `cambia()` subito.
 */
export function sfumaIlCambio(
	elementi: readonly (HTMLElement | null | undefined)[],
	cambia: () => void
): void {
	const dentro = elementi.filter((e): e is HTMLElement => !!e && e.isConnected);
	if (!dentro.length || typeof dentro[0]!.animate !== 'function') {
		cambia();
		return;
	}
	const dissolvenza = token('--curva-dissolvenza') || 'ease';
	if (ridotto()) {
		const t = durata('--t-medio', dentro[0]);
		for (const e of dentro)
			e.animate([{ opacity: 1 }, { opacity: 0 }, { opacity: 1 }], {
				duration: t * 2,
				easing: dissolvenza
			});
		setTimeout(cambia, t);
		return;
	}
	const t = durata('--t-breve', dentro[0]);
	const via = token('--curva-sfuma-via') || 'linear';
	dentro.forEach((e, i) => {
		const esce = e.animate([{ opacity: 1 }, { opacity: 0 }], {
			duration: t,
			easing: via,
			fill: 'forwards'
		});
		esce.onfinish = () => {
			if (i === 0) cambia();
			e.animate([{ opacity: 0 }, { opacity: 1 }], { duration: t, easing: dissolvenza });
			esce.cancel();
		};
	});
}

/** Il filo che scorre dalla lunghezza di prima a quella nuova (percento): con meno movimento non scorre, salta. */
export function scorriIlFilo(filo: HTMLElement | null | undefined, da: number, a: number): void {
	if (!filo || da === a || ridotto() || typeof filo.animate !== 'function') return;
	filo.animate([{ width: `${da}%` }, { width: `${a}%` }], {
		duration: durata('--t-lungo', filo),
		easing: token('--curva-standard', filo) || 'ease'
	});
}
