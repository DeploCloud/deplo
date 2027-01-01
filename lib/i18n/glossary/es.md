# Glossary: Español (`es`)

Read it before you write a single `es` message. The English files in `lib/i18n/messages/en/` are
the source; a key exists in every language or falls back to English.

## Never translated

- **App, Environment, Project, deploy**: Deplo's own things. The sentence around them is in Español.
- **`{brand}`**: the product name; a white-labelled instance shows its own. Never write "Deplo" in a message.
- **App Store**: the section where Apps are picked, a proper name written exactly "App Store". An entry in it is an **App**; "plantilla" is never used for it in UI copy, only for the permission presets of API tokens, OAuth and MCP.
- **LiveSwap, Rewind, SafeCheck, Instant URL, Move to {brand}**: names of features, for titles and
  explanations. Buttons and menus keep the plain word (Rollback, Redeploy, Generate, Migrations).
- Names of other products (GitHub, GitLab, Cloudflare, Let's Encrypt), code, commands, file paths,
  variable names, URLs, and every ICU placeholder, plural keyword and tag (`{count}`, `one`, `<strong>`).

## Voice

- Informal **tú** ("Crea tu primera App"). Infinitive for buttons is fine ("Guardar", "Añadir dominio"). Neutral Spanish, no regional slang.
- **la App**, **el Environment**, **el Project**, **el deploy**.
- Sentence case for titles, buttons and menu items, like the English source.
- No ellipsis, ever. Keep the same `<strong>` and `<link>` tags around the same words.
- The English " - " between two clauses is not Spanish punctuation: write a colon (explanation), a comma or a full stop.
  Questions and exclamations open with `¿` and `¡`.
- **Activity lines are a log**: what was touched, then a participle that agrees with it ("Dominio {domain} añadido",
  "Cuenta creada para {name}"). Never "Se creó", "Añadió" or a name whose gender is unknown before a participle
  ("Miembro {username} añadido"). "Set X to Y" is "X cambiado a Y", a failure is "No se pudo" or "Falló".
- Toasts and errors use the simple past ("No se pudo guardar", "La App Store no respondió"), never "ha respondido".
- "When it is off" is "Si está desactivado, ...". "Leave it empty to" is "Déjalo vacío para", never "Vacío significa".
- Buttons and menu items carry no article ("Eliminar cuenta", "Cambiar permisos", "Detener build"). Titles that ask do
  ("¿Eliminar la cuenta?").
- "Select" is **Selecciona**, "Pick" and "Choose" are **Elige**, "Enter" is **Escribe** (never "Introduce").
- "No X yet" is "Todavía no hay X".
- Say it in the user's words: what English avoids (container, Docker, socket, daemon, node, worker,
  reverse proxy, bind mount) every Español message avoids too, translated or not.
- Same length as the English where you can: the English copy caps (120 modal, 160 tooltip, 200
  paragraph) apply here with a 30% margin.
- In ICU plurals and selects, keep contractions (`al`, `del`) inside the branches (`{kind, select, commit {al commit {ref}} other {a la v{ref}}}`, never `a {..., commit {el commit}}`) and omit `#` after a singular definite article or possessive (`one {su servidor}`, never `one {su # servidor}`). Pluralize **Apps** and **Environments** (`las Apps`, `los Environments`), and keep **build** masculine (`el build`).
- Quotes are “ ”, never straight ones, outside code.
- An alert body names its subject ("La App vuelve a responder"): it is read without its title.
- Units are never translated: a fixed one reads as the formatter prints it beside it, MB and GB for disk, memory and log limits in Monitoring and Settings, KiB, MiB and GiB for file sizes.
- A path to a screen uses the labels of this language: Configuración → Servidores.

## Words to avoid

- A translation of App, Environment or Project ("applicazione", "entorno", "Umgebung", "projet",
  "projeto" and the like), and "service" in any form for an App.
- "Container", "Docker" or "daemon" on a screen that is not about them, and "host" for a server.
- Literal English calques: use **abarca / acceder a / conectarse a** instead of _alcanza / llega a_ (for permissions, scope and network reach), **desactivado / activado** instead of _apagado / encendido_ (for toggles), **directamente** instead of _en su sitio_ (for _in place_), and **se ejecuta** instead of _corre_ (for _runs_).
- **conectar con / conectarse a** for _reach_ on a network, **Accesible / Inaccesible** for _reachable / unreachable_, and
  **recibe** for what a shared variable reaches. A domain or DNS record **apunta a** a server; an App **usa** a database.
- "Hand over" is **transferir**, not _pasar_; "goes live" is **se publica**, not _sale en vivo_; data **is kept** (se guarda), it does not _vivir_.
- _Techo_, _hueco_, _tumbar_, _quemar_, _desmontaje_, _apagar_: say máximo, turno, detener, consumir, eliminación, desactivar.

## Terms

| English                               | Español                                                              |
| ------------------------------------- | -------------------------------------------------------------------- |
| App                                   | App                                                                  |
| Environment                           | Environment                                                          |
| Project                               | Project                                                              |
| deploy (verb)                         | hacer deploy                                                         |
| deploy, deployment (noun)             | deploy (m.), deploys                                                 |
| redeploy                              | volver a hacer deploy                                                |
| Team                                  | equipo                                                               |
| active team                           | equipo activo                                                        |
| member                                | miembro                                                              |
| role                                  | rol                                                                  |
| permission (Capability in code)       | permiso                                                              |
| owner                                 | propietario                                                          |
| instance                              | instancia                                                            |
| instance admin                        | administrador de la instancia                                        |
| server                                | servidor                                                             |
| server agent                          | agente del servidor                                                  |
| folder                                | carpeta                                                              |
| domain                                | dominio                                                              |
| certificate                           | certificado                                                          |
| database                              | base de datos                                                        |
| backup (noun)                         | copia de seguridad, then copia                                       |
| back up (verb)                        | hacer una copia de seguridad                                         |
| restore                               | restaurar                                                            |
| backup destination                    | destino de copias                                                    |
| backup schedule                       | programación de copias                                               |
| target (of a backup)                  | origen                                                               |
| rollback / roll back                  | rollback / volver a esta versión                                     |
| build (noun, verb)                    | build (m.), compilar                                                 |
| logs                                  | logs                                                                 |
| variable                              | variable                                                             |
| shared variable                       | variable compartida                                                  |
| environment variable (generic)        | variable de entorno                                                  |
| secret (a secret value)               | secreto                                                              |
| API token                             | token de API                                                         |
| deploy hook                           | deploy hook                                                          |
| webhook                               | webhook                                                              |
| pull request preview                  | vista previa de la pull request                                      |
| preview                               | vista previa                                                         |
| App Store (the section)               | App Store (f., la App Store)                                         |
| an entry in the App Store             | App                                                                  |
| template (token preset)               | plantilla                                                            |
| one-click App                         | App en un clic                                                       |
| Git connection                        | conexión de Git                                                      |
| repository                            | repositorio                                                          |
| branch                                | rama                                                                 |
| commit                                | commit                                                               |
| volume                                | volumen                                                              |
| storage                               | almacenamiento                                                       |
| disk                                  | disco                                                                |
| memory (RAM)                          | memoria                                                              |
| CPU                                   | CPU (f.)                                                             |
| monitoring                            | monitoreo                                                            |
| activity                              | actividad                                                            |
| overview                              | resumen                                                              |
| settings                              | configuración                                                        |
| preferences                           | preferencias                                                         |
| account                               | cuenta                                                               |
| notification                          | notificación                                                         |
| alert                                 | alerta                                                               |
| update (Deplo)                        | actualización                                                        |
| canary release                        | versión canary                                                       |
| developer mode                        | modo desarrollador                                                   |
| security update                       | actualización de seguridad                                           |
| usage report                          | informe de uso                                                       |
| passkey                               | llave de acceso                                                      |
| two-factor authentication             | verificación en dos pasos                                            |
| password                              | contraseña                                                           |
| sign in / sign out                    | Iniciar sesión / Cerrar sesión                                       |
| invite                                | invitación, invitar                                                  |
| MCP server                            | servidor MCP                                                         |
| connected client (MCP)                | cliente conectado                                                    |
| cron job                              | cron job                                                             |
| console                               | consola                                                              |
| health / healthy                      | estado / en buen estado                                              |
| health check                          | comprobación de estado                                               |
| timeout                               | tiempo límite                                                        |
| port                                  | puerto                                                               |
| host port                             | puerto del servidor                                                  |
| hostname                              | hostname                                                             |
| request (HTTP, API)                   | solicitud                                                            |
| email                                 | correo electrónico (label), correo (in a sentence)                   |
| username                              | nombre de usuario                                                    |
| registry                              | registro (de imágenes)                                               |
| tag (git or image)                    | tag                                                                  |
| label (Traefik, pull request)         | etiqueta                                                             |
| compose file                          | archivo compose                                                      |
| compose stack                         | stack de compose                                                     |
| archive (upload)                      | archivo comprimido                                                   |
| build cache                           | caché del build                                                      |
| build fallback                        | respaldo de build                                                    |
| major version                         | versión principal                                                    |
| preview override                      | sustitución de vista previa                                          |
| warning                               | advertencia (counted), aviso                                         |
| live (data)                           | en vivo                                                              |
| connection string                     | cadena de conexión                                                   |
| "Bind server folders"                 | “Vincular carpetas del servidor”                                     |
| address (URL, IP)                     | dirección                                                            |
| Learn more                            | Más información                                                      |
| Git host, Git provider                | servicio de Git (a place), proveedor de Git (in a setting)           |
| move (this {brand}), move code        | traslado, código de traslado                                         |
| takeover, take over                   | tomar el control; the ports: tomar los puertos                       |
| average                               | promedio                                                             |
| date and time                         | fecha y hora                                                         |
| dedicated / shared IP                 | IP dedicada / compartida                                             |
| top level                             | nivel superior                                                       |
| source / destination (of a move)      | origen / destino                                                     |
| layout                                | disposición                                                          |
| basic auth                            | autenticación HTTP básica                                            |
| builds for other servers              | compila para otros servidores                                        |
| needs attention                       | requiere atención                                                    |
| to resolve (a list)                   | Por resolver                                                         |
| flaw used in attacks                  | fallo ya usado en ataques                                            |
| app (OAuth, authenticator)            | app, lower case: it is not an App                                    |
| Owner, Member, Viewer (default roles) | Propietario, Miembro, Lector; a role a team renamed stays as written |

## Actions

| English                    | Español                               |
| -------------------------- | ------------------------------------- |
| Save                       | Guardar                               |
| Cancel                     | Cancelar                              |
| Delete                     | Eliminar                              |
| Remove                     | Quitar                                |
| Edit                       | Editar                                |
| Add                        | Añadir                                |
| Create                     | Crear                                 |
| Rename                     | Cambiar nombre                        |
| Duplicate                  | Duplicar                              |
| Rebuild (app, database)    | Reconstruir                           |
| Rotate (a password)        | Renovar                               |
| Rotate (a URL, a token)    | Regenerar                             |
| Destroy (a preview)        | Eliminar                              |
| Transfer                   | Transferir                            |
| Test connection            | Probar conexión                       |
| Check again                | Volver a comprobar                    |
| Start from scratch         | Empezar desde cero                    |
| Custom                     | Personalizado                         |
| View only                  | Solo lectura                          |
| Copy                       | Copiar                                |
| Copied                     | Copiado                               |
| Search                     | Buscar                                |
| Close                      | Cerrar                                |
| Back                       | Atrás                                 |
| Next / Continue            | Siguiente / Continuar                 |
| Done                       | Listo                                 |
| Retry / Try again          | Reintentar                            |
| Select all / Unselect all  | Seleccionar todo / Deseleccionar todo |
| Clear all (values / picks) | Vaciar todo / Quitar todos            |
| Import / Export            | Importar / Exportar                   |
| Start / Stop / Restart     | Iniciar / Detener / Reiniciar         |
| Enable / Disable           | Activar / Desactivar                  |
| Upload / Download          | Subir / Descargar                     |

## Status

A status agrees with what it names: feminine for an App, a database, a backup, a run or a preview
("Detenida", "Fallida", "Cancelada"), masculine for a deploy, a build, a server or a job.

| English             | Español                     |
| ------------------- | --------------------------- |
| Running             | En ejecución                |
| Stopped             | Detenida                    |
| Starting / Stopping | Iniciando / Deteniendo      |
| Restarting          | Reiniciando                 |
| Building            | Compilando                  |
| Deploying           | Haciendo deploy             |
| Queued              | En cola                     |
| Ready / Succeeded   | Listo (deploy) / Completada |
| Failed / Error      | Fallido / Error             |
| Canceled            | Cancelado                   |
| Online / Offline    | En línea / Sin conexión     |
| Unhealthy           | Con problemas               |
| Ready to deploy     | Listo para hacer deploy     |
| Provisioning        | En preparación              |
| Not set             | Sin definir                 |
| No access to X      | Sin acceso a X              |
