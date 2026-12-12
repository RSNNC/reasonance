/**
 * Estrae le frasi COMPLETE dalla testa di `draft`, lasciando il resto incompleto. È il cuore del batching accessibile:
 * solo le frasi finalizzate finiscono nella live region (annunciate dallo screen reader), mentre il resto continua a
 * scorrere in un'area `aria-hidden`.
 *
 * Una frase finisce a `.`, `!` o `?` **seguiti da uno spazio** (anche dopo virgolette o parentesi che chiudono), o a un
 * a capo. Prima finiva a ogni punto: `Disputatio_Canina.docx`, `1.19.5`, `example.com` si spezzavano a metà e lo
 * screen reader leggeva i pezzi con i segni del codice spostati (trovato con la #376, 06/11/2026). Un punto in fondo al
 * pezzo arrivato aspetta il pezzo dopo; alla fine del turno la coda la chiude `finalize`.
 */
export function extractSentences(draft: string): { sentences: string[]; rest: string } {
	const sentences: string[] = [];
	let rest = draft;
	for (;;) {
		const m = rest.match(/^([\s\S]*?(?:[.!?]+["')\]»”’]*[ \t]+|\n+[ \t]*))([\s\S]*)$/);
		const sentence = m?.[1] ?? '';
		if (sentence.trim() === '') break;
		sentences.push(sentence);
		rest = m?.[2] ?? '';
	}
	return { sentences, rest };
}
