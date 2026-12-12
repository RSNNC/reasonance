#!/bin/bash
# Lancia un comando con la macchina occupata, per vedere se una prova è instabile (#409).
#
#   tools/sotto-carico.sh [-n PROCESSI] [-s SECONDI_AL_MASSIMO] [--] comando [argomenti…]
#
# Una prova che «cade solo a macchina carica» è quasi sempre una prova che aspetta un tempo, o che dipende da quale cosa
# arriva prima: da sola è verde, nel giro intero no. Qui il carico è lo stesso del giro intero (altri processi che
# vogliono la CPU, alla stessa priorità), ma si accende a comando e si spegne da solo:
# - PROCESSI cicli occupati (di serie il doppio dei core: la macchina è satura e ogni processo riceve metà tempo);
# - ogni ciclo gira finché esiste un file-segno, che il comando toglie quando finisce: nessun `kill`;
# - in ogni caso un `timeout` (SECONDI_AL_MASSIMO, di serie 1800) li ferma, anche se questo script muore.
# Esce con l'uscita del comando. Va tenuto breve e, sulla macchina condivisa, dentro il `flock` dei lavori pesanti.
set -u
PROCESSI=$(($(nproc) * 2))
MASSIMO=1800
while [ $# -gt 0 ]; do
	case $1 in
	-n)
		PROCESSI=$2
		shift 2
		;;
	-s)
		MASSIMO=$2
		shift 2
		;;
	--)
		shift
		break
		;;
	*) break ;;
	esac
done
[ $# -gt 0 ] || {
	echo "uso: $0 [-n PROCESSI] [-s SECONDI] [--] comando [argomenti…]" >&2
	exit 2
}

SEGNO=$(mktemp "${TMPDIR:-/tmp}/sotto-carico-XXXXXX")
for _ in $(seq "$PROCESSI"); do
	timeout "$MASSIMO" bash -c 'while [ -e "$1" ]; do :; done' _ "$SEGNO" &
done
echo "sotto-carico: $PROCESSI cicli occupati su $(nproc) core (al più ${MASSIMO}s)" >&2
"$@"
USCITA=$?
rm -f "$SEGNO"
wait
exit "$USCITA"
