#!/usr/bin/env bash
# #235 - Quale pezzo della NOSTRA interfaccia si mangia la memoria grafica?
#
# Sappiamo (misurato sull'hardware reale, 800x600, stesso motore, stessa GPU):
#   Tauri + pagina vuota .....   6 MB   <- la webview e' innocente
#   Tauri + la nostra UI ..... 370 MB   <- il costo e' TUTTO nostro
#
# E sappiamo che gli elementi promossi a strato composito sono appena 7, per 5 MB di superficie
# totale. Quindi non e' "un elemento gigante": e' qualcosa che fa allocare a WebKit MOLTI buffer per
# strato. I sospettati, in ordine di quanto sono costosi da comporre:
#
#   - `mix-blend-mode: overlay` sul .grain a schermo intero: obbliga il compositore a ISOLARE e a
#     tenersi copie di cio' che sta sotto, per fonderlo. (Il commento nel sorgente dice "costo GPU
#     ~zero a riposo": mai verificato.)
#   - i .blob: due gradienti radiali larghi 60vw;
#   - i 13 `backdrop-filter` del vetro (gia' misurati a parte: 27 MB);
#   - tutto il Backdrop insieme.
#
# Come funziona: si prendono copie della UI GIA' COMPILATA e si spegne un pezzo per volta appendendo
# una regola CSS. Il sorgente non si tocca - qui si misura, non si cura. Ogni variante viene aperta in
# MiniBrowser (stesso motore di Tauri) e misurata.
#
# NOTA sul metodo: senza GPU i buffer finiscono nella RAM del processo, quindi il PSS li vede lo
# stesso ed e' un buon surrogato per la bisezione (la nostra UI costa +281MB di PSS su una pagina
# vuota, contro i +203MB di GTT misurati sull'hardware vero: stesso fenomeno). CON la GPU, la colonna
# che conta e' la GTT.
set -uo pipefail

QUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$QUI/lib-misura.sh"

BUILD="${BUILD:-$QUI/../apps/desktop/build}"
PORTA="${PORTA:-8777}"
ATTESA="${ATTESA:-30}"
REPORT="${REPORT:-$PWD/bisezione-ui-$(date +%Y%m%d-%H%M%S).txt}"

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
pulisci() { rm -rf "$LAVORO"; [[ -n "${SRV:-}" ]] && kill "$SRV" 2>/dev/null; }
trap 'pulisci; exit 130' INT TERM

# Le varianti: nome -> regola CSS che spegne il pezzo. `intatta` non spegne nulla (il riferimento).
varianti=(
  "intatta|"
  "senza-grain|.grain{display:none!important}"
  "grain-senza-blend|.grain{mix-blend-mode:normal!important}"
  "senza-blob|.blob{display:none!important}"
  "senza-backdrop|.backdrop{display:none!important}"
  "senza-vetro|*{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}"
  "senza-ombre|*{box-shadow:none!important}"
  "tutto-spento|.backdrop{display:none!important}*{backdrop-filter:none!important;-webkit-backdrop-filter:none!important;box-shadow:none!important}"
)

{
  echo "BISEZIONE UI - #235"
  echo "data:   $(date -Iseconds)"
  echo "motore: MiniBrowser ($(pacman -Q webkit2gtk-4.1 2>/dev/null || echo '?'))"
  echo "GPU:    $(lspci 2>/dev/null | grep -iE 'vga|3d' | cut -d' ' -f2- | head -1 || echo 'nessuna')"
  echo
  printf '%-20s %10s %10s %12s\n' "variante" "PSS(MB)" "GTT(MB)" "risparmio"
  printf '%-20s %10s %10s %12s\n' "-------------------" "---------" "---------" "-----------"
} > "$REPORT"

# ⚠️ Una misura di un browser che NON ha caricato la pagina non e' un risparmio: e' un fallimento.
# Il primo giro riusava la stessa porta per tutte le varianti; dopo il kill la porta restava occupata,
# il server successivo non partiva, il browser apriva una pagina d'errore - e la variante risultava a
# 8MB, cioe' "595MB risparmiati". Avrei annunciato un colpevole inesistente. Quindi: una porta nuova
# ogni volta, si aspetta che il server RISPONDA, e si rifiuta qualunque misura implausibilmente bassa.
MINIMO_PLAUSIBILE=102400 # kB: sotto i 100MB di PSS, WebKit non ha caricato niente

base_pss=0 base_gtt=0
porta=$PORTA
for v in "${varianti[@]}"; do
  nome="${v%%|*}"
  regola="${v#*|}"
  porta=$((porta + 1))

  # copia della UI compilata + la regola che spegne il pezzo, appesa in coda ai CSS
  dir="$LAVORO/$nome"
  cp -r "$BUILD" "$dir"
  if [[ -n "$regola" ]]; then
    find "$dir" -name '*.css' -exec sh -c 'printf "\n%s\n" "$1" >> "$2"' _ "$regola" {} \;
  fi

  python3 -m http.server "$porta" --directory "$dir" >/dev/null 2>&1 &
  SRV=$!

  # il server risponde davvero? Senza questo si misura un browser che guarda una pagina d'errore.
  pronto=""
  for _ in $(seq 1 20); do
    if curl -s -o /dev/null -m 2 "http://127.0.0.1:$porta/"; then pronto="si"; break; fi
    sleep 0.5
  done
  if [[ -z "$pronto" ]]; then
    echo "  $nome: SALTATA (il server non risponde sulla porta $porta)" | tee -a "$REPORT"
    kill "$SRV" 2>/dev/null; wait "$SRV" 2>/dev/null; SRV=""
    rm -rf "$dir"
    continue
  fi

  echo "  $nome ..."
  "$BROWSER" "http://127.0.0.1:$porta/" > /dev/null 2>&1 &
  B=$!
  sleep "$ATTESA"

  if kill -0 "$B" 2>/dev/null; then
    read -r rss pss uss vram gtt cpu < <(totale_albero "$B")
    if (( pss < MINIMO_PLAUSIBILE )); then
      # non e' un risparmio record: e' una pagina che non si e' caricata.
      printf '%-20s %10s %10s %12s\n' "$nome" "$(mb "$pss")" "$(mb "$gtt")" "NON CARICATA" >> "$REPORT"
      printf '    ✗ %s: solo %s MB di PSS — la pagina non si e caricata, misura scartata\n' "$nome" "$(mb "$pss")"
    elif [[ "$nome" == "intatta" ]]; then
      base_pss=$pss; base_gtt=$gtt
      printf '%-20s %10s %10s %12s\n' "$nome" "$(mb "$pss")" "$(mb "$gtt")" "(riferimento)" >> "$REPORT"
      printf '    PSS %7s MB   GTT %8s MB\n' "$(mb "$pss")" "$(mb "$gtt")"
    else
      # il risparmio si legge sulla GTT se c'e' la GPU, sul PSS altrimenti (i buffer finiscono in RAM)
      if [[ -n "$CON_GPU" ]]; then risp=$(( base_gtt - gtt )); else risp=$(( base_pss - pss )); fi
      printf '%-20s %10s %10s %12s\n' "$nome" "$(mb "$pss")" "$(mb "$gtt")" "$(mb "$risp") MB" >> "$REPORT"
      printf '    PSS %7s MB   GTT %8s MB   (risparmio: %s MB)\n' "$(mb "$pss")" "$(mb "$gtt")" "$(mb "$risp")"
    fi
  else
    echo "$nome: il browser e' morto" >> "$REPORT"
  fi

  kill -TERM "$B" 2>/dev/null; wait "$B" 2>/dev/null
  kill "$SRV" 2>/dev/null; wait "$SRV" 2>/dev/null; SRV=""
  rm -rf "$dir"
  sleep 4
done

{
  echo
  if [[ -n "$CON_GPU" ]]; then
    echo "  Il risparmio e' misurato sulla GTT (la memoria grafica: su una APU e' RAM di sistema)."
  else
    echo "  ATTENZIONE: nessuna GPU qui. Il risparmio e' misurato sul PSS, che senza GPU contiene"
    echo "  anche i buffer (rendering software). E' un surrogato ONESTO per capire QUALE pezzo pesa,"
    echo "  ma il valore assoluto non vale per l'hardware vero: la conferma va fatta sul desktop."
  fi
} >> "$REPORT"

pulisci
trap - INT TERM

echo
echo "======================================================================"
cat "$REPORT"
echo "======================================================================"
echo
echo "report: $REPORT"
