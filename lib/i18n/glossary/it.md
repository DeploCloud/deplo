# Glossary: Italiano (`it`)

Read it before you write a single `it` message. The English files in `lib/i18n/messages/en/` are
the source; a key exists in every language or falls back to English.

## Never translated

- **App, Environment, Project, deploy**: Deplo's own things. The sentence around them is in Italiano.
- **`{brand}`**: the product name; a white-labelled instance shows its own. Never write "Deplo" in a message.
- **App Store**: the section where Apps are picked, a proper name written exactly "App Store". An entry in it is an **App**; "template" is never used for it in UI copy, only for the permission presets of API tokens, OAuth and MCP.
- **LiveSwap, Rewind, SafeCheck, Instant URL, Move to {brand}**: names of features, for titles and
  explanations. Buttons and menus keep the plain word (Rollback, Redeploy, Generate, Migrations).
- Names of other products (GitHub, GitLab, Cloudflare, Let's Encrypt), code, commands, file paths,
  variable names, URLs, and every ICU placeholder, plural keyword and tag (`{count}`, `one`, `<strong>`).

## Voice

- Informal **tu**, as Italian developer tools do ("Crea la tua prima App"). Imperative for buttons ("Salva", "Aggiungi dominio").
- App, Environment and Project are feminine/masculine like their Italian sense: **l'App** (f.), **l'Environment** (m.), **il Project** (m.), **il deploy** (m.).
- Sentence case for titles, buttons and menu items, like the English source.
- No ellipsis, ever, and no new punctuation the English does not have. Keep the same `<strong>` and
  `<link>` tags around the same words.
- Say it in the user's words: what English avoids (container, Docker, socket, daemon, node, worker,
  reverse proxy, bind mount) every Italiano message avoids too, translated or not.
- Same length as the English where you can: the English copy caps (120 modal, 160 tooltip, 200
  paragraph) apply here with a 30% margin.
- In ICU plurals, keep articulated prepositions inside the branches (`{count, plural, one {sull'App} other {su tutte le # App}}`, never `su {..., one {l'App}}`) and omit `#` after a singular definite article (`one {il file}`, never `one {il # file}`).
- An apostrophe right before `{` or `<` opens an ICU quote and breaks the message: write `dell'App {name}` or `App {name}`, never `dell'{name}`.
- **Buttons and the confirm button of a dialog**: verb + noun, no article ("Crea team", "Elimina App", "Rimuovi destinazione"). A link or a tooltip that points at one definite thing keeps it ("Apri il repository", "Copia l'indirizzo").
- **Dialog titles that ask**: infinitive ("Eliminare il database?", "Rimuovere {name}?").
- **Permission labels**: infinitive ("Gestire i ruoli"), while the button for the same thing is imperative ("Gestisci ruoli").
- **Something that happened (activity log, toast, alert)**: the thing first, then the participle that agrees with it, no "Ha ..." and no participle first: "App {app} creata", "Estensione {name} installata", "3 deploy eliminati". Put the kind before a name so the gender is known: `Database {name} eliminato`, never `{name} eliminato/a`.
- **Status and state words agree with the thing**: App, variabile, estensione, build, pianificazione are feminine; database, server, deploy, backup, cron job, dominio are masculine.
- **Problem, then what to do**: "Questo server è offline. Controlla che la macchina sia accesa e connessa a internet."
- Quotes are “ ”, never straight ones, outside code.
- To tick a box is **selezionare / deselezionare**, never _spuntare_. To click is **fare clic su**, never _cliccare_.
- "Has no effect" is "senza effetto". An alert body names its subject ("L'App risponde di nuovo"): it is read without its title.
- Units are never translated: a fixed one reads as the formatter prints it beside it, MB and GB for disk, memory and log limits in Monitoring and Settings, KiB, MiB and GiB for file sizes.
- A path to a screen uses the labels of this language: Impostazioni → Server.

## Words to avoid

- A translation of App, Environment or Project ("applicazione", "entorno", "Umgebung", "projet",
  "projeto" and the like), and "service" in any form for an App.
- "Container", "Docker" or "daemon" on a screen that is not about them.
- Literal English calques: use **copre / accede a** instead of _raggiunge / arriva a_ (for permissions and scope), **disattivo / attivo** instead of _spento / acceso_ (for toggles and features), **direttamente / sovrascrivendo** instead of _sul posto_ (for _in place_), and **offline / si riavvia** instead of _è giù / va giù / è su / torna su_ (for _is down / is up / comes back up_).
- _spento / acceso_ for anything but a physical machine: an extension, a setting, an email, a cron job is **disattivato / attivo** ("è stata disattivata", "di nuovo attiva").
- _da solo_ next to {brand} or next to a second noun ("{brand} aggiorna questo server da solo" can mean the server alone): write **automaticamente**. "Si installa da sola", with one subject, is fine.
- _distruggere, smontare, buttare_: everything that is deleted is **eliminato**.
- A "senza", "lo", "ne" or "quello" left without its noun: repeat the noun.
- _qui accanto, a lato, qui a fianco_: name the field or the tab.
- _gira_ as a status: the status is **in esecuzione**. "Gira" is fine inside a sentence about a command or a cron job.
- _mandare_ for data, emails and requests: **inviare**. _bloccarsi_ for a crash: **andare in crash**.

## Terms

| English                               | Italiano                                                              |
| ------------------------------------- | --------------------------------------------------------------------- |
| App                                   | App                                                                   |
| Environment                           | Environment                                                           |
| Project                               | Project                                                               |
| deploy (verb)                         | fare il deploy, deploy                                                |
| deploy, deployment (noun)             | deploy (m., invariable)                                               |
| redeploy                              | rifai il deploy                                                       |
| Team                                  | team (m.)                                                             |
| active team                           | team attivo                                                           |
| member                                | membro                                                                |
| role                                  | ruolo                                                                 |
| permission (Capability in code)       | permesso                                                              |
| owner                                 | proprietario                                                          |
| instance                              | istanza                                                               |
| instance admin                        | amministratore dell'istanza                                           |
| server                                | server (m.)                                                           |
| server agent                          | agente del server                                                     |
| folder                                | cartella                                                              |
| domain                                | dominio                                                               |
| certificate                           | certificato                                                           |
| database                              | database (m.)                                                         |
| backup (noun)                         | backup (m.)                                                           |
| back up (verb)                        | fare il backup                                                        |
| restore                               | ripristinare                                                          |
| backup destination                    | destinazione dei backup                                               |
| rollback / roll back                  | rollback / torna a questa versione                                    |
| build (noun, verb)                    | build (f.), fare la build                                             |
| logs                                  | log (m., invariable)                                                  |
| variable                              | variabile                                                             |
| shared variable                       | variabile condivisa                                                   |
| environment variable (generic)        | variabile d'ambiente                                                  |
| secret (a secret value)               | segreto                                                               |
| API token                             | token API                                                             |
| deploy hook                           | deploy hook                                                           |
| webhook                               | webhook                                                               |
| pull request preview                  | anteprima della pull request                                          |
| preview                               | anteprima                                                             |
| App Store (the section)               | App Store (m., l'App Store)                                           |
| an entry in the App Store             | App                                                                   |
| template (token preset)               | template (m.)                                                         |
| one-click App                         | App con un clic                                                       |
| Git connection                        | connessione Git                                                       |
| repository                            | repository (m.)                                                       |
| branch                                | branch (m.)                                                           |
| commit                                | commit                                                                |
| volume                                | volume (m.)                                                           |
| storage                               | archiviazione                                                         |
| disk                                  | disco                                                                 |
| memory (RAM)                          | memoria                                                               |
| CPU                                   | CPU (f.)                                                              |
| monitoring                            | monitoraggio                                                          |
| activity                              | attività                                                              |
| overview                              | panoramica                                                            |
| settings                              | impostazioni                                                          |
| preferences                           | preferenze                                                            |
| account                               | account (m.)                                                          |
| notification                          | notifica                                                              |
| alert                                 | avviso                                                                |
| update (Deplo)                        | aggiornamento                                                         |
| canary release                        | versione canary                                                       |
| developer mode                        | modalità sviluppatore                                                 |
| security update                       | aggiornamento di sicurezza                                            |
| usage report                          | report di utilizzo                                                    |
| passkey                               | passkey (f.)                                                          |
| two-factor authentication             | autenticazione a due fattori                                          |
| two-factor, 2FA (short label)         | 2FA (f.)                                                              |
| password                              | password (f.)                                                         |
| sign in / sign out                    | Accedi / Esci                                                         |
| invite                                | invito, invita                                                        |
| MCP server                            | server MCP                                                            |
| connected client (MCP)                | client connesso                                                       |
| cron job                              | cron job                                                              |
| console                               | console (f.)                                                          |
| health / healthy                      | stato / funzionante                                                   |
| health check                          | health check (m., invariable)                                         |
| compose file                          | file compose (lower case)                                             |
| root directory                        | cartella radice                                                       |
| source (of the code)                  | sorgente (f.)                                                         |
| source (where a thing is from)        | origine                                                               |
| host port                             | porta del server                                                      |
| resource limits                       | limiti di risorse                                                     |
| backup schedule                       | pianificazione di backup                                              |
| viewer (role)                         | lettore                                                               |
| view only                             | solo visualizzazione                                                  |
| payment link                          | link di pagamento                                                     |
| grace period                          | periodo di tolleranza                                                 |
| plain HTTP                            | HTTP non cifrato                                                      |
| strong password                       | password sicura                                                       |
| S3-compatible                         | compatibile con S3                                                    |
| major version                         | versione major                                                        |
| crash                                 | crash, andare in crash                                                |
| live app                              | App online                                                            |
| move code                             | codice di trasferimento                                               |
| by default                            | di default                                                            |
| port                                  | porta                                                                 |
| address (URL, IP)                     | indirizzo                                                             |
| Learn more                            | Scopri di più                                                         |
| hostname                              | hostname (m.)                                                         |
| host (the machine)                    | server, mai "host"                                                    |
| Git host, Git provider                | provider Git                                                          |
| registry                              | registry (m., invariable)                                             |
| label (Traefik, pull request)         | etichetta                                                             |
| primary domain                        | dominio principale                                                    |
| top level                             | livello principale                                                    |
| migration source                      | origine della migrazione                                              |
| takeover, take over                   | presa di controllo, prendere il controllo                             |
| history                               | storico                                                               |
| review (a step)                       | Riepilogo                                                             |
| leftovers                             | residui                                                               |
| activity log                          | registro attività                                                     |
| maintainer                            | maintainer (m.)                                                       |
| security advisory                     | avviso di sicurezza                                                   |
| flaw used in attacks                  | falla già sfruttata in attacchi                                       |
| usage statistics                      | statistiche d'uso                                                     |
| bigger plan                           | piano superiore                                                       |
| basic auth                            | basic auth HTTP                                                       |
| connect (to a server, a network)      | connettersi; collegare is for an account, a repository, a variable    |
| Owner, Member, Viewer (default roles) | Proprietario, Membro, Lettore; a role a team renamed stays as written |
| memory leak                           | memory leak                                                           |

## Actions

| English                   | Italiano                            |
| ------------------------- | ----------------------------------- |
| Save                      | Salva                               |
| Cancel                    | Annulla                             |
| Delete                    | Elimina                             |
| Remove                    | Rimuovi                             |
| Edit                      | Modifica                            |
| Add                       | Aggiungi                            |
| Create                    | Crea                                |
| Rename                    | Rinomina                            |
| Duplicate                 | Duplica                             |
| Copy                      | Copia                               |
| Copied                    | Copiato                             |
| Search                    | Cerca                               |
| Close                     | Chiudi                              |
| Back                      | Indietro                            |
| Next / Continue           | Avanti / Continua                   |
| Done                      | Fatto                               |
| Retry / Try again         | Riprova                             |
| Select all / Unselect all | Seleziona tutto / Deseleziona tutto |
| Import / Export           | Importa / Esporta                   |
| Start / Stop / Restart    | Avvia / Ferma / Riavvia             |
| Enable / Disable          | Attiva / Disattiva                  |
| Turn on / Turn off        | Attiva / Disattiva                  |
| On / Off                  | Attivo / Disattivo                  |
| Destroy                   | Elimina                             |
| Run now                   | Esegui ora                          |
| Test connection           | Testa connessione                   |
| Check (that ...)          | Controlla (che ...)                 |
| Verify (a domain, a code) | Verifica                            |
| Select a ...              | Seleziona un ...                    |
| Pick / Choose a ...       | Scegli un ...                       |
| Clear (a field, a log)    | Svuota                              |
| Clear all (filters)       | Rimuovi tutti                       |
| Clear (a selection)       | Deseleziona                         |
| Upload / Download         | Carica / Scarica                    |

## Status

| English             | Italiano                      |
| ------------------- | ----------------------------- |
| Running             | In esecuzione                 |
| Stopped             | Ferma (App), Fermo (database) |
| Starting / Stopping | Avvio / Arresto               |
| Restarting          | Riavvio                       |
| Building            | Build in corso                |
| Deploying           | Deploy in corso               |
| Queued              | In coda                       |
| Ready / Succeeded   | Pronto (deploy) / Riuscito    |
| Failed / Error      | Non riuscito / Errore         |
| Canceled            | Annullato                     |
| Finished            | Terminato                     |
| Enabled / Disabled  | Attivo / Disattivato          |
| Connecting          | Connessione in corso          |
| Checking            | Controllo                     |
| Provisioning        | In preparazione               |
| {n} of {total}      | {n} di {total}                |
| Oldest first        | Prima i meno recenti          |
| Online / Offline    | Online / Offline              |
| Unhealthy           | Non funzionante               |
| No access to X      | Nessun accesso a X            |
