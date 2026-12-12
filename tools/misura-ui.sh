#!/usr/bin/env bash
# #235 - Il colpevole e' la NOSTRA interfaccia, o e' come Tauri monta la webview?
#
# Sappiamo che il WebProcess di Reasonance tiene 739MB di memoria grafica a riposo, e che lo stesso
# WebKit, sulla stessa GPU, con una pagina piena di pannelli ne tiene ~100. Non e' un leak, non e' il
# vetro, e la geometria da sola non basta a spiegarlo. Restano due sospettati, e si escludono a vicenda:
#
#   A) la nostra INTERFACCIA chiede tanti strati compositi (e allora si aggiusta nel CSS/DOM);
#   B) e' la WEBVIEW di Tauri a essere configurata cosi' (e allora l'interfaccia non si tocca affatto).
#
# Il modo per saperlo senza ricompilare niente: prendere la NOSTRA interfaccia - la stessa, viva, dal
# dev server - e aprirla dentro MiniBrowser, cioe' lo stesso motore WebKit ma montato da altri. Se li'
# consuma come Reasonance, e' A. Se consuma come una pagina qualunque, e' B.
#
# Il confronto e' a parita' di tutto: stesso motore, stessa GPU, stessa finestra, stesso momento.
#
# Uso: bash tools/misura-ui.sh [url]      (default: http://localhost:1420, il dev server)
set -uo pipefail

QUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$QUI/lib-misura.sh"

URL="${1:-http://localhost:1420}"
ATTESA="${ATTESA:-35}"
REPORT="${REPORT:-$PWD/misura-ui-$(date +%Y%m%d-%H%M%S).txt}"

CON_GPU="si"
avvisa_se_senza_gpu || CON_GPU=""

BROWSER=""
for c in /usr/lib/webkit2gtk-4.1/MiniBrowser /usr/libexec/webkit2gtk-4.1/MiniBrowser \
         /usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser; do
  [[ -x "$c" ]] && BROWSER="$c" && break
done
[[ -n "$BROWSER" ]] || { echo "non trovo MiniBrowser (sta nel pacchetto webkit2gtk-4.1)."; exit 1; }

if ! curl -s -o /dev/null -m 5 "$URL"; then
  echo "Il dev server non risponde su $URL."
  echo "Chiedimi di riavviarlo (lo avvio io nel container: la rete e' condivisa, tu lo vedi su localhost)."
  exit 1
fi

{
  echo "MISURA UI - #235"
  echo "data:    $(date -Iseconds)"
  echo "motore:  $(basename "$BROWSER") ($(pacman -Q webkit2gtk-4.1 2>/dev/null || echo '?'))"
  echo "url:     $URL"
  echo
  echo "## La stessa interfaccia, fuori da Tauri. Stesso motore, stessa GPU, stessa finestra."
  echo
  printf '%-26s %10s %10s %10s\n' "cosa" "PSS(MB)" "GTT(MB)" "vram(MB)"
  printf '%-26s %10s %10s %10s\n' "-------------------------" "---------" "---------" "---------"
} > "$REPORT"

echo "Apro due finestre, una alla volta. Non toccarle."
echo

# Il risultato passa da questa variabile, NON dallo stdout: la funzione stampa anche l'avanzamento, e
# catturarne l'output significherebbe raccogliere quelle righe insieme al numero - con il conto finale
# che esplode su una stringa che non e' un numero. (Il collaudo l'ha beccato: stampava due volte la
# stessa cifra.)
GTT_RIS=0
misura_url() {
  local etichetta="$1" url="$2"
  echo "  $etichetta ..."
  "$BROWSER" "$url" > /dev/null 2>&1 &
  local B=$!
  sleep "$ATTESA"
  GTT_RIS=0
  if ! kill -0 "$B" 2>/dev/null; then
    echo "$etichetta: il browser e' morto" >> "$REPORT"
    return
  fi
  local rss pss uss vram gtt cpu
  read -r rss pss uss vram gtt cpu < <(totale_albero "$B")
  printf '%-26s %10s %10s %10s\n' "$etichetta" "$(mb "$pss")" "$(mb "$gtt")" "$(mb "$vram")" >> "$REPORT"
  printf '    -> PSS %7s MB   GTT %8s MB\n' "$(mb "$pss")" "$(mb "$gtt")"
  kill -TERM "$B" 2>/dev/null
  wait "$B" 2>/dev/null
  sleep 6
  GTT_RIS="$gtt"
}

misura_url "pagina vuota" "about:blank"
gtt_vuota="$GTT_RIS"
misura_url "la NOSTRA interfaccia" "$URL"
gtt_nostra="$GTT_RIS"

{
  echo
  costo=$(( gtt_nostra - gtt_vuota ))
  echo "  la nostra interfaccia costa: $(mb "$costo") MB di memoria grafica, fuori da Tauri"
  echo "  (dentro Tauri, la stessa interfaccia ne tiene 739)"
  echo
  if [[ -z "$CON_GPU" ]]; then
    echo "  => nessun verdetto: senza GPU la memoria grafica non e misurabile, e uno zero non e una prova."
  elif (( gtt_nostra > 512000 )); then
    echo "  => E' LA NOSTRA INTERFACCIA: se la porta con se' anche fuori da Tauri, il costo e' nel"
    echo "     CSS/DOM. Si bisezione: si spengono i pezzi uno alla volta e si guarda cosa scende."
  elif (( gtt_nostra < 204800 )); then
    echo "  => NON E' L'INTERFACCIA: la stessa UI, nello stesso motore, costa una frazione. Allora e'"
    echo "     COME TAURI MONTA LA WEBVIEW - e si aggiusta senza toccare una riga di interfaccia."
  else
    echo "  => sta nel mezzo: l'interfaccia pesa, ma non spiega tutto. Servono entrambe le cure."
  fi
} >> "$REPORT"

echo
echo "======================================================================"
cat "$REPORT"
echo "======================================================================"
echo
echo "report: $REPORT"
