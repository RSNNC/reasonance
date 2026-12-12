// La vita di un finto server (`finto-modello.mjs`, `finto-gemini.mjs`), uguale per tutti e due (#380). Le prove dell'app vera
// ne accendono uno per volta sulla sua porta, che è una sola (`wdio.conf.js` la scrive nelle case di prova delle CLI): un
// finto che resta acceso dopo la prova che l'ha acceso occupa la porta, e il finto della prova dopo non parte, senza dire
// niente, mentre la prova parla con quello vecchio. Qui tre cose, ciascuna per una causa vera:
// - la porta occupata si dice e il processo esce con 3, invece di morire in silenzio (`stdio: 'ignore'` nasconde l'errore);
// - SIGTERM chiude il server e poi esce, così chi aspetta l'uscita sa che la porta si è liberata;
// - se chi l'ha acceso non c'è più (`FINTO_PADRE`: la prova finita male, un `timeout` che chiude il programma delle prove
//   senza i suoi figli) il finto se ne va da solo: prima `notifiche.e2e.js` ne lasciava uno acceso per 280 secondi, proprio
//   nei giri in cui `ripristino.e2e.js` doveva avere la porta.
export function vitaDelFinto(server, nome, porta) {
	server.on('error', (e) => {
		console.error(
			e.code === 'EADDRINUSE'
				? `${nome}: la porta ${porta} è già occupata da un altro finto server`
				: `${nome}: ${e.message}`
		);
		process.exit(e.code === 'EADDRINUSE' ? 3 : 1);
	});
	const esci = () => {
		server.close(() => process.exit(0));
		setTimeout(() => process.exit(0), 1000).unref(); // le connessioni aperte non trattengono chi se ne va
	};
	process.on('SIGTERM', esci);
	process.on('SIGINT', esci);
	const padre = Number(process.env.FINTO_PADRE);
	if (padre)
		setInterval(() => {
			try {
				process.kill(padre, 0);
			} catch {
				esci();
			}
		}, 1000).unref();
}
