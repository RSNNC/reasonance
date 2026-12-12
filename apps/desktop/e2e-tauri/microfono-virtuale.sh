#!/bin/bash
# #385 — la dettatura e la Conversazione col MICROFONO (virtuale), sull'app vera, a richiesta:
#   pnpm -C apps/desktop build:debug                # il binario fresco
#   apps/desktop/e2e-tauri/microfono-virtuale.sh
#
# Il percorso vero della voce, microfono → cattura dell'app (`mic.rs`, cpal) → taglio ai silenzi (`taglio.rs`) → modello (Parakeet) → testo
# nel campo, e il fine-parlato della Conversazione (`fine_parlato.rs`), con un microfono che suona frasi registrate. Come
# `anteprime-vere.sh`: display virtuale (`xvfb-run`), D-Bus privato, una casa di prova (`REASONANCE_E2E_HOME`), la Claude vera col finto
# modello. In più, tutto l'audio:
# - **un server audio PRIVATO** (PipeWire + WirePlumber, `microfono-virtuale/audio-privato.sh`) con una sorgente virtuale predefinita
#   che sente ciò che la prova le suona (frasi italiane di FLEURS, il rumore di una ventola) e un'uscita nulla;
# - **il server audio del computer nascosto** al processo (`microfono-virtuale/nascondi-audio.sh`, uno spazio dei nomi senza root che
#   copre i suoi socket): niente moduli caricati, nessuna sorgente cambiata, mai una registrazione dai microfoni di chi lancia, nessun suono
#   sugli altoparlanti. Se non riesce a nasconderlo la prova non parte.
# Un microfono fisico, con una voce vera in una stanza vera, lo prova chi ha il computer (#385).
#
# Dove manca un pezzo il giro lo dice ed esce con 3: «non gira qui, perché manca …», senza fingersi verde. Nel contenitore senza i pacchetti
# di sistema: `REASONANCE_WEBKIT_UTENTE=<radice con usr/lib/webkit2gtk-4.1 e usr/bin/WebKitWebDriver>` (come le anteprime) e, per l'audio,
# `tools/audio-senza-sudo.sh` (wireplumber e il plugin ALSA di PipeWire dalla casa).
#   REASONANCE_E2E_MODELLI_VOCE=<cartella con sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/>   (di serie documenti/misure-voce-2026-12/modelli)
#   REASONANCE_E2E_FLEURS=<cartella con test/<id>.wav>                                          (di serie documenti/misure-voce-2026-12/audio)
#   REASONANCE_E2E_APP=<altro worktree>/apps/desktop prova il binario di un'altra copia; REASONANCE_E2E_BINARIO=<percorso> un binario qualunque (per vedere
#   se la prova cade sulla copia di prima: il main del 08/12, senza il fine-parlato relativo al fondo, #407).
set -u
QUI=$(cd "$(dirname "$0")" && pwd)
MIC="$QUI/microfono-virtuale"
APP=${REASONANCE_E2E_APP:-$(cd "$QUI/.." && pwd)}
DOCUMENTI="$(cd "$QUI/../../../.." && pwd)/documenti/misure-voce-2026-12"
MODELLI=${REASONANCE_E2E_MODELLI_VOCE:-$DOCUMENTI/modelli}
FLEURS=${REASONANCE_E2E_FLEURS:-$DOCUMENTI/audio}
PARAKEET=sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8

manca() { echo "↷ il microfono virtuale non gira qui, perché manca $1 ($2)"; exit 3; }
[ "$(uname -s)" = Linux ] || manca "Linux" "l'app vera si prova qui; Windows e macOS sul loro computer"
for c in xvfb-run dbus-run-session unshare node; do
	command -v "$c" > /dev/null || manca "$c" "sudo apt install xvfb dbus-x11 util-linux (Debian, Ubuntu); sudo pacman -S xorg-server-xvfb util-linux (Arch)"
done
# lo spazio dei nomi senza root, che serve a nascondere il server audio del computer: senza, non si prova vicino al microfono di una persona
unshare -Um --map-current-user --keep-caps true 2> /dev/null \
	|| manca "uno spazio dei nomi senza root (unshare -Um)" "serve a nascondere il server audio del computer alla prova: kernel.unprivileged_userns_clone=1"
# il server audio privato: i suoi pezzi, uno per riga
mancanti=$("$MIC/audio-privato.sh" controlla 2>&1) || {
	while IFS= read -r riga; do echo "↷ il microfono virtuale non gira qui, perché manca $riga"; done <<< "$mancanti"
	exit 3
}
BIN="${REASONANCE_E2E_BINARIO:-$APP/src-tauri/target/debug/reasonance}"
[ -x "$BIN" ] || manca "il binario di debug" "pnpm -C apps/desktop build:debug"
[ -f "$MODELLI/$PARAKEET/encoder.int8.onnx" ] \
	|| manca "il modello di dettatura (Parakeet) in $MODELLI/$PARAKEET" "REASONANCE_E2E_MODELLI_VOCE=<cartella>; l'archivio sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2 di k2-fsa/sherpa-onnx, 487 MB"
for id in $(node -p "const f=JSON.parse(require('fs').readFileSync('$MIC/frasi.json','utf8')); [f.breve, ...f.lunga].map((x) => x.id).join(' ')"); do
	[ -f "$FLEURS/test/$id.wav" ] || manca "il parlato italiano di FLEURS ($FLEURS/test/$id.wav)" "REASONANCE_E2E_FLEURS=<cartella con test/<id>.wav>; google/fleurs, italiano, CC BY 4.0"
done

BASE=${TMPDIR:-/tmp}
[ ${#BASE} -le 50 ] || BASE=/tmp # il socket di PipeWire sta qui dentro: un percorso lungo più di ~100 caratteri non si apre
O=$(mktemp -d "$BASE/rsn-mic-XXXX")
mkdir -p "$O/casa" "$O/bin" && chmod 700 "$O"
# il «programma del computer»: un xdg-open finto, primo nel PATH, che annota che cosa gli si chiede di aprire
printf '#!/bin/sh\necho "$*" >> "%s/aperti.log"\n' "$O" > "$O/bin/xdg-open"; chmod +x "$O/bin/xdg-open"
PREFISSO=()
if [ -n "${REASONANCE_WEBKIT_UTENTE:-}" ]; then
	[ -x "$REASONANCE_WEBKIT_UTENTE/usr/bin/WebKitWebDriver" ] && ln -s "$REASONANCE_WEBKIT_UTENTE/usr/bin/WebKitWebDriver" "$O/bin/WebKitWebDriver"
	export LD_LIBRARY_PATH="$REASONANCE_WEBKIT_UTENTE/usr/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
	if [ ! -x /usr/lib/webkit2gtk-4.1/WebKitWebProcess ]; then
		PREFISSO=(unshare -Um --map-current-user --keep-caps bash "$QUI/webkit-nello-spazio.sh")
	fi
	# GTK carica le icone dei suoi dialoghi con un caricatore chiuso in `bwrap` che dentro uno spazio dei nomi senza root non parte:
	# un `bwrap` finto che lo lancia senza la chiusura (`bwrap-finto.sh`, come le anteprime)
	ln -s "$QUI/bwrap-finto.sh" "$O/bin/bwrap"
fi
command -v WebKitWebDriver > /dev/null || [ -x "$O/bin/WebKitWebDriver" ] || manca "WebKitWebDriver" "sudo apt install webkit2gtk-driver (Debian, Ubuntu); su Arch REASONANCE_WEBKIT_UTENTE"
command -v tauri-driver > /dev/null || [ -x "$HOME/.cargo/bin/tauri-driver" ] || manca "tauri-driver" "cargo install tauri-driver --locked"

# la cartella dei socket del computer, prima che sia cambiata: il server audio di chi lancia sta lì, e non deve vedersi
export REASONANCE_RUNTIME_DEL_COMPUTER="${REASONANCE_RUNTIME_DEL_COMPUTER:-${XDG_RUNTIME_DIR:-/run/user/$(id -u)}}"
export O APP QUI MIC MODELLI FLEURS
export PATH="$O/bin:$PATH"
unset WAYLAND_DISPLAY DISPLAY
export GDK_BACKEND=x11 WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 WEBKIT_DISABLE_COMPOSITING_MODE=1
export REASONANCE_E2E_ISTRUZIONI=1 REASONANCE_E2E_HOME="$O/casa" REASONANCE_E2E_APRI="$O/aperti.log"
export REASONANCE_E2E_PORTA_DRIVER="${REASONANCE_E2E_PORTA_DRIVER:-4491}"
export REASONANCE_E2E_MODELLI_VOCE="$MODELLI" REASONANCE_E2E_FLEURS="$FLEURS"

# display virtuale → (spazio dei nomi per WebKit) → server audio del computer nascosto → D-Bus privato → il server audio privato e le prove
xvfb-run -a -s "-screen 0 1440x900x24" "${PREFISSO[@]}" \
	unshare -Um --map-current-user --keep-caps bash "$MIC/nascondi-audio.sh" \
	dbus-run-session -- bash "$MIC/dentro.sh" 2>&1 | tail -4
echo "registri in $O"
if [ -f "$O/audio/stato-avvio.txt" ]; then echo "— il server audio privato, com'era all'avvio —"; grep -v "rtkit\|pw_rtkit\|mod.rt" "$O/audio/stato-avvio.txt" | sed -n '1,20p'; fi
# ciò che la prova ha misurato (console.log dello spec) e come sono finite le prove
grep -E "il microfono virtuale è ascoltato|stanza vuota →|frase breve:|dettatura lunga \(|^ +detta:|^ +frase [0-9]|^ +«|Conversazione con|passing|failing|skipped|Spec Files|✓|✖" "$O/wdio.log" 2> /dev/null | sed 's/^\[[^]]*\] *//' | tail -50
esito=$(cat "$O/wdio.exit" 2> /dev/null || echo 1)
# una prova saltata qui non è verde: i pezzi si sono controllati prima di cominciare, e se lo spec ne salta una l'ambiente non è quello giusto
if [ "$esito" = 0 ] && grep -qE "[0-9]+ skipped" "$O/wdio.log" 2> /dev/null; then
	echo "✗ prove saltate nel microfono virtuale (l'ambiente della prova non è quello di microfono-virtuale.sh?): $(grep -E '[0-9]+ skipped' "$O/wdio.log" | head -1)"
	esito=1
fi
[ "$esito" = 0 ] && echo "✓ il microfono virtuale" || echo "✗ il microfono virtuale (vedi $O/wdio.log)"
exit "$esito"
