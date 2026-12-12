#!/usr/bin/env bash
# #235 - I 224MB della pagina INVISIBILE: e' il JavaScript o e' il CSS?
#
# Il fatto da spiegare (misurato sull'hardware, finestra bloccata a 800x600):
#   Tauri + pagina vuota .............................    6 MB di memoria grafica
#   Tauri + la nostra pagina, INVISIBILE .............  231 MB
#   Tauri + la nostra pagina, visibile ...............  374 MB
#
# Cioe' 224MB di memoria della scheda video per una pagina che non disegna un pixel. Se non c'e' nulla
# da comporre non ci sono buffer da riempire - quindi quella memoria non e' compositing: e' qualcosa che
# il solo CARICAMENTO porta con se'.
#
# Due sospettati che si escludono:
#   - il JAVASCRIPT: i moduli che eseguiamo all'avvio (SnapDOM e' importato STATICAMENTE in
#     edit-bridge.ts, quindi entra nel bundle e viene caricato anche senza aprire mai l'anteprima);
#   - il CSS: i fogli di stile, e le risorse che si tirano dietro.
#
# Si tagliano via a turno, dalla pagina GIA' COMPILATA, e si guarda quale fa crollare il numero.
# Il sorgente non si tocca: qui si misura.
#
# Uso: bash tools/bisezione-carico.sh
set -uo pipefail

QUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$QUI/lib-misura.sh"

BUILD="${BUILD:-$QUI/../apps/desktop/build}"
PORTA_BASE="${PORTA_BASE:-8810}"
ATTESA="${ATTESA:-35}"
REPORT="${REPORT:-$PWD/bisezione-carico-$(date +%Y%m%d-%H%M%S).txt}"

[[ -d "$BUILD" ]] || { echo "non trovo la UI compilata in $BUILD (lancia prima: pnpm build)"; exit 1; }

BROWSER=""
for c in /usr/lib/webkit2gtk-4.1/MiniBrowser /usr/libexec/webkit2gtk-4.1/MiniBrowser \
         /usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser; do
  [[ -x "$c" ]] && BROWSER="$c" && break
done
[[ -n "$BROWSER" ]] || { echo "non trovo MiniBrowser (pacchetto webkit2gtk-4.1)."; exit 1; }

CON_GPU="si"
avvisa_se_senza_gpu || CON_GPU=""

LAVORO="$(mktemp -d)"
SRV=""
pulisci() { [[ -n "$SRV" ]] && kill "$SRV" 2>/dev/null; rm -rf "$LAVORO"; }
trap 'pulisci; exit 130' INT TERM

{
  echo "BISEZIONE DEL CARICO - #235"
  echo "data:   $(date -Iseconds)"
  echo "GPU:    $(lspci 2>/dev/null | grep -iE 'vga|3d' | cut -d' ' -f2- | head -1 || echo 'nessuna')"
  echo
  echo "## Tutte le pagine sono INVISIBILI (body nascosto): nessuna disegna un pixel."
  echo "   Quello che resta e' il costo del solo CARICAMENTO."
  echo
  printf '%-24s %10s %10s %12s\n' "variante" "PSS(MB)" "GTT(MB)" "differenza"
  printf '%-24s %10s %10s %12s\n' "-----------------------" "---------" "---------" "-----------"
} > "$REPORT"

echo "Quattro pagine, tutte invisibili. Non toccare le finestre."
echo

# Tutte le varianti nascondono il body: cosi' NESSUNA disegna, e l'unica differenza e' cosa CARICANO.
NASCONDI='<style>body{display:none!important}</style>'

prepara() {
  local nome="$1" dir="$LAVORO/$nome"
  cp -r "$BUILD" "$dir"
  local idx="$dir/index.html"
  case "$nome" in
    intatta)
      python3 - "$idx" "$NASCONDI" <<'PY'
import sys
p, css = sys.argv[1], sys.argv[2]
s = open(p, encoding='utf-8').read().replace('</head>', css + '</head>', 1)
open(p, 'w', encoding='utf-8').write(s)
PY
      ;;
    senza-javascript)
      # via ogni <script>: l'HTML e il CSS restano, Svelte non monta, i moduli non si caricano.
      python3 - "$idx" "$NASCONDI" <<'PY'
import sys, re
p, css = sys.argv[1], sys.argv[2]
s = open(p, encoding='utf-8').read()
s = re.sub(r'<script\b.*?</script>', '', s, flags=re.S|re.I)
s = re.sub(r'<link[^>]+rel=["\']?modulepreload[^>]*>', '', s, flags=re.I)
s = s.replace('</head>', css + '</head>', 1)
open(p, 'w', encoding='utf-8').write(s)
PY
      ;;
    senza-css)
      # via ogni foglio di stile: il JavaScript gira e costruisce il DOM, ma senza stili.
      python3 - "$idx" "$NASCONDI" <<'PY'
import sys, re
p, css = sys.argv[1], sys.argv[2]
s = open(p, encoding='utf-8').read()
s = re.sub(r'<link[^>]+rel=["\']?stylesheet[^>]*>', '', s, flags=re.I)
s = re.sub(r'<style\b.*?</style>', '', s, flags=re.S|re.I)
s = s.replace('</head>', css + '</head>', 1)
open(p, 'w', encoding='utf-8').write(s)
PY
      ;;
    guscio-vuoto)
      # niente JS, niente CSS: solo lo scheletro HTML. E' il pavimento del documento.
      printf '<!doctype html><html><head><meta charset="utf-8">%s</head><body></body></html>' "$NASCONDI" > "$idx"
      ;;
  esac
  echo "$dir"
}

base=-1
porta=$PORTA_BASE
for nome in intatta senza-javascript senza-css guscio-vuoto; do
  porta=$((porta + 1))
  dir="$(prepara "$nome")"

  python3 -m http.server "$porta" --directory "$dir" >/dev/null 2>&1 &
  SRV=$!
  pronto=""
  for _ in $(seq 1 20); do
    curl -s -o /dev/null -m 2 "http://127.0.0.1:$porta/" && { pronto="si"; break; }
    sleep 0.5
  done
  [[ -n "$pronto" ]] || { echo "  $nome: SALTATA (server non pronto)" | tee -a "$REPORT"; kill "$SRV" 2>/dev/null; SRV=""; continue; }

  echo "  $nome ..."
  "$BROWSER" "http://127.0.0.1:$porta/" >/dev/null 2>&1 &
  B=$!
  sleep "$ATTESA"

  if kill -0 "$B" 2>/dev/null; then
    read -r rss pss uss vram gtt cpu < <(totale_albero "$B")
    if (( base < 0 )); then
      base=$gtt
      printf '%-24s %10s %10s %12s\n' "$nome" "$(mb "$pss")" "$(mb "$gtt")" "(riferimento)" >> "$REPORT"
    else
      printf '%-24s %10s %10s %12s\n' "$nome" "$(mb "$pss")" "$(mb "$gtt")" "$(mb $((base - gtt))) MB" >> "$REPORT"
    fi
    printf '    PSS %7s MB   GTT %8s MB\n' "$(mb "$pss")" "$(mb "$gtt")"
  else
    echo "$nome: il browser e' morto" >> "$REPORT"
  fi

  kill -TERM "$B" 2>/dev/null; wait "$B" 2>/dev/null
  kill "$SRV" 2>/dev/null; wait "$SRV" 2>/dev/null; SRV=""
  rm -rf "$dir"
  sleep 5
done

{
  echo
  echo "  COME SI LEGGE:"
  echo "   . se crolla con SENZA-JAVASCRIPT -> il costo lo porta il codice che eseguiamo all'avvio."
  echo "     (SnapDOM e' importato staticamente: entra nel bundle anche se l'anteprima non si apre mai.)"
  echo "   . se crolla con SENZA-CSS        -> il costo lo portano i fogli di stile e le loro risorse."
  echo "   . se NON crolla mai              -> il costo e' del documento in se', e nessuna delle due"
  echo "     piste regge: si riparte da capo, ma con un fatto in piu'."
  echo "   . GUSCIO-VUOTO e' il pavimento: un documento senza niente. Li' sotto non si scende."
} >> "$REPORT"

pulisci
trap - INT TERM
echo
echo "======================================================================"
cat "$REPORT"
echo "======================================================================"
echo
echo "report: $REPORT"
