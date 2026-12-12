#!/usr/bin/env bash
# #235 - La bisezione fatta DENTRO l'app, con la finestra bloccata. E una domanda che le precede tutte.
#
# Le bisezioni in MiniBrowser erano rumorose per un motivo banale: la sua finestra si apre alla
# dimensione che vuole lui, e i buffer scalano con l'area - misuravo finestre diverse e chiamavo
# "risparmio" la differenza. Qui la finestra e' bloccata a 800x600 dal binario diagnostico, l'app e' la
# stessa, e l'UNICA variabile che cambia e' la regola CSS iniettata.
#
# ## La domanda che precede tutte
# Nel container (senza GPU) e' venuto fuori questo: nascondere l'INTERO body - zero pixel disegnati -
# non cambia la memoria di un megabyte. Se e' vero anche sulla GPU, allora quella memoria NON e' fatta
# di pixel, e tutto cio' che ho inseguito oggi (vetro, backdrop, grain, strati compositi) e' irrilevante:
# il costo starebbe in cio' che la pagina CARICA (JavaScript, moduli, risorse), non in cio' che disegna.
#
# La prima riga della tabella e' quindi il test decisivo:
#   - se `body-nascosto` fa CROLLARE la memoria grafica -> il costo e' il rendering, e le righe sotto
#     dicono quale pezzo lo causa;
#   - se NON la fa crollare -> il costo non c'entra col disegno, e la caccia si sposta sul JavaScript.
#
# Uso: bash tools/bisezione-tauri.sh
set -uo pipefail

QUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$QUI/lib-misura.sh"

DIM="${DIM:-800x600}"
ATTESA="${ATTESA:-40}" # generoso: il CSS viene iniettato dopo 5s, e WebKit deve ricomporre
REPORT="${REPORT:-$PWD/bisezione-tauri-$(date +%Y%m%d-%H%M%S).txt}"

BIN="${1:-}"
if [[ -z "$BIN" ]]; then
  for c in "$QUI/../dist/reasonance-diag" "$QUI/../apps/desktop/src-tauri/target/release/reasonance"; do
    [[ -x "$c" ]] && BIN="$c" && break
  done
fi
[[ -x "${BIN:-}" ]] || { echo "non trovo il binario diagnostico (dist/reasonance-diag)."; exit 1; }
grep -qa "REASONANCE_DIAG_CSS" "$BIN" || {
  echo "'$BIN' non e' il binario diagnostico aggiornato (manca REASONANCE_DIAG_CSS)."
  exit 1
}

CON_GPU="si"
avvisa_se_senza_gpu || CON_GPU=""

varianti=(
  "intatta|"
  "body-nascosto|body{display:none!important}"
  "senza-backdrop|.backdrop{display:none!important}"
  "senza-grain|.grain{display:none!important}"
  "grain-senza-blend|.grain{mix-blend-mode:normal!important}"
  "senza-blob|.blob{display:none!important}"
  "senza-vetro|*{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}"
  "senza-ombre|*{box-shadow:none!important}"
  "niente-animazioni|*,*::before,*::after{animation:none!important;transition:none!important}"
)

{
  echo "BISEZIONE DENTRO TAURI - #235"
  echo "data:     $(date -Iseconds)"
  echo "binario:  $BIN"
  echo "finestra: $DIM (bloccata: e' l'unico modo di confrontare mele con mele)"
  echo "GPU:      $(lspci 2>/dev/null | grep -iE 'vga|3d' | cut -d' ' -f2- | head -1 || echo 'nessuna')"
  echo
  printf '%-20s %10s %10s %12s\n' "variante" "PSS(MB)" "GTT(MB)" "risparmio"
  printf '%-20s %10s %10s %12s\n' "-------------------" "---------" "---------" "-----------"
} > "$REPORT"

echo "Nove avvii dell'app a finestra $DIM. Non toccare le finestre. (~8 minuti)"
echo

base_gtt=-1 base_pss=0
for v in "${varianti[@]}"; do
  nome="${v%%|*}"
  regola="${v#*|}"

  if [[ -n "$regola" ]]; then
    env REASONANCE_DIAG_SIZE="$DIM" REASONANCE_DIAG_CSS="$regola" "$BIN" >/dev/null 2>&1 &
  else
    env REASONANCE_DIAG_SIZE="$DIM" "$BIN" >/dev/null 2>&1 &
  fi
  P=$!
  sleep "$ATTESA"

  if ! kill -0 "$P" 2>/dev/null; then
    printf '%-20s %10s %10s %12s\n' "$nome" "-" "-" "MORTA" >> "$REPORT"
    echo "  ✗ $nome: l'app e' morta"
    continue
  fi

  read -r rss pss uss vram gtt cpu < <(totale_albero "$P")

  # La misura di riferimento NON puo' fallire in silenzio: se salta lei, ogni "risparmio" calcolato
  # dopo sarebbe rispetto a zero - cioe' numeri inventati. (E' successo davvero, e me ne sono accorto
  # solo perche' uscivano tutti negativi.) Qui, se salta la baseline, ci si ferma.
  if [[ "$nome" == "intatta" ]]; then
    if (( pss < 51200 )); then
      echo "  ✗ la misura di RIFERIMENTO non e' valida (PSS $(mb "$pss") MB: l'app non ha caricato)."
      echo "    Senza riferimento ogni risparmio sarebbe inventato. Mi fermo."
      echo "RIFERIMENTO NON VALIDO - misura interrotta" >> "$REPORT"
      kill -TERM "$P" 2>/dev/null
      exit 1
    fi
    base_gtt=$gtt; base_pss=$pss
    printf '%-20s %10s %10s %12s\n' "$nome" "$(mb "$pss")" "$(mb "$gtt")" "(riferimento)" >> "$REPORT"
    printf '  %-20s PSS %8s MB   GTT %8s MB\n' "$nome" "$(mb "$pss")" "$(mb "$gtt")"
  else
    if [[ -n "$CON_GPU" ]]; then risp=$(( base_gtt - gtt )); else risp=$(( base_pss - pss )); fi
    printf '%-20s %10s %10s %12s\n' "$nome" "$(mb "$pss")" "$(mb "$gtt")" "$(mb "$risp") MB" >> "$REPORT"
    printf '  %-20s PSS %8s MB   GTT %8s MB   (risparmio %s MB)\n' "$nome" "$(mb "$pss")" "$(mb "$gtt")" "$(mb "$risp")"
  fi

  kill -TERM "$P" 2>/dev/null
  wait "$P" 2>/dev/null
  sleep 6
done

{
  echo
  echo "  COME SI LEGGE - la riga che conta e la prima: body-nascosto"
  echo "   . se li' la memoria grafica CROLLA -> il costo e' cio' che disegniamo, e le righe sotto"
  echo "     dicono quale pezzo lo causa;"
  echo "   . se li' NON crolla -> il costo NON e' fatto di pixel. Nessun taglio all'estetica servirebbe"
  echo "     a niente, e la caccia si sposta su cio' che la pagina CARICA (JavaScript, moduli, risorse)."
} >> "$REPORT"

echo
echo "======================================================================"
cat "$REPORT"
echo "======================================================================"
echo
echo "report: $REPORT"
