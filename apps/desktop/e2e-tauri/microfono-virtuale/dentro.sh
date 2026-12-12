#!/bin/bash
# Il pezzo di `microfono-virtuale.sh` che gira dentro tutto l'ambiente (display, spazio dei nomi, server audio del computer nascosto, D-Bus):
# accende il server audio privato, lancia le prove con le sue variabili, lo spegne. Non si lancia da solo.
set -u
cd "$APP" || exit 1
trap '"$MIC/audio-privato.sh" ferma "$O"' EXIT
"$MIC/audio-privato.sh" avvia "$O" || { echo "↷ il server audio privato non parte (vedi $O/audio/pipewire.out e wireplumber.out): niente prova"; echo 4 > "$O/wdio.exit"; exit 4; }
# shellcheck disable=SC1091
. "$O/ambiente.sh"
timeout 1500 pnpm exec wdio run e2e-tauri/wdio.conf.js --spec e2e-tauri/specs/voce-microfono-virtuale.e2e.js > "$O/wdio.log" 2>&1
echo $? > "$O/wdio.exit"
