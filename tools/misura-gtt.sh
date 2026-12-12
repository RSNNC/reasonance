#!/usr/bin/env bash
# #235 — Da dove vengono i 732MB di memoria grafica del WebProcess?
#
# La misura sull'hardware vero (Radeon 680M, APU: la GTT è RAM di sistema) dice che a riposo il
# WebProcess tiene 732MB di GTT. Un buffer a schermo intero è ~8MB: sono NOVANTA schermate, per una
# finestra ferma. Le spiegazioni plausibili sono due, con cure opposte:
#
#   1. SI ACCUMULA — buffer che non vengono liberati (WebKit ha avuto un leak di DMA-BUF, chiuso solo
#      di recente). Cura: tappare la falla / forzare WebKit a liberare. L'estetica non c'entra.
#   2. LA CHIEDIAMO NOI — i nostri 13 `backdrop-filter` su pannelli grandi costringono WebKit a
#      promuovere ogni pannello a strato composito con i suoi buffer. Cura: rivedere il vetro.
#
# Indovinare quale delle due sia costerebbe o una caccia al leak inutile, o un taglio all'estetica
# fatto a vuoto. Questo script le separa con due esperimenti.
#
#   FASE 1 · la GTT cresce da sola? — app ferma, campiono ogni 10s per 3 minuti. Se sale, si accumula.
#   FASE 2 · quanto costa il vetro? — apro in un browser WebKitGTK (stesso motore, stessa GPU) due
#            pagine gemelle, una col vetro come il nostro e una senza, e misuro la GTT di entrambe.
#            Se il vetro costa centinaia di MB l'ho inchiodato SENZA aver toccato la nostra UI.
#
# Uso:  bash tools/misura-gtt.sh [percorso-del-binario]
# Serve la GPU vera: va lanciato dal desktop dell'utente, non dal container.
set -uo pipefail

QUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$QUI/lib-misura.sh"

DURATA="${DURATA:-180}"    # quanto seguire l'app a riposo
PASSO="${PASSO:-10}"       # ogni quanto campionare
REPORT="${REPORT:-$PWD/misura-gtt-$(date +%Y%m%d-%H%M%S).txt}"

BIN="${1:-}"
if [[ -z "$BIN" ]]; then
  for c in "$HOME/.local/bin/reasonance" "/usr/local/bin/reasonance" "$(command -v reasonance 2>/dev/null)"; do
    [[ -n "$c" && -x "$c" ]] && BIN="$c" && break
  done
fi
[[ -x "${BIN:-}" ]] || { echo "✗ non trovo Reasonance. Passamelo: bash tools/misura-gtt.sh /percorso/reasonance"; exit 1; }

# ⚠️ Senza GPU la GTT è zero — non perché non ci sia, ma perché non c'è il driver che la alloca. Un
# verdetto tratto da quello zero («stabile, nessun leak!») sarebbe una BUGIA prodotta da una misura
# inesistente: è lo stesso errore che ha già inquinato #235 due volte. Quindi qui i verdetti tacciono.
CON_GPU="sì"
avvisa_se_senza_gpu || CON_GPU=""

verdetto() { # stampa un verdetto SOLO se i numeri su cui si basa esistono
  if [[ -z "$CON_GPU" ]]; then
    echo "  ⇒ nessun verdetto: senza GPU la memoria grafica non è misurabile, e uno zero non è una prova."
  else
    echo "$1"
  fi
}

echo "MISURA GTT — #235" | tee "$REPORT" >/dev/null
{
  echo "data:   $(date -Iseconds)"
  echo "GPU:    $(lspci 2>/dev/null | grep -iE 'vga|3d' | cut -d' ' -f2- | head -1)"
  echo "webkit: $(pacman -Q webkit2gtk-4.1 2>/dev/null || echo '?')"
} >> "$REPORT"

# ══════════════════════════════════════════════════════════════════════════════════════════════════
# FASE 1 — la memoria grafica cresce da sola, a finestra ferma?
# ══════════════════════════════════════════════════════════════════════════════════════════════════
echo
echo "▶ FASE 1 · seguo l'app a riposo per ${DURATA}s. NON toccare la finestra."
{
  echo
  echo "## FASE 1 — l'app a riposo nel tempo (se la GTT sale, si ACCUMULA: è un leak, non l'estetica)"
  echo
  printf '%8s  %10s  %10s  %10s\n' "tempo" "PSS(MB)" "GTT(MB)" "vram(MB)"
} >> "$REPORT"

"$BIN" > /dev/null 2>&1 &
APP=$!
sleep 15 # il tempo di aprirsi e disegnare la prima volta

t=0
gtt_primo=0 gtt_ultimo=0
while (( t < DURATA )); do
  if ! kill -0 "$APP" 2>/dev/null; then echo "  ✗ l'app è morta." | tee -a "$REPORT"; break; fi
  read -r rss pss uss vram gtt cpu < <(totale_albero "$APP")
  printf '%7ss  %10s  %10s  %10s\n' "$t" "$(mb "$pss")" "$(mb "$gtt")" "$(mb "$vram")" >> "$REPORT"
  printf '   %3ss → PSS %7s MB   GTT %8s MB\n' "$t" "$(mb "$pss")" "$(mb "$gtt")"
  (( t == 0 )) && gtt_primo=$gtt
  gtt_ultimo=$gtt
  sleep "$PASSO"
  t=$((t + PASSO))
done

{
  echo
  crescita=$(( gtt_ultimo - gtt_primo ))
  echo "  GTT all'inizio: $(mb "$gtt_primo") MB → alla fine: $(mb "$gtt_ultimo") MB   (variazione: $(mb "$crescita") MB)"
  if (( crescita > 51200 )); then
    verdetto "  ⇒ CRESCE di oltre 50MB a finestra ferma: c'è un ACCUMULO. La cura è lì, non nell'estetica."
  elif (( crescita > 10240 )); then
    verdetto "  ⇒ cresce un po'. Sospetto, ma non è il colpevole principale."
  else
    verdetto "  ⇒ STABILE: la memoria è chiesta all'avvio e tenuta. Non è un leak — è quanto le chiediamo."
  fi
} >> "$REPORT"

kill -TERM "$APP" 2>/dev/null
wait "$APP" 2>/dev/null
sleep 5

# ══════════════════════════════════════════════════════════════════════════════════════════════════
# FASE 2 — quanto costa il vetro, nello stesso motore, sulla stessa GPU?
# Due pagine gemelle: identiche in tutto tranne che una ha `backdrop-filter` e l'altra no. Misuro
# entrambe in un browser WebKitGTK, così il costo del vetro esce PULITO — senza la nostra app di mezzo,
# senza ricompilare niente, senza toccare una riga della UI.
# ══════════════════════════════════════════════════════════════════════════════════════════════════
BROWSER=""
for c in /usr/lib/webkit2gtk-4.1/MiniBrowser /usr/libexec/webkit2gtk-4.1/MiniBrowser \
         /usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser "$(command -v epiphany 2>/dev/null)"; do
  [[ -n "$c" && -x "$c" ]] && BROWSER="$c" && break
done

if [[ -z "$BROWSER" ]]; then
  {
    echo
    echo "## FASE 2 — SALTATA: nessun browser WebKitGTK trovato."
    echo "   Serve MiniBrowser (nel pacchetto webkit2gtk) o GNOME Web: sudo pacman -S epiphany"
  } >> "$REPORT"
  echo "  ⚠ FASE 2 saltata: manca un browser WebKitGTK (installa: sudo pacman -S epiphany)"
else
  PAGINE="$(mktemp -d)"
  # Le due pagine sono generate dallo stesso testo: l'UNICA differenza è la riga del backdrop-filter.
  # Un pannello grande e opaco non è gratis, ma non costringe a un layer composito; il vetro sì.
  for variante in vetro piatto; do
    if [[ $variante == vetro ]]; then
      EFFETTO='backdrop-filter: blur(24px); -webkit-backdrop-filter: blur(24px);'
    else
      EFFETTO='/* nessun vetro: stesso pannello, stesso colore, nessun layer composito */'
    fi
    cat > "$PAGINE/$variante.html" <<EOF
<!doctype html><meta charset=utf-8><title>$variante</title><style>
  html,body{margin:0;height:100%;overflow:hidden;font-family:sans-serif}
  body{background:linear-gradient(135deg,#1b2b4b,#4b1b3b 50%,#123 100%)}
  .pannello{position:absolute;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.15);
            border-radius:12px;color:#fff;padding:12px; $EFFETTO }
  /* 13 pannelli grandi, come i nostri: titlebar, sidebar, work, preview, settings, publish… */
  .p1{top:0;left:0;right:0;height:48px}
  .p2{top:56px;left:0;width:260px;bottom:8px}
  .p3{top:56px;left:270px;right:270px;height:45%}
  .p4{top:56px;right:0;width:260px;bottom:8px}
  .p5{bottom:8px;left:270px;right:270px;height:45%}
  .p6{top:20%;left:30%;width:40%;height:30%}
  .p7{top:25%;left:35%;width:30%;height:20%}
  .p8{top:60%;left:32%;width:36%;height:16%}
  .p9{top:10%;left:28%;width:20%;height:12%}
  .p10{top:70%;left:40%;width:25%;height:14%}
  .p11{top:40%;left:38%;width:28%;height:18%}
  .p12{top:15%;left:45%;width:22%;height:15%}
  .p13{top:50%;left:30%;width:35%;height:22%}
</style>
$(for i in $(seq 1 13); do echo "<div class=\"pannello p$i\">pannello $i</div>"; done)
EOF
  done

  {
    echo
    echo "## FASE 2 — quanto costa il VETRO (stesso motore, stessa GPU, nostra UI NON coinvolta)"
    echo "   Due pagine identiche, 13 pannelli grandi ciascuna. L'unica differenza: backdrop-filter."
    echo
    printf '%-12s  %10s  %10s  %10s\n' "pagina" "PSS(MB)" "GTT(MB)" "vram(MB)"
  } >> "$REPORT"

  gtt_vetro=0 gtt_piatto=0
  for variante in piatto vetro; do
    echo "  apro la pagina «$variante» in $(basename "$BROWSER")…"
    "$BROWSER" "file://$PAGINE/$variante.html" > /dev/null 2>&1 &
    B=$!
    sleep 30 # il tempo di disegnare e stabilizzarsi
    if kill -0 "$B" 2>/dev/null; then
      read -r rss pss uss vram gtt cpu < <(totale_albero "$B")
      printf '%-12s  %10s  %10s  %10s\n' "$variante" "$(mb "$pss")" "$(mb "$gtt")" "$(mb "$vram")" >> "$REPORT"
      printf '   %-8s → PSS %7s MB   GTT %8s MB\n' "$variante" "$(mb "$pss")" "$(mb "$gtt")"
      [[ $variante == vetro ]] && gtt_vetro=$gtt || gtt_piatto=$gtt
    else
      echo "$variante: il browser è morto" >> "$REPORT"
    fi
    kill -TERM "$B" 2>/dev/null; wait "$B" 2>/dev/null
    sleep 5
  done

  {
    echo
    diff_gtt=$(( gtt_vetro - gtt_piatto ))
    echo "  il vetro costa: $(mb "$diff_gtt") MB di memoria grafica (13 pannelli)"
    if (( diff_gtt > 204800 )); then
      verdetto "  ⇒ IL VETRO È IL COLPEVOLE. Qui c'è una decisione da prendere: RAM o aspetto."
    elif (( diff_gtt > 51200 )); then
      verdetto "  ⇒ il vetro pesa, ma non basta a spiegare 732MB: c'è dell'altro."
    else
      verdetto "  ⇒ il vetro NON è il problema. Lasciarlo stare e cercare altrove (la mia teoria era sbagliata)."
    fi
  } >> "$REPORT"
  rm -rf "$PAGINE"
fi

echo
echo "══════════════════════════════════════════════════════════════════════"
cat "$REPORT"
echo "══════════════════════════════════════════════════════════════════════"
echo
echo "✓ report: $REPORT"
