/**
 * Dopo «Ferma» (decisione del proprietario, 08/12/2026; giudizio b24 della revisione estetica): sotto «Fermato dopo N secondi»
 * il turno dice che cosa è rimasto dei file. Solo Reasonance lo sa dire (l'AI, fermata a metà, non può), e lo sa come lo sa la
 * linea e il ritorno: i file che gli strumenti hanno scritto, e quelli che il punto di ripristino vede cambiati (anche da un
 * comando). Solo dati: non sa come si disegna.
 */

/** Ciò che il turno ricorda del suo punto di ripristino, per quanto serve qui (`UiMessage.ripristino`). */
export interface ContoDelPunto {
	/** Quanti file ha cambiato il turno, secondo il punto. */
	cambiati: number;
	/** Il conto non è ancora fatto (o non è riuscito): `cambiati: 0` non vuol dire «nessuno». */
	senzaConto?: boolean | undefined;
}

/**
 * Quanti file sono cambiati fino al fermo, o `null` se non si sa ancora. «Nessuno» (0) si dice solo quando è sicuro: se il
 * punto sta ancora contando (o il conto è fallito) e gli strumenti non hanno scritto niente, dire «nessun file è stato
 * cambiato» sarebbe una promessa senza prova, e per un momento sarebbe falsa.
 */
export function rimastoDopoIlFermo(
	scrittiDagliStrumenti: number,
	punto: ContoDelPunto | undefined
): number | null {
	const n = Math.max(scrittiDagliStrumenti, punto?.cambiati ?? 0);
	if (n > 0) return n;
	return punto?.senzaConto ? null : 0;
}
