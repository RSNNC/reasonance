#!/usr/bin/env bash
# Quali CLI accettano DAVVERO un'immagine? (#209)
#
# Oggi Reasonance spegne la graffetta per TUTTE le CLI diverse da Claude («non portano immagini in
# headless»), e il trasporto (`write_plain` in agent.rs) le BUTTA VIA IN SILENZIO. Ma per Codex e'
# falso: `codex exec -i` le accetta, e gliel'ho fatto leggere una. Quindi togliamo agli utenti una
# funzione che c'e' — e quando l'annotazione della pagina allega uno screenshot (che scavalca il
# divieto), l'agente non lo vede mai e nessuno lo dice.
#
# Qui non si deduce: si PROVA. Un'immagine con dentro una parola inequivocabile; se la CLI la ripete,
# l'ha vista.
#
# ⚠️ Ogni CLI ha una sintassi sua, e va invocata come la invoca l'APP (stessi flag), altrimenti si
# misura un'altra cosa. E lo stdin va SEMPRE governato: qwen (e la vecchia Gemini CLI), senza, restano appesi ad
# aspettare input e sembrano «bloccati» (e' successo).
#
# Uso: bash tools/prova-immagini-cli.sh            → le prova tutte
#      bash tools/prova-immagini-cli.sh antigravity → solo quella (le altre le sappiamo gia')
set -uo pipefail

SOLO="${1:-}"
salta() { [[ -n "$SOLO" && "$SOLO" != "$1" ]]; }

PAROLA="QUARANTADUE"
ATTESA="${ATTESA:-90}" # per CLI. Oltre, si dichiara il timeout invece di restare appesi.
LAVORO="$(mktemp -d)"
# ⚠️ L'immagine NON va in /tmp: qwen (e la vecchia Gemini CLI) la leggono col loro tool `read_file`, che NON esce
# dalla cartella di lavoro — da /tmp falliva con «Error executing tool read_file», e lo script lo
# scambiava per «non legge le immagini». Sta qui, nella cwd, e si cancella alla fine.
DIR_IMG="./.prova-immagini"
mkdir -p "$DIR_IMG"
IMG="$DIR_IMG/prova.png"
trap 'rm -rf "$LAVORO" "$DIR_IMG"' EXIT

python3 -c "import PIL" 2>/dev/null || { echo "serve python3 con Pillow (pip install pillow)."; exit 1; }

python3 - "$IMG" "$PAROLA" <<'PY'
import sys
from PIL import Image, ImageDraw
img, parola = sys.argv[1], sys.argv[2]
im = Image.new('RGB', (420, 160), (200, 30, 30))
ImageDraw.Draw(im).text((30, 70), parola, fill=(255, 255, 255))
im.save(img)
PY

DOMANDA="Che parola e' scritta nell'immagine? Rispondi SOLO con quella parola, in maiuscolo."

echo "Immagine di prova: un rettangolo rosso con dentro la parola $PAROLA."
echo "Se una CLI risponde «$PAROLA», l'ha vista davvero. Ogni CLI ha $ATTESA secondi."
echo

# ⚠️ Distinguere «la CLI ha GUARDATO l'immagine e non l'ha capita» da «la prova non è nemmeno
# partita» è tutto il punto: sono cose diverse e portano a decisioni opposte. Il primo giro dava
# «gemini ❌ NON legge le immagini» quando gemini non aveva neanche ricevuto la domanda («No input
# provided via stdin») — un verdetto inventato, che avrebbe chiuso il caso nel modo sbagliato.
esito() { # $1 = nome, $2 = risposta grezza
  local nome="$1" r="$2"
  if grep -qi "$PAROLA" <<<"$r"; then
    printf '  %-10s ✅ LEGGE LE IMMAGINI\n' "$nome"
  elif grep -qiE "no auth|not authenticated|auth type|api.?key|please (set|login)|credenzial|GEMINI_API_KEY|authentication page|authentication required|authentication failed|do you want to continue|sign in|log in to" <<<"$r"; then
    printf '  %-10s ⚠️  NON AUTENTICATA — la prova non è partita\n' "$nome"
  elif grep -qiE "error executing tool|read_file|file not found|no such file|enoent" <<<"$r"; then
    printf '  %-10s ⚠️  NON HA POTUTO APRIRE IL FILE — non è un verdetto sulle immagini\n' "$nome"
    printf '  %-10s    ha detto: %s\n' "" "$(tr '\n' ' ' <<<"$r" | head -c 90)"
  elif grep -qiE "no input provided|input can be provided|usage:|unknown (option|argument)" <<<"$r"; then
    printf '  %-10s ⚠️  INVOCAZIONE SBAGLIATA — non ha ricevuto la domanda, NON è un verdetto\n' "$nome"
    printf '  %-10s    ha detto: %s\n' "" "$(tr '\n' ' ' <<<"$r" | head -c 90)"
  elif [[ -z "${r//[[:space:]]/}" ]]; then
    printf '  %-10s ❔ nessuna risposta entro %ss — potrebbe essere appesa, NON è un verdetto\n' "$nome" "$ATTESA"
  else
    printf '  %-10s ❌ ha risposto, ma NON ha letto l’immagine\n' "$nome"
    printf '  %-10s    ha risposto: %s\n' "" "$(tr '\n' ' ' <<<"$r" | head -c 100)"
  fi
}

# ── claude — l'abbonamento (qui la graffetta e' GIA' accesa) ───────────────────────────────────────
# L'immagine viaggia come BLOCCO base64 dentro il messaggio (`anthropic_block()`), non come file.
# ⚠️ Lo stdin va tenuto APERTO: in `--input-format stream-json`, se si chiude subito, claude esegue
# gli hook e muore IN SILENZIO — nessuna risposta, nessun errore, exit 0. (Ci sono cascato.)
if ! salta claude; then
echo "  claude…"
MSG="$LAVORO/msg.json"
python3 - "$IMG" "$DOMANDA" > "$MSG" <<'PY'
import base64, json, sys
img, domanda = sys.argv[1], sys.argv[2]
b64 = base64.b64encode(open(img, 'rb').read()).decode()
print(json.dumps({"type": "user", "message": {"role": "user", "content": [
    {"type": "text", "text": domanda},
    {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": b64}},
]}}))
PY
SID="$(python3 -c 'import uuid; print(uuid.uuid4())')"
R=$( ( cat "$MSG"; sleep "$ATTESA" ) | timeout "$ATTESA" claude -p --input-format stream-json \
       --output-format stream-json --verbose --include-partial-messages --strict-mcp-config \
       --tools default --dangerously-skip-permissions --session-id "$SID" 2>&1 \
     | grep -oE '"text":"[^"]{1,80}"' | tail -2 )
esito "claude" "$R"
fi

# ── codex — l'immagine come FILE (`-i`), prompt su stdin ───────────────────────────────────────────
if ! salta codex; then
echo "  codex…"
R=$( echo "$DOMANDA" | timeout "$ATTESA" codex exec -i "$IMG" --json --skip-git-repo-check \
       -c sandbox_mode="danger-full-access" 2>&1 | grep -oE '"text":"[^"]{1,80}"' | tail -1 )
esito "codex" "$R"
fi

# ── opencode — l'immagine come file (`-f`), prompt POSIZIONALE ─────────────────────────────────────
if ! salta opencode; then
echo "  opencode…"
R=$( timeout "$ATTESA" opencode run "$DOMANDA" -f "$IMG" </dev/null 2>&1 | tail -3 )
esito "opencode" "$R"
fi

# ── antigravity — come la lancia l'app (#359): UNA riga evento sullo stdin, `@percorso` nel testo ─────
# Il suo flusso in ingresso porta solo testo (un'immagine nel flusso chiude la sessione con un errore): l'immagine passa
# come riferimento, nella forma che leggeva Gemini CLI. Su agy va ancora verificata con l'account vero. `-p=` in un
# solo argomento = il messaggio arriva dallo stdin; `--input-format stream-json` vuole l'uscita in stream-json.
if ! salta antigravity; then
echo "  antigravity…"
RIGA=$(node -e 'console.log(JSON.stringify({event:"user",message:{role:"user",content:[{type:"text",text:process.argv[1]}]}}))' "$DOMANDA Immagine: @$IMG")
R=$( printf '%s\n' "$RIGA" | timeout "$ATTESA" agy --input-format stream-json --output-format stream-json \
       --dangerously-skip-permissions -p= 2>&1 | tail -2 )
esito "antigravity" "$R"
fi

# ── qwen — fork di Gemini CLI: `-p` col testo e `@percorso` ───────────────────────────────────────────────────────────
if ! salta qwen; then
echo "  qwen…"
R=$( timeout "$ATTESA" qwen -p "$DOMANDA Immagine: @$IMG" \
       --approval-mode yolo </dev/null 2>&1 | tail -4 )
esito "qwen" "$R"
fi

echo
echo "  Con questa tabella si decide a CHI passare davvero le immagini — invece di buttarle via in"
echo "  silenzio come fa oggi il trasporto (write_plain, in agent.rs), mentre l'annotazione della"
echo "  pagina le allega comunque e l'utente crede che l'agente le veda."
