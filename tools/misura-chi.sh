#!/usr/bin/env bash
# #235 - CHI possiede la memoria grafica? Il WebProcess, o il processo principale?
#
# E' il dato che non ho mai guardato, e decide da che parte scavare:
#   . se i buffer sono del WebKitWebProcess -> e' WebKit che li chiede per la pagina;
#   . se sono del processo principale (reasonance/GTK) -> e' la FINESTRA, e la pagina non c'entra
#     nulla: nessuna ottimizzazione del CSS o del JavaScript ne restituirebbe un byte.
#
# Tre situazioni, tutte nella STESSA finestra (800x600), con la stessa app:
#   normale            - come la usi
#   pagina invisibile  - body nascosto dal primo disegno: nessun pixel, ma tutto caricato
#   modalita tranquilla- effetti spenti dal primo disegno
#
# La modalita' tranquilla viene SPENTA esplicitamente quando non serve: la preferenza resta scritta nel
# localStorage e una misura successiva la erediterebbe senza accorgersene (mi e' gia' successo).
set -uo pipefail
QUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$QUI/lib-misura.sh"

DIM="${DIM:-800x600}"
ATTESA="${ATTESA:-38}"
REPORT="${REPORT:-$PWD/misura-chi-$(date +%Y%m%d-%H%M%S).txt}"
BIN="${1:-$QUI/../dist/reasonance-diag}"
[[ -x "$BIN" ]] || { echo "non trovo dist/reasonance-diag"; exit 1; }

avvisa_se_senza_gpu || true

{
  echo "CHI POSSIEDE LA MEMORIA GRAFICA - #235"
  echo "data: $(date -Iseconds)"
  echo "GPU:  $(lspci 2>/dev/null | grep -iE 'vga|3d' | cut -d' ' -f2- | head -1 || echo 'nessuna')"
} > "$REPORT"

echo "Tre avvii a finestra $DIM. Non toccare le finestre."
echo

scena() {
  local titolo="$1"; shift
  env "$@" REASONANCE_DIAG_SIZE="$DIM" "$BIN" >/dev/null 2>&1 &
  local P=$!
  sleep "$ATTESA"
  {
    echo
    echo "### $titolo"
    printf '%-22s %9s %9s %9s %9s\n' "processo" "PSS(MB)" "vram(MB)" "gtt(MB)" "GRAFICA"
    printf '%-22s %9s %9s %9s %9s\n' "---------------------" "--------" "--------" "--------" "--------"
  } >> "$REPORT"
  if ! kill -0 "$P" 2>/dev/null; then echo "  $titolo: l'app e' morta" | tee -a "$REPORT"; return; fi

  local tp=0 tg=0
  for pid in $(albero "$P"); do
    [[ -r "/proc/$pid/smaps_rollup" ]] || continue
    local comm pss vram gtt cpu rss
    rss=$(kb "$pid" Rss); (( rss == 0 )) && continue
    comm=$(tr -d '\0' < "/proc/$pid/comm" 2>/dev/null)
    pss=$(kb "$pid" Pss)
    read -r vram gtt cpu < <(drm_regioni_kb "$pid")
    local graf=$(( vram + gtt + cpu ))
    tp=$((tp + pss)); tg=$((tg + graf))
    printf '%-22s %9s %9s %9s %9s\n' "${comm:0:22}" "$(mb "$pss")" "$(mb "$vram")" "$(mb "$gtt")" "$(mb "$graf")" >> "$REPORT"
  done
  printf '%-22s %9s %9s %9s %9s\n' "TOTALE" "$(mb "$tp")" "" "" "$(mb "$tg")" >> "$REPORT"
  printf '  %-24s processi %8s MB   grafica %8s MB\n' "$titolo" "$(mb "$tp")" "$(mb "$tg")"

  kill -TERM "$P" 2>/dev/null; wait "$P" 2>/dev/null; sleep 7
}

scena "normale"                REASONANCE_DIAG_CALM=0
scena "pagina INVISIBILE"      REASONANCE_DIAG_CALM=0 REASONANCE_DIAG_CSS='body{display:none!important}'
scena "modalita TRANQUILLA"    REASONANCE_DIAG_CALM=1

{
  echo
  echo "  COME SI LEGGE - guarda la colonna GRAFICA, riga per riga:"
  echo "   . se nella «pagina INVISIBILE» la grafica resta alta sul WebKitWebProcess, e' WebKit che"
  echo "     tiene i buffer anche senza disegnare: qualcosa glieli fa chiedere al caricamento."
  echo "   . se resta alta sul processo principale (reasonance), e' la FINESTRA - e nessuna"
  echo "     ottimizzazione di CSS o JavaScript ne restituira' mai un byte."
} >> "$REPORT"

echo
echo "======================================================================"
cat "$REPORT"
echo "======================================================================"
echo "report: $REPORT"
