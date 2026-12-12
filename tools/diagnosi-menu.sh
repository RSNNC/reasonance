#!/usr/bin/env bash
# «Non riesco a selezionare Codex dal menu» — dove si rompe la catena?
#
# Perche' non basta leggere il codice: sulla MIA macchina il menu mostra Codex e si seleziona
# benissimo (8 voci, «Codex (account ChatGPT) — Automatico» compresa). Quindi sulla macchina
# dell'utente cambia qualcosa, e va guardato li'.
#
# La catena e' fatta di tre anelli, e questo script dice quale cede:
#   1. la CLI e' INSTALLATA e il rilevamento la trova?   -> riga [cli_detect]
#   2. il CANALE e' abilitato nelle Impostazioni?        -> riga CANALI (channels.codex)
#   3. la voce arriva nel MENU della chat?               -> riga VOCI
#
# Non tocca niente: apre l'app, le fa qualche domanda, la chiude.
set -uo pipefail
QUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN="${1:-$QUI/../dist/reasonance-diag}"
PORTA="${PORTA:-8899}"

[[ -x "$BIN" ]] || { echo "non trovo il binario diagnostico: $BIN"; exit 1; }
grep -qa REASONANCE_DIAG_ECHO "$BIN" || { echo "binario non aggiornato (manca l'eco di diagnosi)"; exit 1; }

echo "Apro l'app e le chiedo cosa vede. Non toccarla: si chiude da sola (~35s)."
echo

python3 - "$PORTA" <<'PY' &
import http.server, socketserver, urllib.parse, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        etichette = {
            'canali':    '2. CANALI abilitati (Impostazioni)',
            'selettore': '3. SELETTORE in chat',
            'voci':      '3. VOCI del menu',
            'quante':    '   quante voci',
        }
        for k, e in etichette.items():
            if k in q:
                print(f"  {e}: {q[k][0]}", flush=True)
        self.send_response(200); self.send_header('Access-Control-Allow-Origin','*'); self.end_headers()
    def log_message(self, *a): pass
socketserver.TCPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
PY
SRV=$!
sleep 1

TMP="$(mktemp)"
REASONANCE_DIAG_ECHO="http://127.0.0.1:$PORTA" REASONANCE_DIAG_CSS='.diagnosi{color:inherit}' \
  "$BIN" >/dev/null 2>"$TMP" &
APP=$!
sleep 32
kill -TERM "$APP" 2>/dev/null
wait "$APP" 2>/dev/null
kill "$SRV" 2>/dev/null

echo
echo "  1. RILEVAMENTO delle CLI (dal motore):"
if grep -q "cli_detect" "$TMP"; then
  grep "cli_detect" "$TMP" | sed 's/^/     /'
else
  echo "     ✗ nessuna CLI sondata: il rilevamento non è nemmeno partito."
fi
rm -f "$TMP"

echo
echo "  COME SI LEGGE:"
echo "   . se [cli_detect] codex dice installed=false -> la CLI non viene TROVATA (problema di PATH:"
echo "     l'app lanciata dal menu non eredita il PATH della shell). E' l'anello 1."
echo "   . se e' installed=true ma nei CANALI codex e' false -> il canale e' SPENTO nelle Impostazioni"
echo "     (Impostazioni > Modelli e canali). Si riaccende da li'. E' l'anello 2."
echo "   . se il canale e' acceso ma Codex NON compare fra le VOCI -> allora e' un bug nostro vero,"
echo "     e a quel punto so dove guardare. E' l'anello 3."
