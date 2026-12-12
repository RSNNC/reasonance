#!/usr/bin/env bash
# Misura quanta RAM occupa Reasonance a riposo — sull'hardware VERO, con la GPU vera.
#
# ═══ Perché questo script esiste ═══
# Le misure di #235 vengono da un container senza /dev/dri: là l'accelerazione gira su llvmpipe
# (rasterizzatore software) e ogni buffer grafico finisce in RAM di sistema, contato nell'RSS. Su una
# macchina con GPU quei buffer li alloca il driver, e possono sparire dall'RSS pur restando occupati.
# Quei numeri, quindi, non dicono niente sull'hardware dell'utente. Questo script li rifà dove contano.
#
# ═══ Perché non basta `ps rss` ═══
# Reasonance è multi-processo (app + WebProcess + NetworkProcess) e quei processi condividono
# parecchia memoria: l'RSS la conta INTERA in ognuno, quindi sommare gli RSS gonfia il totale.
#   - PSS  divide la memoria condivisa in parti proporzionali → sommabile senza doppioni.
#   - USS  è solo la memoria privata: quella che sparirebbe davvero uccidendo il processo.
#   - DRM  (fdinfo) è la memoria che il driver grafico ha allocato PER conto del processo. Su una APU
#          come il Ryzen 6650U non c'è VRAM dedicata: sia il carve-out «vram» sia la «gtt» SONO RAM di
#          sistema. Se è lì, ti manca — anche se l'RSS non la vede.
#   - MemAvailable è il giudice finale: il calo di RAM disponibile è ciò che l'utente sente.
#
# Fonti: DRM fdinfo spec (dri.freedesktop.org/docs/drm/gpu/drm-usage-stats.html — nota: `drm-memory-*`
# è DEPRECATO, alias di `drm-resident-*`), proc(5), docs.kernel.org/gpu/amdgpu.
#
# ═══ Uso ═══
#   bash tools/misura-ram.sh [percorso-del-binario]
# Senza argomenti cerca l'eseguibile installato. Serve una sessione grafica vera (apre la finestra
# per davvero, tre volte, e la chiude): va lanciato dal TUO terminale, non da dentro il container.
set -uo pipefail

ATTESA_RIPOSO="${ATTESA_RIPOSO:-45}" # secondi da lasciar passare prima di misurare: WebKit alloca a scatti
REPORT="${REPORT:-$PWD/misura-ram-$(date +%Y%m%d-%H%M%S).txt}"

# ── Il binario ────────────────────────────────────────────────────────────────────────────────────
BIN="${1:-}"
if [[ -z "$BIN" ]]; then
  for c in "$HOME/.local/bin/reasonance" "/usr/local/bin/reasonance" "$(command -v reasonance 2>/dev/null)"; do
    [[ -n "$c" && -x "$c" ]] && BIN="$c" && break
  done
fi
[[ -x "${BIN:-}" ]] || {
  echo "✗ non trovo l'eseguibile di Reasonance. Passamelo: bash tools/misura-ram.sh /percorso/reasonance"
  exit 1
}

# ── La preferenza dell'utente non si tocca ────────────────────────────────────────────────────────
# L'app legge l'accelerazione da questo file all'avvio (graphics.rs). Per pilotare gli scenari devo
# scriverci, quindi lo salvo e lo rimetto com'era — anche se lo script muore a metà.
PREF_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/com.reasonance.app"
PREF="$PREF_DIR/grafica.json"
BACKUP="$(mktemp -u)"
[[ -f "$PREF" ]] && cp "$PREF" "$BACKUP"
ripristina() {
  if [[ -f "$BACKUP" ]]; then
    mkdir -p "$PREF_DIR" && cp "$BACKUP" "$PREF" && rm -f "$BACKUP"
  else
    rm -f "$PREF"
  fi
}
trap 'ripristina; exit 130' INT TERM
mkdir -p "$PREF_DIR"
printf '{"acceleration":true}' > "$PREF" # gli scenari li piloto io, dalle variabili d'ambiente

# ── Lettura dei contatori ─────────────────────────────────────────────────────────────────────────
kb() { # somma un campo di smaps_rollup, in kB
  awk -v k="$2:" '$1==k {s+=$2} END {print s+0}' "/proc/$1/smaps_rollup" 2>/dev/null || echo 0
}

# Memoria allocata dal driver grafico per un processo. Stampa TRE numeri (vram gtt cpu), in kB.
#
# ⚠️ Due trappole, entrambe già cadute addosso una volta:
#  1. `visible-vram` è un SOTTOINSIEME di `vram` — sommarli conta gli stessi buffer due volte. È così
#     che era uscito un assurdo «1722 MB di DRM» a fronte di 162MB di RAM di sistema in meno. Qui si
#     accettano SOLO le tre regioni disgiunte: vram, gtt, cpu (amdgpu garantisce che ogni buffer stia
#     in una sola — conta la preferred_domain più alta).
#  2. Ogni fd DRM è un «client»: un fd duplicato ripeterebbe lo stesso client. Deduplico su
#     drm-client-id.
# Su una APU come questa NON c'è VRAM dedicata: sia vram (carve-out del BIOS) sia gtt sono RAM di
# sistema. Se è lì, è RAM che manca.
drm_regioni_kb() {
  local pid="$1"
  {
    for f in /proc/"$pid"/fdinfo/*; do
      [[ -r "$f" ]] || continue
      grep -qE '^drm-(client-id|resident-|memory-)' "$f" 2>/dev/null && cat "$f" 2>/dev/null && echo "---"
    done
  } | awk '
    /^---$/           { id="" }   # senza questo, un fdinfo privo di client-id eredita quello di prima
    /^drm-client-id:/ { id=$2 }
    # Solo le regioni disgiunte, e solo `resident` (o il vecchio `memory`, suo alias): `total` è il
    # riservato, non il residente, e `visible-vram` è un doppione di `vram`.
    /^drm-(resident|memory)-(vram|gtt|cpu):/ {
      if (id == "") next
      # La chiave è (client, REGIONE) — non (client, nome del campo): `drm-memory-vram` e
      # `drm-resident-vram` sono LO STESSO buffer sotto due nomi (il primo è il vecchio alias
      # deprecato). Deduplicare sul nome li avrebbe sommati entrambi: un fattore 2 esatto, sopra al
      # doppione di `visible-vram`. È da qui che uscivano i «1722 MB» impossibili.
      reg = $1
      sub(/^drm-(resident|memory)-/, "", reg)
      sub(/:$/, "", reg)
      key = id "|" reg
      if (key in visto) next
      visto[key] = 1
      v = $2; u = $3
      if (u=="MiB") v*=1024; else if (u=="GiB") v*=1048576; else if (u=="B") v/=1024
      if      (reg == "vram") vram += v
      else if (reg == "gtt")  gtt  += v
      else if (reg == "cpu")  cpu  += v
    }
    END { printf "%d %d %d\n", vram+0, gtt+0, cpu+0 }'
}

# MemAvailable su un desktop vivo balla di parecchie decine di MB (page cache, altri processi). Una
# lettura secca aveva prodotto un delta NEGATIVO — cioè rumore spacciato per misura. Prendo la mediana
# di più letture: non è la verità assoluta, ma smette di mentire sul segno.
meminfo_stabile() {
  local k="$1" i
  for i in 1 2 3 4 5; do
    meminfo "$k"
    sleep 1
  done | sort -n | awk '{v[NR]=$1} END {print v[int((NR+1)/2)]}'
}

meminfo() { awk -v k="$1:" '$1==k {print $2}' /proc/meminfo; }

# kB → MB. Con awk e non con `bc`: bc su Arch non è installato di serie, e uno strumento di misura non
# può fallire per una dipendenza che nessuno si aspetta.
mb() { awk -v v="${1:-0}" 'BEGIN {printf "%.1f", v/1024}'; }

# Tutti i discendenti di un pid (WebKit lancia i suoi processi sotto bubblewrap: restano nell'albero).
albero() {
  local pid="$1"
  echo "$pid"
  for f in $(pgrep -P "$pid" 2>/dev/null); do albero "$f"; done
}

# ── Uno scenario ──────────────────────────────────────────────────────────────────────────────────
misura() {
  local nome="$1" descr="$2"
  shift 2 # il resto sono le variabili d'ambiente, es. WEBKIT_DISABLE_COMPOSITING_MODE=1

  echo
  echo "══════════════════════════════════════════════════════════════════════"
  echo "▶ $nome — $descr"
  [[ $# -gt 0 ]] && echo "  ambiente: $*"
  echo "══════════════════════════════════════════════════════════════════════"

  sync
  echo "  leggo la RAM di sistema a riposo (app chiusa)…"
  local avail_prima
  avail_prima=$(meminfo_stabile MemAvailable)

  env "$@" "$BIN" > /dev/null 2>&1 &
  local root=$!

  echo "  finestra aperta (pid $root) — la lascio a riposo ${ATTESA_RIPOSO}s, non toccarla"
  sleep "$ATTESA_RIPOSO"

  if ! kill -0 "$root" 2>/dev/null; then
    echo "  ✗ l'app è morta prima della misura. Scenario saltato."
    echo "$nome: MORTA ALL'AVVIO" >> "$REPORT"
    return
  fi

  local avail_dopo
  avail_dopo=$(meminfo_stabile MemAvailable)

  {
    echo
    echo "### $nome — $descr"
    [[ $# -gt 0 ]] && echo "ambiente: $*"
    echo
    printf '%-20s %9s %9s %9s %9s %9s %9s\n' "processo" "RSS(MB)" "PSS(MB)" "USS(MB)" "vram(MB)" "gtt(MB)" "cpu(MB)"
    printf '%-20s %9s %9s %9s %9s %9s %9s\n' "--------------------" "--------" "--------" "--------" "--------" "--------" "--------"
  } >> "$REPORT"

  local tot_rss=0 tot_pss=0 tot_uss=0 tot_vram=0 tot_gtt=0 tot_cpu=0
  for pid in $(albero "$root"); do
    [[ -r "/proc/$pid/smaps_rollup" ]] || continue
    local comm rss pss uss vram gtt cpu
    comm=$(tr -d '\0' < "/proc/$pid/comm" 2>/dev/null)
    rss=$(kb "$pid" Rss)
    pss=$(kb "$pid" Pss)
    uss=$(( $(kb "$pid" Private_Clean) + $(kb "$pid" Private_Dirty) ))
    read -r vram gtt cpu < <(drm_regioni_kb "$pid")
    (( rss == 0 )) && continue
    tot_rss=$((tot_rss + rss));   tot_pss=$((tot_pss + pss));  tot_uss=$((tot_uss + uss))
    tot_vram=$((tot_vram + vram)); tot_gtt=$((tot_gtt + gtt)); tot_cpu=$((tot_cpu + cpu))
    printf '%-20s %9s %9s %9s %9s %9s %9s\n' "${comm:0:20}" \
      "$(mb "$rss")" "$(mb "$pss")" "$(mb "$uss")" "$(mb "$vram")" "$(mb "$gtt")" "$(mb "$cpu")" >> "$REPORT"
  done

  {
    printf '%-20s %9s %9s %9s %9s %9s %9s\n' "--------------------" "--------" "--------" "--------" "--------" "--------" "--------"
    printf '%-20s %9s %9s %9s %9s %9s %9s\n' "TOTALE" \
      "$(mb "$tot_rss")" "$(mb "$tot_pss")" "$(mb "$tot_uss")" \
      "$(mb "$tot_vram")" "$(mb "$tot_gtt")" "$(mb "$tot_cpu")"
    echo
    echo "  RAM di sistema in meno (MemAvailable, mediana di 5 letture): $(mb $((avail_prima - avail_dopo))) MB"
    echo "  memoria grafica totale (vram+gtt+cpu, su APU è tutta RAM):   $(mb $((tot_vram + tot_gtt + tot_cpu))) MB"
  } >> "$REPORT"

  kill -TERM "$root" 2>/dev/null
  wait "$root" 2>/dev/null
  sleep 8 # il kernel deve riprendersi la memoria, o il prossimo scenario parte da una baseline falsata

  # Controprova: se dopo la chiusura la RAM non torna dov'era, il delta qui sopra non vale niente —
  # stava succedendo dell'altro sulla macchina. Meglio saperlo che credere a un numero inquinato.
  local avail_fine scarto
  avail_fine=$(meminfo_stabile MemAvailable)
  scarto=$(( avail_fine - avail_prima ))
  {
    echo "  controprova — RAM tornata a: $(mb $((avail_prima - avail_fine))) MB dalla baseline iniziale"
    if (( scarto < -50000 || scarto > 50000 )); then
      echo "  ⚠️  la baseline si è spostata di oltre 50MB: la macchina stava facendo altro."
      echo "      Il delta di sistema di questo scenario è INAFFIDABILE — fidarsi di PSS/USS."
    fi
  } >> "$REPORT"
  echo "  ✓ misurato, finestra chiusa"
}

# ── Ambiente ──────────────────────────────────────────────────────────────────────────────────────
GPU_DESC="$(lspci 2>/dev/null | grep -iE 'vga|3d|display' | cut -d' ' -f2- | paste -sd'; ' -)"
# Non dare per scontato `card0`: su questa ThinkPad la GPU è `card1` e il rilevamento usciva vuoto.
DRIVER="$(for c in /sys/class/drm/card[0-9]*; do
  d="$(readlink -f "$c/device/driver" 2>/dev/null)" && [[ -n "$d" ]] && basename "$d" && break
done)"

# ⚠️ La trappola che ha già ingannato una volta: senza /dev/dri l'accelerazione ripiega su llvmpipe
# (software) e ogni buffer finisce in RAM contato nell'RSS. I numeri escono lo stesso — sembrano buoni,
# e non lo sono. Meglio dirlo forte che pubblicare misure che non valgono per nessun hardware vero.
SENZA_GPU=""
[[ -d /dev/dri ]] || SENZA_GPU="sì"

{
  echo "MISURA RAM — Reasonance (#235)"
  echo "data:     $(date -Iseconds)"
  echo "binario:  $BIN"
  echo "kernel:   $(uname -r)"
  echo "sessione: ${XDG_SESSION_TYPE:-?} / ${XDG_CURRENT_DESKTOP:-?}"
  echo "CPU:      $(awk -F: '/model name/ {print $2; exit}' /proc/cpuinfo | sed 's/^ *//')"
  echo "RAM:      $(mb "$(meminfo MemTotal)") MB totali"
  echo "GPU:      ${GPU_DESC:-? (lspci non disponibile)}"
  echo "driver:   ${DRIVER:-nessuno}"
  echo "webkit:   $(pacman -Q webkit2gtk-4.1 2>/dev/null || pkg-config --modversion webkit2gtk-4.1 2>/dev/null || echo '?')"
  echo "mesa:     $(pacman -Q mesa 2>/dev/null || echo '?')"
  echo "attesa:   ${ATTESA_RIPOSO}s a riposo prima di ogni misura"
  [[ -n "$SENZA_GPU" ]] && {
    echo
    echo "⚠️  NESSUNA GPU ESPOSTA (/dev/dri assente): l'accelerazione qui gira su llvmpipe, cioè in"
    echo "    software, e i buffer grafici finiscono in RAM. QUESTE MISURE NON VALGONO per una"
    echo "    macchina con GPU vera. Rilanciare lo script sul desktop dell'utente."
  }
} > "$REPORT"

if [[ -n "$SENZA_GPU" ]]; then
  echo "⚠️  Attenzione: /dev/dri non esiste qui — nessuna GPU. Le misure gireranno su llvmpipe"
  echo "    (rendering software) e NON diranno nulla sull'hardware reale. Vai avanti solo se sai perché."
  echo
fi

echo "Misuro Reasonance a riposo, tre volte. Ci vogliono un paio di minuti."
echo "La finestra si aprirà e si chiuderà da sola: non toccarla e non aprirci nulla dentro."
echo

# A — com'è oggi.
misura "A · accelerazione piena" "come la usi adesso (0.0.33 di serie)"

# B — l'interruttore che l'utente ha in Opzioni. È COMPOSITING, non DMABUF: è l'unico che spegne
#     davvero il rendering su GPU (vedi graphics.rs).
misura "B · compositing spento" "l'interruttore «Accelerazione grafica» in Opzioni" \
  WEBKIT_DISABLE_COMPOSITING_MODE=1

# C — il DMA-BUF via, ma il compositing acceso: WebKit ripiega su WPE/X11, ANCORA accelerato.
#     Serve a separare il costo del percorso DMA-BUF da quello del compositing in sé.
misura "C · DMA-BUF spento" "accelerato, ma senza il percorso DMA-BUF (ripiego WPE/X11)" \
  WEBKIT_DISABLE_DMABUF_RENDERER=1

ripristina
trap - INT TERM

echo
echo "══════════════════════════════════════════════════════════════════════"
cat "$REPORT"
echo "══════════════════════════════════════════════════════════════════════"
echo
echo "✓ report salvato in: $REPORT"
echo "  Mandamelo (o incollamelo) e ci ragiono sopra."
