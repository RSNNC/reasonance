#!/bin/bash
# #388 — le anteprime di PDF, Word, fogli e CSV sull'app vera (WebKitGTK), a richiesta:
#   pnpm -C apps/desktop build:debug                # il binario fresco
#   apps/desktop/e2e-tauri/anteprime-vere.sh
#
# Come `notifiche-vere.sh` (stesso ambiente, senza il demone di notifiche): un display virtuale (`xvfb-run`), una sessione D-Bus
# privata, una casa di prova (`REASONANCE_E2E_HOME`: le chat e le preferenze veri di chi lancia non si toccano), la Claude vera
# che parla col finto modello (`finto-modello.mjs`: nessun account, nessun messaggio speso) e un `xdg-open` finto che annota
# che cosa gli si chiede di aprire. Poi lancia `specs/anteprime.e2e.js`.
#
# Dove manca un pezzo il giro lo dice ed esce con 3 («non gira qui»), senza fingersi verde. Nel contenitore di sviluppo senza i
# pacchetti di sistema: `REASONANCE_WEBKIT_UTENTE=<radice con usr/lib/webkit2gtk-4.1 e usr/bin/WebKitWebDriver>` (come le notifiche).
# `REASONANCE_E2E_APP=<altro worktree>/apps/desktop` prova il binario di un'altra copia.
set -u
QUI=$(cd "$(dirname "$0")" && pwd)
APP=${REASONANCE_E2E_APP:-$(cd "$QUI/.." && pwd)}
# REASONANCE_E2E_SPECS: altre prove dell'app vera nello stesso ambiente (di serie `anteprime`), per nome, separate da spazi
SPEC_ARGS=""
for nome in ${REASONANCE_E2E_SPECS:-anteprime}; do SPEC_ARGS="$SPEC_ARGS --spec e2e-tauri/specs/$nome.e2e.js"; done
export SPEC_ARGS

manca() { echo "↷ le anteprime vere non girano qui: manca $1 ($2)"; exit 3; }
[ "$(uname -s)" = Linux ] || manca "Linux" "l'app vera si prova qui; Windows e macOS sul loro computer"
for c in xvfb-run dbus-run-session; do
	command -v "$c" > /dev/null || manca "$c" "sudo apt install xvfb dbus-x11 (Debian, Ubuntu); sudo pacman -S xorg-server-xvfb (Arch)"
done
BIN="$APP/src-tauri/target/debug/reasonance"
[ -x "$BIN" ] || manca "il binario di debug" "pnpm -C apps/desktop build:debug"

O=$(mktemp -d "${TMPDIR:-/tmp}/reasonance-anteprime-XXXX")
mkdir -p "$O/casa" "$O/bin" "$O/run" && chmod 700 "$O/run"
# il «programma del computer»: un xdg-open finto, primo nel PATH, che annota che cosa gli si chiede di aprire
printf '#!/bin/sh\necho "$*" >> "%s/aperti.log"\n' "$O" > "$O/bin/xdg-open"; chmod +x "$O/bin/xdg-open"
PREFISSO=""
if [ -n "${REASONANCE_WEBKIT_UTENTE:-}" ]; then
	[ -x "$REASONANCE_WEBKIT_UTENTE/usr/bin/WebKitWebDriver" ] && ln -s "$REASONANCE_WEBKIT_UTENTE/usr/bin/WebKitWebDriver" "$O/bin/WebKitWebDriver"
	export LD_LIBRARY_PATH="$REASONANCE_WEBKIT_UTENTE/usr/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
	if [ ! -x /usr/lib/webkit2gtk-4.1/WebKitWebProcess ]; then
		PREFISSO="unshare -Um --map-current-user --keep-caps bash $QUI/webkit-nello-spazio.sh"
	fi
	# GTK carica le icone dei suoi dialoghi (il selettore di cartelle, #349) con un caricatore chiuso in `bwrap` (glycin), che dentro
	# uno spazio dei nomi senza root non parte («setting up uid map: Permission denied»): GTK si ferma con un'asserzione e l'app
	# muore. Nel contenitore senza i pacchetti di sistema (anche se il giro intero è già dentro lo spazio dei nomi), un `bwrap`
	# finto che lancia il caricatore senza la chiusura (`bwrap-finto.sh`).
	ln -s "$QUI/bwrap-finto.sh" "$O/bin/bwrap"
fi
command -v WebKitWebDriver > /dev/null || [ -x "$O/bin/WebKitWebDriver" ] || manca "WebKitWebDriver" "sudo apt install webkit2gtk-driver (Debian, Ubuntu); su Arch REASONANCE_WEBKIT_UTENTE"
command -v tauri-driver > /dev/null || [ -x "$HOME/.cargo/bin/tauri-driver" ] || manca "tauri-driver" "cargo install tauri-driver --locked"

export O APP QUI XDG_RUNTIME_DIR="$O/run"
export PATH="$O/bin:$PATH"
unset WAYLAND_DISPLAY DISPLAY
export GDK_BACKEND=x11 WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 WEBKIT_DISABLE_COMPOSITING_MODE=1
export REASONANCE_E2E_ISTRUZIONI="${REASONANCE_E2E_ISTRUZIONI:-1}" REASONANCE_E2E_HOME="$O/casa" REASONANCE_E2E_APRI="$O/aperti.log" REASONANCE_E2E_PORTA_DRIVER="${REASONANCE_E2E_PORTA_DRIVER:-4471}"

# uno schermo che nessun altro giro ha (`xvfb-run -a` due volte nello stesso secondo dà lo stesso :99, #409)
"$QUI/../../../tools/schermo-libero.sh" -s "-screen 0 1440x900x24" -- $PREFISSO dbus-run-session -- bash -c '
	cd "$APP" || exit 1
	timeout 1500 pnpm exec wdio run e2e-tauri/wdio.conf.js $SPEC_ARGS > "$O/wdio.log" 2>&1
	echo $? > "$O/wdio.exit"
' 2>&1 | tail -3
echo "registri in $O"
sed -n '/Spec Files/,$p;/passing\|failing\|skipped/p' "$O/wdio.log" 2>/dev/null | tail -40
esito=$(cat "$O/wdio.exit" 2>/dev/null || echo 1)
[ "$esito" = 0 ] && echo "✓ le anteprime vere" || echo "✗ le anteprime vere (vedi $O/wdio.log)"
exit "$esito"
