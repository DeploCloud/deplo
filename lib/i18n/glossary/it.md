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

## Words to avoid

- A translation of App, Environment or Project ("applicazione", "entorno", "Umgebung", "projet",
  "projeto" and the like), and "service" in any form for an App.
- "Container", "Docker" or "daemon" on a screen that is not about them.
- Literal English calques: use **copre / accede a** instead of _raggiunge / arriva a_ (for permissions and scope), **disattivo / attivo** instead of _spento / acceso_ (for toggles and features), **direttamente / sovrascrivendo** instead of _sul posto_ (for _in place_), and **offline / si riavvia** instead of _è giù / torna su_ (for _is down / comes back up_).

## Terms

| English                         | Italiano                           |
| ------------------------------- | ---------------------------------- |
| App                             | App                                |
| Environment                     | Environment                        |
| Project                         | Project                            |
| deploy (verb)                   | fare il deploy, deploy             |
| deploy, deployment (noun)       | deploy (m., invariable)            |
| redeploy                        | rifai il deploy                    |
| Team                            | team (m.)                          |
| active team                     | team attivo                        |
| member                          | membro                             |
| role                            | ruolo                              |
| permission (Capability in code) | permesso                           |
| owner                           | proprietario                       |
| instance                        | istanza                            |
| instance admin                  | amministratore dell'istanza        |
| server                          | server (m.)                        |
| server agent                    | agente del server                  |
| folder                          | cartella                           |
| domain                          | dominio                            |
| certificate                     | certificato                        |
| database                        | database (m.)                      |
| backup (noun)                   | backup (m.)                        |
| back up (verb)                  | fare il backup                     |
| restore                         | ripristinare                       |
| backup destination              | destinazione dei backup            |
| rollback / roll back            | rollback / torna a questa versione |
| build (noun, verb)              | build (f.), fare la build          |
| logs                            | log (m., invariable)               |
| variable                        | variabile                          |
| shared variable                 | variabile condivisa                |
| environment variable (generic)  | variabile d'ambiente               |
| secret (a secret value)         | segreto                            |
| API token                       | token API                          |
| deploy hook                     | deploy hook                        |
| webhook                         | webhook                            |
| pull request preview            | anteprima della pull request       |
| preview                         | anteprima                          |
| App Store (the section)         | App Store (m., l'App Store)        |
| an entry in the App Store       | App                                |
| template (token preset)         | template (m.)                      |
| one-click App                   | App con un clic                    |
| Git connection                  | connessione Git                    |
| repository                      | repository (m.)                    |
| branch                          | branch (m.)                        |
| commit                          | commit                             |
| volume                          | volume (m.)                        |
| storage                         | archiviazione                      |
| disk                            | disco                              |
| memory (RAM)                    | memoria                            |
| CPU                             | CPU (f.)                           |
| monitoring                      | monitoraggio                       |
| activity                        | attività                           |
| overview                        | panoramica                         |
| settings                        | impostazioni                       |
| preferences                     | preferenze                         |
| account                         | account (m.)                       |
| notification                    | notifica                           |
| alert                           | avviso                             |
| update (Deplo)                  | aggiornamento                      |
| canary release                  | versione canary                    |
| developer mode                  | modalità sviluppatore              |
| security update                 | aggiornamento di sicurezza         |
| usage report                    | report di utilizzo                 |
| passkey                         | passkey (f.)                       |
| two-factor authentication       | autenticazione a due fattori       |
| password                        | password (f.)                      |
| sign in / sign out              | Accedi / Esci                      |
| invite                          | invito, invita                     |
| MCP server                      | server MCP                         |
| connected client (MCP)          | client connesso                    |
| cron job                        | cron job                           |
| console                         | console (f.)                       |
| health / healthy                | stato / funzionante                |
| port                            | porta                              |
| address (URL, IP)               | indirizzo                          |
| Learn more                      | Scopri di più                      |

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
| Upload / Download         | Carica / Scarica                    |

## Status

| English             | Italiano              |
| ------------------- | --------------------- |
| Running             | In esecuzione         |
| Stopped             | Ferma                 |
| Starting / Stopping | Avvio / Arresto       |
| Restarting          | Riavvio               |
| Building            | Build in corso        |
| Deploying           | Deploy in corso       |
| Queued              | In coda               |
| Ready / Succeeded   | Pronta / Riuscito     |
| Failed / Error      | Non riuscito / Errore |
| Canceled            | Annullato             |
| Online / Offline    | Online / Offline      |
| Unhealthy           | Non funzionante       |
