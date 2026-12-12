#!/usr/bin/env bash
# #235 - La memoria grafica segue l'area della finestra? Guardiamola cambiare dal vivo.
#
# Dove siamo, misurato sull'hardware vero (Radeon 680M; e' una APU, quindi la GTT e' RAM di sistema):
#   - il WebProcess tiene 739MB di GTT a riposo, IMMOBILI per minuti: non e' un leak;
#   - il vetro (13 backdrop-filter) costa 27MB: innocente, la teoria era sbagliata;
#   - MiniBrowser, stesso motore e stessa GPU, con una pagina piena di pannelli: ~100MB.
#
# Restava la spiegazione comoda - "la nostra finestra e' piu' grande" - ma non regge da sola: la
# nostra e' 1280x800 (fissata in tauri.conf.json; il plugin window-state NON e' attivo, quel file e'
# un residuo) contro gli 800x600 di MiniBrowser. Due volte l'area, non sette.
#
# Quindi la domanda va posta al motore mentre lavora: se la GTT segue l'area, deve CAMBIARE quando si
# ridimensiona la finestra. Qui la stampiamo ogni pochi secondi, e la finestra la muovi tu.
#
# Uso:  bash tools/misura-live.sh            avvia l'app e la segue
#       bash tools/misura-live.sh --attach   segue l'app gia' aperta
# Ctrl-C per chiudere e vedere il riepilogo.
set -uo pipefail

QUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$QUI/lib-misura.sh"

PASSO="${PASSO:-3}"
REPORT="${REPORT:-$PWD/misura-live-$(date +%Y%m%d-%H%M%S).txt}"

CON_GPU="si"
avvisa_se_senza_gpu || CON_GPU=""

MIO=""
if [[ "${1:-}" == "--attach" ]]; then
  # Segue un processo gia' aperto. Il nome si puo' passare: serve per misurare MiniBrowser con dentro
  # la NOSTRA interfaccia - il confronto che dice se il colpevole e' la UI o come Tauri monta la webview.
  NOME="${2:-reasonance}"
  APP="$(pgrep -x "$NOME" | head -1)"
  [[ -n "$APP" ]] || { echo "'$NOME' non e' in esecuzione. Aprilo, o lancia senza --attach."; exit 1; }
  echo "seguo '$NOME' (pid $APP)"
else
  BIN=""
  for c in "$HOME/.local/bin/reasonance" "/usr/local/bin/reasonance" "$(command -v reasonance 2>/dev/null)"; do
    [[ -n "$c" && -x "$c" ]] && BIN="$c" && break
  done
  [[ -x "${BIN:-}" ]] || { echo "non trovo Reasonance."; exit 1; }
  "$BIN" > /dev/null 2>&1 &
  APP=$!
  MIO="si"
  echo "app avviata (pid $APP), aspetto che si disegni..."
  sleep 12
fi

echo
echo "COSA DEVI FARE, mentre i numeri scorrono:"
echo "  1. lascia la finestra COM E per ~15 secondi (e' il valore di partenza)"
echo "  2. MASSIMIZZALA e lasciala ferma ~15 secondi"
echo "  3. rimettila piccola davvero (trascina un angolo), ~15 secondi"
echo "  4. Ctrl-C per finire"
echo
echo "Se la memoria grafica segue l'area, la vedremo salire e scendere con te."
echo "Se resta inchiodata a 739MB qualunque cosa fai, la geometria non c'entra: il colpevole e' altrove."
echo

printf '%8s  %10s  %10s  %10s\n' "tempo" "PSS(MB)" "GTT(MB)" "vram(MB)" | tee "$REPORT"

fine() {
  echo
  echo "--- riepilogo ---"
  # n conta i campioni: NON si puo' usare `max == ""` come test di "nessun dato", perche' in awk uno
  # zero e' uguale alla stringa vuota - e con la GTT a zero (nessuna GPU) direbbe "nessun campione"
  # pur avendone letti dieci, nascondendo il risultato invece di riportarlo.
  # gpu=0 -> niente verdetti: senza GPU la GTT e' zero perche' manca il driver che la alloca, non
  # perche' la memoria non ci sia. Concludere da quello zero e' l'errore che ha gia' inquinato #235.
  awk -v gpu="${CON_GPU:-}" '
       $3 ~ /^[0-9]/ { n++; g = $3 + 0; if (n == 1 || g < min) min = g; if (n == 1 || g > max) max = g }
       END {
         if (n == 0) { print "  nessun campione."; exit }
         printf "  GTT minima: %.1f MB   massima: %.1f MB   escursione: %.1f MB\n", min, max, max - min
         if (gpu == "") {
           print "  => nessun verdetto: senza GPU la memoria grafica non e misurabile, e uno zero non e una prova."
         } else if (max - min > 100) {
           print "  => la memoria SEGUE la finestra: e geometria (buffer grandi quanto lo schermo)."
         } else {
           print "  => la memoria NON segue la finestra: la geometria non c entra. E altro."
         }
       }' "$REPORT"
  echo "  report: $REPORT"
  if [[ -n "$MIO" ]]; then kill -TERM "$APP" 2>/dev/null; fi
  exit 0
}
trap fine INT TERM

t=0
while kill -0 "$APP" 2>/dev/null; do
  read -r rss pss uss vram gtt cpu < <(totale_albero "$APP")
  printf '%7ss  %10s  %10s  %10s\n' "$t" "$(mb "$pss")" "$(mb "$gtt")" "$(mb "$vram")" | tee -a "$REPORT"
  sleep "$PASSO"
  t=$(( t + PASSO ))
done
fine
