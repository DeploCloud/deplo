# Glossary: Português (Brasil) (`pt-BR`)

Read it before you write a single `pt-BR` message. The English files in `lib/i18n/messages/en/` are
the source; a key exists in every language or falls back to English.

## Never translated

- **App, Environment, Project, deploy**: Deplo's own things. The sentence around them is in Português (Brasil).
- **`{brand}`**: the product name; a white-labelled instance shows its own. Never write "Deplo" in a message.
- **App Store**: the section where Apps are picked, a proper name written exactly "App Store". An entry in it is an **App**; "modelo" is never used for it in UI copy, only for the permission presets of API tokens, OAuth and MCP.
- **LiveSwap, Rewind, SafeCheck, Instant URL, Move to {brand}**: names of features, for titles and
  explanations. Buttons and menus keep the plain word (Rollback, Redeploy, Generate, Migrations).
- Names of other products (GitHub, GitLab, Cloudflare, Let's Encrypt), code, commands, file paths,
  variable names, URLs, and every ICU placeholder, plural keyword and tag (`{count}`, `one`, `<strong>`).

## Voice

- **você** ("Crie sua primeira App"). Infinitive for buttons ("Salvar", "Adicionar domínio"). Brazilian spelling and words ("arquivo", "tela", "excluir").
- **a App**, **o Environment**, **o Project**, **o deploy**.
- Sentence case for titles, buttons and menu items, like the English source.
- No ellipsis, ever, and no new punctuation the English does not have. Keep the same `<strong>` and
  `<link>` tags around the same words.
- Say it in the user's words: what English avoids (container, Docker, socket, daemon, node, worker,
  reverse proxy, bind mount) every Português (Brasil) message avoids too, translated or not.
- Same length as the English where you can: the English copy caps (120 modal, 160 tooltip, 200
  paragraph) apply here with a 30% margin.
- In ICU plurals, keep contractions (`na`, `no`, `da`, `do`) inside the branches (`{count, plural, one {na App} other {em todas as # Apps}}`, never `em {..., one {a App}}`) and omit `#` after a singular definite article (`one {a App}`, never `one {a # App}`). Keep **App** feminine (`a App`, `as Apps`) and **build** masculine (`o build`).

## Words to avoid

- A translation of App, Environment or Project ("applicazione", "entorno", "Umgebung", "projet",
  "projeto" and the like), and "service" in any form for an App.
- "Container", "Docker" or "daemon" on a screen that is not about them.
- Literal English calques: use **acessa / tem acesso a / se conecta a** instead of _alcança / chega a_ (for permissions, scope and network reach), **diretamente** instead of _no lugar_ (for _in place_), and **equipe** / **função** instead of _time_ / _papel_.

## Terms

| English                         | Português (Brasil)                 |
| ------------------------------- | ---------------------------------- |
| App                             | App                                |
| Environment                     | Environment                        |
| Project                         | Project                            |
| deploy (verb)                   | fazer deploy                       |
| deploy, deployment (noun)       | deploy (m.), deploys               |
| redeploy                        | fazer deploy de novo               |
| Team                            | equipe (f.)                        |
| active team                     | equipe ativa                       |
| member                          | membro                             |
| role                            | função                             |
| permission (Capability in code) | permissão                          |
| owner                           | proprietário                       |
| instance                        | instância                          |
| instance admin                  | administrador da instância         |
| server                          | servidor                           |
| server agent                    | agente do servidor                 |
| folder                          | pasta                              |
| domain                          | domínio                            |
| certificate                     | certificado                        |
| database                        | banco de dados                     |
| backup (noun)                   | backup (m.)                        |
| back up (verb)                  | fazer backup                       |
| restore                         | restaurar                          |
| backup destination              | destino dos backups                |
| rollback / roll back            | rollback / voltar para esta versão |
| build (noun, verb)              | build (m.), fazer build            |
| logs                            | logs                               |
| variable                        | variável                           |
| shared variable                 | variável compartilhada             |
| environment variable (generic)  | variável de ambiente               |
| secret (a secret value)         | segredo                            |
| API token                       | token de API                       |
| deploy hook                     | deploy hook                        |
| webhook                         | webhook                            |
| pull request preview            | prévia da pull request             |
| preview                         | prévia                             |
| App Store (the section)         | App Store (f., a App Store)        |
| an entry in the App Store       | App                                |
| template (token preset)         | modelo                             |
| one-click App                   | App com um clique                  |
| Git connection                  | conexão Git                        |
| repository                      | repositório                        |
| branch                          | branch (m.)                        |
| commit                          | commit                             |
| volume                          | volume                             |
| storage                         | armazenamento                      |
| disk                            | disco                              |
| memory (RAM)                    | memória                            |
| CPU                             | CPU (f.)                           |
| monitoring                      | monitoramento                      |
| activity                        | atividade                          |
| overview                        | visão geral                        |
| settings                        | configurações                      |
| preferences                     | preferências                       |
| account                         | conta                              |
| notification                    | notificação                        |
| alert                           | alerta                             |
| update (Deplo)                  | atualização                        |
| canary release                  | versão canary                      |
| developer mode                  | modo desenvolvedor                 |
| security update                 | atualização de segurança           |
| usage report                    | relatório de uso                   |
| passkey                         | chave de acesso                    |
| two-factor authentication       | autenticação de dois fatores       |
| password                        | senha                              |
| sign in / sign out              | Entrar / Sair                      |
| invite                          | convite, convidar                  |
| MCP server                      | servidor MCP                       |
| connected client (MCP)          | cliente conectado                  |
| cron job                        | cron job                           |
| console                         | console                            |
| health / healthy                | saúde / íntegro                    |
| port                            | porta                              |
| address (URL, IP)               | endereço                           |
| Learn more                      | Saiba mais                         |

## Actions

| English                   | Português (Brasil)               |
| ------------------------- | -------------------------------- |
| Save                      | Salvar                           |
| Cancel                    | Cancelar                         |
| Delete                    | Excluir                          |
| Remove                    | Remover                          |
| Edit                      | Editar                           |
| Add                       | Adicionar                        |
| Create                    | Criar                            |
| Rename                    | Renomear                         |
| Duplicate                 | Duplicar                         |
| Copy                      | Copiar                           |
| Copied                    | Copiado                          |
| Search                    | Pesquisar                        |
| Close                     | Fechar                           |
| Back                      | Voltar                           |
| Next / Continue           | Avançar / Continuar              |
| Done                      | Concluído                        |
| Retry / Try again         | Tentar novamente                 |
| Select all / Unselect all | Selecionar tudo / Desmarcar tudo |
| Import / Export           | Importar / Exportar              |
| Start / Stop / Restart    | Iniciar / Parar / Reiniciar      |
| Enable / Disable          | Ativar / Desativar               |
| Upload / Download         | Enviar / Baixar                  |

## Status

| English             | Português (Brasil)  |
| ------------------- | ------------------- |
| Running             | Em execução         |
| Stopped             | Parada              |
| Starting / Stopping | Iniciando / Parando |
| Restarting          | Reiniciando         |
| Building            | Fazendo build       |
| Deploying           | Fazendo deploy      |
| Queued              | Na fila             |
| Ready / Succeeded   | Pronta / Concluído  |
| Failed / Error      | Falhou / Erro       |
| Canceled            | Cancelado           |
| Online / Offline    | Online / Offline    |
| Unhealthy           | Com problemas       |
