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
- **die App**, **das Environment**, **das Project**, **das Deployment**; the verb is **deployen**. The noun is never
  "der Deploy" or "Deploys": _Deploy_ stands alone only inside a compound (Deploy-Hook, Deploy-Quelle, Auto-Deploy).
- Neuter: **das Token**, **das Secret**, **das Tag**, **das Timeout**, **das Image**, **das Log**, **das Volume**, **das Backup**,
  **das Replikat**. Masculine: **der Build**, **der Commit**, **der Branch**, **der Health-Check**, **der Passkey**, **der Pull Request**.
- Sentence case for titles, buttons and menu items, like the English source.
- No ellipsis, ever, and only the normal hyphen "-", never a long dash. Keep the same `<strong>` and `<link>` tags around
  the same words.
- Quotes are „ “, never straight ones. A button, tab, field or switch named in a sentence goes in them, with its exact
  German label: Klicke auf „Deployen“. Inside `<strong>` or a link, and for a path like Einstellungen → Sicherheit, no quotes.
- **Activity lines are a log**: what was touched, then a participle ("Domain {domain} hinzugefügt"). Never "Hat ... hinzugefügt"
  or "Du hast". What is still going on is "wird ...", a failure "... fehlgeschlagen: {error}".
- An App **wird gebaut** and **wird deployt**, it does not "bauen" or "deployen" by itself.
- The object of a verb in front, the verb at the end, but never a whole clause between the two halves of a separable verb:
  "Schalte den Schalter ein, um ...", not "Schalte den Schalter, um ..., ein".
- Imperatives keep their -e where the verb asks for it: "Versuche es erneut", "Prüfe", "Öffne".
- "Leave it empty to" is "Leer lassen, um ..." in a hint and "Lass das Feld leer, um ..." in a full sentence, never "Leer bedeutet".
- "No X yet" is "Noch keine X". "What to do" is "Was du tun kannst". "matches the search and filters" is
  "passt zur aktuellen Suche und zu den Filtern".
- Say it in the user's words: what English avoids (container, Docker, socket, daemon, node, worker,
  reverse proxy, bind mount) every Deutsch message avoids too, translated or not.
- Same length as the English where you can: the English copy caps (120 modal, 160 tooltip, 200
  paragraph) apply here with a 30% margin.
- In ICU plurals, always include a `one` branch when the verb or pronoun changes (`one {# läuft} other {# laufen}`) and omit `#` after a singular definite article (`one {die App}`, never `one {die # App}`). Git tags are neuter (**das Tag**, not _der Tag_).
- An alert body names its subject ("Die App antwortet wieder"): it is read without its title.
- "Has no effect" is "ohne Wirkung". Minutes are "Min.", a percentage is "80 %" with a no-break space.
- Units are never translated: a fixed one reads as the formatter prints it beside it, MB and GB for disk, memory and log limits in Monitoring and Settings, KiB, MiB and GiB for file sizes.
- A path to a screen uses the labels of this language: Einstellungen → Server.

## Words to avoid

- A translation of App, Environment or Project ("applicazione", "entorno", "Umgebung", "projet",
  "projeto" and the like), and "service" in any form for an App.
- "Container", "Docker" or "daemon" on a screen that is not about them, and "Host" for a server (a Git host stays Git-Host).
- _Replik_, _Zustandsprüfung_, _Speicherlimit_, _Eigentum_, _Abbau_, _zerstören_, _rotieren_, _Benutzerdefiniert_, _heikel_, _Herkunft_ (of a
  variable): the word in use is in the tables below.
- Literal English calques: use **gilt für / Zugriff auf** instead of _reicht in / erreicht_ (for permissions and scope), **Wenn ausgeschaltet / Ist das aus** instead of bare _Aus ..._ at the start of a sentence, **speichert Backups** instead of _hält Backups_, and **online / startet neu** instead of _oben / kommt zurück_.

## Terms

| English                               | Deutsch                                                               |
| ------------------------------------- | --------------------------------------------------------------------- |
| App                                   | App                                                                   |
| Environment                           | Environment                                                           |
| Project                               | Project                                                               |
| deploy (verb)                         | deployen                                                              |
| deploy, deployment (noun)             | Deployment (n.), Deployments                                          |
| redeploy                              | erneut deployen                                                       |
| redeploy (noun)                       | erneutes Deployment                                                   |
| auto-deploy                           | Auto-Deploy                                                           |
| deploy source                         | Deploy-Quelle                                                         |
| production deployment                 | Produktions-Deployment; Production: die Produktion                    |
| Team                                  | Team (n.)                                                             |
| active team                           | aktives Team                                                          |
| member                                | Mitglied                                                              |
| role                                  | Rolle                                                                 |
| permission (Capability in code)       | Berechtigung                                                          |
| owner                                 | Inhaber                                                               |
| ownership                             | Inhaberschaft                                                         |
| instance                              | Instanz                                                               |
| instance admin                        | Instanz-Admin                                                         |
| server                                | Server (m.)                                                           |
| host (the machine), host port         | Server, Server-Port                                                   |
| dedicated / shared IP                 | dedizierte / geteilte IP                                              |
| build fallback                        | Ersatz-Build-Server                                                   |
| server agent                          | Server-Agent                                                          |
| folder                                | Ordner                                                                |
| domain                                | Domain (f.)                                                           |
| certificate                           | Zertifikat                                                            |
| database                              | Datenbank                                                             |
| backup (noun)                         | Backup (n.)                                                           |
| back up (verb)                        | sichern                                                               |
| restore                               | wiederherstellen                                                      |
| backup destination                    | Backup-Ziel                                                           |
| rollback / roll back                  | Rollback / auf diese Version zurück                                   |
| kept (backups, runs, versions)        | aufbewahrt, aufbewahren                                               |
| build (noun, verb)                    | Build (m.), bauen                                                     |
| logs                                  | Logs                                                                  |
| health check                          | Health-Check (m.)                                                     |
| replica                               | Replikat (n.), Replikate                                              |
| restart loop                          | Neustartschleife                                                      |
| timeout                               | Timeout (n.)                                                          |
| image                                 | Image (n.)                                                            |
| tag (Git, image)                      | Tag (n.)                                                              |
| variable                              | Variable                                                              |
| shared variable                       | geteilte Variable                                                     |
| unlink (a shared variable)            | Verknüpfung lösen                                                     |
| source (of a variable)                | Quelle                                                                |
| environment variable (generic)        | Umgebungsvariable                                                     |
| secret (a secret value)               | Secret (n.)                                                           |
| API token                             | API-Token (n.), API-Tokens                                            |
| sensitive (permission)                | sensibel                                                              |
| deploy hook                           | Deploy-Hook                                                           |
| webhook                               | Webhook                                                               |
| pull request preview                  | Pull-Request-Vorschau                                                 |
| preview                               | Vorschau                                                              |
| App Store (the section)               | App Store (der App Store)                                             |
| an entry in the App Store             | App                                                                   |
| template (token preset)               | Vorlage                                                               |
| one-click App                         | App mit einem Klick                                                   |
| Git connection                        | Git-Verbindung                                                        |
| repository                            | Repository (n.)                                                       |
| branch                                | Branch (m.)                                                           |
| commit                                | Commit                                                                |
| volume                                | Volume (n.)                                                           |
| storage                               | Speicher                                                              |
| disk                                  | Festplatte                                                            |
| memory (RAM)                          | Arbeitsspeicher                                                       |
| memory limit / reservation            | RAM-Limit / RAM-Reservierung                                          |
| CPU                                   | CPU (f.)                                                              |
| monitoring                            | Monitoring                                                            |
| activity                              | Aktivität                                                             |
| overview                              | Übersicht                                                             |
| settings                              | Einstellungen                                                         |
| preferences                           | Einstellungen (persönlich)                                            |
| account                               | Konto                                                                 |
| notification                          | Benachrichtigung                                                      |
| alert                                 | Warnung                                                               |
| update (Deplo)                        | Update (n.)                                                           |
| canary release                        | Canary-Version                                                        |
| developer mode                        | Entwicklermodus                                                       |
| security update                       | Sicherheitsupdate                                                     |
| usage report                          | Nutzungsbericht                                                       |
| passkey                               | Passkey (m.)                                                          |
| two-factor authentication             | Zwei-Faktor-Authentifizierung; as a short label 2FA                   |
| password                              | Passwort                                                              |
| credentials                           | Zugangsdaten; one basic auth login: Zugang                            |
| sign in / sign out                    | Anmelden / Abmelden                                                   |
| invite                                | Einladung, einladen                                                   |
| MCP server                            | MCP-Server                                                            |
| connected client (MCP)                | verbundener Client                                                    |
| cron job                              | Cronjob                                                               |
| console                               | Konsole                                                               |
| health / healthy / unhealthy          | Zustand / fehlerfrei / fehlerhaft                                     |
| port                                  | Port                                                                  |
| read-only                             | Schreibgeschützt (a file or volume), Nur Lesezugriff (a permission)   |
| from scratch                          | von Grund auf                                                         |
| address (URL, IP)                     | Adresse                                                               |
| Learn more                            | Mehr erfahren                                                         |
| plan (Origin)                         | Tarif                                                                 |
| staff account                         | Mitarbeiterkonto                                                      |
| service (Compose)                     | Dienst                                                                |
| image reference                       | Image-Referenz                                                        |
| traffic                               | Traffic (visitors, usage); Datenverkehr for what a connection carries |
| network                               | Netzwerk, never Netz                                                  |
| installer                             | Installer                                                             |
| suspended, suspension                 | gesperrt, Sperre                                                      |
| unusable                              | nicht nutzbar                                                         |
| uptime                                | Betriebszeit                                                          |
| runtime                               | Runtime                                                               |
| top level                             | oberste Ebene                                                         |
| security advisory                     | Sicherheitshinweis                                                    |
| flaw used in attacks                  | Lücke, die schon für Angriffe genutzt wird                            |
| release notes                         | Versionshinweise                                                      |
| given to                              | Vergeben an                                                           |
| connection string                     | Verbindungs-String                                                    |
| {brand} host                          | {brand}-Server; in a sentence "der Server von {brand}"                |
| Owner, Member, Viewer (default roles) | Inhaber, Mitglied, Betrachter; a role a team renamed stays as written |

## Actions

| English                   | Deutsch                                                               |
| ------------------------- | --------------------------------------------------------------------- |
| Save                      | Speichern                                                             |
| Cancel                    | Abbrechen                                                             |
| Delete                    | Löschen                                                               |
| Remove                    | Entfernen                                                             |
| Edit                      | Bearbeiten                                                            |
| Add                       | Hinzufügen                                                            |
| Create                    | Erstellen                                                             |
| Rename                    | Umbenennen                                                            |
| Duplicate                 | Duplizieren                                                           |
| Copy                      | Kopieren                                                              |
| Copied                    | Kopiert                                                               |
| Search, Search X          | Suchen, X suchen; "durchsuchen" only for logs, docs and the App Store |
| Select a X (placeholder)  | X auswählen                                                           |
| Close                     | Schließen                                                             |
| Back                      | Zurück                                                                |
| Next / Continue           | Weiter                                                                |
| Done                      | Fertig                                                                |
| Retry / Try again         | Erneut versuchen                                                      |
| Select all / Unselect all | Alle auswählen / Auswahl aufheben                                     |
| Import / Export           | Importieren / Exportieren                                             |
| Start / Stop / Restart    | Starten / Stoppen / Neu starten                                       |
| Enable / Disable          | Aktivieren / Deaktivieren                                             |
| Turn on / Turn off        | Einschalten / Ausschalten; 2FA and MCP: Aktivieren / Deaktivieren     |
| Transfer                  | Übertragen                                                            |
| Generate                  | Generieren                                                            |
| Rotate                    | Erneuern (password), Neu erzeugen (URL, token)                        |
| Unlink / Disconnect       | Verknüpfung lösen / Trennen                                           |
| Clear (a selection)       | Auswahl aufheben                                                      |
| Custom (a preset)         | Individuell; "custom X" is "eigenes X" (Eigenes Image)                |
| Leave anyway              | Trotzdem verlassen                                                    |
| Read the docs             | Dokumentation lesen                                                   |
| Upload / Download         | Hochladen / Herunterladen; the noun is Upload / Download              |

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
| Not set             | Nicht festgelegt        |
| No access to X      | Kein Zugriff auf X      |
