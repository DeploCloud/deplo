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

- **você** ("Crie seu primeiro App"). Infinitive for buttons ("Salvar", "Adicionar domínio"). Brazilian spelling and words ("arquivo", "tela", "excluir").
- **o App**, always masculine, as Brazilians say it: "um App", "seu App", "este App", "do App", "os Apps", "o GitHub App". Everything that agrees with it is masculine too ("App parado", "ele"). "A app" is European Portuguese. Only **a App Store** is feminine.
- **o Environment**, **o Project**, **o deploy**.
- **o {brand}**, always with its article: "O {brand} verifica", "no {brand}", "do {brand}". Only a name standing alone as a title goes without.
- **a Cloudflare**, feminine, but "um Cloudflare Tunnel" and "o Let's Encrypt".
- Borrowed nouns keep one gender: **a stack**, **a label**, **a pull request**; **o branch**, **o build**, **o registry**, **o health check**, **o commit**, **o push**.
- A result is noun + participle, never a verb without a subject: "Domínio adicionado", "App {app} criado". The participle agrees with the noun.
- An empty list is "Nenhum App ainda", "Nenhum banco de dados ainda", never "Ainda sem Apps".
- "newest first" is "do mais recente para o mais antigo"; "e.g." is "ex.:"; "This can't be undone" is "Não dá para desfazer".
- Say what happens on its own once: **automaticamente** for a check or a setting, "sozinho" only for the {brand}, a server or an App that acts.
- Sentence case for titles, buttons and menu items, like the English source.
- No ellipsis, ever, and no new punctuation the English does not have. Keep the same `<strong>` and
  `<link>` tags around the same words.
- Say it in the user's words: what English avoids (container, Docker, socket, daemon, node, worker,
  reverse proxy, bind mount) every Português (Brasil) message avoids too, translated or not.
- Same length as the English where you can: the English copy caps (120 modal, 160 tooltip, 200
  paragraph) apply here with a 30% margin.
- In ICU plurals, keep contractions (`na`, `no`, `da`, `do`) inside the branches (`{count, plural, one {no App} other {em todos os # Apps}}`, never `em {..., one {o App}}`) and omit `#` after a singular definite article (`one {o App}`, never `one {o # App}`). Keep **App** (`o App`, `os Apps`) and **build** (`o build`) masculine.
- Quotes are “ ”, never straight ones, outside code.
- An alert body names its subject ("O App voltou a responder"): it is read without its title. The name of an alert has no article.
- "No X matches" is "Nenhum X encontrado". Days of the week are lower case.
- Units are never translated: a fixed one reads as the formatter prints it beside it, MB and GB for disk, memory and log limits in Monitoring and Settings, KiB, MiB and GiB for file sizes.
- A path to a screen uses the labels of this language: Configurações → Servidores.

## Words to avoid

- A translation of App, Environment or Project ("applicazione", "entorno", "Umgebung", "projet",
  "projeto" and the like), and "service" in any form for an App.
- "Container", "Docker" or "daemon" on a screen that is not about them.
- Literal English calques: use **acessa / tem acesso a / se conecta a** instead of _alcança / chega a_ (for permissions, scope and network reach), **diretamente** instead of _no lugar_ (for _in place_), and **equipe** / **função** instead of _time_ / _papel_.
- _registro_ for an image registry (it is a DNS or log record), _tarefa cron_, _íntegro_, _verificação de saúde_, _reinicialização_, _desmontagem_, _novamente_, _buscar_, _sob medida_, _ligado / desligado_ for a switch.
- _travar_ for a crash: **cair** is a crash, **travada** is stuck.
- _host_ for a machine: it is the **servidor**. Keep "nome de host" for a hostname, "host do registry" and "host SMTP" for a field.

## Terms

| English                               | Português (Brasil)                                                   |
| ------------------------------------- | -------------------------------------------------------------------- |
| App                                   | App (m.)                                                             |
| Environment                           | Environment                                                          |
| Project                               | Project                                                              |
| deploy (verb)                         | fazer deploy                                                         |
| deploy, deployment (noun)             | deploy (m.), deploys                                                 |
| redeploy                              | fazer deploy de novo                                                 |
| rebuild from scratch (App)            | refazer do zero                                                      |
| rebuild (database)                    | recriar                                                              |
| teardown                              | remoção                                                              |
| Team                                  | equipe (f.)                                                          |
| active team                           | equipe ativa                                                         |
| member                                | membro                                                               |
| role                                  | função                                                               |
| permission (Capability in code)       | permissão                                                            |
| owner                                 | proprietário                                                         |
| instance                              | instância                                                            |
| move this {brand}                     | transferir, transferência                                            |
| instance admin                        | administrador da instância                                           |
| server                                | servidor                                                             |
| server agent                          | agente do servidor                                                   |
| folder                                | pasta                                                                |
| domain                                | domínio                                                              |
| subdomain, name under a domain        | subdomínio                                                           |
| DNS record                            | registro DNS                                                         |
| hostname                              | nome de host                                                         |
| host (the machine), host port         | servidor, porta do servidor                                          |
| certificate                           | certificado                                                          |
| database                              | banco de dados                                                       |
| engine                                | motor                                                                |
| backup (noun)                         | backup (m.)                                                          |
| back up (verb)                        | fazer backup                                                         |
| restore                               | restaurar                                                            |
| backup destination                    | destino de backup                                                    |
| rollback / roll back                  | rollback / voltar para esta versão                                   |
| build (noun, verb)                    | build (m.), fazer build                                              |
| logs                                  | logs                                                                 |
| variable                              | variável                                                             |
| shared variable                       | variável compartilhada                                               |
| environment variable (generic)        | variável de ambiente                                                 |
| secret (a secret value)               | segredo                                                              |
| API token                             | token de API                                                         |
| deploy hook                           | deploy hook                                                          |
| webhook                               | webhook                                                              |
| pull request preview                  | prévia de pull request                                               |
| pull request previews                 | prévias de pull requests                                             |
| preview override                      | variável de prévia                                                   |
| preview                               | prévia                                                               |
| App Store (the section)               | App Store (f., a App Store)                                          |
| an entry in the App Store             | App                                                                  |
| template (token preset)               | modelo                                                               |
| one-click App                         | App com um clique                                                    |
| Git connection                        | conexão Git                                                          |
| Git provider, Git host                | provedor Git                                                         |
| repository                            | repositório                                                          |
| branch                                | branch (m.)                                                          |
| commit                                | commit                                                               |
| volume                                | volume                                                               |
| registry, registries                  | registry (m.), registries                                            |
| Compose file                          | arquivo Compose                                                      |
| stack                                 | stack (f.)                                                           |
| label (Traefik)                       | label (f.)                                                           |
| storage                               | armazenamento                                                        |
| disk                                  | disco                                                                |
| memory (RAM)                          | memória                                                              |
| CPU                                   | CPU (f.)                                                             |
| uploaded archive                      | arquivo compactado                                                   |
| screenshot                            | captura de tela                                                      |
| plain (not a secret)                  | normal                                                               |
| monitoring                            | monitoramento                                                        |
| activity                              | atividade                                                            |
| overview                              | visão geral                                                          |
| settings                              | configurações                                                        |
| preferences                           | preferências                                                         |
| account                               | conta                                                                |
| notification                          | notificação                                                          |
| alert                                 | alerta                                                               |
| update (Deplo)                        | atualização                                                          |
| canary release                        | versão canary                                                        |
| developer mode                        | modo desenvolvedor                                                   |
| security update                       | atualização de segurança                                             |
| usage report                          | relatório de uso                                                     |
| passkey                               | chave de acesso                                                      |
| two-factor authentication             | autenticação de dois fatores                                         |
| password                              | senha                                                                |
| sign in / sign out                    | Entrar / Sair                                                        |
| sign-in, sign-in link                 | login, link de login                                                 |
| sign out (another device)             | desconectar                                                          |
| username                              | nome de usuário                                                      |
| invite                                | convite, convidar                                                    |
| MCP server                            | servidor MCP                                                         |
| connected client (MCP)                | cliente conectado                                                    |
| cron job                              | cron job                                                             |
| console                               | console                                                              |
| health / healthy                      | saúde / saudável                                                     |
| unhealthy (status)                    | com problemas                                                        |
| health check                          | health check (m.)                                                    |
| crash, keep crashing                  | cair, não parar de cair                                              |
| restart (noun)                        | reinício                                                             |
| port                                  | porta                                                                |
| address (URL, IP)                     | endereço                                                             |
| Learn more                            | Saiba mais                                                           |
| top level                             | nível principal                                                      |
| takeover, take over                   | troca, assumir o controle                                            |
| what comes across / goes to           | o que será trazido / vai para                                        |
| instance team account                 | conta da equipe da instância                                         |
| feature                               | recurso                                                              |
| by hand                               | manualmente                                                          |
| custom domain                         | domínio personalizado                                                |
| home screen (of a phone)              | tela de início                                                       |
| card                                  | card                                                                 |
| flaw used in attacks                  | falha já usada em ataques                                            |
| Owner, Member, Viewer (default roles) | Proprietário, Membro, Leitor; a role a team renamed stays as written |

## Actions

| English                   | Português (Brasil)               |
| ------------------------- | -------------------------------- |
| Save                      | Salvar                           |
| Cancel                    | Cancelar                         |
| Delete                    | Excluir                          |
| Destroy (a preview)       | Excluir                          |
| Wipe (data)               | Apagar                           |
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
| Retry / Try again         | Tentar de novo                   |
| Retry now                 | Tentar agora                     |
| Change password           | Alterar senha                    |
| Rotate password           | Trocar senha                     |
| Go back (App version)     | Voltar versão                    |
| Select all / Unselect all | Selecionar tudo / Desmarcar tudo |
| Import / Export           | Importar / Exportar              |
| Start / Stop / Restart    | Iniciar / Parar / Reiniciar      |
| Enable / Disable          | Ativar / Desativar               |
| Upload / Download         | Enviar / Baixar                  |

## Status

| English                   | Português (Brasil)      |
| ------------------------- | ----------------------- |
| Running                   | Em execução             |
| Stopped                   | Parado                  |
| Not running               | Fora de execução        |
| Stopped (a run, a backup) | Interrompido            |
| Starting / Stopping       | Iniciando / Parando     |
| Restarting                | Reiniciando             |
| Building                  | Fazendo build           |
| Deploying                 | Fazendo deploy          |
| Queued                    | Na fila                 |
| Ready / Succeeded         | Pronto / Concluído      |
| Failed / Error            | Falhou / Erro           |
| Canceled                  | Cancelado               |
| Skipped                   | Pulado                  |
| Provisioning              | Preparando              |
| On / Off                  | Ativado / Desativado    |
| Reachable / Unreachable   | Acessível / Inacessível |
| Online / Offline          | Online / Offline        |
| Unhealthy                 | Com problemas           |
| Has no effect             | Sem efeito              |
| Success (a log line)      | Sucesso                 |
| No access to X            | Sem acesso a X          |
