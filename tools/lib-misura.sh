#!/usr/bin/env bash
# Funzioni di misura della memoria, condivise fra gli strumenti di #235.
# Non è eseguibile da sola: si include con `. tools/lib-misura.sh`.
#
# Le insidie che queste funzioni conoscono (ognuna ci è costata una misura sbagliata):
#  - l'RSS conta la memoria condivisa per intero in OGNI processo: sommarlo su un'app multi-processo
#    gonfia il totale. PSS la divide in quote, USS tiene solo il privato;
#  - la memoria GPU NON compare nella memoria del processo: la alloca il driver. Su una APU (VRAM
#    condivisa) è RAM di sistema a tutti gli effetti, e si legge solo dagli fdinfo del DRM;
#  - negli fdinfo lo stesso buffer appare sotto più nomi (`visible-vram` ⊂ `vram`; `drm-memory-*` =
#    alias deprecato di `drm-resident-*`) e lo stesso client può avere più fd. Sommare alla cieca
#    produce numeri tripli — è così che erano usciti «1722 MB» inesistenti.

kb() { awk -v k="$2:" '$1==k {s+=$2} END {print s+0}' "/proc/$1/smaps_rollup" 2>/dev/null || echo 0; }
meminfo() { awk -v k="$1:" '$1==k {print $2}' /proc/meminfo; }
mb() { awk -v v="${1:-0}" 'BEGIN {printf "%.1f", v/1024}'; } # niente `bc`: su Arch non c'è di serie

# Tutti i discendenti di un pid. WebKit lancia i suoi processi sotto bubblewrap: restano nell'albero.
albero() {
  local pid="$1"
  echo "$pid"
  local f
  for f in $(pgrep -P "$pid" 2>/dev/null); do albero "$f"; done
}

# Memoria del driver grafico per un processo → "vram gtt cpu" in kB. Solo regioni disgiunte, una volta
# ciascuna: la chiave di deduplica è (client, REGIONE), non il nome del campo.
drm_regioni_kb() {
  local pid="$1" f
  {
    for f in /proc/"$pid"/fdinfo/*; do
      [[ -r "$f" ]] || continue
      grep -qE '^drm-(client-id|resident-|memory-)' "$f" 2>/dev/null && cat "$f" 2>/dev/null && echo "---"
    done
  } | awk '
    /^---$/           { id="" }
    /^drm-client-id:/ { id=$2 }
    /^drm-(resident|memory)-(vram|gtt|cpu):/ {
      if (id == "") next
      reg = $1; sub(/^drm-(resident|memory)-/, "", reg); sub(/:$/, "", reg)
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

# Somma un albero di processi → "rss pss uss vram gtt cpu" in kB.
totale_albero() {
  local root="$1" pid rss pss uss vram gtt cpu
  local t_rss=0 t_pss=0 t_uss=0 t_vram=0 t_gtt=0 t_cpu=0
  for pid in $(albero "$root"); do
    [[ -r "/proc/$pid/smaps_rollup" ]] || continue
    rss=$(kb "$pid" Rss)
    (( rss == 0 )) && continue
    pss=$(kb "$pid" Pss)
    uss=$(( $(kb "$pid" Private_Clean) + $(kb "$pid" Private_Dirty) ))
    read -r vram gtt cpu < <(drm_regioni_kb "$pid")
    t_rss=$((t_rss + rss));   t_pss=$((t_pss + pss));   t_uss=$((t_uss + uss))
    t_vram=$((t_vram + vram)); t_gtt=$((t_gtt + gtt)); t_cpu=$((t_cpu + cpu))
  done
  echo "$t_rss $t_pss $t_uss $t_vram $t_gtt $t_cpu"
}

# ⚠️ Senza /dev/dri non c'è GPU: si rende in software (llvmpipe) e ogni misura grafica è priva di
# senso, pur uscendo dei numeri. Meglio urlarlo che pubblicare una misura che non vale per nessuno.
avvisa_se_senza_gpu() {
  [[ -d /dev/dri ]] && return 0
  echo "⚠️  /dev/dri non esiste: NESSUNA GPU. Il rendering cade su llvmpipe (software) e i numeri"
  echo "    grafici non valgono per nessun hardware reale. Va lanciato sul desktop dell'utente."
  echo
  return 1
}
