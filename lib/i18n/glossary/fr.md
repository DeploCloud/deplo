# Glossary: Français (`fr`)

Read it before you write a single `fr` message. The English files in `lib/i18n/messages/en/` are
the source; a key exists in every language or falls back to English.

## Never translated

- **App, Environment, Project, deploy**: Deplo's own things. The sentence around them is in Français.
- **`{brand}`**: the product name; a white-labelled instance shows its own. Never write "Deplo" in a message.
- **App Store**: the section where Apps are picked, a proper name written exactly "App Store". An entry in it is an **App**; "modèle" is never used for it in UI copy, only for the permission presets of API tokens, OAuth and MCP.
- **LiveSwap, Rewind, SafeCheck, Instant URL, Move to {brand}**: names of features, for titles and
  explanations. Buttons and menus keep the plain word (Rollback, Relancer le deploy, Générer, Migrations).
- Names of other products (GitHub, GitLab, Cloudflare, Let's Encrypt), code, commands, file paths,
  variable names, URLs, and every ICU placeholder, plural keyword and tag (`{count}`, `one`, `<strong>`).

## Voice

- Formal **vous** ("Créez votre première App"). Infinitive for buttons ("Enregistrer", "Ajouter un domaine"). A no-break space (U+00A0) before `:` `;` `!` `?` `%` and inside `« »`, so the mark never wraps alone onto a new line. Straight apostrophes (`'`), French quotes in prose.
- **l'App** (f.), **l'Environment** (m.), **le Project**, **le deploy**.
- **deploy is a noun in French, never a verb**: "lancer le deploy", not "faire le deploy", "déployer", "déployé" or "déploiement" (search keywords excepted).
- Never open a sentence with a loose state ("Désactivé, le rapport..."): write "Si l'option est désactivée, ..." or "Laissez vide pour ...".
- A sentence never ends on a bare "avec", "sans", "dedans" or "dessus". English " - " between two clauses becomes `:` or a full stop.
- Never elide before a placeholder: "de {name}", "que {name}", or turn the sentence around.
- An activity line is a noun and a participle, in that order: "App {app} créée", "Deploy annulé", no subject.
- An error says what happened in a full sentence ("Le téléversement a échoué"); a badge or an alert name is a noun ("Échec de la sauvegarde").
- Sentence case for titles, buttons and menu items, like the English source.
- No ellipsis, ever, and no new punctuation the English does not have, the `:` above aside. Keep the same `<strong>` and
  `<link>` tags around the same words.
- Say it in the user's words: what English avoids (container, Docker, socket, daemon, node, worker,
  reverse proxy, bind mount) every Français message avoids too, translated or not.
- Same length as the English where you can: the English copy caps (120 modal, 160 tooltip, 200
  paragraph) apply here with a 30% margin.
- In ICU plurals, omit `#` after a singular definite article or possessive (`one {son serveur}`, never `one {son # serveur}`), and agree verbs and participles inside the plural/select branches (`one {cesse} other {cessent}`, `mem {mémoire revenue}`). Pluralize **Apps** (`les Apps`) and keep **build** masculine (`le build`).
- An alert body names its subject ("L'App répond de nouveau"): it is read without its title.
- "No X yet" is "Aucun X pour l'instant", never "Pas encore de X" as a title.
- Units are never translated: a fixed one reads as the formatter prints it beside it, MB and GB for disk, memory and log limits in Monitoring and Settings, KiB, MiB and GiB for file sizes, never Mo, Go, Mio or Kio.
- A path to a screen uses the labels of this language: Paramètres → Serveurs.

## Words to avoid

- A translation of App, Environment or Project ("applicazione", "entorno", "Umgebung", "projet",
  "projeto" and the like), and "service" in any form for an App.
- "Container", "Docker" or "daemon" on a screen that is not about them.
- "tout seul" for _on its own / by itself_: **automatiquement**. "p. ex." and "ex.": **par ex.** "taper": **saisir**. "envoyer" or "importer" for a file upload: **téléverser**. "réglages": **paramètres**. "admin": **administrateur**. "permission": **autorisation**.
- Literal English calques: use **couvre / accéder à / joindre** instead of _atteint / atteindre_ (for permissions, scope and network reach), **directement** instead of _sur place_ (for _in place_), and **capture** instead of _photographier_ (for _screenshot_). Keep glossary terms consistent (**sauvegarde**, **jeton**, **supervision**, **deploy**).

## Terms

| English                               | Français                                                              |
| ------------------------------------- | --------------------------------------------------------------------- |
| App                                   | App                                                                   |
| Environment                           | Environment                                                           |
| Project                               | Project                                                               |
| deploy (verb)                         | lancer un deploy, lancer le deploy de l'App                           |
| deploy, deployment (noun)             | deploy (m.), deploys                                                  |
| redeploy                              | relancer le deploy                                                    |
| goes live, deploys to production      | est mis en ligne, est mis en production                               |
| deploys from (a repository)           | le deploy part de (ce dépôt)                                          |
| Team                                  | équipe (f.)                                                           |
| active team                           | équipe active                                                         |
| member                                | membre                                                                |
| role                                  | rôle                                                                  |
| permission (Capability in code)       | autorisation                                                          |
| owner                                 | propriétaire                                                          |
| instance                              | instance                                                              |
| instance admin                        | administrateur de l'instance                                          |
| server                                | serveur                                                               |
| server agent                          | agent du serveur ; avec un possessif, « son agent »                   |
| folder                                | dossier                                                               |
| domain                                | domaine                                                               |
| certificate                           | certificat                                                            |
| database                              | base de données                                                       |
| backup (noun)                         | sauvegarde                                                            |
| back up (verb)                        | sauvegarder                                                           |
| restore                               | restaurer                                                             |
| backup destination                    | destination de sauvegarde                                             |
| rollback / roll back                  | rollback / revenir à cette version                                    |
| build (noun, verb)                    | build (m.), compiler ; « Méthode de build », « Serveur de build »     |
| logs                                  | logs (m.) ; « logs de build », « log de connexion »                   |
| activity log                          | journal d'activité                                                    |
| stack (Compose)                       | stack (f.) : la stack                                                 |
| compose file                          | fichier compose                                                       |
| registry                              | registre                                                              |
| flag (of a command)                   | option                                                                |
| health check                          | health check (m.)                                                     |
| variable                              | variable                                                              |
| shared variable                       | variable partagée                                                     |
| environment variable (generic)        | variable d'environnement                                              |
| secret (a secret value)               | secret                                                                |
| API token                             | jeton d'API                                                           |
| deploy hook                           | deploy hook                                                           |
| webhook                               | webhook                                                               |
| pull request preview                  | aperçu de pull request, aperçus de pull requests                      |
| preview                               | aperçu                                                                |
| preview override                      | surcharge d'aperçu (f.)                                               |
| App Store (the section)               | App Store (m., l'App Store)                                           |
| an entry in the App Store             | App                                                                   |
| template (token preset)               | modèle                                                                |
| one-click App                         | App en un clic                                                        |
| Git connection                        | connexion Git                                                         |
| repository                            | dépôt                                                                 |
| branch                                | branche                                                               |
| commit                                | commit                                                                |
| volume                                | volume                                                                |
| storage                               | stockage                                                              |
| disk                                  | disque                                                                |
| memory (RAM)                          | mémoire                                                               |
| CPU                                   | CPU (m.)                                                              |
| monitoring                            | supervision                                                           |
| activity                              | activité                                                              |
| overview                              | vue d'ensemble                                                        |
| settings                              | paramètres                                                            |
| preferences                           | préférences                                                           |
| account                               | compte                                                                |
| notification                          | notification                                                          |
| alert                                 | alerte                                                                |
| update (Deplo)                        | mise à jour                                                           |
| canary release                        | version canary                                                        |
| developer mode                        | mode développeur                                                      |
| security update                       | mise à jour de sécurité                                               |
| usage report                          | rapport d'utilisation                                                 |
| passkey                               | clé d'accès                                                           |
| two-factor authentication             | authentification à deux facteurs ; en court, « 2FA » (f.)             |
| authenticator app                     | application d'authentification                                        |
| password                              | mot de passe                                                          |
| sign in / sign out                    | Se connecter / Se déconnecter                                         |
| invite                                | invitation, inviter                                                   |
| MCP server                            | serveur MCP                                                           |
| connected client (MCP)                | client connecté                                                       |
| cron job                              | tâche cron                                                            |
| console                               | console                                                               |
| health / healthy                      | état / opérationnel                                                   |
| port                                  | port ; host port : port du serveur                                    |
| address (URL, IP)                     | adresse                                                               |
| email                                 | e-mail (m.)                                                           |
| screenshot                            | capture d'écran (f.)                                                  |
| credentials                           | identifiants ; un seul secret : « un mot de passe ou une clé »        |
| workspace (the team's own area)       | équipe                                                                |
| top level                             | premier niveau                                                        |
| teardown                              | suppression                                                           |
| Learn more                            | En savoir plus                                                        |
| Git host, Git provider                | fournisseur Git                                                       |
| host                                  | hôte only for a registry or SMTP; the machine is the serveur          |
| staff account                         | compte d'administration                                               |
| plan (hosting)                        | offre                                                                 |
| fleet                                 | flotte                                                                |
| takeover, take over                   | prise de contrôle, prendre le contrôle                                |
| move (this {brand})                   | transfert; an App moved to another server: déplacement                |
| schedule                              | planification                                                         |
| engine                                | moteur                                                                |
| installer                             | installateur                                                          |
| run (of a job)                        | exécution                                                             |
| time range                            | période                                                               |
| assigned cores                        | cœurs attribués                                                       |
| flaw used in attacks                  | faille déjà exploitée                                                 |
| features                              | fonctionnalités                                                       |
| left out                              | laissée de côté                                                       |
| server of {brand}                     | serveur de {brand}                                                    |
| deploys at once                       | deploys simultanés                                                    |
| address history                       | historique des adresses                                               |
| The logs have why                     | La cause est dans les logs                                            |
| Owner, Member, Viewer (default roles) | Propriétaire, Membre, Lecteur; a role a team renamed stays as written |

## Actions

| English                    | Français                                |
| -------------------------- | --------------------------------------- |
| Save                       | Enregistrer                             |
| Cancel                     | Annuler                                 |
| Delete                     | Supprimer                               |
| Remove                     | Retirer                                 |
| Edit                       | Modifier                                |
| Add                        | Ajouter                                 |
| Create                     | Créer                                   |
| Rename                     | Renommer                                |
| Duplicate                  | Dupliquer                               |
| Copy                       | Copier                                  |
| Copied                     | Copié                                   |
| Search                     | Rechercher                              |
| Close                      | Fermer                                  |
| Back                       | Retour                                  |
| Next / Continue            | Suivant / Continuer                     |
| Done                       | Terminé                                 |
| Retry / Try again          | Réessayer                               |
| Select all / Unselect all  | Tout sélectionner / Tout désélectionner |
| Import / Export            | Importer / Exporter                     |
| Start / Stop / Restart     | Démarrer / Arrêter / Redémarrer         |
| Enable / Disable           | Activer / Désactiver                    |
| Upload / Download          | Téléverser / Télécharger                |
| Deploy / Redeploy          | Lancer le deploy / Relancer le deploy   |
| Update now                 | Mettre à jour                           |
| Clear / Clear all          | Effacer / Tout effacer                  |
| Link / Unlink (a variable) | Associer / Dissocier                    |
| Leave anyway               | Quitter quand même                      |
| Turn on / Turn off         | Activer / Désactiver                    |

## Status and recurring labels

| English                 | Français                       |
| ----------------------- | ------------------------------ |
| Running                 | En cours d'exécution           |
| Stopped                 | Arrêtée (App, base de données) |
| Not running             | À l'arrêt                      |
| Provisioning            | En préparation                 |
| Updating                | Mise à jour en cours           |
| Starting / Stopping     | Démarrage / Arrêt              |
| Restarting              | Redémarrage                    |
| Building                | Build en cours                 |
| Deploying               | Deploy en cours                |
| Queued                  | En file d'attente              |
| Ready / Succeeded       | Prêt (deploy) / Réussi         |
| Failed / Error          | Échec / Erreur                 |
| Canceled                | Annulé                         |
| Online / Offline        | En ligne / Hors ligne          |
| Unhealthy               | En erreur                      |
| No limit                | Sans limite                    |
| View only               | Lecture seule                  |
| Anyone (in a filter)    | Tout le monde                  |
| No apps yet             | Aucune App pour l'instant      |
| No access to X          | Pas d'accès à X                |
| Something went wrong    | Une erreur est survenue        |
| Upload failed           | Le téléversement a échoué      |
| Needs action            | Action requise                 |
| Has no effect           | Sans effet                     |
| Some teams              | Certaines équipes              |
| Up for (a time)         | En marche depuis               |
| Connected (destination) | Connectée                      |
