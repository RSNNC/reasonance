#!/usr/bin/env bash
# «Copio un'immagine e Ctrl+V nella chat non fa niente» — cosa vede l'app negli appunti?
#
# Il gestore dell'incolla (Composer.svelte) ha DUE porte da cui l'immagine puo' essere respinta prima
# ancora di arrivare al recupero:
#
#   const hasText = (e.clipboardData?.getData('text') ?? '') !== '';
#   if (hasText || !canAttach) return;    // <- se c'e' ANCHE del testo, rinuncia all'immagine
#
#   1. hasText  — copiando un'immagine, molti programmi mettono negli appunti ANCHE una stringa (il
#                 percorso del file, dell'HTML, un URI). Se e' cosi', noi vediamo «c'e' del testo» e
#                 buttiamo via l'immagine.
#   2. canAttach — e' false se il modello scelto non accetta immagini. Con una CLI (Antigravity, Qwen,
#                 Codex, opencode) e' SEMPRE false: la graffetta e' spenta e l'incolla pure.
#
# Questa sonda legge gli appunti con lo stesso plugin che usa l'app, e dice quale delle due porte si e'
# chiusa. Senza, si va a indovinare.
#
# USO:  1. copia un'immagine (Ctrl+C), come facevi tu
#       2. bash tools/diagnosi-incolla.sh
set -uo pipefail
QUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN="${1:-$QUI/../dist/reasonance-diag}"

[[ -x "$BIN" ]] || { echo "non trovo il binario diagnostico: $BIN"; exit 1; }
grep -qa REASONANCE_DIAG_CLIPBOARD "$BIN" || { echo "binario non aggiornato (manca la sonda appunti)"; exit 1; }

echo "Leggo gli appunti con lo stesso plugin che usa l'app. (Assicurati di aver appena copiato l'immagine.)"
echo

TMP="$(mktemp)"
REASONANCE_DIAG_CLIPBOARD=1 "$BIN" >/dev/null 2>"$TMP" &
APP=$!
sleep 12
kill -TERM "$APP" 2>/dev/null
wait "$APP" 2>/dev/null

grep "\[appunti\]" "$TMP" | sed 's/^/  /'
rm -f "$TMP"

echo
echo "  E poi dimmi anche: quale MODELLO era selezionato in chat quando hai provato a incollare?"
echo "  Con una CLI (Antigravity, Qwen, Codex, opencode) l'incolla-immagine e' spento DI PROPOSITO"
echo "  (canAttach=false): quelle CLI in headless non ricevono immagini. Con Claude deve funzionare."
