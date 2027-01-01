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
- No ellipsis, ever, and no new punctuation the English does not have. Keep the same `<strong>` and
  `<link>` tags around the same words.
- Say it in the user's words: what English avoids (container, Docker, socket, daemon, node, worker,
  reverse proxy, bind mount) every Español message avoids too, translated or not.
- Same length as the English where you can: the English copy caps (120 modal, 160 tooltip, 200
  paragraph) apply here with a 30% margin.
- In ICU plurals and selects, keep contractions (`al`, `del`) inside the branches (`{kind, select, commit {al commit {ref}} other {a la v{ref}}}`, never `a {..., commit {el commit}}`) and omit `#` after a singular definite article or possessive (`one {su servidor}`, never `one {su # servidor}`). Pluralize **Apps** and **Environments** (`las Apps`, `los Environments`), and keep **build** masculine (`el build`).

## Words to avoid

- A translation of App, Environment or Project ("applicazione", "entorno", "Umgebung", "projet",
  "projeto" and the like), and "service" in any form for an App.
- "Container", "Docker" or "daemon" on a screen that is not about them.
- Literal English calques: use **abarca / acceder a / conectarse a** instead of _alcanza / llega a_ (for permissions, scope and network reach), **desactivado / activado** instead of _apagado / encendido_ (for toggles), **directamente** instead of _en su sitio_ (for _in place_), and **se ejecuta** instead of _corre_ (for _runs_).

## Terms

| English                         | Español                          |
| ------------------------------- | -------------------------------- |
| App                             | App                              |
| Environment                     | Environment                      |
| Project                         | Project                          |
| deploy (verb)                   | hacer deploy                     |
| deploy, deployment (noun)       | deploy (m.), deploys             |
| redeploy                        | volver a hacer deploy            |
| Team                            | equipo                           |
| active team                     | equipo activo                    |
| member                          | miembro                          |
| role                            | rol                              |
| permission (Capability in code) | permiso                          |
| owner                           | propietario                      |
| instance                        | instancia                        |
| instance admin                  | administrador de la instancia    |
| server                          | servidor                         |
| server agent                    | agente del servidor              |
| folder                          | carpeta                          |
| domain                          | dominio                          |
| certificate                     | certificado                      |
| database                        | base de datos                    |
| backup (noun)                   | copia de seguridad               |
| back up (verb)                  | hacer una copia de seguridad     |
| restore                         | restaurar                        |
| backup destination              | destino de las copias            |
| rollback / roll back            | rollback / volver a esta versión |
| build (noun, verb)              | build (m.), compilar             |
| logs                            | logs                             |
| variable                        | variable                         |
| shared variable                 | variable compartida              |
| environment variable (generic)  | variable de entorno              |
| secret (a secret value)         | secreto                          |
| API token                       | token de API                     |
| deploy hook                     | deploy hook                      |
| webhook                         | webhook                          |
| pull request preview            | vista previa de la pull request  |
| preview                         | vista previa                     |
| App Store (the section)         | App Store (f., la App Store)     |
| an entry in the App Store       | App                              |
| template (token preset)         | plantilla                        |
| one-click App                   | App en un clic                   |
| Git connection                  | conexión de Git                  |
| repository                      | repositorio                      |
| branch                          | rama                             |
| commit                          | commit                           |
| volume                          | volumen                          |
| storage                         | almacenamiento                   |
| disk                            | disco                            |
| memory (RAM)                    | memoria                          |
| CPU                             | CPU (f.)                         |
| monitoring                      | monitoreo                        |
| activity                        | actividad                        |
| overview                        | resumen                          |
| settings                        | configuración                    |
| preferences                     | preferencias                     |
| account                         | cuenta                           |
| notification                    | notificación                     |
| alert                           | alerta                           |
| update (Deplo)                  | actualización                    |
| canary release                  | versión canary                   |
| developer mode                  | modo desarrollador               |
| security update                 | actualización de seguridad       |
| usage report                    | informe de uso                   |
| passkey                         | llave de acceso                  |
| two-factor authentication       | verificación en dos pasos        |
| password                        | contraseña                       |
| sign in / sign out              | Iniciar sesión / Cerrar sesión   |
| invite                          | invitación, invitar              |
| MCP server                      | servidor MCP                     |
| connected client (MCP)          | cliente conectado                |
| cron job                        | cron job                         |
| console                         | consola                          |
| health / healthy                | estado / en buen estado          |
| port                            | puerto                           |
| address (URL, IP)               | dirección                        |
| Learn more                      | Más información                  |

## Actions

| English                   | Español                               |
| ------------------------- | ------------------------------------- |
| Save                      | Guardar                               |
| Cancel                    | Cancelar                              |
| Delete                    | Eliminar                              |
| Remove                    | Quitar                                |
| Edit                      | Editar                                |
| Add                       | Añadir                                |
| Create                    | Crear                                 |
| Rename                    | Cambiar nombre                        |
| Duplicate                 | Duplicar                              |
| Copy                      | Copiar                                |
| Copied                    | Copiado                               |
| Search                    | Buscar                                |
| Close                     | Cerrar                                |
| Back                      | Atrás                                 |
| Next / Continue           | Siguiente / Continuar                 |
| Done                      | Listo                                 |
| Retry / Try again         | Reintentar                            |
| Select all / Unselect all | Seleccionar todo / Deseleccionar todo |
| Import / Export           | Importar / Exportar                   |
| Start / Stop / Restart    | Iniciar / Detener / Reiniciar         |
| Enable / Disable          | Activar / Desactivar                  |
| Upload / Download         | Subir / Descargar                     |

## Status

| English             | Español                 |
| ------------------- | ----------------------- |
| Running             | En ejecución            |
| Stopped             | Detenida                |
| Starting / Stopping | Iniciando / Deteniendo  |
| Restarting          | Reiniciando             |
| Building            | Compilando              |
| Deploying           | Haciendo deploy         |
| Queued              | En cola                 |
| Ready / Succeeded   | Lista / Correcto        |
| Failed / Error      | Fallido / Error         |
| Canceled            | Cancelado               |
| Online / Offline    | En línea / Sin conexión |
| Unhealthy           | Con problemas           |
