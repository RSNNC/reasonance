#!/usr/bin/env bash
# #235 - Quanto restituisce la «Modalita' tranquilla»? Due avvii, un numero.
#
# La modalita' esisteva gia' ma non manteneva cio' che prometteva: le ombre restavano e il vetro
# diventava blur(0px), che per il compositore e' uno strato composito lo stesso. Ora spegne davvero
# ombre, vetro, aurora, grain e movimento - preservando l'anello di contrasto degli interruttori
# (SC 1.4.11), che era un'ombra ma NON e' decorazione.
#
# Sull'hardware la colonna che conta e' GTT: e' memoria della GPU, e su una APU e' RAM di sistema.
set -uo pipefail
QUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$QUI/lib-misura.sh"

DIM="${DIM:-800x600}"
ATTESA="${ATTESA:-40}"
BIN="${1:-$QUI/../dist/reasonance-diag}"
[[ -x "$BIN" ]] || { echo "non trovo dist/reasonance-diag"; exit 1; }
grep -qa REASONANCE_DIAG_CALM "$BIN" || { echo "binario non aggiornato: manca REASONANCE_DIAG_CALM"; exit 1; }

avvisa_se_senza_gpu || true
echo "Due avvii a finestra $DIM. Non toccare le finestre."
echo

base=0
for modo in normale tranquilla; do
  if [[ $modo == tranquilla ]]; then
    env REASONANCE_DIAG_CALM=1 REASONANCE_DIAG_SIZE="$DIM" "$BIN" >/dev/null 2>&1 &
  else
    env REASONANCE_DIAG_SIZE="$DIM" "$BIN" >/dev/null 2>&1 &
  fi
  P=$!
  sleep "$ATTESA"
  if ! kill -0 "$P" 2>/dev/null; then echo "  $modo: l'app e' morta"; continue; fi
  read -r rss pss uss vram gtt cpu < <(totale_albero "$P")
  tot=$(( pss + gtt + vram ))
  printf '  %-12s  processi %7s MB   grafica %8s MB   TOTALE %8s MB\n' \
    "$modo" "$(mb "$pss")" "$(mb $((gtt + vram)))" "$(mb "$tot")"
  if [[ $modo == normale ]]; then base=$tot; else
    echo
    printf '  ==> la modalita tranquilla restituisce %s MB\n' "$(mb $(( base - tot )))"
  fi
  kill -TERM "$P" 2>/dev/null; wait "$P" 2>/dev/null; sleep 6
done

echo
echo "  NOTA: la preferenza resta scritta (come se avessi acceso l'interruttore)."
echo "  Per rimetterla: Impostazioni > Accessibilita' > Modalita' tranquilla."
