#!/bin/bash
# Un server audio TUO e PRIVATO per le prove del microfono (#385): PipeWire + WirePlumber con un microfono virtuale come sorgente
# predefinita, e un'uscita nulla come uscita predefinita (nessun suono arriva a un altoparlante vero).
#
#   audio-privato.sh controlla              # dice che cosa manca (uscita 3, una riga per pezzo) e non avvia niente
#   audio-privato.sh avvia <cartella>       # avvia i due demoni nella cartella, scrive <cartella>/ambiente.sh e torna quando la sorgente
#                                           #   predefinita è il microfono virtuale (uscita 4 se non lo diventa)
#   audio-privato.sh ferma <cartella>       # li ferma: i processi il cui ambiente ha XDG_RUNTIME_DIR=<cartella>/run (pipewire, wireplumber, pw-cat)
#
# Com'è fatto, e perché:
# - **Il server è nostro**: il suo socket sta in <cartella>/run (XDG_RUNTIME_DIR), con una configurazione sola nostra. Il server del
#   computer di chi lancia (`/run/user/<uid>/pipewire-0`, `pulse/native`) non si tocca: niente moduli caricati, nessuna sorgente o
#   uscita cambiata, mai una registrazione dai suoi microfoni. Chi lo lancia lo nasconde pure al processo (`nascondi-audio.sh`).
# - **Il microfono virtuale** è il modulo `loopback` di PipeWire: un'uscita «microfono_virtuale_ingresso» (media.class Audio/Sink) dove si
#   suona (con `pw-cat -p --target microfono_virtuale_ingresso`) e una sorgente «microfono_virtuale» (Audio/Source) che sente ciò che ci è
#   stato suonato. A quella sorgente WirePlumber collega da sé chi chiede il microfono di serie, com'è sul computer di una persona.
#   (Il `pipe-tunnel` non va: `tunnel.mode = source` consegna audio storto, 440 Hz che diventano 316 Hz per mezzo secondo, provato.)
# - **L'app arriva lì per ALSA**: cpal su Linux apre il dispositivo «default» (`cpal-0.18`, `host/alsa`), e `alsa.conf` lo manda al plugin
#   `pipewire` di ALSA, come su un computer con `pipewire-alsa`. Non c'è `/dev/snd` (nessuna scheda audio), e non serve.
#
# Dove cerca i pezzi: nel sistema, poi in `$REASONANCE_AUDIO_RADICE` (di serie ~/.local/arch-utente/audio, dove li mette
# `tools/audio-senza-sudo.sh` senza `sudo`). Servono: pipewire, wireplumber (+ wpctl), pw-cat, pw-link e il plugin ALSA di PipeWire.
set -u
RADICE=${REASONANCE_AUDIO_RADICE:-$HOME/.local/arch-utente/audio}
# `REASONANCE_AUDIO_SOLO_RADICE=1` cerca i pezzi solo nella radice, non nel sistema: serve a provare il «non gira qui» (`tools/microfono-virtuale.test.mjs`)
SOLO_RADICE=${REASONANCE_AUDIO_SOLO_RADICE:-}

# il primo file che esiste fra i candidati
primo() { local f; for f in "$@"; do [ -e "$f" ] && { echo "$f"; return 0; }; done; return 1; }
programma() { # <nome>: nel PATH, nelle cartelle di sistema, nella radice
	if [ -n "$SOLO_RADICE" ]; then primo "$RADICE/usr/bin/$1"; return; fi
	command -v "$1" 2> /dev/null && return 0
	primo "/usr/sbin/$1" "/usr/bin/$1" "$RADICE/usr/bin/$1"
}
PIPEWIRE=$(programma pipewire || true)
WIREPLUMBER=$(programma wireplumber || true)
WPCTL=$(programma wpctl || true)
PW_CAT=$(programma pw-cat || true)
PW_LINK=$(programma pw-link || true)
PW_DUMP=$(programma pw-dump || true) # facoltativo: dice com'è aperto il microfono (frequenza, canali, formato)
LIBRERIE_ALSA="/usr/lib/alsa-lib /usr/lib/x86_64-linux-gnu/alsa-lib /usr/lib64/alsa-lib $RADICE/usr/lib/alsa-lib"
[ -z "$SOLO_RADICE" ] || LIBRERIE_ALSA="$RADICE/usr/lib/alsa-lib"
PLUGIN_ALSA=""
for d in $LIBRERIE_ALSA; do [ -e "$d/libasound_module_pcm_pipewire.so" ] && { PLUGIN_ALSA="$d/libasound_module_pcm_pipewire.so"; break; }; done
PLUGIN_ALSA_CTL=${PLUGIN_ALSA/pcm_pipewire/ctl_pipewire}
# `REASONANCE_AUDIO_COME_VIBEDRIVE=1` (#427, 17/12/2026): il server audio come lo vede un'app nel contenitore di vibedrive, cioè solo per il
# protocollo di Pulse (`PULSE_SERVER`, il modulo `protocol-pulse` di PipeWire, che sul computer è `pipewire-pulse`), e ALSA su «null» (l'immagine
# non ha il ponte ALSA → Pulse, e non c'è /dev/snd). Lì un'app che parla ALSA suona e ascolta il silenzio senza un errore.
COME_VIBEDRIVE=${REASONANCE_AUDIO_COME_VIBEDRIVE:-}
MODULI_PW=""
for d in /usr/lib/pipewire-0.3 /usr/lib/x86_64-linux-gnu/pipewire-0.3 /usr/lib64/pipewire-0.3; do [ -d "$d" ] && { MODULI_PW="$d"; break; }; done
MODULO_PULSE=$(primo "$MODULI_PW/libpipewire-module-protocol-pulse.so" "$RADICE/usr/lib/pipewire-0.3/libpipewire-module-protocol-pulse.so" || true)
DATI_WP=$(if [ -n "$SOLO_RADICE" ]; then primo "$RADICE/usr/share/wireplumber/wireplumber.conf"; else primo /usr/share/wireplumber/wireplumber.conf "$RADICE/usr/share/wireplumber/wireplumber.conf"; fi || true)
DATI_WP=${DATI_WP%/wireplumber.conf}
MODULI_WP=""
for d in /usr/lib/wireplumber-0.5 /usr/lib/x86_64-linux-gnu/wireplumber-0.5 /usr/lib64/wireplumber-0.5 "$RADICE/usr/lib/wireplumber-0.5"; do
	[ -z "$SOLO_RADICE" ] || [ "$d" = "$RADICE/usr/lib/wireplumber-0.5" ] || continue
	[ -d "$d" ] && { MODULI_WP="$d"; break; }
done
# le librerie di WirePlumber, se vengono dalla radice e non dal sistema
LIB_RADICE=""
case "$WIREPLUMBER" in "$RADICE"/*) LIB_RADICE="$RADICE/usr/lib" ;; esac

controlla() {
	local manca=0
	mancante() { echo "$1 ($2)"; manca=1; }
	[ -n "$PIPEWIRE" ] || mancante "pipewire" "pacman -S pipewire; apt install pipewire"
	[ -n "$WIREPLUMBER" ] && [ -n "$WPCTL" ] && [ -n "$DATI_WP" ] && [ -n "$MODULI_WP" ] \
		|| mancante "wireplumber" "pacman -S wireplumber; apt install wireplumber; senza sudo tools/audio-senza-sudo.sh"
	[ -n "$PW_CAT" ] || mancante "pw-cat" "pacman -S pipewire-audio; apt install pipewire-bin; senza sudo tools/audio-senza-sudo.sh"
	[ -n "$PW_LINK" ] || mancante "pw-link" "pacman -S pipewire; apt install pipewire-bin"
	[ -n "$PLUGIN_ALSA" ] || mancante "il plugin ALSA di PipeWire (libasound_module_pcm_pipewire.so)" "pacman -S pipewire-alsa pipewire-audio; apt install pipewire-alsa; senza sudo tools/audio-senza-sudo.sh"
	[ -z "$COME_VIBEDRIVE" ] || [ -n "$MODULO_PULSE" ] \
		|| mancante "il modulo Pulse di PipeWire (libpipewire-module-protocol-pulse.so)" "pacman -S pipewire-pulse; apt install pipewire-pulse; senza sudo tools/audio-senza-sudo.sh"
	return $manca
}

[ $# -ge 1 ] || { sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
comando=$1
shift
case "$comando" in
	controlla)
		controlla || exit 3
		echo "il server audio privato ha tutti i suoi pezzi: pipewire $PIPEWIRE, wireplumber $WIREPLUMBER, plugin ALSA $PLUGIN_ALSA"
		exit 0
		;;
	ferma)
		C=${1:?serve la cartella}
		# i processi di questo server, trovati dal loro ambiente e non da un pid scritto a mano (`$!` di un elenco in secondo piano è la
		# subshell, non il demone: provato, e i demoni restavano): sono nostri solo quelli il cui XDG_RUNTIME_DIR è la nostra cartella e che
		# sono i demoni (pipewire, wireplumber) o chi suona e registra su di loro (pw-cat). Mai altri.
		for d in /proc/[0-9]*; do
			pid=${d#/proc/}
			[ "$pid" != "$$" ] || continue
			case "$(cat "$d/comm" 2> /dev/null)" in pipewire | wireplumber | pw-cat) ;; *) continue ;; esac
			{ tr '\0' '\n' < "$d/environ" | grep -qx "XDG_RUNTIME_DIR=$C/run" && kill "$pid"; } 2> /dev/null
		done
		exit 0
		;;
	avvia) ;;
	*)
		echo "comando sconosciuto: $comando" >&2
		exit 2
		;;
esac

C=${1:?serve la cartella}
controlla > /dev/null || { controlla >&2; exit 3; }
mkdir -p "$C/run" "$C/audio/config/pipewire/pipewire.conf.d" "$C/audio/config/wireplumber/wireplumber.conf.d" "$C/audio/state" "$C/audio/cache"
chmod 700 "$C/run"
# per il socket: un percorso più lungo di ~100 caratteri non si apre (sun_path)
[ ${#C} -lt 80 ] || { echo "la cartella è troppo lunga per un socket: $C" >&2; exit 2; }

# PipeWire: la configurazione di serie più un file nostro (microfono virtuale, uscita nulla)
cat > "$C/audio/config/pipewire/pipewire.conf.d/10-microfono.conf" << 'EOF'
context.modules = [
    { name = libpipewire-module-loopback
        args = {
            node.description = "Microfono virtuale (prova)"
            capture.props = {
                node.name = "microfono_virtuale_ingresso"
                media.class = Audio/Sink
                audio.rate = 48000
                audio.channels = 1
                audio.position = [ MONO ]
            }
            playback.props = {
                node.name = "microfono_virtuale"
                media.class = Audio/Source
                audio.rate = 48000
                audio.channels = 1
                audio.position = [ MONO ]
            }
        }
    }
]
context.objects = [
    { factory = adapter
        args = {
            factory.name = support.null-audio-sink
            node.name = "uscita_nulla"
            node.description = "Uscita nulla (prova)"
            media.class = Audio/Sink
            audio.position = [ FL FR ]
            object.linger = true
        }
    }
]
EOF
# WirePlumber: la sua configurazione, senza schede audio, bluetooth né telecamere (qui non ce n'è nessuna, e non devono cercarne)
cp "$DATI_WP/wireplumber.conf" "$C/audio/config/wireplumber/wireplumber.conf"
cat > "$C/audio/config/wireplumber/wireplumber.conf.d/10-prova.conf" << 'EOF'
wireplumber.profiles = {
  main = {
    hardware.audio = disabled
    hardware.bluetooth = disabled
    hardware.video-capture = disabled
  }
}
EOF
# ALSA: il dispositivo «default» è PipeWire, quello privato (il plugin sta dove l'ha messo il sistema o la radice, per percorso intero)
cat > "$C/audio/alsa.conf" << EOF
pcm_type.pipewire { lib "$PLUGIN_ALSA" }
ctl_type.pipewire { lib "$PLUGIN_ALSA_CTL" }
pcm.!default { type pipewire playback_node "-1" capture_node "-1" }
ctl.!default { type pipewire }
EOF

# come in vibedrive: il server si raggiunge come Pulse (un socket suo, qui dentro), e ALSA va su «null»
if [ -n "$COME_VIBEDRIVE" ]; then
	# i moduli di PipeWire si caricano da una cartella sola: quelli del sistema più il modulo Pulse, se viene dalla radice
	mkdir -p "$C/audio/moduli" "$C/run/pulse"
	for f in "$MODULI_PW"/*; do ln -sf "$f" "$C/audio/moduli/"; done
	ln -sf "$MODULO_PULSE" "$C/audio/moduli/"
	printf 'context.modules = [\n    { name = libpipewire-module-protocol-pulse\n        args = { server.address = [ "unix:%s/run/pulse/native" ] }\n    }\n]\n' "$C" \
		> "$C/audio/config/pipewire/pipewire.conf.d/20-pulse.conf"
	printf 'pcm.!default { type null }\nctl.!default { type null }\n' > "$C/audio/alsa.conf"
fi

# l'ambiente di chi usa il server: l'app vera, pw-cat, pw-link, wpctl
cat > "$C/ambiente.sh" << EOF
export XDG_RUNTIME_DIR="$C/run" PIPEWIRE_RUNTIME_DIR="$C/run"
export ALSA_CONFIG_PATH="$C/audio/alsa.conf"
# nessuna strada verso il server audio del computer: un client pulse senza server non ripiega su quello di chi lancia
export PULSE_SERVER="unix:$C/run/nessun-pulse" PULSE_RUNTIME_PATH="$C/run/nessun-pulse-dir"
unset PIPEWIRE_REMOTE PIPEWIRE_CORE
export REASONANCE_MIC_PW_CAT="$PW_CAT" REASONANCE_MIC_PW_LINK="$PW_LINK" REASONANCE_MIC_PW_DUMP="$PW_DUMP" REASONANCE_MIC_WPCTL="$WPCTL"
export REASONANCE_MIC_INGRESSO="microfono_virtuale_ingresso" REASONANCE_MIC_SORGENTE="microfono_virtuale"
export REASONANCE_MIC_WP_MODULI="$MODULI_WP" REASONANCE_MIC_WP_LIB="$LIB_RADICE"
EOF
# come in vibedrive: il server audio, per l'app, è il Pulse privato
# (`REASONANCE_AUDIO_COME_VIBEDRIVE=senza-pulse`: ALSA su «null» e nessun server raggiungibile, il caso che l'app deve dire)
[ -z "$COME_VIBEDRIVE" ] || [ "$COME_VIBEDRIVE" = senza-pulse ] || echo "export PULSE_SERVER=\"unix:$C/run/pulse/native\"" >> "$C/ambiente.sh"
# shellcheck disable=SC1091
. "$C/ambiente.sh"

# il server: nessun'altra variabile del computer di chi lancia (schermo, bus, pulse) gli arriva. In secondo piano come comando semplice, con
# stdin, stdout e stderr suoi: una subshell che li tenesse aperti terrebbe appeso chi legge l'uscita di questo script (`| tail`), e il suo `$!`
# non sarebbe il demone.
env -u WAYLAND_DISPLAY -u DISPLAY XDG_CONFIG_HOME="$C/audio/config" HOME="$C/audio/casa" PIPEWIRE_LOG="$C/audio/pipewire.log" PIPEWIRE_DEBUG=3 \
	${COME_VIBEDRIVE:+PIPEWIRE_MODULE_DIR="$C/audio/moduli"} setsid "$PIPEWIRE" < /dev/null > "$C/audio/pipewire.out" 2>&1 &
echo $! > "$C/audio/pipewire.pid"
for _ in $(seq 1 100); do [ -S "$C/run/pipewire-0" ] && break; sleep 0.1; done
[ -S "$C/run/pipewire-0" ] || { echo "PipeWire privato non si apre (vedi $C/audio/pipewire.out)" >&2; "$0" ferma "$C"; exit 4; }

# il gestore di sessione: collega i flussi alla sorgente e all'uscita predefinite
env -u WAYLAND_DISPLAY -u DISPLAY XDG_CONFIG_HOME="$C/audio/config" XDG_STATE_HOME="$C/audio/state" XDG_CACHE_HOME="$C/audio/cache" \
	HOME="$C/audio/casa" DBUS_SESSION_BUS_ADDRESS="unix:path=$C/run/nessun-bus" ${LIB_RADICE:+LD_LIBRARY_PATH="$LIB_RADICE:${LD_LIBRARY_PATH:-}"} \
	WIREPLUMBER_CONFIG_DIR="$C/audio/config/wireplumber" WIREPLUMBER_DATA_DIR="$DATI_WP" WIREPLUMBER_MODULE_DIR="$MODULI_WP" \
	setsid "$WIREPLUMBER" < /dev/null > "$C/audio/wireplumber.out" 2>&1 &
echo $! > "$C/audio/wireplumber.pid"

# pronto quando la sorgente predefinita è il microfono virtuale
wp() { env ${REASONANCE_MIC_WP_LIB:+LD_LIBRARY_PATH="$REASONANCE_MIC_WP_LIB:${LD_LIBRARY_PATH:-}"} WIREPLUMBER_MODULE_DIR="$MODULI_WP" "$WPCTL" "$@"; }
pronto=0
for _ in $(seq 1 150); do
	if wp inspect @DEFAULT_AUDIO_SOURCE@ 2> /dev/null | grep -q 'node.name = "microfono_virtuale"' \
		&& wp inspect @DEFAULT_AUDIO_SINK@ 2> /dev/null | grep -q 'node.name = "uscita_nulla"'; then pronto=1; break; fi
	sleep 0.1
done
if [ $pronto != 1 ]; then
	echo "la sorgente predefinita non è diventata il microfono virtuale in 15 s (vedi $C/audio/wireplumber.out)" >&2
	wp status >&2 2> /dev/null || true
	"$0" ferma "$C"
	exit 4
fi
wp status > "$C/audio/stato-avvio.txt" 2>&1
echo "server audio privato pronto in $C (sorgente predefinita: microfono_virtuale, uscita predefinita: uscita_nulla)"
