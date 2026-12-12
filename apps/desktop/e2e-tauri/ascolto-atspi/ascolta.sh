#!/bin/bash
# #379 — che cosa riceve un lettore di schermo dall'app vera (WebKitGTK su Linux), a richiesta:
#   sudo apt-get install --no-install-recommends at-spi2-core python3-pyatspi    # una volta (Debian, Ubuntu)
#   sudo pacman -S --needed at-spi2-core python-atspi                            # una volta (Arch)
#   pnpm -C apps/desktop tauri build --debug --no-bundle                         # il binario fresco
#   apps/desktop/e2e-tauri/ascolto-atspi/ascolta.sh
# Una sessione D-Bus privata col bus dell'accessibilità; `ascolta.py` registra gli eventi AT-SPI (gli stessi che usa Orca);
# la prova `specs/ascolto-atspi.e2e.js` fa il percorso con la Claude vera e il finto modello (niente account). Poi si
# controlla: le frasi della risposta arrivano una per una a una regione viva, il testo della conversazione no (non si
# sente a pezzi), e Maiusc+Tab porta il fuoco su un link della risposta.
set -u
# l'ascoltatore è uno script Python con `pyatspi` (e `gi` sotto): se questo Python non li ha, nessun evento viene registrato e il giro cadrebbe
# con quattro «✗» che non dicono perché (07/12/2026: il gruppo «esce rosso» fuori da `collauda-senza-schermo.sh`, che mette `pyatspi` della casa
# in `PYTHONPATH`; #405). Un pezzo che manca esce con 3, come le notifiche vere e le anteprime: non gira qui, e lo dice, senza far rosso un prodotto sano.
PY=${REASONANCE_ATSPI_PYTHON:-/usr/bin/python3}
if ! ERR=$("$PY" -c 'import pyatspi' 2>&1); then
	echo "↷ il lettore di schermo di prova non gira qui: manca pyatspi per $PY ($(echo "$ERR" | tail -1))."
	echo "  Rimedio senza sudo (HANDOFF §4): python-atspi estratto in ~/.local/arch-utente/atspi, e il PYTHONPATH che mette tools/collauda-senza-schermo.sh."
	exit 3
fi
QUI=$(cd "$(dirname "$0")" && pwd)
APP=$(cd "$QUI/../.." && pwd)
O=$(mktemp -d "${TMPDIR:-/tmp}/reasonance-atspi-XXXX")
mkdir -p "$O/run" "$O/casa" && chmod 700 "$O/run"
WL="${WAYLAND_DISPLAY:-wayland-0}"
[[ "$WL" = /* ]] || WL="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/$WL"
# il lanciatore del bus dell'accessibilità: /usr/libexec su Debian e Ubuntu, /usr/lib su Arch
BUS=""
for c in /usr/libexec/at-spi-bus-launcher /usr/lib/at-spi-bus-launcher /usr/lib/at-spi2-core/at-spi-bus-launcher; do
	[ -x "$c" ] && BUS="$c" && break
done
[ -n "$BUS" ] || { echo "✗ manca at-spi-bus-launcher (il pacchetto at-spi2-core)"; exit 1; }
export XDG_RUNTIME_DIR="$O/run" WAYLAND_DISPLAY="$WL" O APP QUI BUS PY
dbus-run-session -- bash -c '
	"$BUS" --launch-immediately > "$O/bus.log" 2>&1 &
	sleep 2
	"$PY" "$QUI/ascolta.py" "$O/eventi.tsv" > "$O/ascolta.out" 2>&1 &
	ASCOLTA=$!
	sleep 2
	cd "$APP" || exit 1
	REASONANCE_E2E_HOME="$O/casa" REASONANCE_E2E_ISTRUZIONI=1 REASONANCE_E2E_ATSPI=1 \
		timeout 600 pnpm test:tauri --spec e2e-tauri/specs/ascolto-atspi.e2e.js > "$O/wdio.log" 2>&1
	echo $? > "$O/wdio.exit"
	kill $ASCOLTA 2> /dev/null
'
echo "registri in $O"
esito=0
controlla() { if grep -qE "$2" "$O/eventi.tsv" 2> /dev/null; then echo "✓ $1"; else echo "✗ $1"; esito=1; fi; }
# se l'ascoltatore non ha scritto niente, il motivo sta nella sua uscita: lo si dice, invece di lasciare quattro «✗» senza causa
HOEVENTI=1
if [ ! -s "$O/eventi.tsv" ]; then
	HOEVENTI=0
	esito=1
	echo "✗ l'ascoltatore AT-SPI non ha registrato nessun evento (ascolta.out):"
	sed 's/^/    /' "$O/ascolta.out" 2> /dev/null | tail -8
fi
[ "$(cat "$O/wdio.exit" 2>/dev/null)" = 0 ] && echo "✓ il percorso sull'app vera" || { echo "✗ il percorso sull'app vera (vedi wdio.log)"; esito=1; }
controlla "la prima frase, da sola, in una regione viva" $'live=polite\t.*\tHo scritto relazione\\.docx e grafico\\.png; le immagini le rigenera rigenera\\.sh:2\\.$'
controlla "la seconda frase, da sola, in una regione viva" $'live=polite\t.*\tNon ho lanciato installa\\.AppImage\\.$'
controlla "il link della risposta raggiunto con Maiusc+Tab" $'FUOCO\truolo=link\tmodello\\.docx'
# un controllo che chiede «non c'è» non vale su un elenco vuoto: senza eventi non si può dire che il testo non sia arrivato
if [ "$HOEVENTI" = 0 ]; then
	echo "✗ il testo della conversazione non arriva a una regione viva (non si può dire: nessun evento registrato)"; esito=1
elif grep -E $'live=(polite|assertive)\t' "$O/eventi.tsv" | grep -q "Ho scritto relazione.docx e grafico.png; le immagini le rigenera rigenera.sh:2. Non ho"; then
	echo "✗ il testo intero della risposta è arrivato a una regione viva (si sentirebbe due volte)"; esito=1
else echo "✓ il testo della conversazione non arriva a una regione viva"; fi
exit $esito
