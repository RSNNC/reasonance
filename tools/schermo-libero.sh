#!/bin/bash
# Un display virtuale (Xvfb) che nessun altro giro ha, garantito, e il comando che parte quando è pronto (#409).
#
#   tools/schermo-libero.sh [-s "ARGOMENTI DI XVFB"] [--] comando [argomenti…]
#
# Prende il posto di `xvfb-run -a`, che non basta: `-a` cerca un numero guardando i file `/tmp/.X<n>-lock`, e quel file lo
# scrive Xvfb più tardi. Due `xvfb-run -a` lanciati nello stesso secondo non vedono ancora nessun lock, scelgono tutti e due
# `:99`, il secondo Xvfb non parte e il suo comando gira sullo schermo del primo; quando il primo giro finisce, il secondo
# perde lo schermo («Failed to initialize GTK», e WebDriver aspetta sei minuti una sessione che non arriva).
#
# La soluzione non può essere `xvfb-run -d` (`Xvfb -displayfd`), che sceglie da solo ma comincia da `:0`: qui
# `/tmp/.X11-unix/X0` e `X1` sono i socket dello schermo di chi lavora, e `/tmp/.X0-lock` non c'è (non provato di proposito:
# sarebbe proprio la prova che tocca lo schermo del proprietario). Mai numeri bassi, e mai uno che non si sia visto libero.
#
# Come garantisce lo schermo:
# - i numeri sono 200-299, lontani da `:0`, `:1` e dal `:99` di serie;
# - ogni numero ha un file-segno in `/tmp/reasonance-schermi/` e lo si prende con `flock -n`: è atomico, quindi due giri
#   nello stesso istante prendono numeri diversi; il segno resta preso finché vive un processo del giro (il descrittore
#   passa a Xvfb e al comando) e il sistema lo toglie comunque finisca il giro, anche con `kill -9`: niente segni vecchi;
# - un numero si salta anche se un altro programma lo usa già (`/tmp/.X<n>-lock`, o un socket di quel numero fra quelli
#   aperti: nel contenitore Xvfb non riesce a fare il file `/tmp/.X11-unix/X<n>` — la cartella non è di root — e ascolta solo
#   sul socket «astratto», che nel filesystem non si vede: si guarda in `/proc/net/unix`);
# - il comando parte solo quando Xvfb ascolta davvero (al più 60 s; `xvfb-run` da solo aspetta tre secondi e basta, e a
#   macchina carica non bastano). Se non arriva, esce con 97 e lo dice, invece di far girare il comando su uno schermo che non c'è.
# Esce con l'uscita del comando; con 3 se manca `xvfb-run`, con 98 se i cento numeri sono tutti presi.
set -u
ARGOMENTI="-screen 0 1440x900x24"
while [ $# -gt 0 ]; do
	case $1 in
	-s)
		ARGOMENTI=$2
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
	echo "uso: $0 [-s \"argomenti di Xvfb\"] [--] comando [argomenti…]" >&2
	exit 2
}
command -v xvfb-run > /dev/null || {
	echo "Manca xvfb-run" >&2
	exit 3
}

# un socket aperto di questo schermo, astratto (`@/tmp/.X11-unix/X<n>`) o di file (`/tmp/.X11-unix/X<n>`)
in_ascolto() { grep -qE " @?/tmp/\.X11-unix/X$1\$" /proc/net/unix; }

CARTELLA=/tmp/reasonance-schermi
mkdir -p "$CARTELLA"
SCHERMO=
for n in $(seq 200 299); do
	# il descrittore 9 resta aperto per tutto il giro: è lui che tiene preso il numero
	exec 9> "$CARTELLA/$n.lock"
	if flock -n 9 && [ ! -e "/tmp/.X$n-lock" ] && ! in_ascolto "$n"; then
		SCHERMO=$n
		break
	fi
	exec 9>&-
done
[ -n "$SCHERMO" ] || {
	echo "schermo-libero: i numeri da :200 a :299 sono tutti presi" >&2
	exit 98
}
export REASONANCE_SCHERMO=$SCHERMO
echo "schermo-libero: :$SCHERMO" >&2

# `xvfb-run` aspetta tre secondi e poi lancia il comando: qui il comando parte quando Xvfb ascolta davvero
exec xvfb-run -n "$SCHERMO" -s "$ARGOMENTI" bash -c '
	for _ in $(seq 600); do
		grep -qE " @?/tmp/\.X11-unix/X$REASONANCE_SCHERMO\$" /proc/net/unix && exec "$@"
		sleep 0.1
	done
	echo "schermo-libero: Xvfb non è partito su :$REASONANCE_SCHERMO in 60 s" >&2
	exit 97
' _ "$@"
