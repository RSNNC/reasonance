#!/bin/bash
# #355 — le notifiche del sistema sull'app vera, con un demone di notifiche vero, a richiesta:
#   sudo apt-get install -y dunst xdotool imagemagick xvfb dbus-x11     # una volta (Debian, Ubuntu)
#   sudo pacman -S --needed dunst xdotool imagemagick xorg-server-xvfb   # una volta (Arch)
#   pnpm -C apps/desktop build:debug                                     # il binario fresco
#   apps/desktop/e2e-tauri/notifiche-vere.sh
#
# Che cosa fa da sé, per non toccare lo schermo e il bus di chi lo lancia:
# - un display virtuale (`xvfb-run`): le finestre dell'app e delle notifiche stanno lì, mai sullo schermo vero;
# - una sessione D-Bus privata (`dbus-run-session`) con **dunst**, un demone di notifiche vero, che le mostra e manda il clic
#   come fa quello di un desktop (l'azione `default`); il file `dunstrc` le tiene finché non si chiudono;
# - «un altro programma»: una finestra di ImageMagick, a cui si dà il fuoco quando Reasonance deve stare dietro (senza un
#   gestore di finestre il fuoco lo muove `xdotool`, come farebbe un clic su un'altra finestra);
# - una casa di prova (`REASONANCE_E2E_HOME`): le chat e le preferenze veri di chi lancia non si toccano.
# Poi lancia `specs/notifiche.e2e.js` con WebDriver (o le prove di REASONANCE_E2E_SPECS). Dura circa tre minuti (c'è un'attesa di un minuto per il limite).
#
# Dove manca un pezzo il giro lo dice ed esce con 3 («non gira qui»), senza fingersi verde.
# Dove WebKit non ha i suoi processi in /usr/lib/webkit2gtk-4.1 (un contenitore senza i pacchetti di sistema),
# `REASONANCE_WEBKIT_UTENTE=<radice con usr/lib/webkit2gtk-4.1 e usr/bin/WebKitWebDriver>` li mette lì dentro uno spazio dei
# nomi senza root, ma con la propria identità (`webkit-nello-spazio.sh`): così si è fatto nel contenitore di sviluppo (HANDOFF §4).
set -u
QUI=$(cd "$(dirname "$0")" && pwd)
# REASONANCE_E2E_APP: un'altra cartella `apps/desktop` (un confronto con main, in un altro worktree) col suo binario;
# REASONANCE_E2E_SPECS: altre prove dell'app vera nello stesso ambiente (di serie `notifiche`), per nome, separate da spazi
APP=${REASONANCE_E2E_APP:-$(cd "$QUI/.." && pwd)}
SPEC_ARGS=""
for nome in ${REASONANCE_E2E_SPECS:-notifiche}; do SPEC_ARGS="$SPEC_ARGS --spec e2e-tauri/specs/$nome.e2e.js"; done
export SPEC_ARGS

manca() { echo "↷ le notifiche vere non girano qui: manca $1 ($2)"; exit 3; }
[ "$(uname -s)" = Linux ] || manca "Linux" "le notifiche di Windows e macOS si provano sul loro computer"
for c in xvfb-run dbus-run-session xdotool import display; do
	command -v "$c" > /dev/null || manca "$c" "vedi in cima a questo file"
done
DUNST=${DUNST:-$(command -v dunst || true)}
[ -n "$DUNST" ] && [ -x "$DUNST" ] || manca "dunst" "il demone di notifiche; DUNST=<percorso> se non è nel PATH"
DUNSTCTL=${DUNSTCTL:-$(dirname "$DUNST")/dunstctl}
[ -x "$DUNSTCTL" ] || DUNSTCTL=$(command -v dunstctl || true)
[ -n "$DUNSTCTL" ] || manca "dunstctl" "viene con dunst"
BIN="$APP/src-tauri/target/debug/reasonance"
[ -x "$BIN" ] || manca "il binario di debug" "pnpm -C apps/desktop build:debug"

O=$(mktemp -d "${TMPDIR:-/tmp}/reasonance-notifiche-XXXX")
mkdir -p "$O/casa" "$O/bin" "$O/run" && chmod 700 "$O/run"
# dunst e dunstctl nel PATH della prova, col loro nome
ln -s "$DUNST" "$O/bin/dunst"; ln -s "$DUNSTCTL" "$O/bin/dunstctl"
# ogni notifica che dunst MOSTRA la annota `logga.sh`: titolo e testo come li ha ricevuti (la cronologia di dunst tiene solo
# le notifiche già chiuse)
cat > "$O/logga.sh" <<'EOF'
#!/bin/sh
printf '%s\t%s\n' "$DUNST_SUMMARY" "$DUNST_BODY" >> "$NOTIFICHE_LOG"
EOF
chmod +x "$O/logga.sh"
export NOTIFICHE_LOG="$O/notifiche.tsv"
cat > "$O/dunstrc" <<EOF
[global]
    follow = none
    origin = top-right
    offset = 24x24
    width = 380
    notification_limit = 8
    font = Sans 11
    # il clic sinistro fa ciò che fa su un desktop: esegue l azione default e chiude
    mouse_left_click = do_action, close_current
    mouse_middle_click = close_current
[urgency_low]
    timeout = 0
[urgency_normal]
    timeout = 0
[urgency_critical]
    timeout = 0
[logga]
    summary = "*"
    script = $O/logga.sh
EOF
# il WebDriver: quello di sistema, o quello della radice dell'utente
PREFISSO=""
if [ -n "${REASONANCE_WEBKIT_UTENTE:-}" ]; then
	[ -x "$REASONANCE_WEBKIT_UTENTE/usr/bin/WebKitWebDriver" ] && ln -s "$REASONANCE_WEBKIT_UTENTE/usr/bin/WebKitWebDriver" "$O/bin/WebKitWebDriver"
	export LD_LIBRARY_PATH="$REASONANCE_WEBKIT_UTENTE/usr/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
	if [ ! -x /usr/lib/webkit2gtk-4.1/WebKitWebProcess ]; then
		# `--map-current-user --keep-caps`: si resta la stessa persona (non «root»: Claude rifiuta la modalità autonoma come root,
		# e l'app la usa sempre) ma con il permesso di montare dentro lo spazio dei nomi
		PREFISSO="unshare -Um --map-current-user --keep-caps bash $QUI/webkit-nello-spazio.sh"
	fi
fi
command -v WebKitWebDriver > /dev/null || [ -x "$O/bin/WebKitWebDriver" ] || manca "WebKitWebDriver" "sudo apt install webkit2gtk-driver (Debian, Ubuntu); su Arch REASONANCE_WEBKIT_UTENTE"
command -v tauri-driver > /dev/null || [ -x "$HOME/.cargo/bin/tauri-driver" ] || manca "tauri-driver" "cargo install tauri-driver --locked"

export O APP QUI DUNSTRC="$O/dunstrc" XDG_RUNTIME_DIR="$O/run"
export PATH="$O/bin:$PATH"
# niente Wayland, niente schermo di chi lancia: l'app e dunst parlano con il display virtuale
unset WAYLAND_DISPLAY DISPLAY
export GDK_BACKEND=x11 WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 WEBKIT_DISABLE_COMPOSITING_MODE=1
# REASONANCE_E2E_ISTRUZIONI=1 dà alla casa di prova le chiavi finte e l'indirizzo del finto modello (`wdio.conf.js`): è ciò che
# fa vedere a Reasonance una Claude con l'accesso, e quindi apre il cancello d'avvio. Nessun account vero, nessun messaggio speso.
export REASONANCE_E2E_ISTRUZIONI=1
export REASONANCE_E2E_NOTIFICHE=1 REASONANCE_E2E_HOME="$O/casa" REASONANCE_E2E_PORTA_DRIVER="${REASONANCE_E2E_PORTA_DRIVER:-4470}"

# uno schermo che nessun altro giro ha (`xvfb-run -a` due volte nello stesso secondo dà lo stesso :99, #409)
"$QUI/../../../tools/schermo-libero.sh" -s "-screen 0 1440x900x24" -- $PREFISSO dbus-run-session -- bash -c '
	timeout 900 dunst -conf "$DUNSTRC" > "$O/dunst.log" 2>&1 &
	# «un altro programma»: la finestra che prende il fuoco quando Reasonance deve stare dietro
	timeout 900 display -title "Un altro programma" -geometry 320x200+1000+500 xc:white > "$O/altro.log" 2>&1 &
	sleep 2
	cd "$APP" || exit 1
	timeout 1500 pnpm exec wdio run e2e-tauri/wdio.conf.js $SPEC_ARGS > "$O/wdio.log" 2>&1
	echo $? > "$O/wdio.exit"
' 2>&1 | tail -3
echo "registri in $O"
sed -n '/Spec Files/,$p;/passing\|failing\|skipped/p' "$O/wdio.log" 2>/dev/null | tail -40
esito=$(cat "$O/wdio.exit" 2>/dev/null || echo 1)
[ "$esito" = 0 ] && echo "✓ le notifiche vere" || echo "✗ le notifiche vere (vedi $O/wdio.log)"
exit "$esito"
