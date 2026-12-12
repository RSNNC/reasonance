#!/bin/bash
# Il server audio del computer di chi lancia non si può raggiungere (#385). Si lancia dentro uno spazio dei nomi suo,
#   unshare -Um --map-current-user --keep-caps bash nascondi-audio.sh <comando…>
# e sovrappone ai suoi socket (`/run/user/<uid>/pipewire-*`, `pulse/native`, e quello a cui punta `PULSE_SERVER`) `/dev/null` o una
# cartella vuota: dentro lo spazio dei nomi una connessione fallisce con «Connection refused», fuori niente è cambiato (gli spazi dei nomi
# sono privati: la prova è nel test `tools/microfono-virtuale.test.mjs`). Poi lancia il comando.
#
# Perché: il contenitore di sviluppo condivide con chi lo usa il suo server audio (altoparlanti, Mic1, Mic2). Un client che lo trovasse
# (libpulse col `PULSE_SERVER` della shell, un `pw-cat` senza `XDG_RUNTIME_DIR`) vi suonerebbe o vi registrerebbe. Le variabili d'ambiente
# giuste (`audio-privato.sh`) bastano a non andarci; questo fa sì che anche uno sbaglio non ci arrivi. **Se non riesce a nascondere
# qualcosa che esiste, il comando non parte** (uscita 4): meglio non provare che provare vicino al microfono di una persona.
set -eu
[ $# -gt 0 ] || { echo "uso: nascondi-audio.sh <comando…>" >&2; exit 2; }

# le cartelle dove un server audio tiene i suoi socket: quella di serie, quella di chi ci ha lanciato, quella di PipeWire se è un'altra
cartelle="/run/user/$(id -u)"
for d in "${XDG_RUNTIME_DIR:-}" "${PIPEWIRE_RUNTIME_DIR:-}" "${REASONANCE_RUNTIME_DEL_COMPUTER:-}"; do
	if [ -n "$d" ] && [ -d "$d" ]; then
		case " $cartelle " in *" $d "*) ;; *) cartelle="$cartelle $d" ;; esac
	fi
done

nascosti=0
copri_socket() { # un socket (o un file) da coprire con /dev/null: connettersi dà «Connection refused»
	[ -S "$1" ] || [ -e "$1" ] || return 0
	mount --bind /dev/null "$1" || { echo "non riesco a nascondere $1" >&2; exit 4; }
	nascosti=$((nascosti + 1))
}
for d in $cartelle; do
	for s in "$d"/pipewire-*; do
		[ -S "$s" ] && copri_socket "$s"
	done
	if [ -d "$d/pulse" ]; then
		mount -t tmpfs tmpfs "$d/pulse" || { echo "non riesco a nascondere $d/pulse" >&2; exit 4; }
		nascosti=$((nascosti + 1))
	fi
done
# il server a cui punta la shell (`PULSE_SERVER=unix:/percorso`, anche fuori dalle cartelle di prima)
case "${PULSE_SERVER:-}" in
	unix:/*) copri_socket "${PULSE_SERVER#unix:}" ;;
	/*) copri_socket "$PULSE_SERVER" ;;
esac

# controllo, a chiusura fatta: niente di ciò che c'era è ancora un socket
for d in $cartelle; do
	for s in "$d"/pipewire-*; do
		[ -S "$s" ] && { echo "$s è ancora un socket: il server audio del computer è raggiungibile" >&2; exit 4; }
	done
	[ -S "$d/pulse/native" ] && { echo "$d/pulse/native è ancora un socket: il server audio del computer è raggiungibile" >&2; exit 4; }
done
echo "server audio del computer nascosto a questo processo ($nascosti socket o cartelle coperti)" >&2
unset PULSE_SERVER
exec "$@"
