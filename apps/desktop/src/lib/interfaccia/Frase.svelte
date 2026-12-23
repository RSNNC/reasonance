<!--
	Una frase con dentro pezzi in evidenza o comandi (`<b>`, `<code>`, `<time>`, un pulsante): non è un componente, è il posto
	delle due funzioni che la spezzano (come `RigaAi.svelte` che tiene `ORDINE`). Il messaggio (messages/*.json) resta una
	frase sola, con i pezzi come parametri, e l'ordine delle parole lo decide chi traduce. Al posto del valore si passa il
	SEGNO, e `dividi` restituisce quello che sta prima e quello che sta dopo: `{prima}<b>{valore}</b>{dopo}`. Con più
	parametri ogni parametro ha il suo segno (`SEGNI`) e `pezzi` rende la frase come una lista, nell'ordine in cui la scrive
	la lingua: testo, o il numero del segno.
-->
<script lang="ts" module>
	export const SEGNO = '⁣';
	export const SEGNI = ['⁣', '⁤', '⁢'] as const;

	export function dividi(frase: string): [string, string] {
		const i = frase.indexOf(SEGNO);
		return i < 0 ? [frase, ''] : [frase.slice(0, i), frase.slice(i + SEGNO.length)];
	}

	/**
	 * Una frase con un tratto in evidenza fra due segni (`{evidenza}circa {importo} ${fine_evidenza}`, i segni sono il primo e il
	 * secondo di `SEGNI`): quello che sta prima, il tratto, quello che sta dopo. Le parole che stanno dentro il tratto le
	 * sceglie chi traduce, non il codice.
	 */
	export function evidenzia(frase: string): [string, string, string] {
		const [prima, resto] = dividi(frase);
		const i = resto.indexOf(SEGNI[1]);
		return i < 0
			? [prima, resto, '']
			: [prima, resto.slice(0, i), resto.slice(i + SEGNI[1].length)];
	}

	export type Pezzo = { testo: string; segno?: undefined } | { segno: number; testo?: undefined };

	export function pezzi(frase: string): Pezzo[] {
		const out: Pezzo[] = [];
		let resto = frase;
		for (;;) {
			const trovati = SEGNI.map((s, k) => ({ k, i: resto.indexOf(s) })).filter((x) => x.i >= 0);
			const primo = trovati.sort((a, b) => a.i - b.i)[0];
			if (!primo) break;
			if (primo.i > 0) out.push({ testo: resto.slice(0, primo.i) });
			out.push({ segno: primo.k });
			resto = resto.slice(primo.i + 1);
		}
		if (resto) out.push({ testo: resto });
		return out;
	}
</script>
