#!/usr/bin/env bash
# #235 — La memoria grafica scala con l'area della finestra?
#
# Cosa sappiamo finora, misurato sull'hardware vero (Radeon 680M, APU ⇒ la GTT è RAM di sistema):
#   - il WebProcess tiene 739MB di GTT a riposo, IMMOBILI per minuti: non è un leak, è chiesta e tenuta;
#   - il vetro (13 backdrop-filter) costa 27MB: innocente, la mia teoria era sbagliata;
#   - MiniBrowser con una pagina simile sta a ~100MB… ma in una finestra di 800x600, mentre la nostra
#     è 2560x1600. Le aree stanno 8.5:1, la memoria 7.4:1. Il «7x» è quasi tutto qui.
#
# Quindi la domanda vera è: **quanti buffer grandi quanto la finestra stiamo tenendo, e perché?**
# Se la GTT scala con l'area, il conto si chiude: GTT / (larghezza × altezza × 4 byte) = quante
# schermate di buffer WebKit si tiene da parte. Quel numero è il bersaglio.
#
# La dimensione della finestra si imposta SENZA ricompilare: Tauri la salva in .window-state.json.
#
# Uso: bash tools/misura-geometria.sh [percorso-del-binario]
set -uo pipefail

QUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$QUI/lib-misura.sh"

ATTESA="${ATTESA:-30}"
REPORT="${REPORT:-$PWD/misura-geometria-$(date +%Y%m%d-%H%M%S).txt}"

BIN="${1:-}"
if [[ -z "$BIN" ]]; then
  for c in "$HOME/.local/bin/reasonance" "/usr/local/bin/reasonance" "$(command -v reasonance 2>/dev/null)"; do
    [[ -n "$c" && -x "$c" ]] && BIN="$c" && break
  done
fi
[[ -x "${BIN:-}" ]] || { echo "✗ non trovo Reasonance. Passamelo come argomento."; exit 1; }

CON_GPU="sì"
avvisa_se_senza_gpu || CON_GPU=""

# La finestra dell'utente non si tocca: salvo lo stato e lo rimetto, anche se muoio a metà.
STATO="${XDG_CONFIG_HOME:-$HOME/.config}/com.reasonance.app/.window-state.json"
BACKUP="$(mktemp -u)"
[[ -f "$STATO" ]] && cp "$STATO" "$BACKUP"
ripristina() {
  if [[ -f "$BACKUP" ]]; then cp "$BACKUP" "$STATO" && rm -f "$BACKUP"; else rm -f "$STATO"; fi
}
trap 'ripristina; exit 130' INT TERM

{
  echo "MISURA GEOMETRIA — #235"
  echo "data: $(date -Iseconds)"
  echo "GPU:  $(lspci 2>/dev/null | grep -iE 'vga|3d' | cut -d' ' -f2- | head -1)"
  echo
  echo "## La memoria grafica in funzione dell'area della finestra"
  echo "   «schermate» = GTT ÷ (larghezza × altezza × 4 byte): quanti buffer grandi quanto la"
  echo "   finestra WebKit si sta tenendo. È il numero che spiega tutto, o che smentisce l'ipotesi."
  echo
  printf '%-12s %10s %10s %10s %12s %11s\n' "finestra" "Mpixel" "PSS(MB)" "GTT(MB)" "MB/Mpixel" "schermate"
  printf '%-12s %10s %10s %10s %12s %11s\n' "-----------" "---------" "---------" "---------" "-----------" "----------"
} > "$REPORT"

echo "Misuro la stessa app a tre dimensioni di finestra. Non toccare le finestre."
echo

for dim in 800x600 1280x800 2560x1600; do
  L=${dim%x*}; A=${dim#*x}

  mkdir -p "$(dirname "$STATO")"
  # Riscrivo SOLO la geometria, tenendo il resto dello stato com'era (decorazioni, visibilità…).
  if [[ -f "$BACKUP" ]] && command -v python3 >/dev/null 2>&1; then
    python3 - "$BACKUP" "$STATO" "$L" "$A" <<'PY'
import json, sys
src, dst, w, h = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
s = json.load(open(src))
m = s.setdefault("main", {})
m.update({"width": w, "height": h, "maximized": False, "fullscreen": False, "x": 0, "y": 0})
json.dump(s, open(dst, "w"))
PY
  else
    printf '{"main":{"width":%d,"height":%d,"x":0,"y":0,"maximized":false,"fullscreen":false,"visible":true,"decorated":false}}' \
      "$L" "$A" > "$STATO"
  fi

  "$BIN" > /dev/null 2>&1 &
  APP=$!
  sleep "$ATTESA"
  if ! kill -0 "$APP" 2>/dev/null; then
    echo "  ✗ $dim: l'app è morta" | tee -a "$REPORT"
    continue
  fi

  read -r rss pss uss vram gtt cpu < <(totale_albero "$APP")

  # Quanti buffer grandi quanto la finestra? (4 byte per pixel: BGRA a 8 bit per canale)
  mpixel=$(awk -v l="$L" -v a="$A" 'BEGIN {printf "%.2f", (l*a)/1000000}')
  per_mpixel=$(awk -v g="$gtt" -v l="$L" -v a="$A" 'BEGIN {m=(l*a)/1000000; printf "%.1f", (m>0)? (g/1024)/m : 0}')
  schermate=$(awk -v g="$gtt" -v l="$L" -v a="$A" 'BEGIN {b=(l*a*4)/1024; printf "%.1f", (b>0)? g/b : 0}')

  printf '%-12s %10s %10s %10s %12s %11s\n' \
    "$dim" "$mpixel" "$(mb "$pss")" "$(mb "$gtt")" "$per_mpixel" "$schermate" >> "$REPORT"
  printf '  %-10s → GTT %8s MB   = %5s schermate di buffer\n' "$dim" "$(mb "$gtt")" "$schermate"

  kill -TERM "$APP" 2>/dev/null; wait "$APP" 2>/dev/null
  sleep 6
done

{
  echo
  if [[ -z "$CON_GPU" ]]; then
    echo "  ⇒ nessun verdetto: senza GPU la memoria grafica non è misurabile, e uno zero non è una prova."
  else
    echo "  Come si legge:"
    echo "   · se «MB/Mpixel» è ~COSTANTE ⇒ la memoria scala con l'AREA: WebKit tiene un numero fisso di"
    echo "     buffer grandi quanto la finestra. Il bersaglio diventa QUANTI, e perché tanti."
    echo "   · se cresce più che linearmente ⇒ c'è dell'altro oltre la geometria."
    echo "   · «schermate» dice quante copie dello schermo ci stiamo tenendo in RAM. Una manciata è"
    echo "     fisiologica (fronte/retro/in volo, per strato). Quaranta no."
  fi
} >> "$REPORT"

ripristina
trap - INT TERM

echo
echo "══════════════════════════════════════════════════════════════════════"
cat "$REPORT"
echo "══════════════════════════════════════════════════════════════════════"
echo
echo "✓ report: $REPORT"
