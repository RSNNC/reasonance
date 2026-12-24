import { Campo } from '../../src/lib/chat/campo.svelte';

/** Il campo vero (`Campo`), montato come lo monta la conversazione: i suoi effetti prendono la bozza condivisa e specchiano ciò che c'è nel campo (#396, prova a proprietà). */
export function montaCampo(opzioni: { valoreIniziale: string; onBozza: (testo: string) => void }) {
	let campo!: Campo;
	const ferma = $effect.root(() => {
		campo = new Campo({
			onInvia: () => {},
			valoreIniziale: opzioni.valoreIniziale,
			onBozza: opzioni.onBozza
		});
		campo.collega();
	});
	return { campo, ferma };
}
