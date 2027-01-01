# Glossary: Français (`fr`)

Read it before you write a single `fr` message. The English files in `lib/i18n/messages/en/` are
the source; a key exists in every language or falls back to English.

## Never translated

- **App, Environment, Project, deploy**: Deplo's own things. The sentence around them is in Français.
- **`{brand}`**: the product name; a white-labelled instance shows its own. Never write "Deplo" in a message.
- **App Store**: the section where Apps are picked, a proper name written exactly "App Store". An entry in it is an **App**; "modèle" is never used for it in UI copy, only for the permission presets of API tokens, OAuth and MCP.
- **LiveSwap, Rewind, SafeCheck, Instant URL, Move to {brand}**: names of features, for titles and
  explanations. Buttons and menus keep the plain word (Rollback, Redeploy, Generate, Migrations).
- Names of other products (GitHub, GitLab, Cloudflare, Let's Encrypt), code, commands, file paths,
  variable names, URLs, and every ICU placeholder, plural keyword and tag (`{count}`, `one`, `<strong>`).

## Voice

- Formal **vous** ("Créez votre première App"). Infinitive for buttons ("Enregistrer", "Ajouter un domaine"). A no-break space (U+00A0) before `:` `;` `!` `?`, so the mark never wraps alone onto a new line.
- **l'App** (f.), **l'Environment** (m.), **le Project**, **le deploy**.
- Sentence case for titles, buttons and menu items, like the English source.
- No ellipsis, ever, and no new punctuation the English does not have. Keep the same `<strong>` and
  `<link>` tags around the same words.
- Say it in the user's words: what English avoids (container, Docker, socket, daemon, node, worker,
  reverse proxy, bind mount) every Français message avoids too, translated or not.
- Same length as the English where you can: the English copy caps (120 modal, 160 tooltip, 200
  paragraph) apply here with a 30% margin.
- In ICU plurals, omit `#` after a singular definite article or possessive (`one {son serveur}`, never `one {son # serveur}`), and agree verbs and participles inside the plural/select branches (`one {cesse} other {cessent}`, `mem {mémoire revenue}`). Pluralize **Apps** (`les Apps`) and keep **build** masculine (`le build`).

## Words to avoid

- A translation of App, Environment or Project ("applicazione", "entorno", "Umgebung", "projet",
  "projeto" and the like), and "service" in any form for an App.
- "Container", "Docker" or "daemon" on a screen that is not about them.
- Literal English calques: use **couvre / accéder à / joindre** instead of _atteint / atteindre_ (for permissions, scope and network reach), **directement** instead of _sur place_ (for _in place_), and **capture** instead of _photographier_ (for _screenshot_). Keep glossary terms consistent (**sauvegarde**, **jeton**, **supervision**, **deploy**).

## Terms

| English                         | Français                           |
| ------------------------------- | ---------------------------------- |
| App                             | App                                |
| Environment                     | Environment                        |
| Project                         | Project                            |
| deploy (verb)                   | faire un deploy                    |
| deploy, deployment (noun)       | deploy (m.), deploys               |
| redeploy                        | refaire le deploy                  |
| Team                            | équipe (f.)                        |
| active team                     | équipe active                      |
| member                          | membre                             |
| role                            | rôle                               |
| permission (Capability in code) | autorisation                       |
| owner                           | propriétaire                       |
| instance                        | instance                           |
| instance admin                  | administrateur de l'instance       |
| server                          | serveur                            |
| server agent                    | agent du serveur                   |
| folder                          | dossier                            |
| domain                          | domaine                            |
| certificate                     | certificat                         |
| database                        | base de données                    |
| backup (noun)                   | sauvegarde                         |
| back up (verb)                  | sauvegarder                        |
| restore                         | restaurer                          |
| backup destination              | destination des sauvegardes        |
| rollback / roll back            | rollback / revenir à cette version |
| build (noun, verb)              | build (m.), compiler               |
| logs                            | logs                               |
| variable                        | variable                           |
| shared variable                 | variable partagée                  |
| environment variable (generic)  | variable d'environnement           |
| secret (a secret value)         | secret                             |
| API token                       | jeton d'API                        |
| deploy hook                     | deploy hook                        |
| webhook                         | webhook                            |
| pull request preview            | aperçu de la pull request          |
| preview                         | aperçu                             |
| App Store (the section)         | App Store (m., l'App Store)        |
| an entry in the App Store       | App                                |
| template (token preset)         | modèle                             |
| one-click App                   | App en un clic                     |
| Git connection                  | connexion Git                      |
| repository                      | dépôt                              |
| branch                          | branche                            |
| commit                          | commit                             |
| volume                          | volume                             |
| storage                         | stockage                           |
| disk                            | disque                             |
| memory (RAM)                    | mémoire                            |
| CPU                             | CPU (m.)                           |
| monitoring                      | supervision                        |
| activity                        | activité                           |
| overview                        | vue d'ensemble                     |
| settings                        | paramètres                         |
| preferences                     | préférences                        |
| account                         | compte                             |
| notification                    | notification                       |
| alert                           | alerte                             |
| update (Deplo)                  | mise à jour                        |
| canary release                  | version canary                     |
| developer mode                  | mode développeur                   |
| security update                 | mise à jour de sécurité            |
| usage report                    | rapport d'utilisation              |
| passkey                         | clé d'accès                        |
| two-factor authentication       | authentification à deux facteurs   |
| password                        | mot de passe                       |
| sign in / sign out              | Se connecter / Se déconnecter      |
| invite                          | invitation, inviter                |
| MCP server                      | serveur MCP                        |
| connected client (MCP)          | client connecté                    |
| cron job                        | tâche cron                         |
| console                         | console                            |
| health / healthy                | état / opérationnel                |
| port                            | port                               |
| address (URL, IP)               | adresse                            |
| Learn more                      | En savoir plus                     |

## Actions

| English                   | Français                                |
| ------------------------- | --------------------------------------- |
| Save                      | Enregistrer                             |
| Cancel                    | Annuler                                 |
| Delete                    | Supprimer                               |
| Remove                    | Retirer                                 |
| Edit                      | Modifier                                |
| Add                       | Ajouter                                 |
| Create                    | Créer                                   |
| Rename                    | Renommer                                |
| Duplicate                 | Dupliquer                               |
| Copy                      | Copier                                  |
| Copied                    | Copié                                   |
| Search                    | Rechercher                              |
| Close                     | Fermer                                  |
| Back                      | Retour                                  |
| Next / Continue           | Suivant / Continuer                     |
| Done                      | Terminé                                 |
| Retry / Try again         | Réessayer                               |
| Select all / Unselect all | Tout sélectionner / Tout désélectionner |
| Import / Export           | Importer / Exporter                     |
| Start / Stop / Restart    | Démarrer / Arrêter / Redémarrer         |
| Enable / Disable          | Activer / Désactiver                    |
| Upload / Download         | Téléverser / Télécharger                |

## Status

| English             | Français              |
| ------------------- | --------------------- |
| Running             | En cours d'exécution  |
| Stopped             | Arrêtée               |
| Starting / Stopping | Démarrage / Arrêt     |
| Restarting          | Redémarrage           |
| Building            | Build en cours        |
| Deploying           | Deploy en cours       |
| Queued              | En file d'attente     |
| Ready / Succeeded   | Prête / Réussi        |
| Failed / Error      | Échec / Erreur        |
| Canceled            | Annulé                |
| Online / Offline    | En ligne / Hors ligne |
| Unhealthy           | En erreur             |
