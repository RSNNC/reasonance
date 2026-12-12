#!/bin/bash
# Un `bwrap` che non chiude niente: lancia il programma che gli si chiede senza spazio dei nomi. Serve solo dentro lo spazio dei
# nomi senza root dei contenitori di sviluppo (`webkit-nello-spazio.sh`, HANDOFF §4): lì il vero `bwrap` non può mappare gli utenti,
# e glycin (il caricatore di immagini di GTK 4 e di gdk-pixbuf) se ne serve per ogni icona: GTK si ferma con un'asserzione appena
# un dialogo (il selettore di cartelle) ne carica una. Su un computer vero questo file non c'è e si usa il bwrap vero.
# Una riga di `bwrap` è: [opzioni] programma [argomenti]; qui si saltano le opzioni (ognuna col suo numero di argomenti).
while [ $# -gt 0 ]; do
	case "$1" in
		--unshare-all | --die-with-parent | --clearenv | --new-session) shift ;;
		--chdir | --dev | --tmpfs | --seccomp | --dbus-fd | --proc | --unsetenv | --uid | --gid | --hostname) shift 2 ;;
		--ro-bind | --ro-bind-try | --bind | --bind-try | --symlink | --setenv | --dev-bind | --dev-bind-try) shift 3 ;;
		--) shift; break ;;
		--*) shift ;;
		*) break ;;
	esac
done
exec "$@"
