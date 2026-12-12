# La gabbia degli agenti — proposta (03/11/2026)

> **Superata il 04/11/2026** dalle decisioni del proprietario nello studio del percorso (#368,
> `docs/product/flusso-utente/README.md`): niente gabbia di serie, solo l'ambiente protetto, con un motore nativo per
> sistema (#358); la gabbia larga solo per i progetti che lavorano sul computer (#371). I fatti raccolti qui restano
> validi come ricerca.

Il proprietario: isolare gli agenti (le CLI installate o le API) «in un ambiente isolato che non crei danni», risolvendo
il problema «nella maniera più efficiente possibile (performance per watt)». Tre ricerche dell'agente di ricerca
(Haiku) del 03/11/2026: la verifica del documento del proprietario (`verifica-documento.md`), le gabbie native dei
sistemi e quelle costruite apposta per gli agenti (sotto), i prodotti vicini (`../concorrenti/`).

**Oggi**: tutte le CLI partono autonome, ognuna col suo flag (decisione del 18/07/2026, #204; ribadita dal proprietario
l'08/11/2026: «serve per permettere anche di installare dipendenze senza l'intervento dell'utente»); l'isolamento è
«responsabilità dell'utente» (#239). Fino all'08/11/2026 Codex era chiuso nella cartella del progetto (`workspace-write`,
#209): ora parte in `--yolo` come le altre, perché la gabbia gli impediva le dipendenze globali e le cache in casa.

## Che cosa esiste (fatti)

**Le gabbie che le CLI hanno già**:

- **Claude Code** (`/sandbox`, e `sandbox-runtime` di Anthropic, Apache-2.0, «beta research preview»): Seatbelt su Mac,
  bubblewrap su Linux e WSL2; **Windows nativo senza gabbia** (la documentazione) o «alpha» (il runtime). Scrive solo
  nella cartella e nei temporanei; **legge tutto il computer** salvo ciò che si nega (la documentazione cita `~/.ssh` e
  `~/.aws/credentials` come leggibili se non li si chiude). Rete solo attraverso un proxy con un elenco di domini
  (vuoto di partenza). Protegge da scrittura `.claude`, `.mcp.json`, i file della shell, `.git/hooks`, `.git/config`.
  I server MCP e gli hook girano **fuori** dalla gabbia. Su Ubuntu 24.04 AppArmor blocca bubblewrap senza un profilo.
- **Codex**: sola lettura / `workspace-write` (default) / accesso pieno; Seatbelt su Mac; **bubblewrap + seccomp su
  Linux** dalla 0.115; su Windows tre strade (MXC, utenti dedicati con firewall, token ristretto).
- **Gemini CLI e Qwen Code**: profili Seatbelt su Mac; altrove **docker o podman**; Qwen ha anche una gabbia bubblewrap
  per gli strumenti su Linux.
- **opencode, Qoder**: nessuna gabbia.

**I mattoni dei sistemi**:

- **Linux**: bubblewrap (spazi dei nomi, senza privilegi), **Landlock** (file; la rete solo TCP e dal kernel 6.7),
  seccomp; il crate Rust `landlock` 0.4.7 (ottobre 2026); `birdcage` è archiviato.
- **Mac**: Seatbelt (`sandbox-exec`): **deprecato da Apple ma usato da tutti**, nessuna data di rimozione né sostituto;
  `container` di Apple (una piccola VM per container, macOS 26, solo Apple silicon).
- **Windows**: AppContainer; Windows Sandbox (VM usa e getta, solo Pro/Enterprise, una alla volta); WSL2; **MXC,
  Microsoft Execution Containers**: open source (MIT), un SDK (anche Rust) con un backend per sistema — Windows
  ProcessContainer, **Linux bubblewrap**, **Mac Seatbelt** —, rete negata, a elenco o via proxy; generale disponibilità
  annunciata il 07/10/2026 (dalla stampa); Windows 11 24H2 o successivo; Codex lo usa. Su quanto sia un confine di
  sicurezza le fonti non concordano.

**Le gabbie costruite per gli agenti** (micro macchine virtuali): **Docker Sandboxes** (gratis in locale; rete negata per
default via proxy; le chiavi iniettate dall'esterno; Mac, Windows, Linux con KVM; «più risorse»), **microsandbox**
(Apache-2.0, beta, avvio sotto i 100 ms dichiarato), servizi in cloud (Vercel, E2B, Modal, Daytona).

**Le fughe del 2026** insegnano una cosa: quasi nessuna ha rotto la gabbia; sono passate da file di configurazione
scrivibili dentro la cartella (`.git/config`, `.codex/config.toml`), dal socket di Docker, da un comando «sicuro» che
scriveva dove non doveva («None of the seven disclosed issues broke the sandbox itself», Cloud Security Alliance,
22/07/2026). Una vera, bubblewrap CVE-2026-87766, corretta nella 0.12.0.

**Che cosa manca**: **nessuna misura** di consumo (CPU, RAM, batteria) delle gabbie native; nessuna dimensione del primo
download per nessuna opzione. Vanno misurate da noi.

## La proposta: la gabbia a strati, per costo

1. **Strato 1 — la gabbia della CLI, accesa da Reasonance** (costo ≈ zero): Claude Code con la sua gabbia (scrittura
   nella cartella, letture delle credenziali negate, rete a elenco, niente uscita dalla gabbia «per riprovare»); Codex
   in `workspace-write` con la rete controllata; Gemini e Qwen con il profilo Seatbelt chiuso sul Mac. Dove la CLI non
   ha gabbia (opencode, Qoder; Gemini e Qwen fuori dal Mac; Claude su Windows) si passa allo strato 2.
2. **Strato 2 — la gabbia di Reasonance, uguale per tutte** (costo ≈ zero): l'host di esecuzione avvolge il processo
   della CLI con la gabbia nativa del sistema — bubblewrap + Landlock + seccomp su Linux, Seatbelt sul Mac, MXC o
   AppContainer su Windows — **da valutare MXC come un'unica libreria per i tre sistemi**. Le regole: scrivere solo
   nella cartella del progetto e nei temporanei; **le credenziali negate** (`~/.ssh`, `~/.aws`, `~/.gnupg`, i portachiavi)
   salvo i file di accesso della CLI stessa; **protetti** `.git/hooks`, `.git/config`, i file di configurazione
   dell'agente e della shell; **la rete attraverso un proxy di Reasonance** a elenco (il fornitore dell'AI, i registri dei
   pacchetti), con la prova prima di salvare e il **registro dei tentativi bloccati** detto a parole (il meccanismo è di
   Owlise); mai il socket di Docker.
3. **Strato 3 — l'isolamento forte, a richiesta** (costa RAM): ogni agente nella sua micro macchina virtuale — Docker
   Sandboxes se c'è, `container` di Apple sul Mac, microsandbox — per chi lo chiede e per Reasonance sul server delle
   aziende (#348). **Non costruiamo una nostra macchina virtuale** (la proposta del documento: vedi
   `verifica-documento.md`).

Insieme a **#353** (tornare indietro): la gabbia protegge ciò che sta fuori dal progetto, il ripristino ciò che sta
dentro.

## Le decisioni

- **Rovesciare #239**: la gabbia diventa del prodotto, accesa per default (strati 1 e 2), invece di lasciarla
  all'utente. Resta compatibile con la decisione del 18/07 (#204): l'agente non chiede permessi, ma sta in una gabbia.
- **MXC sì o no** come libreria unica dello strato 2 (licenza MIT, crate Rust; ma Windows 11 24H2+ e dubbi sul confine
  di sicurezza).
- **Da provare prima di tutto**: che la gabbia di Claude Code regga con le CLI lanciate in modalità autonoma; quanto
  costa ogni strato su un PC vecchio e su uno nuovo (CPU, RAM, batteria, primo avvio); che le CLI funzionino ancora
  (accesso, `npm install`, git) dentro la gabbia.

## Fonti principali

[Claude Code sandboxing](https://code.claude.com/docs/en/sandboxing) · [Anthropic, 20/10/2025](https://www.anthropic.com/engineering/claude-code-sandboxing)
· [sandbox-runtime](https://github.com/anthropic-experimental/sandbox-runtime) · [Codex sandboxing](https://learn.chatgpt.com/docs/sandboxing)
· [Codex su Windows](https://learn.chatgpt.com/docs/windows/windows-sandbox) · [Gemini CLI sandbox](https://geminicli.com/docs/cli/sandbox)
· [Qwen Code sandbox](https://qwenlm.github.io/qwen-code-docs/en/users/features/sandbox) · [Landlock](https://man7.org/linux/man-pages/man7/landlock.7.html)
· [bubblewrap](https://github.com/containers/bubblewrap) · [sandbox-exec deprecato, apple/containerization#737](https://github.com/apple/containerization/issues/737)
· [apple/container](https://github.com/apple/container) · [MXC](https://github.com/microsoft/mxc) e [Microsoft Learn](https://learn.microsoft.com/en-us/windows/apps/develop/mxc/)
· [Docker Sandboxes](https://docs.docker.com/ai/sandboxes/architecture/) · [microsandbox](https://github.com/microsandbox/microsandbox)
· [Pillar Security, le fughe di luglio](https://www.pillar.security/blog/the-week-of-sandbox-escapes) · [CSA, 22/07/2026](https://labs.cloudsecurityalliance.org/research/csa-research-note-ai-coding-agent-sandbox-escapes-20260722-c/)
