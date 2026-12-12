#!/bin/bash
# Lancia `pnpm collauda` (o un altro comando) nel contenitore di sviluppo: senza pacchetti di sistema e SENZA toccare lo
# schermo di chi lo lancia. Serve perché il passo «App reale» di `pnpm collauda` (`pnpm test:tauri`) e le prove di
# `senza-account.mjs` guidano il binario vero con WebDriver, e la finestra si apre sul display che trovano: sulla
# macchina di chi lavora sarebbe il suo schermo (03/12/2026, #393).
#
#   tools/collauda-senza-schermo.sh                       # = pnpm collauda
#   tools/collauda-senza-schermo.sh node apps/desktop/e2e-tauri/senza-account.mjs
#
# Che cosa mette in piedi (lo stesso ambiente di `anteprime-vere.sh` e `notifiche-vere.sh`, qui per l'intero giro):
# - le librerie di sistema dalla casa (`tools/librerie-senza-sudo.sh`, HANDOFF §4) per compilare e per far partire il binario;
# - un display virtuale tutto per questo giro (`schermo-libero.sh`, che usa `xvfb-run`), GTK forzato su X11, nessun `DISPLAY` né
#   `WAYLAND_DISPLAY` di chi lancia;
# - una sessione D-Bus e una cartella di esecuzione private;
# - uno spazio dei nomi senza root, con la propria identità (`webkit-nello-spazio.sh`), che mette i processi di WebKit
#   dove WebKit li cerca; dentro, un `bwrap` finto (`bwrap-finto.sh`) per i dialoghi di GTK. Fatto il livello, i privilegi
#   dello spazio dei nomi si tolgono (`setpriv`): con tutti i privilegi i permessi dei file non contano, e `cargo test`
#   (`ripristino::tests::mai_a_meta`, che rende una cartella non scrivibile) darebbe un rosso che non è del prodotto;
# - `WebKitWebDriver` della casa, primo nel PATH;
# - **il server audio di chi lancia nascosto** (`microfono-virtuale/nascondi-audio.sh`, #385): il contenitore ne condivide uno con chi lo
#   usa (altoparlanti, microfoni), e con `PULSE_SERVER` nell'ambiente WebKit (che suona i suoni di stato con GStreamer, `autoaudiosink`)
#   e `pw-cat`/libpulse di qualunque prova vi si collegherebbero. I suoi socket si coprono dentro lo spazio dei nomi, `PULSE_SERVER` si
#   toglie; i suoni delle prove vanno all'uscita nulla di ALSA (sotto) e la prova del microfono si fa un server audio suo.
set -eu
# già dentro (`pnpm collauda` lanciato da qui lancia le prove di `tools/`, e una di loro rilancia questo script): un secondo spazio dei nomi
# dentro il primo non si monta («mount: /usr/lib: wrong fs type … overlay», uscita 32), e non serve, perché il primo ha già il display
# virtuale e nessun privilegio. Il comando parte così com'è. (03/12/2026, #393)
if [ "${REASONANCE_COLLAUDA_DENTRO:-}" = 1 ]; then
	echo "già dentro l'ambiente di collauda-senza-schermo.sh: il comando parte qui" >&2
	[ $# -gt 0 ] || set -- pnpm collauda
	exec "$@"
fi
QUI=$(cd "$(dirname "$0")" && pwd)
RADICE_REPO=$(cd "$QUI/.." && pwd)
R=${REASONANCE_ARCH_RADICE:-$HOME/.local/arch-utente/root}
[ -d "$R/usr/lib/webkit2gtk-4.1" ] || { echo "Mancano le librerie in $R: lancia prima tools/librerie-senza-sudo.sh" >&2; exit 3; }
for c in xvfb-run dbus-run-session unshare setpriv; do
	command -v "$c" > /dev/null || { echo "Manca $c" >&2; exit 3; }
done

O=$(mktemp -d "${TMPDIR:-/tmp}/reasonance-collauda-XXXX")
mkdir -p "$O/bin" "$O/run" && chmod 700 "$O/run"
[ -x "$R/usr/bin/WebKitWebDriver" ] && ln -s "$R/usr/bin/WebKitWebDriver" "$O/bin/WebKitWebDriver"
ln -s "$RADICE_REPO/apps/desktop/e2e-tauri/bwrap-finto.sh" "$O/bin/bwrap"

export REASONANCE_WEBKIT_UTENTE=$R
export PKG_CONFIG_PATH="$R/pc${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}" LIBRARY_PATH="$R/usr/lib${LIBRARY_PATH:+:$LIBRARY_PATH}"
export LD_LIBRARY_PATH="$R/usr/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" # `cargo test`, il binario dell'app e WebKit
# i plugin di GStreamer della casa (`autoaudiosink` sta in «plugins good»): senza, i suoni dell'app dicono «manca gst-plugins-good»
if [ -d "$R/usr/lib/gstreamer-1.0" ]; then
	export GST_PLUGIN_PATH="$R/usr/lib/gstreamer-1.0${GST_PLUGIN_PATH:+:$GST_PLUGIN_PATH}"
	[ -x "$R/usr/lib/gstreamer-1.0/gst-plugin-scanner" ] && export GST_PLUGIN_SCANNER="$R/usr/lib/gstreamer-1.0/gst-plugin-scanner"
fi
# pyatspi (il lettore di schermo di prova, `ascolto-atspi/ascolta.py`) dalla casa: python-atspi, python-gobject, libgirepository
# (`pacman -Sp python-atspi`, estratti in `~/.local/arch-utente/atspi`, HANDOFF §4); senza, quel gruppo cade con «No module named 'pyatspi'»
A=${REASONANCE_ATSPI_RADICE:-$HOME/.local/arch-utente/atspi}
for d in "$A"/usr/lib/python3*/site-packages; do
	[ -d "$d/pyatspi" ] || continue
	export PYTHONPATH="$d${PYTHONPATH:+:$PYTHONPATH}"
	export GI_TYPELIB_PATH="$A/usr/lib/girepository-1.0:$R/usr/lib/girepository-1.0${GI_TYPELIB_PATH:+:$GI_TYPELIB_PATH}"
	export LD_LIBRARY_PATH="$A/usr/lib:$LD_LIBRARY_PATH"
done
# nessuna scheda audio qui: la voce naturale, per provarsi, vuole un'uscita (`cpal`: «Failed to get the config for the given device»);
# ad ALSA si dà un'uscita nulla, che accetta tutto e non suona
printf 'pcm.!default { type null }\nctl.!default { type null }\n' > "$O/alsa.conf"
export ALSA_CONFIG_PATH="$O/alsa.conf"
# la cartella dei socket di chi lancia, prima di cambiarla: è lì che sta il suo server audio (`nascondi-audio.sh` lo copre)
export REASONANCE_RUNTIME_DEL_COMPUTER="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
export PATH="$O/bin:$PATH" XDG_RUNTIME_DIR="$O/run"
export GDK_BACKEND=x11 WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 WEBKIT_DISABLE_COMPOSITING_MODE=1
# la porta di tauri-driver: un'altra da quella di serie (4444, e 4471 per `anteprime-vere.sh`), perché un altro giro di prove
# sulla stessa macchina (un altro worktree) non ce la rubi: con la porta occupata le sessioni finiscono sul driver dell'altro
# («Maximum number of active sessions») e tutto cade, senza che il prodotto c'entri (03/12/2026)
export REASONANCE_E2E_PORTA_DRIVER="${REASONANCE_E2E_PORTA_DRIVER:-4481}"
unset WAYLAND_DISPLAY DISPLAY
export REASONANCE_COLLAUDA_DENTRO=1
[ $# -gt 0 ] || set -- pnpm collauda
echo "registri e cartelle di lavoro in $O"
# lo schermo lo dà `schermo-libero.sh`, non `xvfb-run -a`: due giri lanciati nello stesso secondo con `-a` prendono lo stesso :99 (#409)
exec "$QUI/schermo-libero.sh" -s "-screen 0 1440x900x24" -- \
	unshare -Um --map-current-user --keep-caps bash "$RADICE_REPO/apps/desktop/e2e-tauri/webkit-nello-spazio.sh" \
	bash "$RADICE_REPO/apps/desktop/e2e-tauri/microfono-virtuale/nascondi-audio.sh" \
	setpriv --ambient-caps=-all --inh-caps=-all --bounding-set=-all \
	dbus-run-session -- "$@"
