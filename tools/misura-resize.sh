#!/usr/bin/env bash
# #237 - Il picco durante il ridimensionamento: riprodotto, misurato, e una contromisura da provare.
#
# Il picco (630MB -> 2067MB di memoria grafica, poi rientra) l'avevamo visto UNA volta, con l'utente
# che trascinava a mano. Non e' una misura, e' un aneddoto: non si puo' dire se una cura funziona
# confrontandola con un aneddoto. Qui la finestra la ridimensiona l'APP, a passi identici, e lo script
# campiona la memoria ogni 200ms. Stesso ciclo, ogni volta.
#
# COSA SAPPIAMO (dal modello di #235):
#   . la memoria grafica e' fatta di BUFFER grandi quanto la finestra, ~3 copie per strato composito;
#   . il picco e' ~3x il valore a regime -> durante il trascinamento coesistono piu' GENERAZIONI di
#     buffer: WebKit ne rialloca un set per ogni dimensione intermedia e non libera subito i vecchi.
#
# LA CONTROMISURA (`REASONANCE_DIAG_LEGGERO=1`): mentre l'utente trascina, spegnere vetro e ombre -
# meno strati, quindi ogni generazione di buffer e' piu' piccola - e riaccenderli appena molla. Costa
# un lampo di piattezza durante il drag, cioe' proprio quando nessuno guarda gli effetti.
#
# Il picco NON si riproduce senza GPU: senza DMA-BUF WebKit usa una singola immagine in memoria
# condivisa, e non c'e' nessun set di buffer da riallocare. Va lanciato sul desktop, non nel container.
#
# Uso: bash tools/misura-resize.sh [passi]     (default 30)
set -uo pipefail
QUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$QUI/lib-misura.sh"

PASSI="${1:-30}"
BIN="${BIN:-$QUI/../dist/reasonance-diag}"
REPORT="${REPORT:-$PWD/misura-resize-$(date +%Y%m%d-%H%M%S).txt}"

[[ -x "$BIN" ]] || { echo "non trovo dist/reasonance-diag"; exit 1; }
grep -qa REASONANCE_DIAG_RESIZE "$BIN" || { echo "binario non aggiornato (manca REASONANCE_DIAG_RESIZE)"; exit 1; }

CON_GPU="si"
avvisa_se_senza_gpu || CON_GPU=""

{
  echo "PICCO DURANTE IL RIDIMENSIONAMENTO - #237"
  echo "data:  $(date -Iseconds)"
  echo "passi: $PASSI (uno ogni 120ms, ciclo piccola -> grande -> piccola)"
  echo "GPU:   $(lspci 2>/dev/null | grep -iE 'vga|3d' | cut -d' ' -f2- | head -1 || echo 'nessuna')"
} > "$REPORT"

echo "L'app si ridimensiona da sola, due volte (~50s l'una). NON toccare le finestre."
echo

PICCO_RIS=0
RIPOSO_RIS=0
FINALE_RIS=0

scena() {
  local nome="$1"
  shift
  echo "  $nome ..."
  env "$@" REASONANCE_DIAG_RESIZE="$PASSI" "$BIN" >/dev/null 2>&1 &
  local app=$!

  local t=0 picco=0 riposo=0 graf=0
  local rss pss uss vram gtt cpu
  {
    echo
    echo "### $nome"
    printf '%9s  %10s  %12s\n' "tempo" "PSS(MB)" "GRAFICA(MB)"
  } >> "$REPORT"

  # Il ciclo di resize parte 20s dopo l'avvio e dura pochi secondi. Campionare per tutta la corsa
  # costava piu' del dovuto: leggere gli fdinfo di tutti i processi impiega qualche decimo di secondo,
  # piu' del passo di campionamento, e lo strumento ci metteva il triplo. Quindi: si dorme fino a
  # ridosso del ciclo, e si campiona fitto SOLO nella finestra che conta.
  sleep 18
  kill -0 "$app" 2>/dev/null || { echo "    l'app e' morta prima del ciclo"; return; }
  read -r rss pss uss vram gtt cpu < <(totale_albero "$app")
  riposo=$(( vram + gtt + cpu ))
  picco=$riposo

  # dai 18s ai 33s: dentro c'e' tutto il ciclo (parte a 20s, dura ~4s con 30 passi)
  while kill -0 "$app" 2>/dev/null && (( t < 60 )); do
    read -r rss pss uss vram gtt cpu < <(totale_albero "$app")
    graf=$(( vram + gtt + cpu ))
    printf '%7sms  %10s  %12s\n' "$((18000 + t * 250))" "$(mb "$pss")" "$(mb "$graf")" >> "$REPORT"
    (( graf > picco )) && picco=$graf
    t=$((t + 1))
  done

  read -r rss pss uss vram gtt cpu < <(totale_albero "$app")
  local finale=$(( vram + gtt + cpu ))

  kill -TERM "$app" 2>/dev/null
  wait "$app" 2>/dev/null
  sleep 6

  PICCO_RIS=$picco
  RIPOSO_RIS=$riposo
  FINALE_RIS=$finale
  printf '    a riposo %8s MB   PICCO %8s MB   dopo %8s MB\n' "$(mb "$riposo")" "$(mb "$picco")" "$(mb "$finale")"
  {
    echo
    echo "  a riposo (prima del ciclo): $(mb "$riposo") MB"
    echo "  PICCO durante il ciclo:     $(mb "$picco") MB"
    echo "  dopo il ciclo:              $(mb "$finale") MB"
  } >> "$REPORT"
}

scena "COM'E' OGGI" REASONANCE_DIAG_CALM=0
p_prima=$PICCO_RIS
r_prima=$RIPOSO_RIS

scena "con la CONTROMISURA" REASONANCE_DIAG_CALM=0 REASONANCE_DIAG_LEGGERO=1
p_dopo=$PICCO_RIS

{
  echo
  echo "## Verdetto"
  echo "  picco com'e' oggi ......... $(mb "$p_prima") MB"
  echo "  picco con la contromisura . $(mb "$p_dopo") MB"
  echo "  differenza ................ $(mb $((p_prima - p_dopo))) MB"
  echo
  if [[ -z "$CON_GPU" ]]; then
    echo "  => nessun verdetto: senza GPU il picco non esiste (WebKit usa una sola immagine in memoria"
    echo "     condivisa, non un set di buffer da riallocare). Va misurato sul desktop."
  elif (( r_prima > 0 )); then
    echo "  il picco com'e' oggi e' $(awk -v p="$p_prima" -v r="$r_prima" 'BEGIN{printf "%.1f", p/r}') volte il valore a riposo."
    if (( p_prima - p_dopo > 102400 )); then
      echo "  => LA CONTROMISURA FUNZIONA (oltre 100MB in meno). Vale la pena portarla in produzione:"
      echo "     costa un lampo di piattezza mentre si trascina, e nient'altro."
    elif (( p_dopo > p_prima )); then
      echo "  => LA CONTROMISURA PEGGIORA LE COSE. Da buttare: il listener sul resize costa piu' di"
      echo "     quanto risparmia (e' l'errore di Tauri#6754)."
    else
      echo "  => la contromisura sposta poco. Il picco NON e' fatto dei nostri strati: e' il set di"
      echo "     buffer della webview, e da qui non lo tocchiamo. Meglio saperlo e dirlo."
    fi
  fi
} >> "$REPORT"

echo
echo "======================================================================"
grep -vE "^ *[0-9]+ms" "$REPORT"
echo "======================================================================"
echo "  (il tracciato completo, campione per campione, e' nel file)"
echo "report: $REPORT"
