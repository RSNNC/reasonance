#!/usr/bin/env bash
# #235 - Il pavimento della webview di Tauri, misurato a parita' di pixel.
#
# Il confronto che ci ha portato fin qui era SPORCO: Tauri (finestra grande) contro MiniBrowser
# (finestra piccola), e i buffer di compositing scalano con l'area. Qui si chiude, con una build
# diagnostica che sa forzare la dimensione della finestra e caricare una pagina vuota.
#
# Quattro numeri, tutti a 800x600, stesso motore, stessa GPU, stessa macchina:
#
#                        pagina vuota      la nostra UI
#   MiniBrowser              33 MB            236 MB      <- gia' misurati
#   Reasonance (Tauri)        ?                 ?         <- questo script
#
# Cosa impariamo:
#   - se Tauri+vuota e' ~500MB  -> il pavimento e' della WEBVIEW: la cura non tocca l'interfaccia;
#   - se Tauri+vuota e' ~50MB   -> il costo nasce dalla NOSTRA UI dentro Tauri: si bisezione il CSS;
#   - la colonna "nostra UI" meno "vuota" dice quanto pesa l'interfaccia in ciascuno dei due.
#
# Serve il binario DIAGNOSTICO (quello con REASONANCE_DIAG_*), non la 0.0.33 installata.
# Uso: bash tools/misura-pavimento.sh [percorso-del-binario-diagnostico]
set -uo pipefail

QUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$QUI/lib-misura.sh"

DIM="${DIM:-800x600}"
ATTESA="${ATTESA:-40}"
REPORT="${REPORT:-$PWD/misura-pavimento-$(date +%Y%m%d-%H%M%S).txt}"

# Il binario diagnostico ha un nome tutto suo - `reasonance-diag` - proprio per non confonderlo con la
# 0.0.33 installata: hanno la stessa versione dentro, ma NON sono lo stesso programma.
BIN="${1:-}"
if [[ -z "$BIN" ]]; then
  for c in "$QUI/../dist/reasonance-diag" "$QUI/../apps/desktop/src-tauri/target/release/reasonance"; do
    [[ -x "$c" ]] && BIN="$c" && break
  done
fi
[[ -x "${BIN:-}" ]] || { echo "non trovo il binario diagnostico (dist/reasonance-diag)."; exit 1; }

# `-a`: senza, alcuni grep (ugrep, e GNU grep in certe configurazioni) saltano i file binari e il
# controllo fallirebbe su un binario CORRETTO, dicendo all'utente che ha preso quello sbagliato.
if ! grep -qa "REASONANCE_DIAG_BLANK" "$BIN" 2>/dev/null; then
  echo "ATTENZIONE: '$BIN' non contiene le variabili di diagnosi: non e' il binario giusto."
  echo "Serve quello appena compilato (dist/reasonance-diag), NON la 0.0.33 installata."
  exit 1
fi
echo "binario diagnostico: $BIN"
echo "(la tua 0.0.33 installata non viene toccata: e' un altro file, e resta dov'e')"

CON_GPU="si"
avvisa_se_senza_gpu || CON_GPU=""

{
  echo "MISURA PAVIMENTO - #235"
  echo "data:     $(date -Iseconds)"
  echo "binario:  $BIN"
  echo "finestra: $DIM (forzata, la stessa di MiniBrowser)"
  echo "GPU:      $(lspci 2>/dev/null | grep -iE 'vga|3d' | cut -d' ' -f2- | head -1)"
  echo
  printf '%-34s %10s %10s %10s\n' "cosa" "PSS(MB)" "GTT(MB)" "vram(MB)"
  printf '%-34s %10s %10s %10s\n' "---------------------------------" "---------" "---------" "---------"
} > "$REPORT"

echo "Due avvii, a finestra $DIM. Non toccare le finestre."
echo

GTT_RIS=0
misura() {
  local etichetta="$1"
  shift
  echo "  $etichetta ..."
  env "$@" REASONANCE_DIAG_SIZE="$DIM" "$BIN" > /dev/null 2>&1 &
  local P=$!
  sleep "$ATTESA"
  GTT_RIS=0
  if ! kill -0 "$P" 2>/dev/null; then
    echo "$etichetta: l'app e' morta" >> "$REPORT"
    return
  fi
  local rss pss uss vram gtt cpu
  read -r rss pss uss vram gtt cpu < <(totale_albero "$P")
  printf '%-34s %10s %10s %10s\n' "$etichetta" "$(mb "$pss")" "$(mb "$gtt")" "$(mb "$vram")" >> "$REPORT"
  printf '    -> PSS %7s MB   GTT %8s MB\n' "$(mb "$pss")" "$(mb "$gtt")"
  kill -TERM "$P" 2>/dev/null
  wait "$P" 2>/dev/null
  sleep 8
  GTT_RIS="$gtt"
}

misura "Tauri + PAGINA VUOTA" REASONANCE_DIAG_BLANK=1
gtt_vuota="$GTT_RIS"
misura "Tauri + la nostra interfaccia"
gtt_ui="$GTT_RIS"

{
  echo
  echo "  per confronto, gia' misurati alla STESSA dimensione, stesso motore, stessa GPU:"
  echo "     MiniBrowser + pagina vuota .....  33 MB"
  echo "     MiniBrowser + la nostra UI ..... 236 MB"
  echo
  costo_ui=$(( gtt_ui - gtt_vuota ))
  echo "  pavimento della webview Tauri (pagina vuota): $(mb "$gtt_vuota") MB"
  echo "  costo della nostra interfaccia dentro Tauri:  $(mb "$costo_ui") MB"
  echo
  if [[ -z "$CON_GPU" ]]; then
    echo "  => nessun verdetto: senza GPU la memoria grafica non e misurabile, e uno zero non e una prova."
  elif (( gtt_vuota > 307200 )); then
    echo "  => E' LA WEBVIEW DI TAURI. Una pagina VUOTA costa gia' centinaia di MB: il pavimento non ha"
    echo "     niente a che fare con la nostra interfaccia, e la cura non deve toccarla."
  elif (( gtt_vuota < 102400 )); then
    echo "  => NON e' la webview: vuota costa poco. Il peso nasce dalla NOSTRA UI dentro Tauri - e va"
    echo "     capito perche' la stessa UI costi molto di piu' qui che in MiniBrowser."
  else
    echo "  => sta nel mezzo: pesano entrambi. Servono due cure."
  fi
} >> "$REPORT"

echo
echo "======================================================================"
cat "$REPORT"
echo "======================================================================"
echo
echo "report: $REPORT"
