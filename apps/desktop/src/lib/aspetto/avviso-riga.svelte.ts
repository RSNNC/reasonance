/**
 * La riga della casa (#436, punto 3): nella forma stretta (il telefono, la finestra stretta), con la casa in vista, un avviso fermo non copre la
 * casa: è una riga in cima alla colonna, prima della tessera del progetto (`casa/Casa.svelte`). Chi la disegna dice qui che c'è; chi disegna la
 * pila (`avvisi/Avvisi.svelte`) lascia a lei gli avvisi fermi. Fuori dalla casa, o tornando alla forma larga, l'avviso torna con gli altri.
 */
export const rigaDellaCasa = $state({ attiva: false });
