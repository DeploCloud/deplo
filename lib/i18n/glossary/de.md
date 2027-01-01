# Glossary: Deutsch (`de`)

Read it before you write a single `de` message. The English files in `lib/i18n/messages/en/` are
the source; a key exists in every language or falls back to English.

## Never translated

- **App, Environment, Project, deploy**: Deplo's own things. The sentence around them is in Deutsch.
- **`{brand}`**: the product name; a white-labelled instance shows its own. Never write "Deplo" in a message.
- **App Store**: the section where Apps are picked, a proper name written exactly "App Store". An entry in it is an **App**; "Vorlage" is never used for it in UI copy, only for the permission presets of API tokens, OAuth and MCP.
- **LiveSwap, Rewind, SafeCheck, Instant URL, Move to {brand}**: names of features, for titles and
  explanations. Buttons and menus keep the plain word (Rollback, Redeploy, Generate, Migrations).
- Names of other products (GitHub, GitLab, Cloudflare, Let's Encrypt), code, commands, file paths,
  variable names, URLs, and every ICU placeholder, plural keyword and tag (`{count}`, `one`, `<strong>`).

## Voice

- Informal **du**, lowercase ("Erstelle deine erste App"). Buttons are infinitives ("Speichern", "Domain hinzufügen"). Compound with a hyphen when one half stays English ("Deploy-Hook", "App-Einstellungen").
- **die App**, **das Environment**, **das Project**, **das Deployment**; the verb is **deployen**.
- Sentence case for titles, buttons and menu items, like the English source.
- No ellipsis, ever, and no new punctuation the English does not have. Keep the same `<strong>` and
  `<link>` tags around the same words.
- Say it in the user's words: what English avoids (container, Docker, socket, daemon, node, worker,
  reverse proxy, bind mount) every Deutsch message avoids too, translated or not.
- Same length as the English where you can: the English copy caps (120 modal, 160 tooltip, 200
  paragraph) apply here with a 30% margin.
- In ICU plurals, always include a `one` branch when the verb or pronoun changes (`one {# läuft} other {# laufen}`) and omit `#` after a singular definite article (`one {die App}`, never `one {die # App}`). Git tags are neuter (**das Tag**, not _der Tag_).

## Words to avoid

- A translation of App, Environment or Project ("applicazione", "entorno", "Umgebung", "projet",
  "projeto" and the like), and "service" in any form for an App.
- "Container", "Docker" or "daemon" on a screen that is not about them.
- Literal English calques: use **gilt für / Zugriff auf** instead of _reicht in / erreicht_ (for permissions and scope), **Wenn ausgeschaltet / Ist das aus** instead of bare _Aus ..._ at the start of a sentence, **speichert Backups** instead of _hält Backups_, and **online / startet neu** instead of _oben / kommt zurück_.

## Terms

| English                         | Deutsch                             |
| ------------------------------- | ----------------------------------- |
| App                             | App                                 |
| Environment                     | Environment                         |
| Project                         | Project                             |
| deploy (verb)                   | deployen                            |
| deploy, deployment (noun)       | Deployment (n.), Deployments        |
| redeploy                        | erneut deployen                     |
| Team                            | Team (n.)                           |
| active team                     | aktives Team                        |
| member                          | Mitglied                            |
| role                            | Rolle                               |
| permission (Capability in code) | Berechtigung                        |
| owner                           | Inhaber                             |
| instance                        | Instanz                             |
| instance admin                  | Instanz-Admin                       |
| server                          | Server (m.)                         |
| server agent                    | Server-Agent                        |
| folder                          | Ordner                              |
| domain                          | Domain (f.)                         |
| certificate                     | Zertifikat                          |
| database                        | Datenbank                           |
| backup (noun)                   | Backup (n.)                         |
| back up (verb)                  | sichern                             |
| restore                         | wiederherstellen                    |
| backup destination              | Backup-Ziel                         |
| rollback / roll back            | Rollback / auf diese Version zurück |
| build (noun, verb)              | Build (m.), bauen                   |
| logs                            | Logs                                |
| variable                        | Variable                            |
| shared variable                 | geteilte Variable                   |
| environment variable (generic)  | Umgebungsvariable                   |
| secret (a secret value)         | Secret (n.)                         |
| API token                       | API-Token                           |
| deploy hook                     | Deploy-Hook                         |
| webhook                         | Webhook                             |
| pull request preview            | Pull-Request-Vorschau               |
| preview                         | Vorschau                            |
| App Store (the section)         | App Store (der App Store)           |
| an entry in the App Store       | App                                 |
| template (token preset)         | Vorlage                             |
| one-click App                   | App mit einem Klick                 |
| Git connection                  | Git-Verbindung                      |
| repository                      | Repository (n.)                     |
| branch                          | Branch (m.)                         |
| commit                          | Commit                              |
| volume                          | Volume (n.)                         |
| storage                         | Speicher                            |
| disk                            | Festplatte                          |
| memory (RAM)                    | Arbeitsspeicher                     |
| CPU                             | CPU (f.)                            |
| monitoring                      | Monitoring                          |
| activity                        | Aktivität                           |
| overview                        | Übersicht                           |
| settings                        | Einstellungen                       |
| preferences                     | Einstellungen (persönlich)          |
| account                         | Konto                               |
| notification                    | Benachrichtigung                    |
| alert                           | Warnung                             |
| update (Deplo)                  | Update (n.)                         |
| canary release                  | Canary-Version                      |
| developer mode                  | Entwicklermodus                     |
| security update                 | Sicherheitsupdate                   |
| usage report                    | Nutzungsbericht                     |
| passkey                         | Passkey (m.)                        |
| two-factor authentication       | Zwei-Faktor-Authentifizierung       |
| password                        | Passwort                            |
| sign in / sign out              | Anmelden / Abmelden                 |
| invite                          | Einladung, einladen                 |
| MCP server                      | MCP-Server                          |
| connected client (MCP)          | verbundener Client                  |
| cron job                        | Cronjob                             |
| console                         | Konsole                             |
| health / healthy                | Zustand / fehlerfrei                |
| port                            | Port                                |
| address (URL, IP)               | Adresse                             |
| Learn more                      | Mehr erfahren                       |

## Actions

| English                   | Deutsch                           |
| ------------------------- | --------------------------------- |
| Save                      | Speichern                         |
| Cancel                    | Abbrechen                         |
| Delete                    | Löschen                           |
| Remove                    | Entfernen                         |
| Edit                      | Bearbeiten                        |
| Add                       | Hinzufügen                        |
| Create                    | Erstellen                         |
| Rename                    | Umbenennen                        |
| Duplicate                 | Duplizieren                       |
| Copy                      | Kopieren                          |
| Copied                    | Kopiert                           |
| Search                    | Suchen                            |
| Close                     | Schließen                         |
| Back                      | Zurück                            |
| Next / Continue           | Weiter                            |
| Done                      | Fertig                            |
| Retry / Try again         | Erneut versuchen                  |
| Select all / Unselect all | Alle auswählen / Auswahl aufheben |
| Import / Export           | Importieren / Exportieren         |
| Start / Stop / Restart    | Starten / Stoppen / Neu starten   |
| Enable / Disable          | Aktivieren / Deaktivieren         |
| Upload / Download         | Hochladen / Herunterladen         |

## Status

| English             | Deutsch                 |
| ------------------- | ----------------------- |
| Running             | Läuft                   |
| Stopped             | Gestoppt                |
| Starting / Stopping | Startet / Stoppt        |
| Restarting          | Startet neu             |
| Building            | Build läuft             |
| Deploying           | Wird deployt            |
| Queued              | In der Warteschlange    |
| Ready / Succeeded   | Bereit / Erfolgreich    |
| Failed / Error      | Fehlgeschlagen / Fehler |
| Canceled            | Abgebrochen             |
| Online / Offline    | Online / Offline        |
| Unhealthy           | Fehlerhaft              |
