# vini_scrobbler

Scrobbles manuais **em massa** para o Last.fm, de dois jeitos:

- **Scrobbler**: você informa a faixa, a data/hora e **quantas vezes** ela foi ouvida. O app calcula os horários, mostra uma prévia editável e envia ao Last.fm em lotes.
- **Album Scrobbler**: você busca um artista (e navega pela discografia) ou um álbum, escolhe as músicas e define repetições e horários. O catálogo vem do Deezer (público, sem chave).
- **Spotify Playlist Scrobbler**: você conecta o Spotify, escolhe uma playlist, seleciona as músicas e define quantas vezes a seleção foi ouvida (10 músicas × 5 = 50 scrobbles). Os horários seguem a duração real de cada faixa.

```
Artista: Metallica · Música: Nothing Else Matters · Álbum: Metallica
Data/Hora: 01/01/2025 20:00 · Quantidade: 5
→ 20:00, 20:06, 20:12, 20:19, 20:25  (espaçados pela duração real da faixa: 6:28)
```

| Camada | Tecnologias |
|---|---|
| Frontend | Angular 22 (standalone, zoneless, Signals, OnPush), Angular Material 22 (tema escuro por padrão), RxJS 7.8 |
| BFF | Node.js 22 + Express 5 + TypeScript 6. Guarda os segredos (Last.fm e Spotify), assina as chamadas e mantém as sessões em cookies `httpOnly` criptografados |
| Testes | Jest 30 + Angular Testing Library (frontend), `node:test` (BFF), com mocks das APIs do Last.fm e do Spotify. Cobertura mínima de 80% |
| Qualidade | ESLint 10 (angular-eslint + typescript-eslint) e Prettier 3 |

Documentação técnica:

- [docs/ARQUITETURA.md](docs/ARQUITETURA.md): arquitetura geral, API do Last.fm, segurança e testes.
- [docs/SPOTIFY-PLAYLIST-SCROBBLER.md](docs/SPOTIFY-PLAYLIST-SCROBBLER.md): análise da API do Spotify, arquitetura, fluxogramas, autenticação, modelagem, regras de negócio e decisões da nova funcionalidade.

---

## Arquitetura em resumo

```
Navegador (Angular) ──/api, cookies httpOnly──▶ BFF (Express) ──▶ ws.audioscrobbler.com (Last.fm)
                                                      └──────────▶ accounts.spotify.com / api.spotify.com
```

- O navegador **nunca** vê API key, Shared Secret, Client Secret ou tokens. Só o BFF os conhece.
- Cada feature segue *Clean Architecture*: `domain` (modelos, portas, regras puras) → `data` (repositórios/adapters) → `application` (facades e serviços com Signals) → `components` / `pages`.
- O envio ao Last.fm passa por um motor único (`LastFmScrobbleService`): lotes de 50, pausa entre lotes, retry com backoff e cancelamento.

## Pré-requisitos

| Ferramenta | Versão |
|---|---|
| Node.js | **22.22.3+** ou 24.15+ (exigência do Angular 22) |
| npm | 10+ |
| Conta de API do Last.fm | https://www.last.fm/api/account/create |
| App no Spotify (opcional, para a aba de playlists) | https://developer.spotify.com/dashboard — o **dono do app precisa de Spotify Premium** |

Ao criar a conta de API no Last.fm, o campo **Callback URL** pode ficar em branco: o app envia o callback em cada login (`cb=`).

## Como obter o Client ID do Spotify

1. Acesse o [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) e entre com sua conta (Premium).
2. Clique em **Create app** e preencha:
   - **App name / description**: livre (ex.: `vini_scrobbler`).
   - **Redirect URI**: `http://127.0.0.1:4200/api/spotify/callback`
     O Spotify **não aceita `localhost`**; use o IP `127.0.0.1` exatamente assim.
   - **Which API/SDKs are you planning to use?**: marque **Web API**.
3. Salve. Em **Settings**, copie o **Client ID** e clique em **View client secret** para copiar o **Client secret**.
4. Em **Settings → User Management**, adicione o nome e o e-mail da conta Spotify de cada pessoa que vai usar o app (até 5 em *Development Mode*), inclusive você.

> **Restrição do Spotify (Development Mode):** só é possível ler as músicas de playlists que você **criou** ou nas quais **colabora**. Para usar uma playlist de outra pessoa (ou do Spotify), copie as músicas para uma playlist sua.

## Variáveis de ambiente

As credenciais **não ficam no código** e **não vão para o bundle do navegador**. Só o BFF as lê, do ambiente do sistema operacional.

| Variável | Obrigatória | Descrição |
|---|---|---|
| `LASTFM_API_KEY` | ✅ | "API key" da sua conta de API do Last.fm |
| `LASTFM_SHARED_SECRET` | ✅ | "Shared secret" da sua conta de API do Last.fm |
| `SPOTIFY_CLIENT_ID` | – ¹ | Client ID do app no Spotify Developer Dashboard |
| `SPOTIFY_CLIENT_SECRET` | – ¹ | Client secret do app no Spotify |
| `SPOTIFY_REDIRECT_URI` | – | Padrão: `APP_BASE_URL` + `/api/spotify/callback`. Precisa ser **idêntica** à cadastrada no Dashboard, usar HTTPS (ou loopback) e ter a mesma origem do `APP_BASE_URL` |
| `APP_BASE_URL` | – | URL pela qual o navegador acessa o app. Padrão: `http://127.0.0.1:4200` em dev, `http://127.0.0.1:PORT` em produção |
| `SESSION_SECRET` | – | Chave dos cookies criptografados (≥ 16 caracteres). Se ausente, é derivada do Shared Secret do Last.fm |
| `SESSION_MAX_AGE_SECONDS` | – | Duração do login Last.fm (padrão 30 dias). A conexão Spotify dura até 180 dias (validade do refresh token) |
| `PORT` | – | Porta do BFF (padrão `3000`) |
| `LOG_LEVEL` | – | `debug` \| `info` \| `warn` \| `error` (padrão `info`) |
| `LASTFM_MAX_RPS` | – | Teto de requisições por segundo ao Last.fm (padrão `4`) |
| `LASTFM_TIMEOUT_MS` / `SPOTIFY_TIMEOUT_MS` | – | Timeout das chamadas externas (padrão `15000`) |

¹ Opcionais em conjunto: sem as duas, o app funciona normalmente e a aba do Spotify explica como habilitá-la. Com só uma delas, o servidor não sobe e indica qual falta.

### Windows (permanente, para o seu usuário)

```powershell
setx LASTFM_API_KEY "sua-api-key"
setx LASTFM_SHARED_SECRET "seu-shared-secret"
setx SPOTIFY_CLIENT_ID "seu-client-id"
setx SPOTIFY_CLIENT_SECRET "seu-client-secret"
```

> O `setx` só vale para programas abertos **depois** do comando. **Feche todas as janelas do VS Code** (não só o terminal) e abra de novo, porque o terminal integrado herda as variáveis do VS Code.

Para conferir: `echo $env:SPOTIFY_CLIENT_ID` (PowerShell) ou `echo %SPOTIFY_CLIENT_ID%` (CMD).

### Linux / macOS

```bash
export LASTFM_API_KEY="sua-api-key"
export LASTFM_SHARED_SECRET="seu-shared-secret"
export SPOTIFY_CLIENT_ID="seu-client-id"
export SPOTIFY_CLIENT_SECRET="seu-client-secret"
```

## Instalação

```bash
npm install
```

## Executando em desenvolvimento

```bash
npm start
```

Esse comando sobe dois processos:

- **api**: BFF em `http://127.0.0.1:3000` (recarrega a cada alteração)
- **web**: Angular em `http://127.0.0.1:4200`, com `/api` redirecionado ao BFF (`proxy.conf.json`)

Abra **http://127.0.0.1:4200**. Use `127.0.0.1` e não `localhost`: os cookies de sessão pertencem ao endereço exato, e o Spotify só aceita o IP. Se você usava `localhost` antes, entre no Last.fm de novo uma vez.

## Fluxo de autenticação

**Last.fm** (*web auth*): `/api/auth/login` → last.fm → `/api/auth/callback?token` → o BFF troca o token por uma *session key* (assinada com `api_sig`) e a guarda no cookie `vs_session`.

**Spotify** (*OAuth 2.0 Authorization Code*): `/api/spotify/login` → accounts.spotify.com → `/api/spotify/callback?code&state` → o BFF troca o código por *access* + *refresh token* (com o Client Secret) e os guarda no cookie `vs_spotify`, vinculado ao usuário Last.fm. O access token dura 1 hora e é renovado **automaticamente** pelo BFF. Sair do Last.fm também desconecta o Spotify.

Os diagramas completos estão em [docs/SPOTIFY-PLAYLIST-SCROBBLER.md](docs/SPOTIFY-PLAYLIST-SCROBBLER.md#4-fluxo-de-autenticação-spotify).

## Como usar

### Scrobbler (manual)

1. **Conecte** sua conta do Last.fm.
2. Digite a **música** (há autocomplete). O app busca a **duração**, o **álbum** e a capa, e você pode editar tudo.
3. Escolha **data, hora e quantidade** (*Começando em* / *Terminando em* / *Acabei de ouvir*).
4. **Adicionar Scrobbles** → revise a **Fila** → **Enviar**.
5. Na aba **Histórico de scrobbles**, ao lado da fila, use o menu **⋮ → Copiar para o editor** em qualquer faixa já scrobblada para preencher o formulário com artista, música e álbum.
   A aba é paginada de 50 em 50 e tem o botão **Limpar**, que apaga os registros dos envios feitos por este app (os scrobbles continuam na sua conta do Last.fm).

> **Last.fm Pro.** Desde 2026 o Last.fm só libera os métodos de leitura da API (`track.search`, `track.getInfo`, `user.getRecentTracks`...) se o **dono da API key** tiver assinatura Pro. Enviar scrobbles e fazer login continuam gratuitos. Sem Pro:
> - as **sugestões e a duração** vêm do catálogo público do **Deezer** (sem chave e sem dados da sua conta: só o texto digitado é enviado);
> - o **Histórico de scrobbles** mostra os scrobbles enviados por este app, com um aviso. Com Pro, ele mostra o histórico completo da conta, automaticamente.

### Album Scrobbler

1. Menu lateral → **Album Scrobbler**.
2. Escolha **Artista** ou **Álbum** e digite o nome (a busca roda enquanto você digita, ou com Enter).
3. Em **Artista**, clique no artista para ver a discografia (paginada de 50 em 50, com tipo e ano de cada lançamento). Em **Álbum**, os resultados aparecem direto.
4. Clique no álbum, revise as músicas, defina repetições e horário, gere a prévia e envie, como nas playlists.

### Spotify Playlist Scrobbler

1. Menu lateral → **Spotify Playlist Scrobbler** → **Conectar Spotify**.
2. Escolha uma das suas playlists ou cole o link (`https://open.spotify.com/playlist/…`), a URI ou o ID.
3. Revise as músicas (sem limite de quantidade; a lista é paginada de 50 em 50) e desmarque as que não quiser. O único teto é o limite diário do Last.fm (~2.800 scrobbles).
4. Defina as **repetições** e o horário (*Terminando agora*, *Terminando em* ou *Começando em*). O total aparece na hora.
5. **Gerar prévia** → confira todos os scrobbles → **Enviar**. Acompanhe o progresso e cancele quando quiser.
6. Os envios aparecem na aba **Histórico de scrobbles** do Scrobbler (o botão **Ver histórico de scrobbles** leva direto para ela).

> Scrobbles devem refletir o que você de fato ouviu. Use a ferramenta para registrar audições reais que não foram scrobbladas.

## Testes

| Comando | O que roda |
|---|---|
| `npm test` | Testes do Angular (Jest) |
| `npm run test:watch` | Jest em modo watch |
| `npm run test:ci` | Jest com **cobertura** (falha abaixo de 80%). Relatório em `coverage/web/index.html` |
| `npm run test:api` | Testes de unidade e integração do BFF contra o Last.fm e o Spotify simulados |
| `npm run test:api:coverage` | Os mesmos, com cobertura mínima de 80% |
| `npm run test:all` | BFF + frontend |

Última execução: **252 testes de frontend** (cobertura 96,1% statements · 89,7% branches) e **103 do BFF**.

## Qualidade de código

| Comando | Descrição |
|---|---|
| `npm run lint` / `npm run lint:fix` | ESLint (TypeScript + templates Angular + acessibilidade) |
| `npm run format` / `npm run format:check` | Prettier |
| `npm run typecheck` | Tipos do app, dos testes e do BFF |
| `npm run verify` | Tudo acima + testes + build (o que um CI deveria rodar) |

## Build e execução em produção

```bash
npm run build        # Angular → dist/vini-scrobbler/browser ; BFF → server/dist
npm run start:prod   # BFF serve a API e o frontend na mesma origem (porta 3000)
```

Atrás de HTTPS, defina `APP_BASE_URL=https://seu-dominio` e cadastre `https://seu-dominio/api/spotify/callback` no Spotify. Os cookies recebem `Secure` automaticamente.

## Atualização de dependências

As versões atuais são as estáveis mais recentes e compatíveis entre si (Angular/Material 22.3, TypeScript 6.0, RxJS 7.8, Jest 30, ESLint 10, Prettier 3).

```bash
npx ng update                                   # lista o que há para atualizar no ecossistema Angular
npx ng update @angular/core @angular/cli @angular/material   # uma versão major por vez, com migrações
npm outdated                                    # demais pacotes
npm update                                      # atualizações compatíveis com os ranges do package.json
npm run verify                                  # confirme que tudo continua verde
```

Cuidados:

- O `jest-preset-angular` declara a faixa de Angular suportada (hoje `>=20 <23`). Antes de migrar o Angular de major, confira se já existe uma versão compatível do preset.
- O Angular fixa a faixa de TypeScript aceita (hoje `>=6.0 <6.1`). Não atualize o TypeScript sozinho.
- O `npm audit` aponta avisos moderados no `minimatch` usado internamente pelo Jest. Afetam só o ambiente de desenvolvimento, nada vai para o bundle.

## Scripts

| Script | Descrição |
|---|---|
| `start` | BFF + Angular em modo dev |
| `start:web` / `start:api` | Cada parte separada |
| `build` / `build:api` / `start:prod` | Build e execução de produção |
| `test`, `test:watch`, `test:ci`, `test:api`, `test:api:coverage`, `test:all` | Testes |
| `lint`, `lint:fix`, `format`, `format:check`, `typecheck`, `verify` | Qualidade |

## Solução de problemas

| Sintoma | Causa provável |
|---|---|
| `Missing environment variable LASTFM_API_KEY` | Variável não definida, ou VS Code/terminal aberto antes do `setx` |
| `Spotify is half-configured` | Só uma das variáveis `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET` está definida |
| `Spotify does not accept "localhost"` | `APP_BASE_URL` ou `SPOTIFY_REDIRECT_URI` usa `localhost`; troque por `127.0.0.1` |
| Spotify: "INVALID_CLIENT: Invalid redirect URI" ou "redirect_uri: Not matching configuration" | A Redirect URI do Dashboard não é idêntica à que o app envia. A URI exata aparece na aba do Spotify (botão **Copiar**) e no log `server.started` (`spotifyRedirectUri`). Cole em *Settings → Redirect URIs*, clique em **Add** e depois em **Save** no fim da página |
| Sugestões vêm "do Deezer" / log `catalog.lastfm_pro_required` | Esperado sem Last.fm Pro: o app usa o Deezer automaticamente |
| Histórico de scrobbles com aviso sobre "Pro" | O Last.fm exige Pro para ler o histórico da conta; a lista mostra os envios feitos por este app |
| "O Spotify recusou sua conta… User Management" | Sua conta não está na lista de usuários do app (Development Mode) |
| "Playlist sem permissão de leitura" | A playlist não é sua nem colaborativa; copie as faixas para uma playlist sua |
| Aba do Spotify diz "desativada no servidor" | As variáveis do Spotify não chegaram ao processo do BFF |
| Login volta com "token inválido" | API key e Shared Secret do Last.fm não pertencem à mesma conta de API |
| Itens "Data muito antiga para o Last.fm" | O Last.fm ignora scrobbles com mais de ~14 dias; o app bloqueia esses planos antes do envio |
| Envio para com "Limite diário" | O Last.fm aceita cerca de 2.800 scrobbles por dia. Os itens restantes ficam pendentes para enviar depois |
